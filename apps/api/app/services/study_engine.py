import json
import random
import re
from collections import defaultdict
from typing import Any

from ..db import db_cursor, log_activity, new_id, utc_now


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _split_sentences(text: str) -> list[str]:
    clean = _clean(text)
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'])", clean)
    return [p.strip() for p in parts if 32 <= len(p.strip()) <= 360]


def _short_quote(sentence: str, limit: int = 160) -> str:
    if len(sentence) <= limit:
        return sentence
    return sentence[: limit - 3].rsplit(" ", 1)[0] + "..."


def _derive_question_from_sentence(sentence: str, section: str | None, doc_name: str, style: str) -> str | None:
    s = _clean(sentence)
    if s.endswith("?") and len(s.split()) >= 4:
        return s

    # Pattern 1: Definitions ("X is ...", "X refers to ...", "X means ...")
    m_def = re.match(
        r"^([A-Z][A-Za-z0-9\-() /]{2,48}?)\s+(?:is|are|refers to|means|grounds|combines|verifies)\s+",
        s,
    )
    if m_def:
        subject = m_def.group(1).strip()
        if not subject.lower().startswith(("it", "this", "these", "there", "while", "when", "across", "in ")):
            verb = "are" if " are " in s[: len(subject) + 6] else "is"
            if style == "flashcards":
                return f"Define: {subject}"
            return f"What {verb} {subject} according to {doc_name}?"

    # Pattern 2: Numeric / percentage / SLA / benchmark claims
    m_num = re.search(r"\b(\d+(?:\.\d+)?%|\d+\s?(?:ms|MB|GB|seconds?|pages?|tokens?|minutes?))\b", s)
    if m_num:
        sec_clean = (section or "this section").strip()
        sec_clean = re.sub(r"^\d+(?:\.\d+)*\.?\s*", "", sec_clean)
        if style == "flashcards":
            return f"Key metric in {sec_clean}?"
        return f"What key metric or benchmark is reported for {sec_clean}?"

    # Pattern 3: Recommendations / requirements ("must", "should", "recommended")
    if re.search(r"\b(must|should|recommended|requires?|enforces?)\b", s, re.I):
        sec_clean = (section or "this guideline").strip()
        sec_clean = re.sub(r"^\d+(?:\.\d+)*\.?\s*", "", sec_clean)
        return f"What requirement or recommendation is specified for {sec_clean}?"

    # Pattern 4: Clean fallback using section heading
    if section and len(section.strip()) >= 4:
        sec_clean = re.sub(r"^\d+(?:\.\d+)*\.?\s*", "", section.strip())
        if style == "short":
            return f"Summarize the core idea of '{sec_clean}'."
        if style == "flashcards":
            return f"Core takeaway: {sec_clean}"
        return f"What does {doc_name} explain about {sec_clean}?"

    return None


def _load_chunks(user_id: str, document_ids: list[str], page_start: int | None = None, page_end: int | None = None) -> list[dict[str, Any]]:
    sql = """
        SELECT c.id, c.document_id, c.chunk_index, c.page_number, c.section_title, c.content,
               d.title AS document_name, d.page_count
        FROM document_chunks c
        JOIN documents d ON d.id = c.document_id
        WHERE c.user_id = ? AND d.status = 'ready'
    """
    params: list[Any] = [user_id]
    if document_ids:
        placeholders = ",".join("?" for _ in document_ids)
        sql += f" AND c.document_id IN ({placeholders})"
        params.extend(document_ids)
    if page_start is not None:
        sql += " AND c.page_number >= ?"
        params.append(page_start)
    if page_end is not None:
        sql += " AND c.page_number <= ?"
        params.append(page_end)
    sql += " ORDER BY d.created_at ASC, c.page_number ASC, c.chunk_index ASC"
    with db_cursor(commit=False) as cur:
        cur.execute(sql, params)
        return [dict(r) for r in cur.fetchall()]


