from __future__ import annotations

from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.agents.runner import prepare_agent, run_agent
from app.agents.tools import build_tools
from app.api.deps import (
    get_agent_manager,
    get_db,
    get_provider,
    get_registry,
    get_search,
    get_settings,
)
from app.core.config import Settings
from app.core.security import require_app_token
from app.database.db import Database
from app.providers.gateway import ChatGateway
from app.providers.registry import ModelRegistry
from app.providers.search import WebSearchProvider

router = APIRouter(prefix="/agent", tags=["agent"])

SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"}


class AgentRunPayload(BaseModel):
    model_id: str
    prompt: str = Field(min_length=1)
    conversation_id: str | None = None
    tools: list[str] | None = None


class ApprovalPayload(BaseModel):
    run_id: str
    call_id: str
    approved: bool


class CancelPayload(BaseModel):
    run_id: str


@router.get("/tools", dependencies=[Depends(require_app_token)])
def list_tools(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    tools = []
    for tool in build_tools().values():
        disabled_reason = None
        if tool.name == "run_python" and not settings.agent_allow_python:
            disabled_reason = "Disabled: set AGENT_ALLOW_PYTHON=true to enable."
        if tool.name == "browser_visit" and not settings.agent_allow_browser:
            disabled_reason = "Disabled: set AGENT_ALLOW_BROWSER=true and install Playwright."
        if tool.name == "web_search":
            disabled_reason = "Requires a configured search provider."
        tools.append(
            {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.parameters,
                "requires_permission": tool.requires_permission,
                "disabled_reason": disabled_reason,
            }
        )
    return {"tools": tools, "workspace": str(settings.agent_workspace)}


@router.post("/run", dependencies=[Depends(require_app_token)])
async def run(
    payload: AgentRunPayload,
    request: Request,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    registry: ModelRegistry = Depends(get_registry),
    provider: ChatGateway = Depends(get_provider),
    search: WebSearchProvider = Depends(get_search),
) -> StreamingResponse:
    request.app.state.limiter.check()
    manager = get_agent_manager(request)
    plan = prepare_agent(
        db,
        registry,
        provider,
        model_id=payload.model_id,
        prompt=payload.prompt,
        conversation_id=payload.conversation_id,
        enabled_tools=payload.tools,
    )
    agent_run = manager.create()

    async def generate() -> AsyncIterator[str]:
        async for chunk in run_agent(
            db,
            settings,
            provider,
            search,
            manager,
            run=agent_run,
            plan=plan,
        ):
            yield chunk

    return StreamingResponse(generate(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/approve", dependencies=[Depends(require_app_token)])
def approve(payload: ApprovalPayload, request: Request) -> dict[str, Any]:
    get_agent_manager(request).decide(payload.run_id, payload.call_id, payload.approved)
    return {"run_id": payload.run_id, "call_id": payload.call_id, "approved": payload.approved}


@router.post("/cancel", dependencies=[Depends(require_app_token)])
def cancel(payload: CancelPayload, request: Request) -> dict[str, Any]:
    get_agent_manager(request).cancel(payload.run_id)
    return {"cancelled": payload.run_id}


@router.get("/logs", dependencies=[Depends(require_app_token)])
def logs(
    conversation_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    if conversation_id:
        rows = db.query(
            "SELECT * FROM tool_logs WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?",
            (conversation_id, limit),
        )
    else:
        rows = db.query("SELECT * FROM tool_logs ORDER BY created_at DESC LIMIT ?", (limit,))
    return {"logs": rows}