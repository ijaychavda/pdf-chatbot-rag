import hashlib
import re
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer

from ..config import UPLOAD_DIR, settings
from ..db import db_cursor, log_activity, new_id, utc_now

_st_model = None
_st_load_failed = False


def get_sentence_transformer():
    """Lazy-loads sentence-transformers only if explicitly enabled."""
    global _st_model, _st_load_failed
    if _st_model is not None:
        return _st_model
    if _st_load_failed:
        return None
    try:
        from sentence_transformers import SentenceTransformer

        _st_model = SentenceTransformer(settings.ST_MODEL_NAME)
        return _st_model
    except Exception:
        _st_load_failed = True
        return None


def compute_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def is_valid_pdf_bytes(data: bytes) -> bool:
    return len(data) >= 8 and data[:1024].lstrip().startswith(b"%PDF-")


def _clean_text(text: str) -> str:
    text = text.replace("\x00", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _detect_section_heading(block_text: str, avg_size: float, block_size: float) -> str | None:
    line = block_text.strip().split("\n")[0].strip()
    if not line or len(line) > 100 or len(line) < 3:
        return None
    if block_size > avg_size * 1.15 and len(line.split()) <= 14:
        return line
    if re.match(r"^(?:\d+(?:\.\d+)*\.?\s+[A-Z]|Section\s+\d+|Chapter\s+\d+)", line) and len(line.split()) <= 12:
        return line
    return None


def extract_and_chunk_pdf(pdf_path: Path, doc_password: str | None = None) -> dict[str, Any]:
    """Extracts pages using PyMuPDF and creates structure-aware chunks with page & section metadata."""
    doc = pymupdf.open(str(pdf_path))
    try:
        if doc.needs_pass:
            if not doc_password or not doc.authenticate(doc_password):
                raise ValueError("PDF is password-protected. Please unlock it or upload an unencrypted copy.")

        page_count = len(doc)
        if page_count == 0:
            raise ValueError("PDF contains zero pages.")
        if page_count > settings.MAX_PAGES_PER_PDF:
            raise ValueError(f"PDF exceeds the {settings.MAX_PAGES_PER_PDF}-page limit ({page_count} pages).")

        pages_data: list[dict[str, Any]] = []
        scanned_pages = 0
        total_words = 0
        current_section = "Overview"

        for page_idx in range(page_count):
            page = doc[page_idx]
            page_num = page_idx + 1
            raw_dict = page.get_text("dict")
            sizes: list[float] = []
            for blk in raw_dict.get("blocks", []):
                if blk.get("type") != 0:
                    continue
                for line in blk.get("lines", []):
                    for span in line.get("spans", []):
                        txt = span.get("text", "").strip()
                        if txt:
                            sizes.append(float(span.get("size", 11.0)))
            avg_size = float(np.median(sizes)) if sizes else 11.0

            paragraphs: list[tuple[str, str]] = []
            for blk in raw_dict.get("blocks", []):
                if blk.get("type") != 0:
                    continue
                block_lines: list[str] = []
                max_span_size = 0.0
                for line in blk.get("lines", []):
                    span_texts = [sp.get("text", "") for sp in line.get("spans", [])]
                    for sp in line.get("spans", []):
                        if sp.get("text", "").strip():
                            max_span_size = max(max_span_size, float(sp.get("size", 11.0)))
                    line_txt = "".join(span_texts).strip()
                    if line_txt:
                        block_lines.append(line_txt)
                if not block_lines:
                    continue
                blk_text = _clean_text(" ".join(block_lines))
                if not blk_text:
                    continue
                heading = _detect_section_heading(blk_text, avg_size, max_span_size)
                if heading:
                    current_section = heading
                    paragraphs.append((current_section, blk_text))
                else:
                    paragraphs.append((current_section, blk_text))

            page_text = _clean_text("\n\n".join(p[1] for p in paragraphs))
            if len(page_text) < 30:
                scanned_pages += 1
            total_words += len(page_text.split())
            pages_data.append(
                {
                    "page_number": page_num,
                    "text": page_text,
                    "paragraphs": paragraphs,
                }
            )

        is_scanned = page_count > 0 and (scanned_pages / page_count) >= 0.6

        # Build overlapping structure-aware chunks (~260 words max, 45-word overlap)
        chunks: list[dict[str, Any]] = []
        chunk_idx = 0
        target_words = 260
        overlap_words = 45

        for pdata in pages_data:
            pnum = pdata["page_number"]
            paras = pdata["paragraphs"]
            if not paras:
                continue

            buf_words: list[str] = []
            buf_section = paras[0][0]

            def flush_buffer(section_label: str) -> None:
                nonlocal chunk_idx
                if not buf_words:
                    return
                content = " ".join(buf_words).strip()
                if len(content) < 25:
                    return
                chunks.append(
                    {
                        "chunk_index": chunk_idx,
                        "page_number": pnum,
                        "section_title": section_label[:100] if section_label else None,
                        "content": content,
                        "token_count": int(len(buf_words) * 1.3),
                    }
                )
                chunk_idx += 1

            for sec, para_txt in paras:
                p_words = para_txt.split()
                if not p_words:
                    continue
                if len(buf_words) + len(p_words) > target_words and buf_words:
                    flush_buffer(buf_section)
                    buf_words = buf_words[-overlap_words:] if overlap_words else []
                    buf_section = sec
                elif not buf_words:
                    buf_section = sec
                elif sec != buf_section and len(buf_words) >= 90:
                    flush_buffer(buf_section)
                    buf_words = []
                    buf_section = sec

                if len(p_words) > target_words:
                    # Slice overly long single paragraph cleanly
                    for start in range(0, len(p_words), target_words - overlap_words):
                        slice_w = p_words[start : start + target_words]
                        if not slice_w:
                            break
                        if buf_words:
                            flush_buffer(buf_section)
                            buf_words = []
                        buf_words = slice_w
                        buf_section = sec
                        flush_buffer(buf_section)
                        buf_words = []
                else:
                    buf_words.extend(p_words)

            flush_buffer(buf_section)

        preview_text = ""
        for pdata in pages_data:
            if pdata["text"]:
                preview_text = pdata["text"][:320].strip()
                break

        return {
            "page_count": page_count,
            "word_count": total_words,
            "is_scanned": is_scanned,
            "scanned_pages": scanned_pages,
            "chunks": chunks,
            "preview_text": preview_text,
        }
    finally:
        doc.close()


def embed_texts_if_enabled(texts: list[str], backend: str) -> tuple[list[bytes | None], str]:
    if not texts:
        return [], "tfidf-hybrid"
    if backend == "sentence-transformers":
        model = get_sentence_transformer()
        if model is not None:
            vecs = model.encode(texts, normalize_embeddings=True, show_progress_bar=False)
            return [np.asarray(v, dtype=np.float32).tobytes() for v in vecs], settings.ST_MODEL_NAME
    return [None] * len(texts), "tfidf-hybrid"


def ingest_document(document_id: str, user_id: str, backend_override: str | None = None) -> dict[str, Any]:
    """Synchronously ingests a stored PDF into document_chunks + chunks_fts."""
    with db_cursor(commit=True) as cur:
        cur.execute(
            "SELECT id, title, original_name, storage_key FROM documents WHERE id = ? AND user_id = ?",
            (document_id, user_id),
        )
        doc_row = cur.fetchone()
        if not doc_row:
            raise ValueError("Document not found.")
        cur.execute(
            "UPDATE documents SET status = 'parsing', progress_pct = 20, error_message = NULL, updated_at = ? WHERE id = ?",
            (utc_now(), document_id),
        )

    pdf_path = UPLOAD_DIR / doc_row["storage_key"]
    if not pdf_path.exists():
        with db_cursor(commit=True) as cur:
            cur.execute(
                "UPDATE documents SET status = 'failed', progress_pct = 0, error_message = ?, updated_at = ? WHERE id = ?",
                ("Stored PDF file is missing on disk.", utc_now(), document_id),
            )
        raise FileNotFoundError("Stored PDF file is missing.")

    try:
        parsed = extract_and_chunk_pdf(pdf_path)

        with db_cursor(commit=True) as cur:
            cur.execute(
                "UPDATE documents SET status = 'indexing', progress_pct = 65, updated_at = ? WHERE id = ?",
                (utc_now(), document_id),
            )

        backend = backend_override or settings.EMBEDDING_BACKEND
        chunk_texts = [
            f"{doc_row['title']} | {c['section_title'] or ''} | {c['content']}"
            for c in parsed["chunks"]
        ]
        embeddings, emb_backend = embed_texts_if_enabled(chunk_texts, backend)

        now = utc_now()
        with db_cursor(commit=True) as cur:
            cur.execute("DELETE FROM chunks_fts WHERE document_id = ? AND user_id = ?", (document_id, user_id))
            cur.execute("DELETE FROM document_chunks WHERE document_id = ? AND user_id = ?", (document_id, user_id))

            for c, emb_blob in zip(parsed["chunks"], embeddings):
                chunk_id = new_id()
                cur.execute(
                    """
                    INSERT INTO document_chunks
                        (id, document_id, user_id, chunk_index, page_number, section_title, content, token_count, embedding, emb_backend, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        chunk_id,
                        document_id,
                        user_id,
                        c["chunk_index"],
                        c["page_number"],
                        c["section_title"],
                        c["content"],
                        c["token_count"],
                        emb_blob,
                        emb_backend,
                        now,
                    ),
                )
                cur.execute(
                    "INSERT INTO chunks_fts (chunk_id, user_id, document_id, content) VALUES (?, ?, ?, ?)",
                    (chunk_id, user_id, document_id, c["content"]),
                )

            cur.execute(
                """
                UPDATE documents
                SET page_count = ?, chunk_count = ?, word_count = ?, is_scanned = ?,
                    preview_text = ?, status = 'ready', progress_pct = 100,
                    error_message = NULL, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (
                    parsed["page_count"],
                    len(parsed["chunks"]),
                    parsed["word_count"],
                    1 if parsed["is_scanned"] else 0,
                    parsed["preview_text"],
                    now,
                    document_id,
                    user_id,
                ),
            )

        status_note = (
            f"Indexed {len(parsed['chunks'])} chunks across {parsed['page_count']} pages."
            if not parsed["is_scanned"]
            else f"Detected scanned PDF ({parsed['scanned_pages']}/{parsed['page_count']} low-text pages). OCR recommended."
        )
        log_activity(
            user_id,
            "ingestion",
            f"Indexed {doc_row['original_name']}",
            status_note,
            status="warning" if parsed["is_scanned"] else "success",
        )
        return {
            "id": document_id,
            "status": "ready",
            "page_count": parsed["page_count"],
            "chunk_count": len(parsed["chunks"]),
            "is_scanned": parsed["is_scanned"],
        }
    except Exception as exc:
        with db_cursor(commit=True) as cur:
            cur.execute(
                "UPDATE documents SET status = 'failed', progress_pct = 0, error_message = ?, updated_at = ? WHERE id = ?",
                (str(exc)[:300], utc_now(), document_id),
            )
        log_activity(
            user_id,
            "ingestion",
            f"Failed to index {doc_row['original_name']}",
            str(exc)[:200],
            status="error",
        )
        raise


def generate_sample_pdf(output_path: Path, title: str, subtitle: str, pages: list[list[tuple[str, str]]]) -> bytes:
    """Creates a clean, realistic multi-page PDF via ReportLab for first-run demos."""
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "SampleTitle",
        parent=styles["Title"],
        fontSize=22,
        leading=28,
        spaceAfter=8,
        textColor="#1C1C1E",
    )
    subtitle_style = ParagraphStyle(
        "SampleSubtitle",
        parent=styles["Normal"],
        fontSize=11,
        leading=16,
        spaceAfter=18,
        textColor="#636366",
    )
    heading_style = ParagraphStyle(
        "SampleHeading",
        parent=styles["Heading2"],
        fontSize=14,
        leading=19,
        spaceBefore=12,
        spaceAfter=6,
        textColor="#007AFF",
    )
    body_style = ParagraphStyle(
        "SampleBody",
        parent=styles["Normal"],
        fontSize=10.5,
        leading=16,
        spaceAfter=10,
        textColor="#1C1C1E",
    )

    story: list[Any] = []
    story.append(Paragraph(title, title_style))
    story.append(Paragraph(subtitle, subtitle_style))

    for page_idx, sections in enumerate(pages):
        if page_idx > 0:
            story.append(PageBreak())
        for heading, body in sections:
            story.append(Paragraph(heading, heading_style))
            for para in body.split("\n\n"):
                story.append(Paragraph(para.strip(), body_style))
        story.append(Spacer(1, 0.25 * inch))

    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=letter,
        leftMargin=0.85 * inch,
        rightMargin=0.85 * inch,
        topMargin=0.8 * inch,
        bottomMargin=0.8 * inch,
        title=title,
    )
    doc.build(story)
    return output_path.read_bytes()