def generate_qa_bank(
    user_id: str,
    document_ids: list[str],
    title: str | None = None,
    style: str = "detailed",
    page_start: int | None = None,
    page_end: int | None = None,
    max_items: int = 40,
) -> dict[str, Any]:
    chunks = _load_chunks(user_id, document_ids, page_start, page_end)
    if not chunks:
        raise ValueError("No ready indexed PDFs found for the selected scope.")

    doc_names = list(dict.fromkeys(c["document_name"] for c in chunks))
    unique_doc_ids = list(dict.fromkeys(c["document_id"] for c in chunks))
    total_pages = sum(
        {c["document_id"]: c["page_count"] for c in chunks}.values()
    )

    items: list[dict[str, Any]] = []
    seen_q: set[str] = set()
    seen_a: set[str] = set()

    for ch in chunks:
        sents = _split_sentences(ch["content"])
        if not sents:
            continue
        for sent in sents:
            if len(items) >= max_items:
                break
            q = _derive_question_from_sentence(sent, ch.get("section_title"), ch["document_name"], style)
            if not q:
                continue
            if style == "existing" and not sent.endswith("?"):
                continue

            q_norm = re.sub(r"\W+", "", q.lower())[:70]
            a_norm = re.sub(r"\W+", "", sent.lower())[:70]
            if q_norm in seen_q or a_norm in seen_a:
                continue
            seen_q.add(q_norm)
            seen_a.add(a_norm)

            ans = sent
            if style == "short" and len(ans) > 175:
                ans = ans[:172].rsplit(" ", 1)[0] + "..."
            elif style == "flashcards" and len(ans) > 130:
                ans = ans[:127].rsplit(" ", 1)[0] + "..."
            elif style == "detailed" and len(sents) > 1:
                idx = sents.index(sent)
                if idx + 1 < len(sents) and len(ans) < 160:
                    ans = f"{sent} {sents[idx + 1]}"

            items.append(
                {
                    "document_id": ch["document_id"],
                    "document_name": ch["document_name"],
                    "page_number": ch["page_number"],
                    "section_title": ch.get("section_title") or f"Page {ch['page_number']}",
                    "question": q,
                    "answer": ans,
                    "quote": _short_quote(sent),
                }
            )
        if len(items) >= max_items:
            break

    # Fallback: if style == "existing" found nothing, extract top concept Q&As cleanly
    if not items and style == "existing":
        return generate_qa_bank(user_id, document_ids, title, "detailed", page_start, page_end, max_items)

    bank_id = new_id()
    now = utc_now()
    scope_label = doc_names[0] if len(doc_names) == 1 else f"{len(doc_names)} PDFs"
    bank_title = title.strip() if title and title.strip() else f"All Q&A — {scope_label}"

    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO qa_banks (id, user_id, title, document_ids, scope_label, style, total_pages, total_items, is_pinned, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (bank_id, user_id, bank_title, json.dumps(unique_doc_ids), scope_label, style, total_pages, len(items), now),
        )
        for idx, it in enumerate(items, start=1):
            cur.execute(
                """
                INSERT INTO qa_items
                    (id, bank_id, document_id, document_name, page_number, section_title, question, answer, quote, bookmarked, item_order)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (
                    new_id(), bank_id, it["document_id"], it["document_name"],
                    it["page_number"], it["section_title"], it["question"],
                    it["answer"], it["quote"], idx,
                ),
            )

    log_activity(user_id, "qa", f"Generated {len(items)} Q&As", f"Source: {scope_label} ({total_pages} pages)", status="success")
    return get_qa_bank(bank_id, user_id)


def get_qa_bank(bank_id: str, user_id: str) -> dict[str, Any]:
    with db_cursor(commit=False) as cur:
        cur.execute("SELECT * FROM qa_banks WHERE id = ? AND user_id = ?", (bank_id, user_id))
        row = cur.fetchone()
        if not row:
            raise ValueError("Q&A bank not found.")
        cur.execute("SELECT * FROM qa_items WHERE bank_id = ? ORDER BY item_order ASC", (bank_id,))
        items = [{**dict(r), "bookmarked": bool(r["bookmarked"])} for r in cur.fetchall()]
    bank = dict(row)
    bank["is_pinned"] = bool(bank["is_pinned"])
    bank["document_ids"] = json.loads(bank["document_ids"] or "[]")
    bank["items"] = items
    return bank


def _truncate_opt(text: str, limit: int = 110) -> str:
    clean = _clean(text)
    if len(clean) <= limit:
        return clean
    return clean[: limit - 3].rsplit(" ", 1)[0] + "..."


def _make_false_statement(sentence: str) -> str | None:
    # Subtle factual perturbation for True/False quiz questions
    m_pct = re.search(r"(\d+(?:\.\d+)?)(%)", sentence)
    if m_pct:
        val = float(m_pct.group(1))
        fake = max(1.0, val - 18.5 if val > 25 else val + 24.0)
        fake_str = f"{fake:.1f}%" if "." in m_pct.group(1) else f"{int(round(fake))}%"
        return sentence[: m_pct.start()] + fake_str + sentence[m_pct.end() :]
    m_num = re.search(r"\b(\d{2,4})\b", sentence)
    if m_num:
        val = int(m_num.group(1))
        fake = val * 2 if val < 250 else max(10, val // 3)
        return sentence[: m_num.start()] + str(fake) + sentence[m_num.end() :]
    swaps = [
        ("reduce", "increase"), ("prevents", "causes"), ("must", "must never"),
        ("strict", "disabled"), ("encrypted", "unencrypted"), ("above", "below"),
        ("under", "above"), ("private", "public"),
    ]
    for a, b in swaps:
        if re.search(rf"\b{a}\b", sentence, re.I):
            return re.sub(rf"\b{a}\b", b, sentence, count=1, flags=re.I)
    return None


def generate_quiz(
    user_id: str,
    document_ids: list[str],
    bank_id: str | None = None,
    count: int = 10,
    difficulty: str = "mixed",
    quiz_type: str = "mcq",
    time_limit_sec: int = 600,
    title: str | None = None,
) -> dict[str, Any]:
    rng = random.Random(42 + int(len(document_ids) * 7) + count)
    candidates: list[dict[str, Any]] = []

    if bank_id:
        bank = get_qa_bank(bank_id, user_id)
        source_label = bank["title"]
        doc_ids_saved = bank["document_ids"]
        for it in bank["items"]:
            candidates.append(
                {
                    "document_id": it["document_id"],
                    "document_name": it["document_name"],
                    "page_number": it["page_number"],
                    "section_title": it["section_title"],
                    "prompt": it["question"],
                    "answer": it["answer"],
                }
            )
    else:
        chunks = _load_chunks(user_id, document_ids)
        if not chunks:
            raise ValueError("No ready indexed PDFs found to generate a quiz.")
        doc_names = list(dict.fromkeys(c["document_name"] for c in chunks))
        doc_ids_saved = list(dict.fromkeys(c["document_id"] for c in chunks))
        source_label = doc_names[0] if len(doc_names) == 1 else f"{len(doc_names)} PDFs"
        for ch in chunks:
            for sent in _split_sentences(ch["content"]):
                q = _derive_question_from_sentence(sent, ch.get("section_title"), ch["document_name"], "short")
                if q:
                    candidates.append(
                        {
                            "document_id": ch["document_id"],
                            "document_name": ch["document_name"],
                            "page_number": ch["page_number"],
                            "section_title": ch.get("section_title") or f"Page {ch['page_number']}",
                            "prompt": q,
                            "answer": sent,
                        }
                    )

    if not candidates:
        raise ValueError("Not enough text inside selected PDFs to build a quiz.")

    # Deduplicate by answer text
    unique_cands: list[dict[str, Any]] = []
    seen = set()
    for c in candidates:
        key = re.sub(r"\W+", "", c["answer"].lower())[:60]
        if key not in seen:
            seen.add(key)
            unique_cands.append(c)

    all_answer_pool = [_truncate_opt(c["answer"], 105) for c in unique_cands]
    if difficulty == "hard":
        unique_cands.sort(key=lambda x: (bool(re.search(r"\d", x["answer"])), len(x["answer"])), reverse=True)
    elif difficulty == "easy":
        unique_cands.sort(key=lambda x: len(x["answer"]))
    else:
        rng.shuffle(unique_cands)

    selected = unique_cands[: max(1, min(count, len(unique_cands)))]
    questions: list[dict[str, Any]] = []

    for idx, c in enumerate(selected, start=1):
        effective_type = quiz_type
        if quiz_type == "mixed":
            effective_type = "tf" if idx % 3 == 0 else "mcq"

        if effective_type == "tf":
            make_false = (idx % 2 == 0)
            mutated = _make_false_statement(c["answer"]) if make_false else None
            if mutated:
                stmt = _truncate_opt(mutated, 180)
                correct_idx = 1  # False
                correct_ans = "False"
                explanation = f"False — {c['document_name']} (p.{c['page_number']}) states: \"{_short_quote(c['answer'], 140)}\""
            else:
                stmt = _truncate_opt(c["answer"], 180)
                correct_idx = 0  # True
                correct_ans = "True"
                explanation = f"True — Confirmed directly in {c['document_name']}, Page {c['page_number']}."
            questions.append(
                {
                    "question_num": idx,
                    "document_id": c["document_id"],
                    "document_name": c["document_name"],
                    "page_number": c["page_number"],
                    "question_type": "tf",
                    "prompt": f"True or False: {stmt}",
                    "options": ["True", "False"],
                    "correct_index": correct_idx,
                    "correct_answer": correct_ans,
                    "explanation": explanation,
                    "topic": c.get("section_title") or f"Page {c['page_number']}",
                }
            )
        else:
            correct_opt = _truncate_opt(c["answer"], 105)
            distractors = [a for a in all_answer_pool if a != correct_opt]
            rng.shuffle(distractors)
            picks = distractors[:3]
            fallbacks = [
                "None of the uploaded PDFs mention this metric.",
                "The document recommends disabling this behavior completely.",
                "This standard applies only to offline paper archives.",
            ]
            for fb in fallbacks:
                if len(picks) >= 3:
                    break
                if fb not in picks and fb != correct_opt:
                    picks.append(fb)
            opts = [correct_opt, *picks[:3]]
            rng.shuffle(opts)
            correct_idx = opts.index(correct_opt)
            questions.append(
                {
                    "question_num": idx,
                    "document_id": c["document_id"],
                    "document_name": c["document_name"],
                    "page_number": c["page_number"],
                    "question_type": "mcq",
                    "prompt": c["prompt"],
                    "options": opts,
                    "correct_index": correct_idx,
                    "correct_answer": correct_opt,
                    "explanation": f"Grounded in {c['document_name']} (Page {c['page_number']}): {_short_quote(c['answer'], 150)}",
                    "topic": c.get("section_title") or f"Page {c['page_number']}",
                }
            )

    quiz_id = new_id()
    now = utc_now()
    quiz_title = title.strip() if title and title.strip() else f"Quiz — {source_label} ({len(questions)} Qs)"
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO quizzes (id, user_id, title, source_label, document_ids, difficulty, quiz_type, question_count, time_limit_sec, is_pinned, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (quiz_id, user_id, quiz_title, source_label, json.dumps(doc_ids_saved), difficulty, quiz_type, len(questions), time_limit_sec, now),
        )
        for q in questions:
            cur.execute(
                """
                INSERT INTO quiz_questions
                    (id, quiz_id, question_num, document_id, document_name, page_number,
                     question_type, prompt, options, correct_index, correct_answer, explanation, topic)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_id(), quiz_id, q["question_num"], q["document_id"], q["document_name"],
                    q["page_number"], q["question_type"], q["prompt"], json.dumps(q["options"]),
                    q["correct_index"], q["correct_answer"], q["explanation"], q["topic"],
                ),
            )

    log_activity(user_id, "quiz", f"Created Quiz: {quiz_title}", f"{len(questions)} {quiz_type.upper()} questions ready.", status="info")
    return get_quiz(quiz_id, user_id)


