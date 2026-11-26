from __future__ import annotations

import asyncio
import json
import logging
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator

from app.agents.tools import Tool, ToolContext, build_tools, validate_arguments
from app.core.config import Settings
from app.core.errors import AppError, sanitize_provider_error
from app.database.db import Database, utc_now
from app.providers.base import ChatProvider
from app.providers.registry import ModelRegistry
from app.providers.search import WebSearchProvider
from app.services import conversations
from app.services.chat import BASE_SYSTEM_PROMPT, sse
from app.services.models import status_map

logger = logging.getLogger(__name__)

PERMISSION_TIMEOUT_SECONDS = 300
MAX_STEPS = 6

AGENT_SYSTEM_PROMPT = (
    BASE_SYSTEM_PROMPT
    + " You can plan and then act with tools. State your plan briefly before calling tools. "
    "Only call a tool when it is needed, never invent tool output, and report failures honestly. "
    "Tools that need approval will pause until the user responds."
)


@dataclass
class PermissionRequest:
    call_id: str
    tool: str
    arguments: dict[str, Any]
    event: asyncio.Event = field(default_factory=asyncio.Event)
    approved: bool = False


@dataclass
class AgentRun:
    id: str
    cancel: asyncio.Event = field(default_factory=asyncio.Event)
    pending: dict[str, PermissionRequest] = field(default_factory=dict)


class AgentManager:
    def __init__(self) -> None:
        self._runs: dict[str, AgentRun] = {}

    def create(self) -> AgentRun:
        run = AgentRun(id=uuid.uuid4().hex)
        self._runs[run.id] = run
        return run

    def get(self, run_id: str) -> AgentRun:
        run = self._runs.get(run_id)
        if run is None:
            raise AppError("Unknown or expired agent run.", status_code=404, code="unknown_run")
        return run

    def decide(self, run_id: str, call_id: str, approved: bool) -> None:
        run = self.get(run_id)
        request = run.pending.get(call_id)
        if request is None:
            raise AppError("No pending permission request with that id.", status_code=404, code="unknown_call")
        request.approved = approved
        request.event.set()

    def cancel(self, run_id: str) -> None:
        self.get(run_id).cancel.set()

    def discard(self, run_id: str) -> None:
        self._runs.pop(run_id, None)


def _log_tool(
    db: Database,
    *,
    conversation_id: str | None,
    tool: str,
    arguments: dict[str, Any],
    requires_permission: bool,
    status: str = "pending",
) -> str:
    log_id = uuid.uuid4().hex
    db.execute(
        "INSERT INTO tool_logs (id, conversation_id, tool, arguments, status, requires_permission, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (log_id, conversation_id, tool, json.dumps(arguments), status, int(requires_permission), utc_now()),
    )
    return log_id


def _finish_log(db: Database, log_id: str, status: str, result: str | None = None, error: str | None = None) -> None:
    db.execute(
        "UPDATE tool_logs SET status = ?, result = ?, error = ?, finished_at = ? WHERE id = ?",
        (status, result, error, utc_now(), log_id),
    )


async def _await_permission(run: AgentRun, request: PermissionRequest) -> str:
    decision = asyncio.create_task(request.event.wait())
    cancelled = asyncio.create_task(run.cancel.wait())
    try:
        done, _ = await asyncio.wait(
            {decision, cancelled}, timeout=PERMISSION_TIMEOUT_SECONDS, return_when=asyncio.FIRST_COMPLETED
        )
        if cancelled in done and run.cancel.is_set():
            return "cancelled"
        if decision not in done:
            return "timeout"
        return "approved" if request.approved else "denied"
    finally:
        decision.cancel()
        cancelled.cancel()
        run.pending.pop(request.call_id, None)


@dataclass
class AgentPlan:
    model_id: str
    prompt: str
    conversation_id: str
    assistant_message_id: str
    tools: dict[str, Tool]
    tool_calls_verified: bool | None


