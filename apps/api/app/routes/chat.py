import json
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response, StreamingResponse

from ..db import db_cursor, log_activity, new_id, parse_json, utc_now
from ..schemas import (
    ChatMessageRequest,
    ConversationCreateRequest,
    ConversationUpdateRequest,
    ExportRequest,
    FeedbackRequest,
    SavedNoteCreateRequest,
)
from ..security import require_user
from ..services.export_svc import export_markdown, export_pdf, export_txt
from ..services.rag_engine import stream_rag_answer

router = APIRouter(prefix="/api/v1", tags=["chat"])


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-]+", "_", name).strip("_")
    return cleaned[:60] or "pdf_chat"


def _load_conv_docs(conv_id: str, user_id: str) -> list[dict[str, Any]]:
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT d.id, d.title, d.original_name, d.page_count, d.status, d.size_bytes
            FROM conversation_documents cd
            JOIN documents d ON d.id = cd.document_id
            WHERE cd.conversation_id = ? AND d.user_id = ?
            ORDER BY cd.added_at ASC
            """,
            (conv_id, user_id),
        )
        return [dict(r) for r in cur.fetchall()]


def _load_conv_messages(conv_id: str) -> list[dict[str, Any]]:
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT id, role, content, mode, model_name, latency_ms, feedback, followups, created_at
            FROM messages
            WHERE conversation_id = ?
            ORDER BY created_at ASC
            """,
            (conv_id,),
        )
        msgs = []
        for r in cur.fetchall():
            m = dict(r)
            m["followups"] = parse_json(m["followups"], [])
            cur.execute(
                """
                SELECT id, chunk_id, document_id, document_name, page_number,
                       section_title, snippet, citation_num, score
                FROM message_citations
                WHERE message_id = ?
                ORDER BY citation_num ASC
                """,
                (m["id"],),
            )
            m["citations"] = [dict(c) for c in cur.fetchall()]
            msgs.append(m)
        return msgs


