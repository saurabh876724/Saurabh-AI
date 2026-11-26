from __future__ import annotations

import asyncio
import base64
import json
import logging
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Awaitable, Callable

from app.core.config import Settings
from app.core.errors import AppError, NotConfiguredError, sanitize_provider_error
from app.database.db import Database
from app.providers.base import ChatProvider, Usage
from app.providers.registry import ModelRegistry
from app.providers.search import WebSearchProvider
from app.services import conversations, memory
from app.services.files import file_path
from app.services.models import status_map

logger = logging.getLogger(__name__)

BASE_SYSTEM_PROMPT = (
    "You are Saurabh AI, a precise and helpful personal assistant. "
    "Answer clearly, use markdown when it helps, and never invent facts, sources or capabilities. "
    "If you are unsure or lack a tool, say so plainly."
)


def sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@dataclass
class ChatRequest:
    model_id: str
    content: str = ""
    conversation_id: str | None = None
    attachment_ids: list[str] = field(default_factory=list)
    edit_message_id: str | None = None
    regenerate_message_id: str | None = None
    use_memory: bool = True
    use_search: bool = False
    temperature: float | None = None
    max_tokens: int | None = None
    system_prompt: str | None = None


@dataclass
class ChatContext:
    conversation_id: str
    assistant_message_id: str
    model_id: str
    messages: list[dict[str, Any]]
    params: dict[str, Any]
    sources: list[dict[str, str]] = field(default_factory=list)
    notices: list[str] = field(default_factory=list)
    is_first_exchange: bool = False
    title_seed: str = ""


def _load_attachments(db: Database, attachment_ids: list[str]) -> list[dict[str, Any]]:
    if not attachment_ids:
        return []
    placeholders = ", ".join("?" for _ in attachment_ids)
    rows = db.query(f"SELECT * FROM files WHERE id IN ({placeholders})", tuple(attachment_ids))
    found = {row["id"]: row for row in rows}
    missing = [file_id for file_id in attachment_ids if file_id not in found]
    if missing:
        raise AppError("One or more attachments no longer exist.", status_code=404, code="missing_attachment")
    return [found[file_id] for file_id in attachment_ids]


def _document_context(attachments: list[dict[str, Any]], budget: int) -> tuple[str, list[str]]:
    notices: list[str] = []
    chunks: list[str] = []
    used = 0
    for record in attachments:
        if record["kind"] == "image":
            continue
        text = record["extracted_text"]
        if not text:
            notices.append(
                f"{record['original_name']}: no text could be extracted "
                f"({record['extraction_note'] or record['extraction_status']})."
            )
            continue
        header = f"--- Attached file: {record['original_name']} ---"
        if record["extraction_status"] == "partial":
            header += f"\n[PARTIAL EXTRACTION: {record['extraction_note'] or 'content was truncated'}]"
        remaining = budget - used
        if remaining <= len(header) + 40:
            notices.append(f"{record['original_name']}: skipped, prompt budget exhausted.")
            continue
        body = text[: max(remaining - len(header), 0)]
        chunks.append(f"{header}\n{body}")
        used += len(header) + len(body)
    return "\n\n".join(chunks), notices


def _image_parts(attachments: list[dict[str, Any]], settings: Settings) -> list[dict[str, Any]]:
    parts: list[dict[str, Any]] = []
    for record in attachments:
        if record["kind"] != "image":
            continue
        path = file_path(settings, record)
        encoded = base64.b64encode(path.read_bytes()).decode("ascii")
        parts.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:{record['mime_type']};base64,{encoded}"},
            }
        )
    return parts


def _history_messages(db: Database, conversation_id: str, budget: int) -> list[dict[str, Any]]:
    rows = conversations.list_messages(db, conversation_id)
    usable = [
        row
        for row in rows
        if row["role"] in {"user", "assistant"} and row["status"] in {"complete", "stopped"} and row["content"]
    ]
    selected: list[dict[str, Any]] = []
    used = 0
    for row in reversed(usable):
        text = row["content"]
        if row["attachments"]:
            names = ", ".join(a.get("original_name", "file") for a in row["attachments"])
            text = f"[Attached: {names}]\n{text}"
        if used + len(text) > budget and selected:
            break
        selected.append({"role": row["role"], "content": text})
        used += len(text)
    return list(reversed(selected))