def prepare_agent(
    db: Database,
    registry: ModelRegistry,
    provider: ChatProvider,
    *,
    model_id: str,
    prompt: str,
    conversation_id: str | None,
    enabled_tools: list[str] | None = None,
) -> AgentPlan:
    """Validate and persist before streaming starts, so errors stay HTTP errors."""
    spec = registry.get(model_id)
    if spec is None:
        raise AppError(f"Unknown model '{model_id}'.", status_code=404, code="unknown_model")
    if not provider.is_configured():
        raise AppError(
            "Add your Coarena API key in Settings -> Providers before running the agent.",
            status_code=503,
            code="not_configured",
        )
    if not prompt.strip():
        raise AppError("Agent prompt is empty.")

    all_tools = build_tools()
    names = enabled_tools or list(all_tools)
    unknown = [name for name in names if name not in all_tools]
    if unknown:
        raise AppError(f"Unknown tools: {', '.join(unknown)}", code="unknown_tool")
    tools = {name: all_tools[name] for name in names}

    if conversation_id:
        conversations.get_conversation(db, conversation_id)
    else:
        conversation_id = conversations.create_conversation(db, model_id=model_id, title="Agent task")["id"]

    conversations.add_message(db, conversation_id, role="user", content=prompt)
    assistant = conversations.add_message(
        db, conversation_id, role="assistant", content="", model_id=model_id, status="streaming"
    )
    verified = status_map(db).get(model_id, {}).get("tool_calls")
    return AgentPlan(
        model_id=model_id,
        prompt=prompt,
        conversation_id=conversation_id,
        assistant_message_id=assistant["id"],
        tools=tools,
        tool_calls_verified=None if verified is None else bool(verified),
    )


