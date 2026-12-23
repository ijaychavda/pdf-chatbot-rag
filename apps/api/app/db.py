import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from .config import DB_PATH

_local = threading.local()


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def get_connection() -> sqlite3.Connection:
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=10000;")
        _local.conn = conn
    return conn


@contextmanager
def db_cursor(commit: bool = True) -> Iterator[sqlite3.Cursor]:
    conn = get_connection()
    cur = conn.cursor()
    try:
        yield cur
        if commit:
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()


def _ensure_column(cur: sqlite3.Cursor, table: str, column: str, definition: str) -> None:
    cur.execute(f"PRAGMA table_info({table})")
    cols = {row["name"] for row in cur.fetchall()}
    if column not in cols:
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def init_db() -> None:
    with db_cursor(commit=True) as cur:
        cur.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id              TEXT PRIMARY KEY,
                email           TEXT UNIQUE NOT NULL,
                password_hash   TEXT,
                full_name       TEXT NOT NULL,
                avatar_url      TEXT,
                auth_provider   TEXT NOT NULL DEFAULT 'email',
                google_sub      TEXT UNIQUE,
                role            TEXT NOT NULL DEFAULT 'user',
                status          TEXT NOT NULL DEFAULT 'active',
                preferences     TEXT NOT NULL DEFAULT '{}',
                storage_quota_b INTEGER NOT NULL DEFAULT 524288000,
                created_at      TEXT NOT NULL,
                updated_at      TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                id                 TEXT PRIMARY KEY,
                user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash         TEXT UNIQUE NOT NULL,
                device_label       TEXT NOT NULL DEFAULT 'Web Browser',
                ip_address         TEXT,
                expires_at         TEXT NOT NULL,
                revoked_at         TEXT,
                created_at         TEXT NOT NULL,
                last_active_at     TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

            CREATE TABLE IF NOT EXISTS password_resets (
                id          TEXT PRIMARY KEY,
                user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash  TEXT UNIQUE NOT NULL,
                expires_at  TEXT NOT NULL,
                used_at     TEXT,
                created_at  TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collections (
                id          TEXT PRIMARY KEY,
                user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name        TEXT NOT NULL,
                color       TEXT NOT NULL DEFAULT '#007AFF',
                icon        TEXT NOT NULL DEFAULT 'folder',
                created_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id);

            CREATE TABLE IF NOT EXISTS documents (
                id            TEXT PRIMARY KEY,
                user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL,
                title         TEXT NOT NULL,
                original_name TEXT NOT NULL,
                storage_key   TEXT NOT NULL,
                sha256_hash   TEXT NOT NULL,
                size_bytes    INTEGER NOT NULL,
                page_count    INTEGER NOT NULL DEFAULT 0,
                chunk_count   INTEGER NOT NULL DEFAULT 0,
                word_count    INTEGER NOT NULL DEFAULT 0,
                is_scanned    INTEGER NOT NULL DEFAULT 0,
                status        TEXT NOT NULL DEFAULT 'queued',
                progress_pct  INTEGER NOT NULL DEFAULT 0,
                error_message TEXT,
                tags          TEXT NOT NULL DEFAULT '[]',
                preview_text  TEXT NOT NULL DEFAULT '',
                created_at    TEXT NOT NULL,
                updated_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_documents_user_created ON documents(user_id, created_at DESC);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_user_hash ON documents(user_id, sha256_hash);

            CREATE TABLE IF NOT EXISTS document_chunks (
                id            TEXT PRIMARY KEY,
                document_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                chunk_index   INTEGER NOT NULL,
                page_number   INTEGER NOT NULL,
                section_title TEXT,
                content       TEXT NOT NULL,
                token_count   INTEGER NOT NULL,
                embedding     BLOB,
                emb_backend   TEXT,
                created_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_chunks_user_doc ON document_chunks(user_id, document_id);

            CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
                chunk_id UNINDEXED,
                user_id UNINDEXED,
                document_id UNINDEXED,
                content,
                tokenize='porter unicode61'
            );

            CREATE TABLE IF NOT EXISTS conversations (
                id            TEXT PRIMARY KEY,
                user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title         TEXT NOT NULL DEFAULT 'New Chat',
                scope_mode    TEXT NOT NULL DEFAULT 'selected',
                collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL,
                is_pinned     INTEGER NOT NULL DEFAULT 0,
                is_archived   INTEGER NOT NULL DEFAULT 0,
                last_msg_at   TEXT NOT NULL,
                created_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_conversations_user_recent
                ON conversations(user_id, is_pinned DESC, last_msg_at DESC);

            CREATE TABLE IF NOT EXISTS conversation_documents (
                conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                document_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                added_at        TEXT NOT NULL,
                PRIMARY KEY (conversation_id, document_id)
            );

            CREATE TABLE IF NOT EXISTS messages (
                id              TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                role            TEXT NOT NULL,
                content         TEXT NOT NULL,
                mode            TEXT,
                model_name      TEXT,
                latency_ms      INTEGER,
                feedback        INTEGER,
                followups       TEXT NOT NULL DEFAULT '[]',
                created_at      TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC);

            CREATE TABLE IF NOT EXISTS message_citations (
                id            TEXT PRIMARY KEY,
                message_id    TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                chunk_id      TEXT REFERENCES document_chunks(id) ON DELETE SET NULL,
                document_id   TEXT REFERENCES documents(id) ON DELETE SET NULL,
                document_name TEXT NOT NULL,
                page_number   INTEGER NOT NULL,
                section_title TEXT,
                snippet       TEXT NOT NULL,
                citation_num  INTEGER NOT NULL,
                score         REAL
            );
            CREATE INDEX IF NOT EXISTS idx_citations_msg ON message_citations(message_id);

            CREATE TABLE IF NOT EXISTS saved_notes (
                id            TEXT PRIMARY KEY,
                user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                message_id    TEXT REFERENCES messages(id) ON DELETE SET NULL,
                title         TEXT NOT NULL,
                content       TEXT NOT NULL,
                citations     TEXT NOT NULL DEFAULT '[]',
                tags          TEXT NOT NULL DEFAULT '[]',
                created_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_saved_user ON saved_notes(user_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS activities (
                id         TEXT PRIMARY KEY,
                user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                kind       TEXT NOT NULL,
                title      TEXT NOT NULL,
                detail     TEXT,
                status     TEXT NOT NULL DEFAULT 'info',
                is_read    INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_activities_user ON activities(user_id, created_at DESC);

            -- All Q&A Extractor tables
            CREATE TABLE IF NOT EXISTS qa_banks (
                id            TEXT PRIMARY KEY,
                user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title         TEXT NOT NULL,
                document_ids  TEXT NOT NULL DEFAULT '[]',
                scope_label   TEXT NOT NULL DEFAULT 'All PDFs',
                style         TEXT NOT NULL DEFAULT 'detailed',
                total_pages   INTEGER NOT NULL DEFAULT 0,
                total_items   INTEGER NOT NULL DEFAULT 0,
                is_pinned     INTEGER NOT NULL DEFAULT 0,
                created_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_qa_banks_user ON qa_banks(user_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS qa_items (
                id            TEXT PRIMARY KEY,
                bank_id       TEXT NOT NULL REFERENCES qa_banks(id) ON DELETE CASCADE,
                document_id   TEXT REFERENCES documents(id) ON DELETE SET NULL,
                document_name TEXT NOT NULL,
                page_number   INTEGER NOT NULL,
                section_title TEXT,
                question      TEXT NOT NULL,
                answer        TEXT NOT NULL,
                quote         TEXT,
                bookmarked    INTEGER NOT NULL DEFAULT 0,
                item_order    INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_qa_items_bank ON qa_items(bank_id, item_order ASC);

            -- Interactive Quiz tables
            CREATE TABLE IF NOT EXISTS quizzes (
                id             TEXT PRIMARY KEY,
                user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title          TEXT NOT NULL,
                source_label   TEXT NOT NULL DEFAULT 'Selected PDFs',
                document_ids   TEXT NOT NULL DEFAULT '[]',
                difficulty     TEXT NOT NULL DEFAULT 'mixed',
                quiz_type      TEXT NOT NULL DEFAULT 'mcq',
                question_count INTEGER NOT NULL DEFAULT 0,
                time_limit_sec INTEGER NOT NULL DEFAULT 600,
                is_pinned      INTEGER NOT NULL DEFAULT 0,
                created_at     TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_quizzes_user ON quizzes(user_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS quiz_questions (
                id             TEXT PRIMARY KEY,
                quiz_id        TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
                question_num   INTEGER NOT NULL,
                document_id    TEXT REFERENCES documents(id) ON DELETE SET NULL,
                document_name  TEXT NOT NULL,
                page_number    INTEGER NOT NULL,
                question_type  TEXT NOT NULL DEFAULT 'mcq',
                prompt         TEXT NOT NULL,
                options        TEXT NOT NULL DEFAULT '[]',
                correct_index  INTEGER NOT NULL DEFAULT 0,
                correct_answer TEXT NOT NULL,
                explanation    TEXT NOT NULL,
                topic          TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_quiz_q_quiz ON quiz_questions(quiz_id, question_num ASC);

            CREATE TABLE IF NOT EXISTS quiz_attempts (
                id                  TEXT PRIMARY KEY,
                quiz_id             TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
                user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                answers_json        TEXT NOT NULL DEFAULT '{}',
                score_pct           INTEGER NOT NULL DEFAULT 0,
                correct_count       INTEGER NOT NULL DEFAULT 0,
                total_count         INTEGER NOT NULL DEFAULT 0,
                passed              INTEGER NOT NULL DEFAULT 0,
                time_taken_sec      INTEGER NOT NULL DEFAULT 0,
                page_breakdown_json TEXT NOT NULL DEFAULT '[]',
                created_at          TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user ON quiz_attempts(user_id, created_at DESC);

            -- Admin Audit Logs & System Settings
            CREATE TABLE IF NOT EXISTS audit_logs (
                id            TEXT PRIMARY KEY,
                actor_user_id TEXT,
                actor_email   TEXT NOT NULL,
                action        TEXT NOT NULL,
                target        TEXT,
                status        TEXT NOT NULL DEFAULT 'success',
                created_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

            CREATE TABLE IF NOT EXISTS system_settings (
                key        TEXT PRIMARY KEY,
                value      TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )

        # Safe column migrations for pre-existing local SQLite DBs
        _ensure_column(cur, "users", "role", "TEXT NOT NULL DEFAULT 'user'")
        _ensure_column(cur, "users", "status", "TEXT NOT NULL DEFAULT 'active'")


def log_activity(
    user_id: str,
    kind: str,
    title: str,
    detail: str | None = None,
    status: str = "info",
) -> None:
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO activities (id, user_id, kind, title, detail, status, is_read, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (new_id(), user_id, kind, title, detail, status, utc_now()),
        )


def log_audit(
    actor_email: str,
    action: str,
    target: str | None = None,
    status: str = "success",
    actor_user_id: str | None = None,
) -> None:
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO audit_logs (id, actor_user_id, actor_email, action, target, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (new_id(), actor_user_id, actor_email, action, target, status, utc_now()),
        )


def parse_json(val: Any, default: Any) -> Any:
    if val is None:
        return default
    if isinstance(val, (dict, list)):
        return val
    try:
        return json.loads(val)
    except Exception:
        return default
