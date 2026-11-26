from __future__ import annotations

from conftest import TOKEN


def test_health_is_public(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_status_requires_token(client):
    assert client.get("/api/status", headers={"X-App-Token": ""}).status_code == 401
    assert client.get("/api/status", headers={"X-App-Token": "wrong"}).status_code == 401


def test_status_reports_providers_and_counts(client, provider):
    provider.configured = False
    body = client.get("/api/status").json()
    assert body["models_registered"] == 23
    assert body["providers"]["chat"]["configured"] is False
    assert body["providers"]["chat"]["active"] == []
    assert body["providers"]["search"]["configured"] is False
    assert body["providers"]["image"]["configured"] is False
    assert body["counts"]["conversations"] == 0
    assert "nothing leaves this machine" in body["privacy_note"]

    provider.configured = True
    body = client.get("/api/status").json()
    assert body["providers"]["chat"]["active"] == ["coarena"]
    assert "licensed datasets" in body["privacy_note"]


def test_bearer_token_also_accepted(client):
    response = client.get("/api/status", headers={"Authorization": f"Bearer {TOKEN}"})
    assert response.status_code == 200


def test_user_settings_roundtrip(client):
    assert client.get("/api/settings").json()["theme"] is None
    response = client.put("/api/settings", json={"values": {"theme": "light", "unknown_key": "x"}})
    assert response.status_code == 200
    body = client.get("/api/settings").json()
    assert body["theme"] == "light"
    assert "unknown_key" not in body


def test_providers_never_echo_secrets(client):
    response = client.put("/api/providers", json={"coarena_api_key": "sk-super-secret-value-123456"})
    assert response.status_code == 200
    assert "sk-super-secret-value-123456" not in response.text
    body = client.get("/api/providers").json()
    assert body["coarena"]["configured"] is True
    assert "super-secret" not in body["coarena"]["key_hint"]


def test_second_chat_provider_is_persisted_and_masked(client):
    response = client.put(
        "/api/providers",
        json={"cantrust_api_key": "ctai-super-secret-value-123456"},
    )
    assert response.status_code == 200
    assert "ctai-super-secret" not in response.text
    assert "CANTRUST_API_KEY" in response.json()["saved"]

    body = client.get("/api/providers").json()
    assert body["cantrust"]["configured"] is True
    assert "super-secret" not in body["cantrust"]["key_hint"]
    assert body["cantrust"]["base_url"] == "https://api.cantrustai.xyz/v1"

    assert client.get("/api/status").json()["providers"]["chat"]["active"] == ["cantrust"]


def test_unconfigured_features_report_not_configured(client):
    assert client.get("/api/images/status").json()["configured"] is False
    assert client.get("/api/voice/status").json()["stt_provider"] == "browser"
    response = client.post("/api/images/generate", json={"prompt": "a cat"})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "not_configured"