def prepare_chat(
    db: Database,
    settings: Settings,
    registry: ModelRegistry,
    provider: ChatProvider,
    request: ChatRequest,
) -> ChatContext:
    spec = registry.get(request.model_id)
    if spec is None:
        raise AppError(f"Unknown model '{request.model_id}'.", status_code=404, code="unknown_model")
    if not spec.enabled:
        raise AppError(f"Model '{request.model_id}' is disabled in the registry.", code="model_disabled")
    if not provider.is_configured():
        raise NotConfiguredError(
            "Coarena",
            "Add your API key in Settings -> Providers before chatting.",
        )

    attachments = _load_attachments(db, request.attachment_ids)
    images = [a for a in attachments if a["kind"] == "image"]
    if images:
        status = status_map(db).get(request.model_id, {})
        if status.get("vision") != 1:
            raise AppError(
                f"'{spec.display_name}' has not been verified for image input. "
                "Run Settings -> Models -> Verify (with vision) or choose a verified vision model.",
                status_code=400,
                code="vision_unverified",
            )

    if request.conversation_id:
        conversation = conversations.get_conversation(db, request.conversation_id)
    else:
        conversation = conversations.create_conversation(db, model_id=request.model_id)
    conversation_id = conversation["id"]

    if attachments:
        db.execute(
            f"UPDATE files SET conversation_id = ? WHERE id IN ({', '.join('?' for _ in attachments)})",
            (conversation_id, *[a["id"] for a in attachments]),
        )

    title_seed = ""
    if request.edit_message_id:
        target = conversations.get_message(db, request.edit_message_id)
        if target["conversation_id"] != conversation_id or target["role"] != "user":
            raise AppError("Only a user message in this conversation can be edited.", code="bad_edit")
        conversations.update_message(db, target["id"], content=request.content)
        conversations.delete_messages_from(db, conversation_id, target["seq"] + 1)
        title_seed = request.content
    elif request.regenerate_message_id:
        target = conversations.get_message(db, request.regenerate_message_id)
        if target["conversation_id"] != conversation_id or target["role"] != "assistant":
            raise AppError("Only an assistant message in this conversation can be regenerated.", code="bad_regenerate")
        conversations.delete_messages_from(db, conversation_id, target["seq"])
    else:
        if not request.content.strip() and not attachments:
            raise AppError("Message is empty.")
        attachment_meta = [
            {
                "id": a["id"],
                "original_name": a["original_name"],
                "kind": a["kind"],
                "mime_type": a["mime_type"],
                "size_bytes": a["size_bytes"],
                "extraction_status": a["extraction_status"],
            }
            for a in attachments
        ]
        conversations.add_message(
            db,
            conversation_id,
            role="user",
            content=request.content,
            attachments=attachment_meta,
        )
        title_seed = request.content

    history = _history_messages(db, conversation_id, settings.max_context_chars * 2)
    if not history:
        raise AppError("There is no user message to respond to.", code="empty_context")

    document_text, notices = _document_context(attachments, settings.max_context_chars)
    system_parts = [request.system_prompt or conversation["system_prompt"] or BASE_SYSTEM_PROMPT]

    if request.use_memory:
        memory_text = memory.memory_prompt(db, conversation["project_id"])
        if memory_text:
            system_parts.append(memory_text)

    if document_text:
        system_parts.append(
            "The user attached the following file content. Answer using it. "
            "If a file is marked PARTIAL, say explicitly that your answer covers only the extracted part.\n\n"
            + document_text
        )

    params: dict[str, Any] = dict(spec.params)
    if request.temperature is not None:
        params["temperature"] = request.temperature
    if request.max_tokens is not None:
        params["max_tokens"] = request.max_tokens

    assistant = conversations.add_message(
        db, conversation_id, role="assistant", content="", model_id=request.model_id, status="streaming"
    )

    image_parts = _image_parts(images, settings)
    if image_parts:
        last = history[-1]
        text = last["content"] if isinstance(last["content"], str) else ""
        history[-1] = {
            "role": "user",
            "content": [{"type": "text", "text": text or "Describe the attached image."}, *image_parts],
        }

    messages = [{"role": "system", "content": "\n\n".join(system_parts)}, *history]

    existing = conversations.list_messages(db, conversation_id)
    is_first = len([m for m in existing if m["role"] == "user"]) == 1

    return ChatContext(
        conversation_id=conversation_id,
        assistant_message_id=assistant["id"],
        model_id=request.model_id,
        messages=messages,
        params=params,
        notices=notices,
        is_first_exchange=is_first,
        title_seed=title_seed,
    )


