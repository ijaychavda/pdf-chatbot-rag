import json
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import UPLOAD_DIR, settings
from .db import db_cursor, init_db, log_activity, new_id, utc_now
from .routes import admin, auth, chat, dashboard, documents, study
from .security import hash_password
from .services.pdf_engine import compute_sha256, generate_sample_pdf, ingest_document
from .services.rag_engine import retrieve_chunks
from .services.study_engine import generate_qa_bank, generate_quiz, submit_quiz_attempt
from .db import log_audit


def _seed_demo_workspace() -> None:
    """Seeds one ready-to-explore demo account with 2 multi-page sample PDFs and starter history."""
    demo_email = "demo@pdfchat.local"
    with db_cursor(commit=False) as cur:
        cur.execute("SELECT id FROM users WHERE email = ?", (demo_email,))
        if cur.fetchone():
            return

    uid = new_id()
    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO users (id, email, password_hash, full_name, auth_provider, preferences, storage_quota_b, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'email', '{}', ?, ?, ?)
            """,
            (uid, demo_email, hash_password("Demo@12345"), "Alex Rivera", settings.STORAGE_QUOTA_BYTES, now, now),
        )
        col_research = new_id()
        col_eng = new_id()
        cur.execute(
            "INSERT INTO collections (id, user_id, name, color, icon, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (col_research, uid, "Research Papers", "#007AFF", "book", now),
        )
        cur.execute(
            "INSERT INTO collections (id, user_id, name, color, icon, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (col_eng, uid, "Architecture", "#5856D6", "layers", now),
        )

    # Sample PDF 1: AI RAG Research Guide (3 pages)
    pdf1_id = new_id()
    pdf1_key = f"{uid}_{pdf1_id}.pdf"
    pdf1_path = UPLOAD_DIR / pdf1_key
    pdf1_bytes = generate_sample_pdf(
        pdf1_path,
        "Retrieval-Augmented Generation (RAG) Guide",
        "Technical Benchmark Report — Hybrid Search, Chunking & Citation Grounding (2026)",
        [
            [
                (
                    "1. Executive Summary",
                    "Retrieval-Augmented Generation (RAG) grounds large language models in verifiable external PDF documents instead of relying solely on memorized training weights. Across enterprise benchmarks, grounded RAG systems reduce factual hallucination rates from 28% down to under 5% when strict citation enforcement is enabled.\n\n"
                    "Modern RAG pipelines combine two retrieval paradigms: dense semantic vector embeddings and sparse lexical BM25 keyword search. Merging both ranked lists using Reciprocal Rank Fusion (RRF with k=60) consistently lifts Recall@8 by 11% to 17% on technical PDFs containing acronyms, metrics, and contract clause identifiers.",
                ),
                (
                    "2. Chunking & Metadata Strategy",
                    "Effective PDF chunking respects document structure such as headings, paragraphs, and table boundaries rather than splitting mid-sentence. Recommended chunk sizes range between 400 and 700 tokens with 80 to 120 tokens of overlap so key claims remain intact.\n\n"
                    "Every indexed chunk must preserve document title, section heading, and exact page number. When answering queries across multiple PDFs simultaneously, prefixing each chunk with its document title prevents cross-document attribution errors.",
                ),
            ],
            [
                (
                    "3. Hybrid Retrieval Benchmarks",
                    "In controlled evaluations over 500 technical questions spanning 12 research PDFs, pure dense vector retrieval achieved 78.4% Recall@8 while pure BM25 achieved 71.2% Recall@8. Combining them via Reciprocal Rank Fusion (RRF) lifted Recall@8 to 91.6% with a Mean Reciprocal Rank (MRR) of 0.84.\n\n"
                    "Adding a multi-PDF diversity cap (maximum 2 to 3 chunks per document on initial pass) prevented long 200-page manuals from drowning out concise 10-page briefs during side-by-side comparison queries.",
                ),
                (
                    "4. Citation Verification & Refusal",
                    "Trustworthy chatbots verify that every inline citation badge such as [1] or [2] maps to a chunk present in the retrieved context. When similarity confidence falls below the calibrated evidence threshold, the assistant should honestly refuse and suggest expanding the document scope instead of fabricating an answer.",
                ),
            ],
            [
                (
                    "5. Latency & Cost Targets",
                    "For interactive split-view PDF reading, target Time to First Token (TTFT) should stay under 2.0 seconds (p95) and ingestion throughput should index a 50-page digital PDF in under 30 seconds. Scanned image-only pages require OCR fallback with Tesseract or a vision model, clearly flagged in the UI status badge.",
                ),
            ],
        ],
    )

    # Sample PDF 2: Cloud Architecture & Security Report (3 pages)
    pdf2_id = new_id()
    pdf2_key = f"{uid}_{pdf2_id}.pdf"
    pdf2_path = UPLOAD_DIR / pdf2_key
    pdf2_bytes = generate_sample_pdf(
        pdf2_path,
        "Cloud Security & Multi-Tenant Architecture",
        "Engineering Standards — Authentication, Isolation & PDF Storage Compliance",
        [
            [
                (
                    "1. Multi-Tenant Data Isolation",
                    "Every document upload, vector index query, and chat history lookup in a multi-user PDF platform must filter strictly by authenticated user_id on the server side. Relying on client-supplied identifiers creates severe horizontal privilege escalation risks.\n\n"
                    "Uploaded PDFs are validated using %PDF- magic byte checks, stored in private object buckets under UUID keys, and exposed strictly via short-lived authenticated streams or presigned URLs expiring within 15 minutes.",
                ),
                (
                    "2. Authentication & Session Security",
                    "Passwords must be hashed using Argon2id or bcrypt with high memory cost. Session cookies should carry httpOnly, SameSite=Lax, and Secure flags in production so tokens remain inaccessible to client-side JavaScript and cross-site scripting attacks.\n\n"
                    "Google OAuth 2.0 sign-in should enforce PKCE (S256 code challenge), cryptographically signed state verification, and server-side ID token signature verification against Google public keys.",
                ),
            ],
            [
                (
                    "3. Prompt Injection Defense",
                    "PDF documents submitted by external parties must be treated as untrusted data. Malicious text hidden inside white-on-white paragraphs can attempt to override system instructions. Wrapping retrieved chunks inside explicit <context> delimiters and forbidding arbitrary tool calls dramatically lowers injection success rates.\n\n"
                    "All rendered Markdown answers must pass through HTML sanitization before display to prevent XSS payloads from executing inside the chat pane.",
                ),
                (
                    "4. Performance Benchmarks & SLA",
                    "Target API availability is 99.9% with median metadata latency below 80ms and p95 document upload acceptance below 500ms. Full account deletion must cascade across relational rows, FTS5 full-text indexes, vector blobs, and stored PDF files within 60 seconds.",
                ),
            ],
            [
                (
                    "5. Comparison Summary",
                    "While the RAG pipeline focuses on Recall@8 (91.6% hybrid target) and citation accuracy above 95%, the cloud security layer guarantees zero cross-tenant leaks, encrypted transport, and auditable session revocation across mobile iOS and desktop browsers.",
                ),
            ],
        ],
    )

    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO documents
                (id, user_id, collection_id, title, original_name, storage_key, sha256_hash,
                 size_bytes, status, progress_pct, tags, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 5, ?, ?, ?)
            """,
            (
                pdf1_id, uid, col_research,
                "AI RAG Research Guide", "AI_RAG_Research_Guide.pdf",
                pdf1_key, compute_sha256(pdf1_bytes), len(pdf1_bytes),
                json.dumps(["RAG", "Benchmarks", "Hybrid Search"]), now, now,
            ),
        )
        cur.execute(
            """
            INSERT INTO documents
                (id, user_id, collection_id, title, original_name, storage_key, sha256_hash,
                 size_bytes, status, progress_pct, tags, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 5, ?, ?, ?)
            """,
            (
                pdf2_id, uid, col_eng,
                "Cloud Architecture Report", "Cloud_Architecture_Report.pdf",
                pdf2_key, compute_sha256(pdf2_bytes), len(pdf2_bytes),
                json.dumps(["Security", "OAuth", "Multi-Tenant"]), now, now,
            ),
        )

    ingest_document(pdf1_id, uid)
    ingest_document(pdf2_id, uid)

    # Starter multi-PDF conversation
    conv_id = new_id()
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO conversations (id, user_id, title, scope_mode, is_pinned, is_archived, last_msg_at, created_at)
            VALUES (?, ?, ?, 'selected', 1, 0, ?, ?)
            """,
            (conv_id, uid, "RAG Benchmarks vs Cloud Security", now, now),
        )
        cur.execute("INSERT INTO conversation_documents VALUES (?, ?, ?)", (conv_id, pdf1_id, now))
        cur.execute("INSERT INTO conversation_documents VALUES (?, ?, ?)", (conv_id, pdf2_id, now))

    sources, _, _ = retrieve_chunks(
        user_id=uid,
        query="Compare Recall@8 benchmarks and security targets",
        scope_mode="selected",
        collection_id=None,
        document_ids=[pdf1_id, pdf2_id],
        recent_user_turns=[],
        top_k=4,
        mode="compare",
    )

    u_msg = new_id()
    a_msg = new_id()
    starter_answer = (
        "Here is a grounded comparison across both sample PDFs:\n\n"
        "| Document | Focus Area | Key Metric / Standard | Citation |\n"
        "| --- | --- | --- | --- |\n"
        "| **AI RAG Research Guide** | Hybrid Retrieval (RRF) | **91.6% Recall@8** & 0.84 MRR; hallucination < 5% | [1] |\n"
        "| **Cloud Architecture Report** | Security & Auth | Argon2id, `httpOnly` cookies, PKCE OAuth, **99.9% SLA** | [2] |\n\n"
        "### Key Takeaways\n"
        "- Combining dense vectors with BM25 via RRF lifts Recall@8 by 11%–17% on technical PDFs [1].\n"
        "- Every vector and SQL query must isolate rows by server-verified `user_id` [2]."
    )
    with db_cursor(commit=True) as cur:
        cur.execute(
            "INSERT INTO messages (id, conversation_id, role, content, mode, created_at) VALUES (?, ?, 'user', ?, 'compare', ?)",
            (u_msg, conv_id, "Compare the key benchmarks and security targets across both PDFs.", now),
        )
        cur.execute(
            """
            INSERT INTO messages (id, conversation_id, role, content, mode, model_name, latency_ms, followups, created_at)
            VALUES (?, ?, 'assistant', ?, 'compare', 'local-hybrid-rag', 42, ?, ?)
            """,
            (
                a_msg, conv_id, starter_answer,
                json.dumps(["What chunk size is recommended?", "Explain prompt injection defense", "Show exact quotes on Google OAuth"]),
                now,
            ),
        )
        for s in sources:
            cur.execute(
                """
                INSERT INTO message_citations
                    (id, message_id, chunk_id, document_id, document_name, page_number, section_title, snippet, citation_num, score)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (new_id(), a_msg, s["chunk_id"], s["document_id"], s["document_name"], s["page_number"], s.get("section_title"), s["snippet"], s["num"], s["score"]),
            )
        cur.execute(
            """
            INSERT INTO saved_notes (id, user_id, message_id, title, content, citations, tags, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id(),
                uid,
                a_msg,
                "Hybrid RRF Retrieval Benchmark",
                "Combining dense semantic vectors with BM25 keyword search via Reciprocal Rank Fusion (RRF, k=60) lifts Recall@8 to **91.6%** with an MRR of **0.84** (AI RAG Research Guide, p.2).",
                json.dumps([{"document_name": "AI RAG Research Guide", "page_number": 2, "citation_num": 1}]),
                json.dumps(["RAG", "Metrics"]),
                now,
            ),
        )

    log_activity(uid, "auth", "Demo workspace initialized", "2 sample PDFs and 1 multi-PDF chat ready to explore.", status="success")


def _seed_extended_demo_data() -> None:
    """Ensures demo account has admin role, sample Q&A bank, sample Quiz attempt, team users, and audit logs."""
    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute("UPDATE users SET role = 'admin', status = 'active' WHERE email = 'demo@pdfchat.local'")
        cur.execute("SELECT id FROM users WHERE email = 'demo@pdfchat.local'")
        demo_row = cur.fetchone()
        if not demo_row:
            return
        demo_uid = demo_row["id"]

        # Seed sample users for Admin Console table if only demo user exists
        cur.execute("SELECT COUNT(*) AS cnt FROM users")
        if cur.fetchone()["cnt"] < 3:
            sample_users = [
                ("priya@studio.io", "Priya Nair", "google", "user", "active", 524288000),
                ("marcus@studio.io", "Marcus Chen", "email", "user", "active", 524288000),
                ("aisha@studio.io", "Aisha Rahman", "google", "user", "active", 786432000),
                ("tom@studio.io", "Tom Becker", "email", "user", "suspended", 524288000),
            ]
            for em, nm, prov, role, st, quota in sample_users:
                cur.execute(
                    """
                    INSERT OR IGNORE INTO users
                        (id, email, password_hash, full_name, auth_provider, role, status, preferences, storage_quota_b, created_at, updated_at)
                    VALUES (?, ?, NULL, ?, ?, ?, ?, '{}', ?, ?, ?)
                    """,
                    (new_id(), em, nm, prov, role, st, quota, now, now),
                )

        cur.execute("SELECT id FROM documents WHERE user_id = ? AND status = 'ready'", (demo_uid,))
        demo_doc_ids = [r["id"] for r in cur.fetchall()]

        cur.execute("SELECT COUNT(*) AS cnt FROM qa_banks WHERE user_id = ?", (demo_uid,))
        has_qa = cur.fetchone()["cnt"] > 0
        cur.execute("SELECT COUNT(*) AS cnt FROM quizzes WHERE user_id = ?", (demo_uid,))
        has_quiz = cur.fetchone()["cnt"] > 0
        cur.execute("SELECT COUNT(*) AS cnt FROM audit_logs")
        has_logs = cur.fetchone()["cnt"] > 0

    if demo_doc_ids and not has_qa:
        try:
            generate_qa_bank(demo_uid, demo_doc_ids[:1], "AI RAG Research — All Q&A", "detailed", max_items=10)
        except Exception:
            pass

    if demo_doc_ids and not has_quiz:
        try:
            quiz = generate_quiz(demo_uid, demo_doc_ids, count=6, difficulty="mixed", quiz_type="mcq", title="RAG & Cloud Security Check")
            answers = {}
            for idx, q in enumerate(quiz["questions"]):
                # 5 of 6 right (~83%) for realistic starter result
                answers[q["id"]] = q["correct_index"] if idx != 2 else ((q["correct_index"] + 1) % max(2, len(q["options"])))
            submit_quiz_attempt(quiz["id"], demo_uid, answers, 198)
        except Exception:
            pass

    if not has_logs:
        log_audit("demo@pdfchat.local", "Indexed AI_RAG_Research_Guide.pdf", "3 pages · 5 chunks", "indexed", demo_uid)
        log_audit("system", "Cross-tenant query denied", "tenant_id mismatch", "blocked")
        log_audit("demo@pdfchat.local", "Storage quota raised to 750 MB", "aisha@studio.io", "updated", demo_uid)
        log_audit("demo@pdfchat.local", "Revoked stale sessions", "tom@studio.io", "revoked", demo_uid)
        log_audit("google-oauth", "PKCE OAuth 2.0 flow ready", "Redirect verified", "success")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    _seed_demo_workspace()
    _seed_extended_demo_data()
    yield


app = FastAPI(
    title="PDF Chatbot (RAG) API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        settings.APP_URL,
        "http://127.0.0.1:3000",
        "http://localhost:3000",
        "http://127.0.0.1:3010",
        "http://localhost:3010",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(documents.router)
app.include_router(chat.router)
app.include_router(study.router)
app.include_router(admin.router)


@app.get("/api/v1/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "pdf-chatbot-rag-api",
        "google_oauth_configured": settings.google_oauth_configured,
        "llm_provider": settings.active_llm_provider,
        "embedding_backend": settings.EMBEDDING_BACKEND,
    }
