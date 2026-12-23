import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token

from ..config import UPLOAD_DIR, settings
from ..db import db_cursor, log_activity, new_id, parse_json, utc_now
from ..schemas import (
    ForgotPasswordRequest,
    LoginRequest,
    ProfileUpdateRequest,
    RegisterRequest,
    ResetPasswordRequest,
)
from ..security import (
    OAUTH_STATE_COOKIE,
    SESSION_COOKIE_NAME,
    _format_user,
    build_pkce_pair,
    clear_session_cookie,
    create_session,
    hash_password,
    hash_token,
    require_user,
    revoke_session_token,
    sign_oauth_state,
    verify_oauth_state,
    verify_password,
)

router = APIRouter(prefix="/api/v1", tags=["auth"])


def _normalize_email(email: str) -> str:
    return email.strip().lower()


def _validate_email(email: str) -> str:
    norm = _normalize_email(email)
    if "@" not in norm or "." not in norm.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    return norm


@router.get("/auth/oauth/google/status")
def google_oauth_status() -> dict[str, Any]:
    return {
        "configured": settings.google_oauth_configured,
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "js_origin": settings.APP_URL,
        "llm_provider": settings.active_llm_provider,
        "embedding_backend": settings.EMBEDDING_BACKEND,
    }


@router.get("/auth/oauth/google")
def google_oauth_start(response: Response) -> Response:
    if not settings.google_oauth_configured:
        return RedirectResponse(
            url=f"{settings.APP_URL}/login?google=not_configured",
            status_code=302,
        )

    state = secrets.token_urlsafe(24)
    verifier, challenge = build_pkce_pair()
    signed = sign_oauth_state({"state": state, "verifier": verifier})

    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    redirect_resp = RedirectResponse(
        url=f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}",
        status_code=302,
    )
    redirect_resp.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=signed,
        httponly=True,
        secure=settings.is_production,
        samesite="lax",
        max_age=600,
        path="/",
    )
    return redirect_resp


@router.get("/auth/oauth/google/callback")
def google_oauth_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    oauth_cookie: str | None = Cookie(default=None, alias=OAUTH_STATE_COOKIE),
) -> Response:
    if error or not code or not state:
        return RedirectResponse(url=f"{settings.APP_URL}/login?google=cancelled", status_code=302)

    saved = verify_oauth_state(oauth_cookie)
    if not saved or saved.get("state") != state:
        return RedirectResponse(url=f"{settings.APP_URL}/login?google=invalid_state", status_code=302)

    if not settings.google_oauth_configured:
        return RedirectResponse(url=f"{settings.APP_URL}/login?google=not_configured", status_code=302)

    try:
        token_resp = httpx.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "redirect_uri": settings.GOOGLE_REDIRECT_URI,
                "grant_type": "authorization_code",
                "code_verifier": saved["verifier"],
            },
            timeout=15.0,
        )
        token_resp.raise_for_status()
        tokens = token_resp.json()
        raw_id_token = tokens.get("id_token")
        if not raw_id_token:
            raise ValueError("Missing Google ID token.")

        claims = google_id_token.verify_oauth2_token(
            raw_id_token,
            google_requests.Request(),
            settings.GOOGLE_CLIENT_ID,
        )
        if not claims.get("email_verified"):
            return RedirectResponse(url=f"{settings.APP_URL}/login?google=unverified_email", status_code=302)

        email = _normalize_email(claims["email"])
        google_sub = claims["sub"]
        full_name = claims.get("name") or email.split("@")[0].title()
        avatar_url = claims.get("picture")
    except Exception:
        return RedirectResponse(url=f"{settings.APP_URL}/login?google=failed", status_code=302)

    now = utc_now()
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT id FROM users WHERE google_sub = ? OR email = ?", (google_sub, email))
        existing = cur.fetchone()
        if existing:
            user_id = existing["id"]
            cur.execute(
                """
                UPDATE users
                SET google_sub = COALESCE(google_sub, ?),
                    avatar_url = COALESCE(?, avatar_url),
                    updated_at = ?
                WHERE id = ?
                """,
                (google_sub, avatar_url, now, user_id),
            )
        else:
            user_id = new_id()
            cur.execute(
                """
                INSERT INTO users (id, email, password_hash, full_name, avatar_url, auth_provider, google_sub, preferences, storage_quota_b, created_at, updated_at)
                VALUES (?, ?, NULL, ?, ?, 'google', ?, '{}', ?, ?, ?)
                """,
                (user_id, email, full_name, avatar_url, google_sub, settings.STORAGE_QUOTA_BYTES, now, now),
            )

    log_activity(user_id, "auth", "Signed in with Google", f"Account: {email}", status="info")
    redirect_resp = RedirectResponse(url=f"{settings.APP_URL}/dashboard", status_code=302)
    redirect_resp.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
    create_session(redirect_resp, user_id, request=request, remember=True)
    return redirect_resp


