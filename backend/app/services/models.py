from __future__ import annotations

import base64
import io
import time
from typing import Any

from openai import BadRequestError
from PIL import Image

from app.core.errors import AppError, sanitize_provider_error
from app.database.db import Database, utc_now
from app.providers.base import ChatProvider
from app.providers.registry import ModelRegistry

PREFERENCE_ROLES = ("default", "coding", "reasoning", "fast", "vision")


def get_preferences(db: Database) -> dict[str, str | None]:
    rows = db.query("SELECT role, model_id FROM model_preferences")
    stored = {row["role"]: row["model_id"] for row in rows}
    return {role: stored.get(role) for role in PREFERENCE_ROLES}


def set_preference(db: Database, role: str, model_id: str | None, registry: ModelRegistry) -> dict[str, str | None]:
    if role not in PREFERENCE_ROLES:
        raise AppError(f"Unknown preference role '{role}'. Use: {', '.join(PREFERENCE_ROLES)}.")
    if model_id is not None and registry.get(model_id) is None:
        raise AppError(f"Unknown model '{model_id}'.", status_code=404, code="unknown_model")
    if model_id is None:
        db.execute("DELETE FROM model_preferences WHERE role = ?", (role,))
    else:
        db.execute(
            "INSERT INTO model_preferences (role, model_id, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(role) DO UPDATE SET model_id = excluded.model_id, updated_at = excluded.updated_at",
            (role, model_id, utc_now()),
        )
    return get_preferences(db)


def status_map(db: Database) -> dict[str, dict[str, Any]]:
    return {row["model_id"]: row for row in db.query("SELECT * FROM model_status")}


def list_models(db: Database, registry: ModelRegistry, provider: ChatProvider) -> dict[str, Any]:
    statuses = status_map(db)
    models = []
    for spec in registry.all():
        status = statuses.get(spec.id, {})
        capabilities = dict(spec.capabilities)
        for key, column in (("vision", "vision"), ("tool_calls", "tool_calls")):
            if status.get(column) is not None:
                capabilities[key] = bool(status[column])
        models.append(
            {
                **spec.as_dict(),
                "capabilities": capabilities,
                "available": None if status.get("available") is None else bool(status["available"]),
                "verified": status.get("checked_at") is not None,
                "checked_at": status.get("checked_at"),
                "latency_ms": status.get("latency_ms"),
                "error": status.get("error"),
            }
        )
    return {
        "provider": provider.name,
        "configured": provider.is_configured(),
        "families": registry.families(),
        "preferences": get_preferences(db),
        "models": models,
    }


def _probe_image_data_url() -> str:
    buffer = io.BytesIO()
    Image.new("RGB", (16, 16), (220, 30, 30)).save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


async def _call(provider: ChatProvider, model: str, messages: list[dict[str, Any]], **params: Any) -> Any:
    try:
        return await provider.complete(model, messages, **params)
    except BadRequestError:
        # Some gateways reject sampling params; retry with the bare minimum.
        return await provider.complete(model, messages)


def _record(
    db: Database,
    model_id: str,
    *,
    available: bool | None,
    vision: bool | None,
    tool_calls: bool | None,
    latency_ms: int | None,
    error: str | None,
) -> dict[str, Any]:
    record = {
        "model_id": model_id,
        "available": None if available is None else int(available),
        "vision": None if vision is None else int(vision),
        "tool_calls": None if tool_calls is None else int(tool_calls),
        "latency_ms": latency_ms,
        "error": error,
        "source": "probe",
        "checked_at": utc_now(),
    }
    columns = ", ".join(record)
    placeholders = ", ".join("?" for _ in record)
    updates = ", ".join(f"{key} = excluded.{key}" for key in record if key != "model_id")
    db.execute(
        f"INSERT INTO model_status ({columns}) VALUES ({placeholders}) "
        f"ON CONFLICT(model_id) DO UPDATE SET {updates}",
        tuple(record.values()),
    )
    return record


async def probe_model(
    db: Database,
    registry: ModelRegistry,
    provider: ChatProvider,
    model_id: str,
    *,
    check_vision: bool = True,
    check_tools: bool = False,
) -> dict[str, Any]:
    if registry.get(model_id) is None:
        raise AppError(f"Unknown model '{model_id}'.", status_code=404, code="unknown_model")

    available: bool | None = None
    vision: bool | None = None
    tool_calls: bool | None = None
    latency: int | None = None
    error: str | None = None

    started = time.perf_counter()
    try:
        await _call(
            provider,
            model_id,
            [{"role": "user", "content": "Reply with exactly: ok"}],
            max_tokens=8,
            temperature=0,
        )
        available = True
        latency = int((time.perf_counter() - started) * 1000)
    except Exception as exc:
        available = False
        error = sanitize_provider_error(exc)
        latency = int((time.perf_counter() - started) * 1000)

    if available and check_vision:
        try:
            await _call(
                provider,
                model_id,
                [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": "What colour is this image? One word."},
                            {"type": "image_url", "image_url": {"url": _probe_image_data_url()}},
                        ],
                    }
                ],
                max_tokens=8,
            )
            vision = True
        except Exception:
            vision = False

    if available and check_tools:
        try:
            await _call(
                provider,
                model_id,
                [{"role": "user", "content": "What is the weather in Paris? Use the tool."}],
                tools=[
                    {
                        "type": "function",
                        "function": {
                            "name": "get_weather",
                            "description": "Get the current weather for a city.",
                            "parameters": {
                                "type": "object",
                                "properties": {"city": {"type": "string"}},
                                "required": ["city"],
                            },
                        },
                    }
                ],
            )
            tool_calls = True
        except Exception:
            tool_calls = False

    return _record(
        db,
        model_id,
        available=available,
        vision=vision,
        tool_calls=tool_calls,
        latency_ms=latency,
        error=error,
    )