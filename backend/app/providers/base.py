from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Protocol


@dataclass
class Usage:
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None

    def as_dict(self) -> dict[str, int | None]:
        return {
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "total_tokens": self.total_tokens,
        }


@dataclass
class StreamEvent:
    """One incremental event from a provider. `kind` drives the SSE protocol."""

    kind: str  # delta | usage | done | error
    text: str = ""
    usage: Usage | None = None
    error: str = ""


@dataclass
class Completion:
    text: str
    usage: Usage | None = None
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    finish_reason: str | None = None


class ChatProvider(Protocol):
    name: str

    def is_configured(self) -> bool: ...

    async def list_remote_models(self) -> list[str]: ...

    async def stream(
        self, model: str, messages: list[dict[str, Any]], **params: Any
    ) -> AsyncIterator[StreamEvent]: ...

    async def complete(
        self, model: str, messages: list[dict[str, Any]], **params: Any
    ) -> Completion: ...