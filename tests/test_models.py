from __future__ import annotations

import pytest

from app.providers.registry import ModelRegistry

SPEC_IDS = [
    "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2", "claude-haiku-5-5",
    "claude-opus-5-5", "claude-sonnet-5-5", "gpt-6-astra", "gpt-6-luna",
    "gpt-6-1-sol", "gpt-6-1-terra", "gemini-3-8-flash", "gemini-4-argon",
    "gemini-4-carbon", "deepseek-v4-1-flash-1017", "minimax-m3-1-flash",
    "kimi-k3-1-pro", "hy4", "grok-4-7", "mimo-v2-6-pro", "glm-5-3-flash",
]


def test_registry_contains_every_requested_model(client):
    ids = [model["id"] for model in client.get("/api/models").json()["models"]]
    assert [model_id for model_id in ids if model_id in SPEC_IDS] == SPEC_IDS


def test_models_reflect_provider_configuration(client, provider):
    assert client.get("/api/models").json()["configured"] is True
    provider.configured = False
    assert client.get("/api/models").json()["configured"] is False


def test_capabilities_start_unverified_not_invented(client):
    body = client.get("/api/models").json()
    for model in body["models"]:
        assert model["capabilities"] == {"vision": None, "tool_calls": None, "streaming": None}
        assert model["verified"] is False
        assert model["available"] is None


def test_preferences_roundtrip(client):
    response = client.put("/api/models/preferences", json={"role": "coding", "model_id": "gpt-6-astra"})
    assert response.status_code == 200
    assert response.json()["preferences"]["coding"] == "gpt-6-astra"
    assert client.get("/api/models").json()["preferences"]["coding"] == "gpt-6-astra"


def test_preference_rejects_unknown_model_and_role(client):
    assert client.put("/api/models/preferences", json={"role": "coding", "model_id": "nope"}).status_code == 404
    assert client.put("/api/models/preferences", json={"role": "telepathy", "model_id": "hy4"}).status_code == 400


def test_verify_records_real_probe_results(client, provider):
    response = client.post("/api/models/claude-fable-5/verify?vision=true")
    assert response.status_code == 200
    status = response.json()["status"]
    assert status["available"] == 1
    assert status["vision"] == 1
    assert status["latency_ms"] >= 0

    model = next(m for m in client.get("/api/models").json()["models"] if m["id"] == "claude-fable-5")
    assert model["verified"] is True
    assert model["capabilities"]["vision"] is True


def test_verify_marks_vision_false_when_model_rejects_images(client, provider):
    provider.vision_supported = False
    client.post("/api/models/gemini-4-argon/verify?vision=true")
    model = next(m for m in client.get("/api/models").json()["models"] if m["id"] == "gemini-4-argon")
    assert model["available"] is True
    assert model["capabilities"]["vision"] is False


def test_verify_records_failure_without_leaking_details(client, provider):
    provider.fail = RuntimeError("Authorization: Bearer sk-leaked-key-123")
    response = client.post("/api/models/hy4/verify")
    status = response.json()["status"]
    assert status["available"] == 0
    assert "sk-leaked-key" not in (status["error"] or "")


def test_verify_all_streams_results(client, provider, settings):
    settings.coarena_api_key = "test-key"
    provider.configured = True
    response = client.post(
        "/api/models/verify",
        json={"model_ids": ["claude-fable-5", "gpt-6-astra"], "vision": False},
    )
    assert response.status_code == 200
    assert "event: result" in response.text
    assert "event: done" in response.text


def test_registry_override_adds_model(settings, tmp_path):
    settings.ensure_storage()
    (settings.storage_dir / "models.json").write_text(
        '{"models": [{"id": "my-local-model", "display_name": "My Local", "family": "Local", "vendor": "Me"}]}',
        encoding="utf-8",
    )
    registry = ModelRegistry(settings)
    assert registry.get("my-local-model") is not None
    assert registry.get("claude-fable-5") is not None
    assert "Local" in registry.families()


@pytest.mark.parametrize("model_id", SPEC_IDS)
def test_each_model_is_individually_verifiable(client, provider, model_id):
    response = client.post(f"/api/models/{model_id}/verify?vision=false")
    assert response.status_code == 200
    assert response.json()["status"]["available"] == 1