def _format_conv_summary(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["is_pinned"] = bool(d.get("is_pinned"))
    d["is_archived"] = bool(d.get("is_archived"))
    d["doc_names"] = [x for x in (d.get("doc_names_csv") or "").split("|||") if x]
    d.pop("doc_names_csv", None)
    return d


@router.get("/conversations")
def list_conversations(
    q: str | None = Query(default=None),
    document_id: str | None = Query(default=None),
    archived: bool = Query(default=False),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    sql = """
        SELECT cv.id, cv.title, cv.scope_mode, cv.collection_id, cv.is_pinned, cv.is_archived,
               cv.last_msg_at, cv.created_at,
               (SELECT COUNT(*) FROM conversation_documents cd WHERE cd.conversation_id = cv.id) AS doc_count,
               (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = cv.id) AS message_count,
               (SELECT m.content FROM messages m WHERE m.conversation_id = cv.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,
               (SELECT GROUP_CONCAT(d.title, '|||') FROM conversation_documents cd JOIN documents d ON d.id = cd.document_id WHERE cd.conversation_id = cv.id) AS doc_names_csv
        FROM conversations cv
        WHERE cv.user_id = ? AND cv.is_archived = ?
    """
    params: list[Any] = [uid, 1 if archived else 0]

    if q and q.strip():
        like = f"%{q.strip()}%"
        sql += """
            AND (
                cv.title LIKE ?
                OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cv.id AND m.content LIKE ?)
                OR EXISTS (
                    SELECT 1 FROM conversation_documents cd
                    JOIN documents d ON d.id = cd.document_id
                    WHERE cd.conversation_id = cv.id AND (d.title LIKE ? OR d.original_name LIKE ?)
                )
            )
        """
        params.extend([like, like, like, like])

    if document_id and document_id != "all":
        sql += " AND EXISTS (SELECT 1 FROM conversation_documents cd WHERE cd.conversation_id = cv.id AND cd.document_id = ?)"
        params.append(document_id)

    sql += " ORDER BY cv.is_pinned DESC, cv.last_msg_at DESC"

    with db_cursor(commit=False) as cur:
        cur.execute(sql, params)
        rows = [_format_conv_summary(r) for r in cur.fetchall()]
    return {"conversations": rows}


@router.post("/conversations", status_code=201)
def create_conversation(
    payload: ConversationCreateRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    valid_doc_ids: list[str] = []
    if payload.document_ids:
        placeholders = ",".join("?" for _ in payload.document_ids)
        with db_cursor(commit=False) as cur:
            cur.execute(
                f"SELECT id, title FROM documents WHERE user_id = ? AND id IN ({placeholders})",
                [uid, *payload.document_ids],
            )
            found = cur.fetchall()
            valid_doc_ids = [r["id"] for r in found]
            first_title = found[0]["title"] if found else None
    else:
        first_title = None

    title = payload.title.strip() if payload.title else (
        f"Chat with {len(valid_doc_ids)} PDFs"
        if len(valid_doc_ids) >= 2
        else (f"{first_title[:42]}" if first_title else "New PDF Chat")
    )

    conv_id = new_id()
    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO conversations (id, user_id, title, scope_mode, collection_id, is_pinned, is_archived, last_msg_at, created_at)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)
            """,
            (conv_id, uid, title, payload.scope_mode, payload.collection_id, now, now),
        )
        for did in valid_doc_ids:
            cur.execute(
                "INSERT OR IGNORE INTO conversation_documents (conversation_id, document_id, added_at) VALUES (?, ?, ?)",
                (conv_id, did, now),
            )

    return get_conversation(conv_id, user)


@router.get("/conversations/{conv_id}")
def get_conversation(conv_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    uid = user["id"]
    with db_cursor(commit=False) as cur:
        cur.execute(
            "SELECT id, title, scope_mode, collection_id, is_pinned, is_archived, last_msg_at, created_at FROM conversations WHERE id = ? AND user_id = ?",
            (conv_id, uid),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    conv = dict(row)
    conv["is_pinned"] = bool(conv["is_pinned"])
    conv["is_archived"] = bool(conv["is_archived"])
    conv["documents"] = _load_conv_docs(conv_id, uid)
    conv["messages"] = _load_conv_messages(conv_id)
    return {"conversation": conv}


@router.patch("/conversations/{conv_id}")
def update_conversation(
    conv_id: str,
    payload: ConversationUpdateRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    uid = user["id"]
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT * FROM conversations WHERE id = ? AND user_id = ?", (conv_id, uid))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Conversation not found.")

        title = payload.title.strip() if payload.title else row["title"]
        is_pinned = int(payload.is_pinned) if payload.is_pinned is not None else row["is_pinned"]
        is_archived = int(payload.is_archived) if payload.is_archived is not None else row["is_archived"]
        scope_mode = payload.scope_mode if payload.scope_mode else row["scope_mode"]
        collection_id = payload.collection_id if payload.collection_id is not None else row["collection_id"]

        cur.execute(
            """
            UPDATE conversations
            SET title = ?, is_pinned = ?, is_archived = ?, scope_mode = ?, collection_id = ?
            WHERE id = ? AND user_id = ?
            """,
            (title, is_pinned, is_archived, scope_mode, collection_id, conv_id, uid),
        )

        if payload.document_ids is not None:
            cur.execute("DELETE FROM conversation_documents WHERE conversation_id = ?", (conv_id,))
            if payload.document_ids:
                placeholders = ",".join("?" for _ in payload.document_ids)
                cur.execute(
                    f"SELECT id FROM documents WHERE user_id = ? AND id IN ({placeholders})",
                    [uid, *payload.document_ids],
                )
                valid_ids = [r["id"] for r in cur.fetchall()]
                now = utc_now()
                for did in valid_ids:
                    cur.execute(
                        "INSERT OR IGNORE INTO conversation_documents (conversation_id, document_id, added_at) VALUES (?, ?, ?)",
                        (conv_id, did, now),
                    )

    return get_conversation(conv_id, user)


@router.delete("/conversations/{conv_id}")
def delete_conversation(conv_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    with db_cursor(commit=True) as cur:
        cur.execute("DELETE FROM conversations WHERE id = ? AND user_id = ?", (conv_id, user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Conversation not found.")
    return {"status": "deleted"}


@router.post("/conversations/{conv_id}/messages")
def send_message_stream(
    conv_id: str,
    payload: ChatMessageRequest,
    user: dict[str, Any] = Depends(require_user),
):
    uid = user["id"]
    with db_cursor(commit=False) as cur:
        cur.execute(
            "SELECT id, title, scope_mode, collection_id FROM conversations WHERE id = ? AND user_id = ?",
            (conv_id, uid),
        )
        conv = cur.fetchone()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")

    user_query = payload.content.strip()
    now = utc_now()
    user_msg_id = new_id()

    with db_cursor(commit=False) as cur:
        cur.execute(
            "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 8",
            (conv_id,),
        )
        recent_rows = cur.fetchall()
        cur.execute("SELECT COUNT(*) AS cnt FROM messages WHERE conversation_id = ?", (conv_id,))
        msg_count = cur.fetchone()["cnt"]
        cur.execute("SELECT document_id FROM conversation_documents WHERE conversation_id = ?", (conv_id,))
        doc_ids = [r["document_id"] for r in cur.fetchall()]

    recent_user_turns = [r["content"] for r in reversed(recent_rows) if r["role"] == "user"]

    # Persist user message immediately
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO messages (id, conversation_id, role, content, mode, created_at)
            VALUES (?, ?, 'user', ?, ?, ?)
            """,
            (user_msg_id, conv_id, user_query, payload.mode, now),
        )
        new_title = conv["title"]
        if msg_count == 0 or conv["title"].startswith("New ") or conv["title"].startswith("Chat with "):
            new_title = user_query[:56] + ("..." if len(user_query) > 56 else "")
        cur.execute(
            "UPDATE conversations SET title = ?, last_msg_at = ? WHERE id = ?",
            (new_title, now, conv_id),
        )

    prefs = user.get("preferences", {})
    top_k = int(prefs.get("top_k", 6))
    strict_grounding = bool(prefs.get("strict_grounding", True))

    def sse_encode(event: str, data: dict[str, Any]) -> str:
        return f"event: {event}\ndata: {json.dumps(data)}\n\n"

    def event_generator():
        yield sse_encode("user_saved", {"message_id": user_msg_id, "title": new_title})

        try:
            final_meta: dict[str, Any] | None = None
            for evt in stream_rag_answer(
                user_id=uid,
                query=user_query,
                scope_mode=conv["scope_mode"],
                collection_id=conv["collection_id"],
                document_ids=doc_ids,
                recent_user_turns=recent_user_turns,
                top_k=top_k,
                mode=payload.mode,
                strict_grounding=strict_grounding,
            ):
                if evt["event"] == "meta":
                    final_meta = evt["data"]
                else:
                    yield sse_encode(evt["event"], evt["data"])

            if final_meta:
                asst_msg_id = new_id()
                done_at = utc_now()
                with db_cursor(commit=True) as cur:
                    cur.execute(
                        """
                        INSERT INTO messages
                            (id, conversation_id, role, content, mode, model_name, latency_ms, followups, created_at)
                        VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            asst_msg_id,
                            conv_id,
                            final_meta["full_text"],
                            payload.mode,
                            final_meta["model_name"],
                            final_meta["latency_ms"],
                            json.dumps(final_meta["followups"]),
                            done_at,
                        ),
                    )
                    saved_citations = []
                    for s in final_meta["sources"]:
                        cid = new_id()
                        cur.execute(
                            """
                            INSERT INTO message_citations
                                (id, message_id, chunk_id, document_id, document_name, page_number,
                                 section_title, snippet, citation_num, score)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                cid,
                                asst_msg_id,
                                s["chunk_id"],
                                s["document_id"],
                                s["document_name"],
                                s["page_number"],
                                s.get("section_title"),
                                s["snippet"],
                                s["num"],
                                s["score"],
                            ),
                        )
                        saved_citations.append(
                            {
                                "id": cid,
                                "chunk_id": s["chunk_id"],
                                "document_id": s["document_id"],
                                "document_name": s["document_name"],
                                "page_number": s["page_number"],
                                "section_title": s.get("section_title"),
                                "snippet": s["snippet"],
                                "citation_num": s["num"],
                                "score": s["score"],
                            }
                        )
                    cur.execute("UPDATE conversations SET last_msg_at = ? WHERE id = ?", (done_at, conv_id))

                yield sse_encode(
                    "done",
                    {
                        "message_id": asst_msg_id,
                        "title": new_title,
                        "model_name": final_meta["model_name"],
                        "latency_ms": final_meta["latency_ms"],
                        "followups": final_meta["followups"],
                        "citations": saved_citations,
                    },
                )
        except Exception as exc:
            yield sse_encode("error", {"message": f"RAG pipeline error: {str(exc)[:200]}"})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.patch("/messages/{message_id}/feedback")
