from __future__ import annotations

from typing import Any, AsyncIterator

from app.core.config import Settings
from app.core.errors import AppError
from app.providers.base import ChatProvider, Completion, StreamEvent
from app.providers.registry import DEFAULT_PROVIDER, ModelRegistry


class ChatGateway:
    """Routes each model ID to the provider that serves it.

    Callers keep passing one "provider" around; this decides per request which
    upstream actually receives it, so a second gateway is additive rather than
    a rewrite of the chat path.
    """

    name = "openai-compatible"

    def __init__(self, providers: list[ChatProvider], registry: ModelRegistry) -> None:
        self._by_name = {provider.name: provider for provider in providers}
        self._providers = list(providers)
        self._registry = registry

    @property
    def providers(self) -> list[ChatProvider]:
        return list(self._providers)

    def get(self, provider_name: str) -> ChatProvider | None:
        return self._by_name.get(provider_name)

    def update_settings(self, settings: Settings) -> None:
        for provider in self._providers:
            provider.update_settings(settings)

    def provider_for(self, model_id: str) -> ChatProvider:
        spec = self._registry.get(model_id)
        provider_name = spec.provider if spec else DEFAULT_PROVIDER
        provider = self._by_name.get(provider_name)
        if provider is None:
            raise AppError(
                f"'{model_id}' belongs to the {provider_name} provider, which this app does not have.",
                status_code=503,
                code="provider_unavailable",
            )
        return provider

    def is_configured(self) -> bool:
        return any(provider.is_configured() for provider in self._providers)

    async def list_remote_models(self) -> list[str]:
        ids: list[str] = []
        for provider in self._providers:
            if not provider.is_configured():
                continue
            try:
                ids.extend(await provider.list_remote_models())
            except Exception:
                # One gateway being unreachable must not hide the others' models.
                continue
        return sorted(set(ids))

    async def stream(
        self, model: str, messages: list[dict[str, Any]], **params: Any
    ) -> AsyncIterator[StreamEvent]:
        provider = self.provider_for(model)
        async for event in provider.stream(model, messages, **params):
            yield event

    async def complete(
        self, model: str, messages: list[dict[str, Any]], **params: Any
    ) -> Completion:
        return await self.provider_for(model).complete(model, messages, **params)
