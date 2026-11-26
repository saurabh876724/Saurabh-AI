from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.agents.runner import AgentManager
from app.api.routers import (
    agent,
    chat,
    conversations,
    documents,
    files,
    media,
    memory,
    models,
    system,
)
from app.core.config import ROOT_DIR, Settings, get_settings
from app.core.errors import AppError
from app.core.security import build_limiter
from app.database.db import Database
from app.providers.gateway import ChatGateway
from app.providers.image_gen import ImageGenerationProvider
from app.providers.openai_compat import OpenAICompatibleProvider, credentials_for
from app.providers.registry import ModelRegistry
from app.providers.search import WebSearchProvider
from app.providers.voice import VoiceProvider

logger = logging.getLogger(__name__)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    settings.ensure_storage()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    db = Database(settings.db_path)
    db.initialize()

    app = FastAPI(
        title="Saurabh AI",
        version="1.0.0",
        description="Local personal AI assistant backend. All provider credentials stay server-side.",
    )
    app.state.settings = settings
    app.state.app_token = settings.resolve_app_token()
    app.state.db = db
    app.state.registry = ModelRegistry(settings)
    coarena = OpenAICompatibleProvider(
        settings,
        name="coarena",
        label="Coarena",
        key_page="coarena.ai/account/api/keys",
        resolve=credentials_for("coarena_api_key", "coarena_base_url", "coarena_timeout_seconds"),
    )
    cantrust = OpenAICompatibleProvider(
        settings,
        name="cantrust",
        label="CanTrustAI",
        key_page="platform.cantrustai.xyz",
        resolve=credentials_for("cantrust_api_key", "cantrust_base_url", "cantrust_timeout_seconds"),
    )
    app.state.provider = ChatGateway([coarena, cantrust], app.state.registry)
    app.state.search = WebSearchProvider(settings)
    app.state.image_provider = ImageGenerationProvider(settings)
    app.state.voice_provider = VoiceProvider(settings)
    app.state.agent_manager = AgentManager()
    app.state.limiter = build_limiter()
    app.state.cancel_events = {}

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def limit_request_size(request: Request, call_next):
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > settings.max_upload_bytes + 1_000_000:
            return JSONResponse(
                status_code=413,
                content={"error": {"code": "payload_too_large", "message": "Request body is too large."}},
            )
        return await call_next(request)

    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else {}
        location = ".".join(str(part) for part in first.get("loc", []) if part != "body")
        message = first.get("msg", "Invalid request.")
        return JSONResponse(
            status_code=422,
            content={"error": {"code": "validation_error", "message": f"{location}: {message}".strip(": ")}},
        )

    for router in (
        system.router,
        models.router,
        conversations.router,
        conversations.projects_router,
        chat.router,
        files.router,
        documents.router,
        memory.router,
        agent.router,
        media.router,
    ):
        app.include_router(router, prefix="/api")

    dist = ROOT_DIR / "frontend" / "dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=str(dist), html=True), name="frontend")

    return app


app = create_app()