async def run_agent(
    db: Database,
    settings: Settings,
    provider: ChatProvider,
    search: WebSearchProvider,
    manager: AgentManager,
    *,
    run: AgentRun,
    plan: AgentPlan,
) -> AsyncIterator[str]:
    model_id = plan.model_id
    conversation_id = plan.conversation_id
    assistant = {"id": plan.assistant_message_id}
    tools = plan.tools

    yield sse("meta", {"run_id": run.id, "conversation_id": conversation_id, "message_id": assistant["id"]})

    if plan.tool_calls_verified is None:
        yield sse(
            "notice",
            {"message": f"Tool calling has not been verified for {model_id}. Attempting anyway."},
        )
    elif plan.tool_calls_verified is False:
        yield sse(
            "error",
            {"message": f"{model_id} was verified as not supporting tool calling. Pick another model."},
        )
        conversations.update_message(db, assistant["id"], status="error", error="Model does not support tools.")
        return

    ctx = ToolContext(db=db, settings=settings, search=search, conversation_id=conversation_id)
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": AGENT_SYSTEM_PROMPT},
        {"role": "user", "content": plan.prompt},
    ]
    schemas = [tool.schema() for tool in tools.values()]
    final_text = ""
    status = "complete"
    error: str | None = None

    try:
        for step in range(MAX_STEPS):
            if run.cancel.is_set():
                status = "stopped"
                break
            yield sse("step", {"step": step + 1, "max_steps": MAX_STEPS})
            completion = await provider.complete(model_id, messages, tools=schemas, tool_choice="auto")

            if not completion.tool_calls:
                final_text = completion.text
                break

            messages.append(
                {
                    "role": "assistant",
                    "content": completion.text or None,
                    "tool_calls": [
                        {
                            "id": call["id"],
                            "type": "function",
                            "function": {"name": call["name"], "arguments": call["arguments"]},
                        }
                        for call in completion.tool_calls
                    ],
                }
            )
            if completion.text:
                yield sse("delta", {"text": completion.text + "\n\n"})
                final_text += completion.text + "\n\n"

            for call in completion.tool_calls:
                if run.cancel.is_set():
                    status = "stopped"
                    break
                name = call["name"]
                tool = tools.get(name)
                try:
                    arguments = json.loads(call["arguments"] or "{}")
                except json.JSONDecodeError:
                    arguments = {}
                    result = f"Tool arguments were not valid JSON: {call['arguments'][:200]}"
                    log_id = _log_tool(
                        db, conversation_id=conversation_id, tool=name, arguments={}, requires_permission=False,
                        status="error",
                    )
                    _finish_log(db, log_id, "error", error=result)
                    messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
                    yield sse("tool_result", {"tool": name, "status": "error", "result": result})
                    continue

                if tool is None:
                    result = f"Tool '{name}' is not enabled for this run."
                    log_id = _log_tool(
                        db, conversation_id=conversation_id, tool=name, arguments=arguments,
                        requires_permission=False, status="error",
                    )
                    _finish_log(db, log_id, "error", error=result)
                    messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
                    yield sse("tool_result", {"tool": name, "status": "error", "result": result})
                    continue

                try:
                    validate_arguments(tool, arguments)
                except AppError as exc:
                    log_id = _log_tool(
                        db, conversation_id=conversation_id, tool=name, arguments=arguments,
                        requires_permission=tool.requires_permission, status="error",
                    )
                    _finish_log(db, log_id, "error", error=exc.message)
                    messages.append({"role": "tool", "tool_call_id": call["id"], "content": exc.message})
                    yield sse("tool_result", {"tool": name, "status": "error", "result": exc.message})
                    continue

                log_id = _log_tool(
                    db, conversation_id=conversation_id, tool=name, arguments=arguments,
                    requires_permission=tool.requires_permission,
                )
                yield sse("tool_call", {"tool": name, "arguments": arguments, "log_id": log_id})

                if tool.requires_permission:
                    request = PermissionRequest(call_id=call["id"], tool=name, arguments=arguments)
                    run.pending[call["id"]] = request
                    yield sse(
                        "permission",
                        {
                            "run_id": run.id,
                            "call_id": call["id"],
                            "tool": name,
                            "arguments": arguments,
                            "timeout_seconds": PERMISSION_TIMEOUT_SECONDS,
                        },
                    )
                    decision = await _await_permission(run, request)
                    if decision != "approved":
                        result = f"User did not approve this action ({decision})."
                        _finish_log(db, log_id, "denied" if decision == "denied" else "cancelled", error=result)
                        messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
                        yield sse("tool_result", {"tool": name, "status": decision, "result": result})
                        if decision == "cancelled":
                            status = "stopped"
                            break
                        continue
                    _finish_log(db, log_id, "approved")

                db.execute("UPDATE tool_logs SET status = 'running' WHERE id = ?", (log_id,))
                try:
                    result = await asyncio.wait_for(
                        tool.handler(arguments, ctx), timeout=settings.agent_tool_timeout_seconds
                    )
                    _finish_log(db, log_id, "complete", result=result)
                    yield sse("tool_result", {"tool": name, "status": "complete", "result": result[:4000]})
                except asyncio.TimeoutError:
                    result = f"Tool timed out after {settings.agent_tool_timeout_seconds}s."
                    _finish_log(db, log_id, "error", error=result)
                    yield sse("tool_result", {"tool": name, "status": "error", "result": result})
                except AppError as exc:
                    result = exc.message
                    _finish_log(db, log_id, "error", error=result)
                    yield sse("tool_result", {"tool": name, "status": "error", "result": result})
                except Exception as exc:
                    logger.exception("Tool %s failed", name)
                    result = sanitize_provider_error(exc)
                    _finish_log(db, log_id, "error", error=result)
                    yield sse("tool_result", {"tool": name, "status": "error", "result": result})

                messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})

            if status == "stopped":
                break
        else:
            yield sse("notice", {"message": f"Reached the {MAX_STEPS}-step limit. Stopping the agent loop."})
    except asyncio.CancelledError:
        status = "stopped"
        raise
    except Exception as exc:
        logger.exception("Agent run failed")
        status = "error"
        error = sanitize_provider_error(exc)
    finally:
        conversations.update_message(
            db, assistant["id"], content=final_text, status=status, error=error
        )
        conversations.touch(db, conversation_id)
        manager.discard(run.id)

    if error:
        yield sse("error", {"message": error, "message_id": assistant["id"]})
    else:
        yield sse(
            "done",
            {
                "run_id": run.id,
                "conversation_id": conversation_id,
                "message_id": assistant["id"],
                "status": status,
                "content": final_text,
            },
        )