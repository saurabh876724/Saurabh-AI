from __future__ import annotations

import pytest

from app.core.errors import AppError
from app.providers.base import Completion, StreamEvent
from app.providers.gateway import ChatGateway
from app.providers.registry import ModelRegistry

CANTRUST_MODEL = "anthropic/claude-haiku-5.5"
COARENA_MODEL = "gpt-6-luna"


class StubProvider:
    def __init__(self, name: str, label: str, remote: list[str] | None = None) -> None:
        self.name = name
        self.label = label
        self.remote = remote or []
        self.configured = True
        self.seen: list[str] = []
        self.reloaded = 0

    def is_configured(self) -> bool:
        return self.configured

    def update_settings(self, settings) -> None:
        self.reloaded += 1

    async def list_remote_models(self) -> list[str]:
        return list(self.remote)

    async def stream(self, model, messages, **params):
        self.seen.append(model)
        yield StreamEvent("delta", text=f"{self.name}:{model}")

    async def complete(self, model, messages, **params) -> Completion:
        self.seen.append(model)
        return Completion(text=f"{self.name}:{model}")


@pytest.fixture
def registry(settings) -> ModelRegistry:
    settings.ensure_storage()
    return ModelRegistry(settings)


def make_gateway(registry: ModelRegistry, *providers: StubProvider) -> ChatGateway:
    return ChatGateway(list(providers), registry)


def test_bundled_registry_labels_each_models_provider(registry):
    assert registry.get(COARENA_MODEL).provider == "coarena"
    assert registry.get(CANTRUST_MODEL).provider == "cantrust"


async def test_complete_routes_by_model(registry):
    coarena, cantrust = StubProvider("coarena", "Coarena"), StubProvider("cantrust", "CanTrustAI")
    route = make_gateway(registry, coarena, cantrust)

    assert (await route.complete(CANTRUST_MODEL, [])).text == f"cantrust:{CANTRUST_MODEL}"
    assert (await route.complete(COARENA_MODEL, [])).text == f"coarena:{COARENA_MODEL}"
    assert cantrust.seen == [CANTRUST_MODEL]
    assert coarena.seen == [COARENA_MODEL]


async def test_stream_routes_by_model(registry):
    coarena, cantrust = StubProvider("coarena", "Coarena"), StubProvider("cantrust", "CanTrustAI")
    route = make_gateway(registry, coarena, cantrust)

    events = [event.text async for event in route.stream(CANTRUST_MODEL, [])]
    assert events == [f"cantrust:{CANTRUST_MODEL}"]
    assert coarena.seen == []


async def test_remote_models_merges_every_configured_gateway(registry):
    coarena = StubProvider("coarena", "Coarena", remote=[COARENA_MODEL])
    cantrust = StubProvider("cantrust", "CanTrustAI", remote=[CANTRUST_MODEL])
    route = make_gateway(registry, coarena, cantrust)

    assert await route.list_remote_models() == sorted([COARENA_MODEL, CANTRUST_MODEL])


async def test_unconfigured_gateway_is_skipped_when_listing(registry):
    coarena = StubProvider("coarena", "Coarena", remote=[COARENA_MODEL])
    cantrust = StubProvider("cantrust", "CanTrustAI", remote=[CANTRUST_MODEL])
    cantrust.configured = False
    route = make_gateway(registry, coarena, cantrust)

    assert await route.list_remote_models() == [COARENA_MODEL]
    assert route.is_configured() is True


async def test_no_gateway_configured_means_nothing_configured(registry):
    coarena, cantrust = StubProvider("coarena", "Coarena"), StubProvider("cantrust", "CanTrustAI")
    coarena.configured = cantrust.configured = False
    route = make_gateway(registry, coarena, cantrust)

    assert route.is_configured() is False
    assert await route.list_remote_models() == []


async def test_one_unreachable_gateway_does_not_hide_the_other(registry):
    coarena = StubProvider("coarena", "Coarena", remote=[COARENA_MODEL])
    broken = StubProvider("cantrust", "CanTrustAI")

    async def explode() -> list[str]:
        raise RuntimeError("gateway unreachable")

    broken.list_remote_models = explode  # type: ignore[method-assign]
    route = make_gateway(registry, coarena, broken)

    assert await route.list_remote_models() == [COARENA_MODEL]


def test_model_from_an_unregistered_provider_is_refused_clearly(registry):
    route = make_gateway(registry, StubProvider("coarena", "Coarena"))

    with pytest.raises(AppError) as caught:
        route.provider_for(CANTRUST_MODEL)
    assert caught.value.status_code == 503
    assert "cantrust" in caught.value.message.lower()


def test_unknown_model_falls_back_to_the_default_provider(registry):
    route = make_gateway(registry, StubProvider("coarena", "Coarena"))
    assert route.provider_for("not-in-any-registry").name == "coarena"


def test_reload_settings_reaches_every_gateway(registry, settings):
    coarena, cantrust = StubProvider("coarena", "Coarena"), StubProvider("cantrust", "CanTrustAI")
    route = make_gateway(registry, coarena, cantrust)

    route.update_settings(settings)
    assert (coarena.reloaded, cantrust.reloaded) == (1, 1)