async def attach_search(
    context: ChatContext,
    search_provider: WebSearchProvider,
    query: str,
) -> None:
    if not search_provider.is_configured():
        context.notices.append(
            "Web search was requested but no search provider is configured, so no internet search was performed."
        )
        return
    try:
        results = await search_provider.search(query[:300])
    except Exception as exc:
        logger.warning("Web search failed: %s", exc)
        context.notices.append(f"Web search failed ({sanitize_provider_error(exc)}). Answering without it.")
        return
    if not results:
        context.notices.append("Web search returned no results.")
        return
    context.sources = [r.as_dict() for r in results]
    lines = []
    for index, result in enumerate(results, start=1):
        body = result.content or result.snippet
        lines.append(f"[{index}] {result.title}\nURL: {result.url}\n{body[:2500]}")
    context.messages.insert(
        1,
        {
            "role": "system",
            "content": (
                "Live web search results are below. Cite them as [n] with their URLs. "
                "Clearly separate what the sources state from your own interpretation. "
                "Do not claim to have browsed anything beyond these results.\n\n" + "\n\n".join(lines)
            ),
        },
    )


async def stream_chat(
    db: Database,
    provider: ChatProvider,
    context: ChatContext,
    *,
    cancel_event: asyncio.Event,
    is_disconnected: Callable[[], Awaitable[bool]] | None = None,
) -> AsyncIterator[str]:
    yield sse(
        "meta",
        {
            "conversation_id": context.conversation_id,
            "message_id": context.assistant_message_id,
            "model_id": context.model_id,
        },
    )
    for notice in context.notices:
        yield sse("notice", {"message": notice})
    if context.sources:
        yield sse("sources", {"sources": context.sources})

    chunks: list[str] = []
    usage: Usage | None = None
    status = "complete"
    error: str | None = None

    try:
        async for event in provider.stream(context.model_id, context.messages, **context.params):
            if cancel_event.is_set():
                status = "stopped"
                break
            if is_disconnected and await is_disconnected():
                status = "stopped"
                break
            if event.kind == "delta":
                chunks.append(event.text)
                yield sse("delta", {"text": event.text})
            elif event.kind == "usage":
                usage = event.usage
                yield sse("usage", usage.as_dict())
    except asyncio.CancelledError:
        status = "stopped"
        raise
    except Exception as exc:
        logger.exception("Chat stream failed for model %s", context.model_id)
        status = "error"
        error = sanitize_provider_error(exc)
    finally:
        text = "".join(chunks)
        conversations.update_message(
            db,
            context.assistant_message_id,
            content=text,
            status=status,
            error=error,
            usage=usage.as_dict() if usage else None,
        )
        if context.is_first_exchange and context.title_seed:
            conversations.update_conversation(
                db, context.conversation_id, title=conversations.derive_title(context.title_seed)
            )
        conversations.touch(db, context.conversation_id)

    if error:
        yield sse("error", {"message": error, "message_id": context.assistant_message_id})
    else:
        final = conversations.get_message(db, context.assistant_message_id)
        yield sse(
            "stopped" if status == "stopped" else "done",
            {
                "message_id": context.assistant_message_id,
                "conversation_id": context.conversation_id,
                "status": status,
                "content": final["content"],
                "usage": final["usage"],
            },
        )