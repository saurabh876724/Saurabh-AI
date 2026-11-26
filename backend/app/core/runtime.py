from __future__ import annotations

from fastapi import FastAPI

from app.core.config import Settings
from app.core.env_file import read_env
from app.core.security import build_limiter


def reload_settings(app: FastAPI) -> Settings:
    """Re-read the env file after credentials change, keeping runtime identity."""
    current = app.state.settings
    fresh = Settings(_env_file=current.env_file_path)
    fresh = fresh.model_copy(
        update={"storage_dir": current.storage_dir, "app_token": current.app_token}
    )
    if "AGENT_WORKSPACE" not in read_env(current.env_file_path):
        fresh = fresh.model_copy(update={"agent_workspace": current.agent_workspace})
    fresh.ensure_storage()
    app.state.settings = fresh
    app.state.provider.update_settings(fresh)
    app.state.search.update_settings(fresh)
    app.state.image_provider.update_settings(fresh)
    app.state.voice_provider.update_settings(fresh)
    app.state.registry.reload()
    app.state.limiter = build_limiter()
    return fresh