@router.post("/auth/register", status_code=201)
def register(payload: RegisterRequest, request: Request, response: Response) -> dict[str, Any]:
    email = _validate_email(payload.email)
    if len(payload.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")

    with db_cursor(commit=True) as cur:
        cur.execute("SELECT id FROM users WHERE email = ?", (email,))
        if cur.fetchone():
            raise HTTPException(status_code=409, detail="An account with this email already exists.")

        user_id = new_id()
        now = utc_now()
        pw_hash = hash_password(payload.password)
        cur.execute(
            """
            INSERT INTO users (id, email, password_hash, full_name, auth_provider, preferences, storage_quota_b, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'email', '{}', ?, ?, ?)
            """,
            (user_id, email, pw_hash, payload.full_name.strip(), settings.STORAGE_QUOTA_BYTES, now, now),
        )
        # Seed a default collection for a tidy onboarding experience
        cur.execute(
            "INSERT INTO collections (id, user_id, name, color, icon, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (new_id(), user_id, "General", "#007AFF", "folder", now),
        )
        cur.execute(
            "SELECT id, email, password_hash, full_name, avatar_url, auth_provider, role, status, preferences, storage_quota_b, created_at FROM users WHERE id = ?",
            (user_id,),
        )
        user_row = cur.fetchone()

    create_session(response, user_id, request=request, remember=payload.remember)
    log_activity(user_id, "auth", "Welcome to PDF Chatbot", "Your workspace is ready. Upload your first PDF!", status="success")
    return {"user": _format_user(user_row)}


@router.post("/auth/login")
def login(payload: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
    email = _validate_email(payload.email)
    with db_cursor(commit=False) as cur:
        cur.execute(
            "SELECT id, email, password_hash, full_name, avatar_url, auth_provider, role, status, preferences, storage_quota_b, created_at FROM users WHERE email = ?",
            (email,),
        )
        row = cur.fetchone()

    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    create_session(response, row["id"], request=request, remember=payload.remember)
    return {"user": _format_user(row)}


@router.post("/auth/logout")
def logout(
    response: Response,
    pdfchat_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict[str, str]:
    revoke_session_token(pdfchat_session)
    clear_session_cookie(response)
    return {"status": "ok"}


@router.post("/auth/forgot-password")
def forgot_password(payload: ForgotPasswordRequest) -> dict[str, Any]:
    email = _validate_email(payload.email)
    dev_token = None
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT id, password_hash FROM users WHERE email = ?", (email,))
        row = cur.fetchone()
        if row and row["password_hash"]:
            raw = secrets.token_urlsafe(24)
            expires = (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()
            cur.execute(
                "INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
                (new_id(), row["id"], hash_token(raw), expires, utc_now()),
            )
            if not settings.is_production:
                dev_token = raw

    resp: dict[str, Any] = {
        "message": "If an account with that email exists, a reset link has been prepared."
    }
    if dev_token:
        resp["dev_reset_token"] = dev_token
    return resp


@router.post("/auth/reset-password")
def reset_password(payload: ResetPasswordRequest) -> dict[str, str]:
    t_hash = hash_token(payload.token.strip())
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT id, user_id, expires_at, used_at FROM password_resets WHERE token_hash = ?", (t_hash,))
        row = cur.fetchone()
        if not row or row["used_at"]:
            raise HTTPException(status_code=400, detail="Invalid or already-used reset token.")
        if datetime.fromisoformat(row["expires_at"]) < datetime.now(timezone.utc):
            raise HTTPException(status_code=400, detail="Reset token has expired.")
        cur.execute(
            "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(payload.new_password), utc_now(), row["user_id"]),
        )
        cur.execute("UPDATE password_resets SET used_at = ? WHERE id = ?", (utc_now(), row["id"]))
        cur.execute("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", (utc_now(), row["user_id"]))
    return {"status": "ok", "message": "Password updated. Please sign in again."}


@router.get("/me")
def get_me(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    safe_user = {k: v for k, v in user.items() if not k.startswith("_")}
    return {
        "user": safe_user,
        "system": {
            "google_oauth_configured": settings.google_oauth_configured,
            "google_redirect_uri": settings.GOOGLE_REDIRECT_URI,
            "llm_provider": settings.active_llm_provider,
            "embedding_backend": settings.EMBEDDING_BACKEND,
            "max_upload_mb": settings.MAX_UPLOAD_BYTES // (1024 * 1024),
            "max_files_per_batch": settings.MAX_FILES_PER_BATCH,
        },
    }


@router.patch("/me")
def update_me(payload: ProfileUpdateRequest, user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    user_id = user["id"]
    with db_cursor(commit=True) as cur:
        cur.execute("SELECT preferences, full_name FROM users WHERE id = ?", (user_id,))
        row = cur.fetchone()
        new_name = payload.full_name.strip() if payload.full_name else row["full_name"]
        prefs = parse_json(row["preferences"], {})
        if payload.preferences:
            prefs.update(payload.preferences)
        cur.execute(
            "UPDATE users SET full_name = ?, preferences = ?, updated_at = ? WHERE id = ?",
            (new_name, json.dumps(prefs), utc_now(), user_id),
        )
        cur.execute(
            "SELECT id, email, password_hash, full_name, avatar_url, auth_provider, role, status, preferences, storage_quota_b, created_at FROM users WHERE id = ?",
            (user_id,),
        )
        updated = cur.fetchone()
    return {"user": _format_user(updated)}


@router.get("/me/sessions")
def list_sessions(user: dict[str, Any] = Depends(require_user)) -> dict[str, Any]:
    current_sid = user.get("_session_id")
    with db_cursor(commit=False) as cur:
        cur.execute(
            """
            SELECT id, device_label, ip_address, expires_at, created_at, last_active_at
            FROM sessions
            WHERE user_id = ? AND revoked_at IS NULL
            ORDER BY last_active_at DESC
            """,
            (user["id"],),
        )
        rows = cur.fetchall()
    return {
        "sessions": [
            {
                "id": r["id"],
                "device_label": r["device_label"],
                "ip_address": r["ip_address"],
                "expires_at": r["expires_at"],
                "created_at": r["created_at"],
                "last_active_at": r["last_active_at"],
                "is_current": r["id"] == current_sid,
            }
            for r in rows
        ]
    }


@router.delete("/me/sessions/{session_id}")
def revoke_session(session_id: str, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    with db_cursor(commit=True) as cur:
        cur.execute(
            "UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?",
            (utc_now(), session_id, user["id"]),
        )
    return {"status": "ok"}


@router.delete("/me")
def delete_account(response: Response, user: dict[str, Any] = Depends(require_user)) -> dict[str, str]:
    user_id = user["id"]
    with db_cursor(commit=False) as cur:
        cur.execute("SELECT storage_key FROM documents WHERE user_id = ?", (user_id,))
        keys = [r["storage_key"] for r in cur.fetchall()]
    for key in keys:
        p = UPLOAD_DIR / key
        if p.exists():
            try:
                p.unlink()
            except Exception:
                pass
    with db_cursor(commit=True) as cur:
        cur.execute("DELETE FROM chunks_fts WHERE user_id = ?", (user_id,))
        cur.execute("DELETE FROM users WHERE id = ?", (user_id,))
    clear_session_cookie(response)
    return {"status": "deleted"}