def get_quiz(quiz_id: str, user_id: str) -> dict[str, Any]:
    with db_cursor(commit=False) as cur:
        cur.execute("SELECT * FROM quizzes WHERE id = ? AND user_id = ?", (quiz_id, user_id))
        row = cur.fetchone()
        if not row:
            raise ValueError("Quiz not found.")
        cur.execute("SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY question_num ASC", (quiz_id,))
        qs = []
        for q in cur.fetchall():
            qd = dict(q)
            qd["options"] = json.loads(qd["options"] or "[]")
            qs.append(qd)
    quiz = dict(row)
    quiz["is_pinned"] = bool(quiz["is_pinned"])
    quiz["document_ids"] = json.loads(quiz["document_ids"] or "[]")
    quiz["questions"] = qs
    return quiz


def submit_quiz_attempt(
    quiz_id: str,
    user_id: str,
    answers: dict[str, int],
    time_taken_sec: int,
) -> dict[str, Any]:
    quiz = get_quiz(quiz_id, user_id)
    total = len(quiz["questions"])
    correct = 0
    page_buckets: dict[int, list[int]] = defaultdict(lambda: [0, 0])  # [correct, total]
    review: list[dict[str, Any]] = []

    for q in quiz["questions"]:
        chosen = answers.get(q["id"])
        is_right = chosen is not None and int(chosen) == int(q["correct_index"])
        if is_right:
            correct += 1
        p = int(q["page_number"])
        page_buckets[p][1] += 1
        if is_right:
            page_buckets[p][0] += 1
        review.append(
            {
                **q,
                "selected_index": chosen,
                "is_correct": is_right,
            }
        )

    score_pct = int(round((correct / max(1, total)) * 100))
    passed = 1 if score_pct >= 70 else 0
    breakdown = [
        {
            "label": f"Page {pg}",
            "page_number": pg,
            "correct": vals[0],
            "total": vals[1],
            "accuracy_pct": int(round((vals[0] / max(1, vals[1])) * 100)),
        }
        for pg, vals in sorted(page_buckets.items())
    ]

    attempt_id = new_id()
    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO quiz_attempts
                (id, quiz_id, user_id, answers_json, score_pct, correct_count, total_count, passed, time_taken_sec, page_breakdown_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                attempt_id, quiz_id, user_id, json.dumps(answers), score_pct,
                correct, total, passed, max(1, time_taken_sec), json.dumps(breakdown), now,
            ),
        )

    log_activity(
        user_id,
        "quiz",
        f"Quiz Completed: {score_pct}%",
        f"{quiz['title']} ({correct}/{total} correct)",
        status="success" if passed else "warning",
    )
    return {
        "attempt": {
            "id": attempt_id,
            "quiz_id": quiz_id,
            "quiz_title": quiz["title"],
            "score_pct": score_pct,
            "correct_count": correct,
            "total_count": total,
            "passed": bool(passed),
            "time_taken_sec": max(1, time_taken_sec),
            "page_breakdown": breakdown,
            "review": review,
            "created_at": now,
        }
    }
