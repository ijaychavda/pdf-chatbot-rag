from typing import Any

from fastapi import APIRouter, Depends

from ..config import settings
from ..db import db_cursor, parse_json
from ..security import require_user

router = APIRouter(prefix="/api/v1", tags=["dashboard"])


@router.get("/dashboard/summary")
def dashboard_summary(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    uid = user["id"]
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT
                COUNT(*) AS total_docs,
                SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready_docs,
                COALESCE(SUM(page_count), 0) AS total_pages,
                COALESCE(SUM(chunk_count), 0) AS total_chunks,
                COALESCE(SUM(size_bytes), 0) AS storage_used_b
            FROM documents WHERE user_id = ?
            """,
            (uid,),
        )
        doc_stats = dict(cur.fetchone())

        cur.execute("SELECT COUNT(*) AS total_chats FROM conversations WHERE user_id = ? AND is_archived = 0", (uid,))
        total_chats = cur.fetchone()["total_chats"]

        cur.execute("SELECT COUNT(*) AS total_saved FROM saved_notes WHERE user_id = ?", (uid,))
        total_saved = cur.fetchone()["total_saved"]

        cur.execute("SELECT COUNT(*) AS total_qa_sets FROM qa_banks WHERE user_id = ?", (uid,))
        total_qa_sets = cur.fetchone()["total_qa_sets"]

        cur.execute(
            "SELECT COUNT(*) AS total_attempts, COALESCE(ROUND(AVG(score_pct)), 0) AS avg_quiz_score FROM quiz_attempts WHERE user_id = ?",
            (uid,),
        )
        qrow = cur.fetchone()
        total_quiz_attempts = int(qrow["total_attempts"] or 0)
        avg_quiz_score = int(qrow["avg_quiz_score"] or 0)

        cur.execute(
            """
            SELECT d.id, d.title, d.original_name, d.size_bytes, d.page_count, d.chunk_count,
                   d.is_scanned, d.status, d.progress_pct, d.error_message, d.tags, d.collection_id,
                   d.preview_text, d.created_at, d.updated_at,
                   c.name AS collection_name, c.color AS collection_color
            FROM documents d
            LEFT JOIN collections c ON c.id = d.collection_id
            WHERE d.user_id = ?
            ORDER BY d.created_at DESC
            LIMIT 6
            """,
            (uid,),
        )
        recent_docs = [
            {**dict(r), "is_scanned": bool(r["is_scanned"]), "tags": parse_json(r["tags"], [])}
            for r in cur.fetchall()
        ]

        cur.execute(
            """
            SELECT cv.id, cv.title, cv.scope_mode, cv.is_pinned, cv.last_msg_at, cv.created_at,
                   (SELECT COUNT(*) FROM conversation_documents cd WHERE cd.conversation_id = cv.id) AS doc_count,
                   (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = cv.id) AS message_count
            FROM conversations cv
            WHERE cv.user_id = ? AND cv.is_archived = 0
            ORDER BY cv.is_pinned DESC, cv.last_msg_at DESC
            LIMIT 5
            """,
            (uid,),
        )
        recent_chats = [{**dict(r), "is_pinned": bool(r["is_pinned"])} for r in cur.fetchall()]

        cur.execute(
            """
            SELECT c.id, c.name, c.color, c.icon, c.created_at,
                   (SELECT COUNT(*) FROM documents d WHERE d.collection_id = c.id) AS doc_count
            FROM collections c
            WHERE c.user_id = ?
            ORDER BY c.created_at ASC
            """,
            (uid,),
        )
        collections = [dict(r) for r in cur.fetchall()]

        cur.execute(
            """
            SELECT id, kind, title, detail, status, is_read, created_at
            FROM activities
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 10
            """,
            (uid,),
        )
        activities = [{**dict(r), "is_read": bool(r["is_read"])} for r in cur.fetchall()]

    return {
        "stats": {
            "total_docs": int(doc_stats["total_docs"] or 0),
            "ready_docs": int(doc_stats["ready_docs"] or 0),
            "total_pages": int(doc_stats["total_pages"] or 0),
            "total_chunks": int(doc_stats["total_chunks"] or 0),
            "total_chats": int(total_chats or 0),
            "total_saved": int(total_saved or 0),
            "total_qa_sets": int(total_qa_sets or 0),
            "total_quiz_attempts": total_quiz_attempts,
            "avg_quiz_score": avg_quiz_score,
            "storage_used_b": int(doc_stats["storage_used_b"] or 0),
            "storage_quota_b": int(user["storage_quota_b"] or settings.STORAGE_QUOTA_BYTES),
        },
        "recent_documents": recent_docs,
        "recent_chats": recent_chats,
        "collections": collections,
        "activities": activities,
        "system": {
            "llm_provider": settings.active_llm_provider,
            "embedding_backend": settings.EMBEDDING_BACKEND,
            "google_oauth_configured": settings.google_oauth_configured,
        },
    }


@router.post("/activities/read-all")
def mark_activities_read(user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    with db_cursor(commit=True) as cur:
        cur.execute("UPDATE activities SET is_read = 1 WHERE user_id = ?", (user["id"],))
    return {"status": "ok"}
