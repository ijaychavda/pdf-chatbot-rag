import io
import json
from typing import Any
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from ..db import db_cursor, new_id, utc_now
from ..security import require_user
from ..services.study_engine import (
    generate_qa_bank,
    generate_quiz,
    get_qa_bank,
    get_quiz,
    submit_quiz_attempt,
)

router = APIRouter(prefix="/api/v1", tags=["study"])


class GenerateQARequest(BaseModel):
    document_ids: list[str] = Field(default_factory=list)
    title: str | None = None
    style: str = "detailed"  # detailed | short | flashcards | existing
    page_start: int | None = None
    page_end: int | None = None
    max_items: int = Field(default=36, ge=3, le=80)


class QAItemUpdateRequest(BaseModel):
    bookmarked: bool | None = None
    question: str | None = None
    answer: str | None = None


class QABankUpdateRequest(BaseModel):
    title: str | None = None
    is_pinned: bool | None = None


class QAExportRequest(BaseModel):
    format: str = "md"


class GenerateQuizRequest(BaseModel):
    document_ids: list[str] = Field(default_factory=list)
    bank_id: str | None = None
    title: str | None = None
    count: int = Field(default=10, ge=3, le=30)
    difficulty: str = "mixed"  # easy | medium | hard | mixed
    quiz_type: str = "mcq"  # mcq | tf | mixed
    time_limit_sec: int = Field(default=600, ge=60, le=3600)


class SubmitQuizRequest(BaseModel):
    answers: dict[str, int] = Field(default_factory=dict)
    time_taken_sec: int = Field(default=60, ge=1)


# --- All Q&A Bank Routes ---