def rate_message(
    message_id: str,
    payload: FeedbackRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            UPDATE messages SET feedback = ?
            WHERE id = ? AND conversation_id IN (SELECT id FROM conversations WHERE user_id = ?)
            """,
            (None if payload.feedback == 0 else payload.feedback, message_id, user["id"]),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Message not found.")
    return {"status": "ok", "feedback": payload.feedback}


@router.post("/conversations/{conv_id}/export")
def export_conversation(
    conv_id: str,
    payload: ExportRequest,
    user: dict[str, Any] = Depends(require_user),
):
    data = get_conversation(conv_id, user)["conversation"]
    doc_names = [d["title"] for d in data["documents"]]
    fname = _safe_filename(data["title"])

    if payload.format == "md":
        content = export_markdown(data["title"], doc_names, data["messages"])
        return Response(
            content=content,
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{fname}.md"'},
        )
    if payload.format == "txt":
        content = export_txt(data["title"], doc_names, data["messages"])
        return Response(
            content=content,
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{fname}.txt"'},
        )
    pdf_bytes = export_pdf(data["title"], doc_names, data["messages"])
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}.pdf"'},
    )


# --- Saved Answers / Bookmarks ---

@router.get("/saved")
def list_saved_notes(q: str | None = Query(default=None), user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    sql = "SELECT id, message_id, title, content, citations, tags, created_at FROM saved_notes WHERE user_id = ?"
    params: list[Any] = [user["id"]]
    if q and q.strip():
        like = f"%{q.strip()}%"
        sql += " AND (title LIKE ? OR content LIKE ? OR tags LIKE ?)"
        params.extend([like, like, like])
    sql += " ORDER BY created_at DESC"
    with db_cursor(commit=False) as cur:
        cur.execute(sql, params)
        notes = [
            {**dict(r), "citations": parse_json(r["citations"], []), "tags": parse_json(r["tags"], [])}
            for r in cur.fetchall()
        ]
    return {"notes": notes}


@router.post("/saved", status_code=201)
def create_saved_note(payload: SavedNoteCreateRequest, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    nid = new_id()
    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO saved_notes (id, user_id, message_id, title, content, citations, tags, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                nid,
                user["id"],
                payload.message_id,
                payload.title.strip(),
                payload.content,
                json.dumps(payload.citations),
                json.dumps(payload.tags),
                now,
            ),
        )
    log_activity(user["id"], "saved", "Bookmarked answer", payload.title.strip(), status="info")
    return {
        "note": {
            "id": nid,
            "message_id": payload.message_id,
            "title": payload.title.strip(),
            "content": payload.content,
            "citations": payload.citations,
            "tags": payload.tags,
            "created_at": now,
        }
    }


@router.delete("/saved/{note_id}")
def delete_saved_note(note_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    with db_cursor(commit=True) as cur:
        cur.execute("DELETE FROM saved_notes WHERE id = ? AND user_id = ?", (note_id, user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Saved note not found.")
    return {"status": "deleted"}
