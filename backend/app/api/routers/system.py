from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from app.api.deps import (
    get_db,
    get_image_provider,
    get_provider,
    get_registry,
    get_search,
    get_settings,
    get_voice_provider,
)
from app.core.config import Settings
from app.core.env_file import mask_secret, read_env, write_env_values
from app.core.errors import AppError
from app.core.runtime import reload_settings
from app.core.security import LOOPBACK_HOSTS, SESSION_COOKIE, is_loopback, require_app_token
from app.database.db import Database, utc_now
from app.providers.gateway import ChatGateway
from app.providers.image_gen import ImageGenerationProvider
from app.providers.registry import ModelRegistry
from app.providers.search import WebSearchProvider
from app.providers.voice import VoiceProvider

router = APIRouter(tags=["system"])

USER_SETTINGS_KEYS = {
    "theme",
    "sidebar_collapsed",
    "send_on_enter",
    "stream_responses",
    "default_use_memory",
    "default_use_search",
    "font_size",
}


@router.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "Saurabh AI"}


@router.post("/session")
def open_session(request: Request, response: Response) -> dict[str, Any]:
    """Hand the local token to the bundled UI as an HttpOnly cookie, never as JS.

    Only loopback clients asking from a loopback origin qualify, so a remote host
    or a cross-site page cannot mint a session.
    """
    origin = request.headers.get("origin")
    if origin and (urlparse(origin).hostname or "") not in LOOPBACK_HOSTS:
        raise AppError("Session requests must come from this machine.", status_code=403, code="session_denied")
    if not is_loopback(request):
        raise AppError("Session requests must come from this machine.", status_code=403, code="session_denied")
    response.set_cookie(
        SESSION_COOKIE,
        request.app.state.app_token,
        httponly=True,
        samesite="strict",
        max_age=60 * 60 * 24 * 30,
        path="/",
    )
    return {"session": True}


def _privacy_note(provider: ChatGateway) -> str:
    labels = [chat.label for chat in provider.providers if chat.is_configured()]
    if not labels:
        return "No chat provider is configured yet, so nothing leaves this machine."
    return (
        f"{' and '.join(labels)} store every prompt and reply and may use them in licensed "
        "datasets. Avoid sending sensitive personal data."
    )


@router.get("/status", dependencies=[Depends(require_app_token)])
def status(
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    registry: ModelRegistry = Depends(get_registry),
    provider: ChatGateway = Depends(get_provider),
    search: WebSearchProvider = Depends(get_search),
    image_provider: ImageGenerationProvider = Depends(get_image_provider),
    voice: VoiceProvider = Depends(get_voice_provider),
) -> dict[str, Any]:
    counts = {
        "conversations": db.query_one("SELECT COUNT(*) AS n FROM conversations")["n"],
        "messages": db.query_one("SELECT COUNT(*) AS n FROM messages")["n"],
        "files": db.query_one("SELECT COUNT(*) AS n FROM files")["n"],
        "documents": db.query_one("SELECT COUNT(*) AS n FROM documents")["n"],
        "memories": db.query_one("SELECT COUNT(*) AS n FROM memories")["n"],
    }
    return {
        "app": settings.app_name,
        "version": "1.0.0",
        "models_registered": len(registry.all()),
        "counts": counts,
        "storage_dir": str(settings.storage_dir),
        "agent_workspace": str(settings.agent_workspace),
        "providers": {
            "chat": {
                "configured": provider.is_configured(),
                "active": [chat.name for chat in provider.providers if chat.is_configured()],
            },
            "search": search.status(),
            "image": image_provider.status(),
            "voice": voice.status(),
        },
        "limits": {
            "max_upload_mb": settings.max_upload_mb,
            "max_context_chars": settings.max_context_chars,
            "coarena_max_rpm": settings.coarena_max_rpm,
        },
        "privacy_note": _privacy_note(provider),
    }


@router.get("/settings", dependencies=[Depends(require_app_token)])
def get_user_settings(db: Database = Depends(get_db)) -> dict[str, Any]:
    rows = db.query("SELECT key, value FROM settings")
    stored = {row["key"]: row["value"] for row in rows}
    return {key: stored.get(key) for key in sorted(USER_SETTINGS_KEYS)}


class UserSettingsPayload(BaseModel):
    values: dict[str, str] = Field(default_factory=dict)