@router.post("/qa/generate", status_code=201)
def api_generate_qa(payload: GenerateQARequest, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    try:
        bank = generate_qa_bank(
            user_id=user["id"],
            document_ids=payload.document_ids,
            title=payload.title,
            style=payload.style,
            page_start=payload.page_start,
            page_end=payload.page_end,
            max_items=payload.max_items,
        )
        return {"bank": bank}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/qa")
def api_list_qa_banks(
    q: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    sql = "SELECT * FROM qa_banks WHERE user_id = ?"
    params: list[Any] = [user["id"]]
    if q and q.strip():
        like = f"%{q.strip()}%"
        sql += " AND (title LIKE ? OR scope_label LIKE ?)"
        params.extend([like, like])
    sql += " ORDER BY is_pinned DESC, created_at DESC"
    with db_cursor(commit=False) as cur:
        cur.execute(sql, params)
        rows = []
        for r in cur.fetchall():
            d = dict(r)
            d["is_pinned"] = bool(d["is_pinned"])
            d["document_ids"] = json.loads(d["document_ids"] or "[]")
            rows.append(d)
    return {"banks": rows}


@router.get("/qa/{bank_id}")
def api_get_qa_bank(bank_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    try:
        return {"bank": get_qa_bank(bank_id, user["id"])}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.patch("/qa/{bank_id}")
def api_update_qa_bank(
    bank_id: str,
    payload: QABankUpdateRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT title, is_pinned FROM qa_banks WHERE id = ? AND user_id = ?", (bank_id, user["id"]))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Q&A bank not found.")
        cur.execute(
            "UPDATE qa_banks SET title = ?, is_pinned = ? WHERE id = ? AND user_id = ?",
            (
                payload.title.strip() if payload.title else row["title"],
                int(payload.is_pinned) if payload.is_pinned is not None else row["is_pinned"],
                bank_id,
                user["id"],
            ),
        )
    return {"bank": get_qa_bank(bank_id, user["id"])}


@router.patch("/qa/items/{item_id}")
def api_update_qa_item(
    item_id: str,
    payload: QAItemUpdateRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            SELECT qi.* FROM qa_items qi
            JOIN qa_banks qb ON qb.id = qi.bank_id
            WHERE qi.id = ? AND qb.user_id = ?
            """,
            (item_id, user["id"]),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Q&A item not found.")
        cur.execute(
            "UPDATE qa_items SET bookmarked = ?, question = ?, answer = ? WHERE id = ?",
            (
                int(payload.bookmarked) if payload.bookmarked is not None else row["bookmarked"],
                payload.question.strip() if payload.question else row["question"],
                payload.answer.strip() if payload.answer else row["answer"],
                item_id,
            ),
        )
    return {"status": "ok"}


@router.delete("/qa/{bank_id}")
def api_delete_qa_bank(bank_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    with db_cursor(commit=True) as cur:
        cur.execute("DELETE FROM qa_banks WHERE id = ? AND user_id = ?", (bank_id, user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Q&A bank not found.")
    return {"status": "deleted"}


@router.post("/qa/{bank_id}/export")
def api_export_qa(
    bank_id: str,
    payload: QAExportRequest,
    user: dict[str, Any] = Depends(require_user),
):
    bank = get_qa_bank(bank_id, user["id"])
    safe_name = "".join(c if c.isalnum() or c in "-_" else "_" for c in bank["title"])[:50] or "qa_bank"

    if payload.format == "md":
        lines = [
            f"# {bank['title']}",
            f"**Source:** {bank['scope_label']} · **Pages Scanned:** {bank['total_pages']} · **Total Q&As:** {bank['total_items']}",
            "",
            "---",
            "",
        ]
        for idx, it in enumerate(bank["items"], start=1):
            lines.append(f"### Q{idx}. {it['question']}  *(Page {it['page_number']})*")
            lines.append(f"**Answer:** {it['answer']}")
            if it.get("quote"):
                lines.append(f"> Source ({it['document_name']}, p.{it['page_number']}): \"{it['quote']}\"")
            lines.append("")
        return Response(
            content="\n".join(lines),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}.md"'},
        )

    buf = io.BytesIO()
    styles = getSampleStyleSheet()
    t_st = ParagraphStyle("QATitle", parent=styles["Title"], fontSize=18, textColor="#1C1C1E", spaceAfter=6)
    m_st = ParagraphStyle("QAMeta", parent=styles["Normal"], fontSize=9.5, textColor="#636366", spaceAfter=14)
    q_st = ParagraphStyle("QAQ", parent=styles["Heading3"], fontSize=11, textColor="#007AFF", spaceBefore=8, spaceAfter=2)
    a_st = ParagraphStyle("QAA", parent=styles["Normal"], fontSize=9.5, leading=14, textColor="#1C1C1E", spaceAfter=4)
    c_st = ParagraphStyle("QAC", parent=styles["Normal"], fontSize=8.5, textColor="#636366", leftIndent=10, spaceAfter=6)
    story: list[Any] = [
        Paragraph(escape(bank["title"]), t_st),
        Paragraph(escape(f"Source: {bank['scope_label']} | {bank['total_items']} Q&As | {bank['total_pages']} pages"), m_st),
    ]
    for idx, it in enumerate(bank["items"], start=1):
        story.append(Paragraph(escape(f"Q{idx}. {it['question']}"), q_st))
        story.append(Paragraph(escape(it["answer"]), a_st))
        story.append(Paragraph(escape(f"Source: {it['document_name']}, Page {it['page_number']}"), c_st))
        story.append(Spacer(1, 0.04 * inch))
    doc = SimpleDocTemplate(buf, pagesize=letter, leftMargin=0.7 * inch, rightMargin=0.7 * inch, topMargin=0.7 * inch, bottomMargin=0.7 * inch)
    doc.build(story)
    return Response(
        content=buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.pdf"'},
    )


# --- Interactive Quiz Routes ---

@router.post("/quiz/generate", status_code=201)
def api_generate_quiz(payload: GenerateQuizRequest, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    try:
        quiz = generate_quiz(
            user_id=user["id"],
            document_ids=payload.document_ids,
            bank_id=payload.bank_id,
            count=payload.count,
            difficulty=payload.difficulty,
            quiz_type=payload.quiz_type,
            time_limit_sec=payload.time_limit_sec,
            title=payload.title,
        )
        return {"quiz": quiz}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/quiz")
def api_list_quizzes(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    uid = user["id"]
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT q.*,
                   (SELECT qa.score_pct FROM quiz_attempts qa WHERE qa.quiz_id = q.id ORDER BY qa.created_at DESC LIMIT 1) AS latest_score,
                   (SELECT qa.passed FROM quiz_attempts qa WHERE qa.quiz_id = q.id ORDER BY qa.created_at DESC LIMIT 1) AS latest_passed,
                   (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.quiz_id = q.id) AS attempt_count
            FROM quizzes q
            WHERE q.user_id = ?
            ORDER BY q.is_pinned DESC, q.created_at DESC
            """,
            (uid,),
        )
        rows = []
        for r in cur.fetchall():
            d = dict(r)
            d["is_pinned"] = bool(d["is_pinned"])
            d["latest_passed"] = bool(d["latest_passed"]) if d["latest_passed"] is not None else None
            d["document_ids"] = json.loads(d["document_ids"] or "[]")
            rows.append(d)
    return {"quizzes": rows}


@router.get("/quiz/attempts/list")
def api_list_quiz_attempts(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT qa.*, q.title AS quiz_title, q.source_label, q.difficulty, q.quiz_type
            FROM quiz_attempts qa
            JOIN quizzes q ON q.id = qa.quiz_id
            WHERE qa.user_id = ?
            ORDER BY qa.created_at DESC
            """,
            (user["id"],),
        )
        rows = []
        for r in cur.fetchall():
            d = dict(r)
            d["passed"] = bool(d["passed"])
            d["answers"] = json.loads(d.pop("answers_json") or "{}")
            d["page_breakdown"] = json.loads(d.pop("page_breakdown_json") or "[]")
            rows.append(d)
    return {"attempts": rows}


@router.get("/quiz/attempts/{attempt_id}")
def api_get_attempt_detail(attempt_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    with db_cursor(commit=False) as cur:
        cur.execute("SELECT * FROM quiz_attempts WHERE id = ? AND user_id = ?", (attempt_id, user["id"]))
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Attempt not found.")
    quiz = get_quiz(row["quiz_id"], user["id"])
    answers = json.loads(row["answers_json"] or "{}")
    review = []
    for q in quiz["questions"]:
        chosen = answers.get(q["id"])
        review.append({**q, "selected_index": chosen, "is_correct": chosen is not None and int(chosen) == int(q["correct_index"])})
    return {
        "attempt": {
            "id": row["id"],
            "quiz_id": row["quiz_id"],
            "quiz_title": quiz["title"],
            "score_pct": row["score_pct"],
            "correct_count": row["correct_count"],
            "total_count": row["total_count"],
            "passed": bool(row["passed"]),
            "time_taken_sec": row["time_taken_sec"],
            "page_breakdown": json.loads(row["page_breakdown_json"] or "[]"),
            "review": review,
            "created_at": row["created_at"],
        }
    }


@router.post("/quiz/attempts/{attempt_id}/retake-wrong", status_code=201)
def api_retake_wrong(attempt_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    detail = api_get_attempt_detail(attempt_id, user)["attempt"]
    wrong = [q for q in detail["review"] if not q["is_correct"]]
    if not wrong:
        raise HTTPException(status_code=400, detail="All questions were answered correctly!")
    new_quiz_id = new_id()
    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO quizzes (id, user_id, title, source_label, document_ids, difficulty, quiz_type, question_count, time_limit_sec, is_pinned, created_at)
            VALUES (?, ?, ?, 'Wrong Answers Review', '[]', 'mixed', 'mixed', ?, 300, 0, ?)
            """,
            (new_quiz_id, user["id"], f"Retake — {detail['quiz_title'][:38]}", len(wrong), now),
        )
        for idx, q in enumerate(wrong, start=1):
            cur.execute(
                """
                INSERT INTO quiz_questions
                    (id, quiz_id, question_num, document_id, document_name, page_number,
                     question_type, prompt, options, correct_index, correct_answer, explanation, topic)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_id(), new_quiz_id, idx, q["document_id"], q["document_name"], q["page_number"],
                    q["question_type"], q["prompt"], json.dumps(q["options"]),
                    q["correct_index"], q["correct_answer"], q["explanation"], q["topic"],
                ),
            )
    return {"quiz": get_quiz(new_quiz_id, user["id"])}


@router.get("/quiz/{quiz_id}")
def api_get_quiz(quiz_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    try:
        return {"quiz": get_quiz(quiz_id, user["id"])}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/quiz/{quiz_id}/submit")
def api_submit_quiz(
    quiz_id: str,
    payload: SubmitQuizRequest,
    user: dict[str, Any] = Depends(require_user),
) -> dict[str, Any]:
    try:
        return submit_quiz_attempt(quiz_id, user["id"], payload.answers, payload.time_taken_sec)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.delete("/quiz/{quiz_id}")
def api_delete_quiz(quiz_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    with db_cursor(commit=True) as cur:
        cur.execute("DELETE FROM quizzes WHERE id = ? AND user_id = ?", (quiz_id, user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Quiz not found.")
    return {"status": "deleted"}
