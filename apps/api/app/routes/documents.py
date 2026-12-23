import json
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse

from ..config import UPLOAD_DIR, settings
from ..db import db_cursor, log_activity, new_id, parse_json, utc_now
from ..schemas import (
    BatchActionRequest,
    CollectionCreateRequest,
    CollectionUpdateRequest,
    DocumentUpdateRequest,
)
from ..security import require_user
from ..services.pdf_engine import compute_sha256, ingest_document, is_valid_pdf_bytes

router = APIRouter(prefix="/api/v1", tags=["documents"])


def _safe_title_from_filename(filename: str) -> str:
    stem = Path(filename).stem
    stem = re.sub(r"[_\-]+", " ", stem).strip()
    return stem[:160] or "Untitled PDF"


def _format_doc(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["is_scanned"] = bool(d.get("is_scanned"))
    d["tags"] = parse_json(d.get("tags"), [])
    return d


# --- Collections ---

@router.get("/collections")
def list_collections(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT c.id, c.name, c.color, c.icon, c.created_at,
                   (SELECT COUNT(*) FROM documents d WHERE d.collection_id = c.id) AS doc_count
            FROM collections c
            WHERE c.user_id = ?
            ORDER BY c.created_at ASC
            """,
            (user["id"],),
        )
        rows = [dict(r) for r in cur.fetchall()]
    return {"collections": rows}


@router.post("/collections", status_code=201)
def create_collection(payload: CollectionCreateRequest, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    cid = new_id()
    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute(
            "INSERT INTO collections (id, user_id, name, color, icon, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (cid, user["id"], payload.name.strip(), payload.color, payload.icon, now),
        )
    return {
        "collection": {
            "id": cid,
            "name": payload.name.strip(),
            "color": payload.color,
            "icon": payload.icon,
            "doc_count": 0,
            "created_at": now,
        }
    }


@router.patch("/collections/{collection_id}")
def update_collection(
    collection_id: str,
    payload: CollectionUpdateRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT * FROM collections WHERE id = ? AND user_id = ?", (collection_id, user["id"]))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Collection not found.")
        name = payload.name.strip() if payload.name else row["name"]
        color = payload.color if payload.color else row["color"]
        icon = payload.icon if payload.icon else row["icon"]
        cur.execute(
            "UPDATE collections SET name = ?, color = ?, icon = ? WHERE id = ? AND user_id = ?",
            (name, color, icon, collection_id, user["id"]),
        )
    return {"collection": {"id": collection_id, "name": name, "color": color, "icon": icon}}


@router.delete("/collections/{collection_id}")
def delete_collection(collection_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    with db_cursor(commit=True) as cur:
        cur.execute("DELETE FROM collections WHERE id = ? AND user_id = ?", (collection_id, user["id"]))
    return {"status": "deleted"}


# --- Documents (Multi-PDF) ---

@router.get("/documents")
def list_documents(
    q: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    collection_id: str | None = Query(default=None),
    sort: str = Query(default="newest"),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    sql = """
        SELECT d.id, d.title, d.original_name, d.size_bytes, d.page_count, d.chunk_count,
               d.word_count, d.is_scanned, d.status, d.progress_pct, d.error_message,
               d.tags, d.collection_id, d.preview_text, d.created_at, d.updated_at,
               c.name AS collection_name, c.color AS collection_color
        FROM documents d
        LEFT JOIN collections c ON c.id = d.collection_id
        WHERE d.user_id = ?
    """
    params: list[Any] = [user["id"]]

    if q and q.strip():
        like = f"%{q.strip()}%"
        sql += " AND (d.title LIKE ? OR d.original_name LIKE ? OR d.tags LIKE ? OR d.preview_text LIKE ?)"
        params.extend([like, like, like, like])
    if status_filter and status_filter != "all":
        sql += " AND d.status = ?"
        params.append(status_filter)
    if collection_id and collection_id != "all":
        if collection_id == "none":
            sql += " AND d.collection_id IS NULL"
        else:
            sql += " AND d.collection_id = ?"
            params.append(collection_id)

    sort_map = {
        "newest": "d.created_at DESC",
        "oldest": "d.created_at ASC",
        "name": "LOWER(d.title) ASC",
        "size": "d.size_bytes DESC",
        "pages": "d.page_count DESC",
    }
    sql += f" ORDER BY {sort_map.get(sort, 'd.created_at DESC')}"

    with db_cursor(commit=False) as cur:
        cur.execute(sql, params)
        rows = [_format_doc(r) for r in cur.fetchall()]
    return {"documents": rows}


@router.post("/documents/upload")
async def upload_documents(
    files: list[UploadFile] = File(...),
    collection_id: str | None = Form(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    if not files:
        raise HTTPException(status_code=400, detail="Please select at least one PDF file.")
    if len(files) > settings.MAX_FILES_PER_BATCH:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {settings.MAX_FILES_PER_BATCH} PDFs per batch.",
        )

    valid_collection_id: str | None = None
    if collection_id and collection_id not in ("", "none", "all"):
        with db_cursor(commit=False) as cur:
            cur.execute("SELECT id FROM collections WHERE id = ? AND user_id = ?", (collection_id, uid))
            if cur.fetchone():
                valid_collection_id = collection_id

    # Check current storage usage
    with db_cursor(commit=False) as cur:
        cur.execute("SELECT COALESCE(SUM(size_bytes), 0) AS used FROM documents WHERE user_id = ?", (uid,))
        used_bytes = int(cur.fetchone()["used"] or 0)
    quota_bytes = int(user["storage_quota_b"] or settings.STORAGE_QUOTA_BYTES)

    results: list[dict[str, Any]] = []
    backend_pref = user.get("preferences", {}).get("embedding_backend", settings.EMBEDDING_BACKEND)

    for up in files:
        orig_name = Path(up.filename or "document.pdf").name
        try:
            data = await up.read()
            if not data:
                results.append({"file_name": orig_name, "status": "error", "error": "File is empty."})
                continue
            if len(data) > settings.MAX_UPLOAD_BYTES:
                max_mb = settings.MAX_UPLOAD_BYTES // (1024 * 1024)
                results.append({"file_name": orig_name, "status": "error", "error": f"Exceeds {max_mb} MB limit."})
                continue
            if not is_valid_pdf_bytes(data):
                results.append({"file_name": orig_name, "status": "error", "error": "Invalid PDF file (bad header)."})
                continue
            if used_bytes + len(data) > quota_bytes:
                results.append({"file_name": orig_name, "status": "error", "error": "Storage quota exceeded."})
                continue

            digest = compute_sha256(data)
            with db_cursor(commit=False) as cur:
                cur.execute(
                    "SELECT id, title, original_name, page_count, chunk_count, status FROM documents WHERE user_id = ? AND sha256_hash = ?",
                    (uid, digest),
                )
                dup = cur.fetchone()
            if dup:
                results.append(
                    {
                        "file_name": orig_name,
                        "status": "duplicate",
                        "document_id": dup["id"],
                        "error": f"Duplicate of '{dup['original_name']}'. Reusing existing indexed copy.",
                    }
                )
                continue

            doc_id = new_id()
            storage_key = f"{uid}_{doc_id}.pdf"
            dest = UPLOAD_DIR / storage_key
            dest.write_bytes(data)
            used_bytes += len(data)

            now = utc_now()
            title = _safe_title_from_filename(orig_name)
            with db_cursor(commit=True) as cur:
                cur.execute(
                    """
                    INSERT INTO documents
                        (id, user_id, collection_id, title, original_name, storage_key, sha256_hash,
                         size_bytes, status, progress_pct, tags, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 5, '[]', ?, ?)
                    """,
                    (doc_id, uid, valid_collection_id, title, orig_name, storage_key, digest, len(data), now, now),
                )

            try:
                ingested = ingest_document(doc_id, uid, backend_override=backend_pref)
                with db_cursor(commit=False) as cur:
                    cur.execute(
                        """
                        SELECT d.id, d.title, d.original_name, d.size_bytes, d.page_count, d.chunk_count,
                               d.word_count, d.is_scanned, d.status, d.progress_pct, d.error_message,
                               d.tags, d.collection_id, d.preview_text, d.created_at, d.updated_at,
                               c.name AS collection_name, c.color AS collection_color
                        FROM documents d
                        LEFT JOIN collections c ON c.id = d.collection_id
                        WHERE d.id = ?
                        """,
                        (doc_id,),
                    )
                    doc_obj = _format_doc(cur.fetchone())
                results.append(
                    {
                        "file_name": orig_name,
                        "status": "ready",
                        "document_id": doc_id,
                        "is_scanned": ingested["is_scanned"],
                        "document": doc_obj,
                    }
                )
            except Exception as exc:
                results.append(
                    {
                        "file_name": orig_name,
                        "status": "failed",
                        "document_id": doc_id,
                        "error": str(exc)[:220],
                    }
                )
        finally:
            await up.close()

    return {"results": results}


@router.get("/documents/{doc_id}")
def get_document(doc_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT d.id, d.title, d.original_name, d.size_bytes, d.page_count, d.chunk_count,
                   d.word_count, d.is_scanned, d.status, d.progress_pct, d.error_message,
                   d.tags, d.collection_id, d.preview_text, d.created_at, d.updated_at,
                   c.name AS collection_name, c.color AS collection_color
            FROM documents d
            LEFT JOIN collections c ON c.id = d.collection_id
            WHERE d.id = ? AND d.user_id = ?
            """,
            (doc_id, user["id"]),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Document not found.")
    return {"document": _format_doc(row)}


@router.get("/documents/{doc_id}/file")
def download_document_file(
    doc_id: str,
    download: bool = Query(default=False),
    user: dict[str, Any] = Depends(require_user),
):
    with db_cursor(commit=False) as cur:
        cur.execute(
            "SELECT storage_key, original_name FROM documents WHERE id = ? AND user_id = ?",
            (doc_id, user["id"]),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Document not found.")
    path = UPLOAD_DIR / row["storage_key"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="File missing on disk.")
    disposition = "attachment" if download else "inline"
    return FileResponse(
        path=str(path),
        media_type="application/pdf",
        headers={"Content-Disposition": f'{disposition}; filename="{row["original_name"]}"'},
    )


@router.patch("/documents/{doc_id}")
def update_document(
    doc_id: str,
    payload: DocumentUpdateRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT * FROM documents WHERE id = ? AND user_id = ?", (doc_id, uid))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Document not found.")
        new_title = payload.title.strip() if payload.title else row["title"]
        new_coll = row["collection_id"]
        if payload.clear_collection:
            new_coll = None
        elif payload.collection_id is not None:
            cur.execute("SELECT id FROM collections WHERE id = ? AND user_id = ?", (payload.collection_id, uid))
            if not cur.fetchone():
                raise HTTPException(status_code=400, detail="Collection not found.")
            new_coll = payload.collection_id
        new_tags = json.dumps([t.strip()[:30] for t in payload.tags if t.strip()]) if payload.tags is not None else row["tags"]
        cur.execute(
            "UPDATE documents SET title = ?, collection_id = ?, tags = ?, updated_at = ? WHERE id = ? AND user_id = ?",
            (new_title, new_coll, new_tags, utc_now(), doc_id, uid),
        )
    return get_document(doc_id, user)


@router.post("/documents/{doc_id}/reindex")
def reindex_document(doc_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    backend_pref = user.get("preferences", {}).get("embedding_backend", settings.EMBEDDING_BACKEND)
    try:
        ingest_document(doc_id, user["id"], backend_override=backend_pref)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    return get_document(doc_id, user)


@router.delete("/documents/{doc_id}")
def delete_document(doc_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    uid = user["id"]
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT storage_key, original_name FROM documents WHERE id = ? AND user_id = ?", (doc_id, uid))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Document not found.")
        cur.execute("DELETE FROM chunks_fts WHERE document_id = ? AND user_id = ?", (doc_id, uid))
        cur.execute("DELETE FROM documents WHERE id = ? AND user_id = ?", (doc_id, uid))
    p = UPLOAD_DIR / row["storage_key"]
    if p.exists():
        try:
            p.unlink()
        except Exception:
            pass
    log_activity(uid, "library", f"Deleted {row['original_name']}", "Removed PDF and vector index.", status="info")
    return {"status": "deleted"}


@router.post("/documents/batch/move")
def batch_move_documents(payload: BatchActionRequest, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    uid = user["id"]
    target_coll = None
    if payload.collection_id and payload.collection_id != "none":
        with db_cursor(commit=False) as cur:
            cur.execute("SELECT id FROM collections WHERE id = ? AND user_id = ?", (payload.collection_id, uid))
            if not cur.fetchone():
                raise HTTPException(status_code=400, detail="Target collection not found.")
            target_coll = payload.collection_id
    placeholders = ",".join("?" for _ in payload.document_ids)
    with db_cursor(commit=True) as cur:
        cur.execute(
            f"UPDATE documents SET collection_id = ?, updated_at = ? WHERE user_id = ? AND id IN ({placeholders})",
            [target_coll, utc_now(), uid, *payload.document_ids],
        )
        updated = cur.rowcount
    return {"updated": updated}


@router.post("/documents/batch/delete")
def batch_delete_documents(payload: BatchActionRequest, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    deleted = 0
    for doc_id in payload.document_ids:
        try:
            delete_document(doc_id, user)
            deleted += 1
        except HTTPException:
            continue
    return {"deleted": deleted}
