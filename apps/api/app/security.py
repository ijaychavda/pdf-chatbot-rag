import base64
import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError
from fastapi import Cookie, Depends, HTTPException, Request, Response, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from .config import settings
from .db import db_cursor, new_id, parse_json, utc_now

SESSION_COOKIE_NAME = "pdfchat_session"
OAUTH_STATE_COOKIE = "pdfchat_oauth_state"
SESSION_DAYS = 14
REMEMBER_SESSION_DAYS = 30

_ph = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=2)
_serializer = URLSafeTimedSerializer(settings.SECRET_KEY, salt="pdfchat-oauth")


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if not password_hash:
        return False
    try:
        return _ph.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, ValueError):
        return False


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def parse_device_label(user_agent: str | None) -> str:
    ua = (user_agent or "").lower()
    if not ua:
        return "Web Browser"
    os_name = "Unknown OS"
    if "iphone" in ua:
        os_name = "iPhone"
    elif "ipad" in ua:
        os_name = "iPad"
    elif "macintosh" in ua or "mac os" in ua:
        os_name = "macOS"
    elif "windows" in ua:
        os_name = "Windows"
    elif "android" in ua:
        os_name = "Android"
    elif "linux" in ua:
        os_name = "Linux"

    browser = "Browser"
    if "edg/" in ua:
        browser = "Edge"
    elif "chrome/" in ua and "safari/" in ua:
        browser = "Chrome"
    elif "firefox/" in ua:
        browser = "Firefox"
    elif "safari/" in ua:
        browser = "Safari"
    return f"{browser} on {os_name}"


def create_session(
    response: Response,
    user_id: str,
    request: Request | None = None,
    remember: bool = True,
) -> dict[str, Any]:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_token(raw_token)
    days = REMEMBER_SESSION_DAYS if remember else SESSION_DAYS
    now_dt = datetime.now(timezone.utc)
    expires_dt = now_dt + timedelta(days=days)
    session_id = new_id()
    device_label = parse_device_label(request.headers.get("user-agent") if request else None)
    ip_address = request.client.host if (request and request.client) else None

    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            INSERT INTO sessions (id, user_id, token_hash, device_label, ip_address, expires_at, created_at, last_active_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                user_id,
                token_hash,
                device_label,
                ip_address,
                expires_dt.isoformat(),
                now_dt.isoformat(),
                now_dt.isoformat(),
            ),
        )

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        secure=settings.is_production,
        samesite="lax",
        max_age=days * 86400,
        path="/",
    )
    return {"id": session_id, "device_label": device_label, "expires_at": expires_dt.isoformat()}


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")


def revoke_session_token(raw_token: str | None) -> None:
    if not raw_token:
        return
    with db_cursor(commit=True) as cur:
        cur.execute(
            "UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
            (utc_now(), hash_token(raw_token)),
        )


def _format_user(row: Any) -> dict[str, Any]:
    default_prefs = {
        "theme": "system",
        "accent": "#007AFF",
        "response_style": "balanced",
        "strict_grounding": True,
        "inline_citations": True,
        "top_k": 6,
        "embedding_backend": settings.EMBEDDING_BACKEND,
        "density": "comfortable",
    }
    prefs = {**default_prefs, **parse_json(row["preferences"], {})}
    row_keys = set(row.keys())
    return {
        "id": row["id"],
        "email": row["email"],
        "full_name": row["full_name"],
        "avatar_url": row["avatar_url"],
        "auth_provider": row["auth_provider"],
        "role": row["role"] if "role" in row_keys else "user",
        "status": row["status"] if "status" in row_keys else "active",
        "has_password": bool(row["password_hash"]),
        "preferences": prefs,
        "storage_quota_b": row["storage_quota_b"],
        "created_at": row["created_at"],
    }


def get_user_from_token(raw_token: str | None) -> tuple[dict[str, Any], str] | None:
    if not raw_token:
        return None
    token_hash = hash_token(raw_token)
    with db_cursor(commit=True) as cur:
        cur.execute(
            """
            SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                   u.id, u.email, u.password_hash, u.full_name, u.avatar_url,
                   u.auth_provider, u.role, u.status, u.preferences, u.storage_quota_b, u.created_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ?
            """,
            (token_hash,),
        )
        row = cur.fetchone()
        if not row or row["revoked_at"] or (row["status"] and row["status"] == "suspended"):
            return None
        if datetime.fromisoformat(row["expires_at"]) < datetime.now(timezone.utc):
            return None
        cur.execute("UPDATE sessions SET last_active_at = ? WHERE id = ?", (utc_now(), row["session_id"]))
        return _format_user(row), row["session_id"]


def require_user(
    request: Request,
    pdfchat_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict[str, Any]:
    token = pdfchat_session
    if not token:
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
    result = get_user_from_token(token)
    if not result:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in.",
        )
    user, session_id = result
    user["_session_id"] = session_id
    return user


def require_admin(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    if user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required.",
        )
    return user


# --- Google OAuth 2.0 PKCE helpers ---

def build_pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def sign_oauth_state(payload: dict[str, Any]) -> str:
    return _serializer.dumps(payload)


def verify_oauth_state(token: str | None, max_age: int = 600) -> dict[str, Any] | None:
    if not token:
        return None
    try:
        return _serializer.loads(token, max_age=max_age)
    except (BadSignature, SignatureExpired):
        return None
