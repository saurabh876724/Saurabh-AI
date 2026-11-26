from __future__ import annotations

import logging
from typing import Any, AsyncIterator, Callable, NamedTuple

from openai import AsyncOpenAI, BadRequestError

from app.core.config import Settings
from app.core.errors import NotConfiguredError
from app.providers.base import Completion, StreamEvent, Usage

logger = logging.getLogger(__name__)


class Credentials(NamedTuple):
    api_key: str
    base_url: str
    timeout_seconds: int


CredentialSource = Callable[[Settings], Credentials]


def credentials_for(
    key_field: str, url_field: str, timeout_field: str
) -> CredentialSource:
    def resolve(settings: Settings) -> Credentials:
        return Credentials(
            api_key=getattr(settings, key_field),
            base_url=getattr(settings, url_field),
            timeout_seconds=getattr(settings, timeout_field),
        )

    return resolve


class OpenAICompatibleProvider:
    """One chat gateway that speaks the OpenAI wire protocol.

    Several can be registered at once; the model registry decides which one
    serves a given model ID, so adding a provider is a JSON and settings edit.
    """

    def __init__(
        self,
        settings: Settings,
        name: str,
        label: str,
        key_page: str,
        resolve: CredentialSource,
    ) -> None:
        self.name = name
        self.label = label
        self.key_page = key_page
        self._settings = settings
        self._resolve = resolve
        self._client: AsyncOpenAI | None = None
        self._client_key: tuple[str, str] | None = None

    def is_configured(self) -> bool:
        return bool(self._resolve(self._settings).api_key)

    def update_settings(self, settings: Settings) -> None:
        self._settings = settings

    def _get_client(self) -> AsyncOpenAI:
        creds = self._resolve(self._settings)
        if not creds.api_key:
            raise NotConfiguredError(
                self.label,
                f"Add your API key in Settings -> Providers (create one at {self.key_page}).",
            )
        key = (creds.api_key, creds.base_url)
        if self._client is None or self._client_key != key:
            self._client = AsyncOpenAI(
                api_key=key[0],
                base_url=key[1],
                timeout=creds.timeout_seconds,
                max_retries=1,
            )
            self._client_key = key
        return self._client

    async def list_remote_models(self) -> list[str]:
        client = self._get_client()
        response = await client.models.list()
        return [model.id for model in response.data]

    async def stream(
        self, model: str, messages: list[dict[str, Any]], **params: Any
    ) -> AsyncIterator[StreamEvent]:
        client = self._get_client()
        request: dict[str, Any] = {"model": model, "messages": messages, "stream": True, **params}
        try:
            stream = await client.chat.completions.create(
                **request, stream_options={"include_usage": True}
            )
        except BadRequestError:
            # Not every OpenAI-compatible gateway accepts stream_options.
            logger.info("%s rejected stream_options; retrying without it", self.label)
            stream = await client.chat.completions.create(**request)

        async for chunk in stream:
            if getattr(chunk, "usage", None):
                yield StreamEvent("usage", usage=_usage(chunk.usage))
            if not chunk.choices:
                continue
            choice = chunk.choices[0]
            delta = choice.delta
            if delta and delta.content:
                yield StreamEvent("delta", text=delta.content)
        yield StreamEvent("done")

    async def complete(
        self, model: str, messages: list[dict[str, Any]], **params: Any
    ) -> Completion:
        client = self._get_client()
        response = await client.chat.completions.create(
            model=model, messages=messages, stream=False, **params
        )
        choice = response.choices[0]
        tool_calls = [
            {
                "id": call.id,
                "name": call.function.name,
                "arguments": call.function.arguments,
            }
            for call in (choice.message.tool_calls or [])
        ]
        return Completion(
            text=choice.message.content or "",
            usage=_usage(response.usage) if response.usage else None,
            tool_calls=tool_calls,
            finish_reason=choice.finish_reason,
        )


def _usage(raw: Any) -> Usage:
    return Usage(
        prompt_tokens=getattr(raw, "prompt_tokens", None),
        completion_tokens=getattr(raw, "completion_tokens", None),
        total_tokens=getattr(raw, "total_tokens", None),
    )
