from __future__ import annotations

import asyncio
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.api.deps import get_db, get_provider, get_registry, get_settings
from app.core.config import Settings
from app.core.errors import AppError
from app.core.security import require_app_token
from app.database.db import Database
from app.providers.gateway import ChatGateway
from app.providers.registry import ModelRegistry
from app.services import models as model_service
from app.services.chat import sse

router = APIRouter(prefix="/models", tags=["models"])

SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"}


@router.get("", dependencies=[Depends(require_app_token)])
def list_models(
    db: Database = Depends(get_db),
    registry: ModelRegistry = Depends(get_registry),
    provider: ChatGateway = Depends(get_provider),
) -> dict[str, Any]:
    return model_service.list_models(db, registry, provider)


@router.get("/remote", dependencies=[Depends(require_app_token)])
async def remote_models(provider: ChatGateway = Depends(get_provider)) -> dict[str, Any]:
    return {"models": await provider.list_remote_models()}


class PreferencePayload(BaseModel):
    role: str
    model_id: str | None = None


@router.put("/preferences", dependencies=[Depends(require_app_token)])
def put_preference(
    payload: PreferencePayload,
    db: Database = Depends(get_db),
    registry: ModelRegistry = Depends(get_registry),
) -> dict[str, Any]:
    return {"preferences": model_service.set_preference(db, payload.role, payload.model_id, registry)}


@router.post("/{model_id}/verify", dependencies=[Depends(require_app_token)])
async def verify_model(
    model_id: str,
    vision: bool = Query(default=True),
    tools: bool = Query(default=False),
    db: Database = Depends(get_db),
    registry: ModelRegistry = Depends(get_registry),
    provider: ChatGateway = Depends(get_provider),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    result = await model_service.probe_model(
        db, registry, provider, model_id, check_vision=vision, check_tools=tools
    )
    return {"model_id": model_id, "status": result, "rpm_limit": settings.coarena_max_rpm}


class VerifyAllPayload(BaseModel):
    model_ids: list[str] | None = None
    vision: bool = True
    tools: bool = False


@router.post("/verify", dependencies=[Depends(require_app_token)])
async def verify_all(
    payload: VerifyAllPayload,
    request: Request,
    db: Database = Depends(get_db),
    registry: ModelRegistry = Depends(get_registry),
    provider: ChatGateway = Depends(get_provider),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    if not provider.is_configured():
        raise AppError(
            "Add your Coarena API key in Settings -> Providers before verifying models.",
            status_code=503,
            code="not_configured",
        )
    targets = payload.model_ids or [spec.id for spec in registry.all() if spec.enabled]
    unknown = [model_id for model_id in targets if registry.get(model_id) is None]
    if unknown:
        raise AppError(f"Unknown models: {', '.join(unknown)}", status_code=404, code="unknown_model")

    delay = 60 / max(settings.coarena_max_rpm, 1)

    async def generate() -> AsyncIterator[str]:
        yield sse("start", {"total": len(targets), "seconds_between_calls": round(delay, 2)})
        for index, model_id in enumerate(targets):
            if await request.is_disconnected():
                break
            try:
                result = await model_service.probe_model(
                    db, registry, provider, model_id,
                    check_vision=payload.vision, check_tools=payload.tools,
                )
                yield sse("result", {"model_id": model_id, "status": result})
            except Exception as exc:
                yield sse("result", {"model_id": model_id, "error": str(exc)})
            if index < len(targets) - 1:
                await asyncio.sleep(delay)
        yield sse("done", {"verified": len(targets)})

    return StreamingResponse(generate(), media_type="text/event-stream", headers=SSE_HEADERS)