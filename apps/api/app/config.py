import os
import secrets
from pathlib import Path
from dotenv import load_dotenv

API_ROOT = Path(__file__).resolve().parent.parent
PROJECT_ROOT = API_ROOT.parent.parent

# Load .env if present (apps/api/.env takes priority over root .env)
if (PROJECT_ROOT / ".env").exists():
    load_dotenv(PROJECT_ROOT / ".env")
if (API_ROOT / ".env").exists():
    load_dotenv(API_ROOT / ".env", override=True)

DATA_DIR = API_ROOT / "data"
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "pdfchat.db"
SECRET_FILE = DATA_DIR / ".secret"

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def _load_or_create_secret() -> str:
    env_secret = os.getenv("APP_SECRET_KEY", "").strip()
    if env_secret and env_secret != "change-this-to-a-long-random-secret-string":
        return env_secret
    if SECRET_FILE.exists():
        stored = SECRET_FILE.read_text(encoding="utf-8").strip()
        if len(stored) >= 32:
            return stored
    generated = secrets.token_urlsafe(48)
    SECRET_FILE.write_text(generated, encoding="utf-8")
    return generated


class Settings:
    APP_ENV: str = os.getenv("APP_ENV", "development")
    SECRET_KEY: str = _load_or_create_secret()
    APP_URL: str = os.getenv("APP_URL", "http://localhost:3000").rstrip("/")
    API_URL: str = os.getenv("API_URL", "http://localhost:8000").rstrip("/")

    # Google OAuth 2.0
    GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    GOOGLE_CLIENT_SECRET: str = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
    GOOGLE_REDIRECT_URI: str = os.getenv(
        "GOOGLE_REDIRECT_URI",
        f"{os.getenv('APP_URL', 'http://localhost:3000').rstrip('/')}/api/v1/auth/oauth/google/callback",
    ).strip()

    # RAG / Embeddings
    EMBEDDING_BACKEND: str = os.getenv("EMBEDDING_BACKEND", "hybrid-local").strip()
    ST_MODEL_NAME: str = os.getenv("ST_MODEL_NAME", "all-MiniLM-L6-v2").strip()

    # Optional LLM synthesis
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "").strip()
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-2.0-flash").strip()
    OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY", "").strip()
    OPENAI_MODEL: str = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip()

    # Limits
    MAX_UPLOAD_BYTES: int = int(os.getenv("MAX_UPLOAD_MB", "50")) * 1024 * 1024
    MAX_FILES_PER_BATCH: int = int(os.getenv("MAX_FILES_PER_BATCH", "10"))
    MAX_PAGES_PER_PDF: int = int(os.getenv("MAX_PAGES_PER_PDF", "500"))
    STORAGE_QUOTA_BYTES: int = int(os.getenv("STORAGE_QUOTA_MB", "500")) * 1024 * 1024

    @property
    def is_production(self) -> bool:
        return self.APP_ENV.lower() == "production"

    @property
    def google_oauth_configured(self) -> bool:
        return bool(self.GOOGLE_CLIENT_ID and self.GOOGLE_CLIENT_SECRET)

    @property
    def active_llm_provider(self) -> str:
        if self.GEMINI_API_KEY:
            return f"gemini:{self.GEMINI_MODEL}"
        if self.OPENAI_API_KEY:
            return f"openai:{self.OPENAI_MODEL}"
        return "local-extractive-rag"


settings = Settings()