@router.put("/settings", dependencies=[Depends(require_app_token)])
def put_user_settings(
    payload: UserSettingsPayload, db: Database = Depends(get_db)
) -> dict[str, Any]:
    now = utc_now()
    for key, value in payload.values.items():
        if key not in USER_SETTINGS_KEYS:
            continue
        db.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            (key, str(value), now),
        )
    rows = db.query("SELECT key, value FROM settings")
    stored = {row["key"]: row["value"] for row in rows}
    return {key: stored.get(key) for key in sorted(USER_SETTINGS_KEYS)}


@router.get("/providers", dependencies=[Depends(require_app_token)])
def get_providers(
    settings: Settings = Depends(get_settings),
    search: WebSearchProvider = Depends(get_search),
    image_provider: ImageGenerationProvider = Depends(get_image_provider),
    voice: VoiceProvider = Depends(get_voice_provider),
) -> dict[str, Any]:
    env = read_env(settings.env_file_path)
    return {
        "coarena": {
            "configured": bool(settings.coarena_api_key),
            "base_url": settings.coarena_base_url,
            "key_hint": mask_secret(env.get("COARENA_API_KEY", settings.coarena_api_key)),
            "key_page": "https://coarena.ai/account/api/keys",
            "free_tier": "$5.00/day, 30 requests/minute",
        },
        "cantrust": {
            "configured": bool(settings.cantrust_api_key),
            "base_url": settings.cantrust_base_url,
            "key_hint": mask_secret(env.get("CANTRUST_API_KEY", settings.cantrust_api_key)),
            "key_page": "https://platform.cantrustai.xyz",
            "free_tier": "Models are limited to the allowlist on your key.",
        },
        "search": {**search.status(), "key_hint": mask_secret(env.get("SEARCH_API_KEY", ""))},
        "image": {**image_provider.status(), "key_hint": mask_secret(env.get("IMAGE_API_KEY", ""))},
        "voice": {**voice.status(), "key_hint": mask_secret(env.get("VOICE_API_KEY", ""))},
        "agent": {
            "workspace": str(settings.agent_workspace),
            "allow_python": settings.agent_allow_python,
            "allow_browser": settings.agent_allow_browser,
            "tool_timeout_seconds": settings.agent_tool_timeout_seconds,
        },
    }


class ProviderPayload(BaseModel):
    coarena_api_key: str | None = None
    coarena_base_url: str | None = None
    cantrust_api_key: str | None = None
    cantrust_base_url: str | None = None
    search_provider: str | None = None
    search_api_key: str | None = None
    image_provider: str | None = None
    image_api_key: str | None = None
    image_model: str | None = None
    stt_provider: str | None = None
    tts_provider: str | None = None
    voice_api_key: str | None = None
    agent_workspace: str | None = None
    agent_allow_python: bool | None = None
    agent_allow_browser: bool | None = None


@router.put("/providers", dependencies=[Depends(require_app_token)])
def put_providers(
    payload: ProviderPayload,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Persist credentials to the server-side .env. Keys are never echoed back."""
    mapping = {
        "coarena_api_key": "COARENA_API_KEY",
        "coarena_base_url": "COARENA_BASE_URL",
        "cantrust_api_key": "CANTRUST_API_KEY",
        "cantrust_base_url": "CANTRUST_BASE_URL",
        "search_provider": "SEARCH_PROVIDER",
        "search_api_key": "SEARCH_API_KEY",
        "image_provider": "IMAGE_PROVIDER",
        "image_api_key": "IMAGE_API_KEY",
        "image_model": "IMAGE_MODEL",
        "stt_provider": "STT_PROVIDER",
        "tts_provider": "TTS_PROVIDER",
        "voice_api_key": "VOICE_API_KEY",
        "agent_workspace": "AGENT_WORKSPACE",
    }
    updates: dict[str, str] = {}
    for field, env_key in mapping.items():
        value = getattr(payload, field)
        if value is not None:
            updates[env_key] = str(value).strip()
    if payload.agent_allow_python is not None:
        updates["AGENT_ALLOW_PYTHON"] = "true" if payload.agent_allow_python else "false"
    if payload.agent_allow_browser is not None:
        updates["AGENT_ALLOW_BROWSER"] = "true" if payload.agent_allow_browser else "false"
    if updates:
        write_env_values(updates, settings.env_file_path)
    settings = reload_settings(request.app)
    return {
        "saved": sorted(updates),
        "configured": {"chat": bool(settings.coarena_api_key or settings.cantrust_api_key)},
    }