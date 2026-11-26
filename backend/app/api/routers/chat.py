from __future__ import annotations

import asyncio
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.api.deps import get_db, get_provider, get_registry, get_search, get_settings
from app.core.config import Settings
from app.core.security import require_app_token
from app.database.db import Database
from app.providers.gateway import ChatGateway
from app.providers.registry import ModelRegistry
from app.providers.search import WebSearchProvider
from app.services import chat as chat_service

router = APIRouter(prefix="/chat", tags=["chat"])

SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"}


class ChatPayload(BaseModel):
    model_id: str
    content: str = ""
    conversation_id: str | None = None
    attachment_ids: list[str] = Field(default_factory=list)
    edit_message_id: str | None = None
    regenerate_message_id: str | None = None
    use_memory: bool = True
    use_search: bool = False
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_tokens: int | None = Field(default=None, ge=1, le=32000)
    system_prompt: str | None = None


class StopPayload(BaseModel):
    message_id: str


@router.post("/stream", dependencies=[Depends(require_app_token)])
async def stream(
    payload: ChatPayload,
    request: Request,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    registry: ModelRegistry = Depends(get_registry),
    provider: ChatGateway = Depends(get_provider),
    search: WebSearchProvider = Depends(get_search),
) -> StreamingResponse:
    request.app.state.limiter.check()

    chat_request = chat_service.ChatRequest(
        model_id=payload.model_id,
        content=payload.content,
        conversation_id=payload.conversation_id,
        attachment_ids=payload.attachment_ids,
        edit_message_id=payload.edit_message_id,
        regenerate_message_id=payload.regenerate_message_id,
        use_memory=payload.use_memory,
        use_search=payload.use_search,
        temperature=payload.temperature,
        max_tokens=payload.max_tokens,
        system_prompt=payload.system_prompt,
    )
    context = chat_service.prepare_chat(db, settings, registry, provider, chat_request)

    if payload.use_search:
        await chat_service.attach_search(context, search, payload.content)

    cancel_event = asyncio.Event()
    request.app.state.cancel_events[context.assistant_message_id] = cancel_event

    async def generate() -> AsyncIterator[str]:
        try:
            async for chunk in chat_service.stream_chat(
                db,
                provider,
                context,
                cancel_event=cancel_event,
                is_disconnected=request.is_disconnected,
            ):
                yield chunk
        finally:
            request.app.state.cancel_events.pop(context.assistant_message_id, None)

    return StreamingResponse(generate(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/stop", dependencies=[Depends(require_app_token)])
def stop(payload: StopPayload, request: Request) -> dict[str, Any]:
    event = request.app.state.cancel_events.get(payload.message_id)
    if event is None:
        return {"stopped": False, "reason": "No active generation for that message."}
    event.set()
    return {"stopped": True, "message_id": payload.message_id}