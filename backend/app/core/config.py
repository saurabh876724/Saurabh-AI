from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
ROOT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_DIR / ".env", BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Saurabh AI"
    app_host: str = "127.0.0.1"
    app_port: int = 8000
    app_cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,tauri://localhost"
    app_token: str = ""
    env_file_path: Path = ROOT_DIR / ".env"
    storage_dir: Path = ROOT_DIR / "storage"
    max_upload_mb: int = 25
    max_context_chars: int = 24000

    coarena_api_key: str = ""
    coarena_base_url: str = "https://coarena.ai/api/v1"
    coarena_timeout_seconds: int = 120
    coarena_max_rpm: int = 30

    cantrust_api_key: str = ""
    cantrust_base_url: str = "https://api.cantrustai.xyz/v1"
    cantrust_timeout_seconds: int = 120
    cantrust_max_rpm: int = 30

    image_provider: str = "none"
    image_api_key: str = ""
    image_base_url: str = "https://api.openai.com/v1"
    image_model: str = "gpt-image-1"

    search_provider: str = "none"
    search_api_key: str = ""
    search_max_results: int = 5

    stt_provider: str = "browser"
    tts_provider: str = "browser"
    voice_api_key: str = ""
    voice_base_url: str = "https://api.openai.com/v1"
    stt_model: str = "whisper-1"
    tts_model: str = "gpt-4o-mini-tts"
    tts_voice: str = "alloy"

    agent_workspace: Path = ROOT_DIR
    agent_allow_python: bool = False
    agent_allow_browser: bool = False
    agent_tool_timeout_seconds: int = 30

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.app_cors_origins.split(",") if o.strip()]

    @property
    def uploads_dir(self) -> Path:
        return self.storage_dir / "uploads"

    @property
    def documents_dir(self) -> Path:
        return self.storage_dir / "documents"

    @property
    def images_dir(self) -> Path:
        return self.storage_dir / "images"

    @property
    def db_path(self) -> Path:
        return self.storage_dir / "saurabh_ai.db"

    @property
    def token_path(self) -> Path:
        return self.storage_dir / "app_token.txt"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    def ensure_storage(self) -> None:
        for path in (self.storage_dir, self.uploads_dir, self.documents_dir, self.images_dir):
            path.mkdir(parents=True, exist_ok=True)

    def resolve_app_token(self) -> str:
        """Fixed token from env, otherwise a generated one persisted on disk.

        The token is read server-side by the Vite proxy and never shipped to
        browser JavaScript.
        """
        if self.app_token:
            return self.app_token
        self.ensure_storage()
        if self.token_path.exists():
            existing = self.token_path.read_text(encoding="utf-8").strip()
            if existing:
                return existing
        token = secrets.token_urlsafe(32)
        self.token_path.write_text(token, encoding="utf-8")
        return token


@lru_cache
def get_settings() -> Settings:
    return Settings()