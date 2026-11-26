from __future__ import annotations

import pytest
from conftest import TOKEN

from app.core.errors import sanitize_provider_error
from app.utils.paths import resolve_within, safe_filename, slugify


def test_memory_crud(client):
    created = client.post("/api/memory", json={"content": "Prefers SI units", "kind": "preference"}).json()
    assert created["enabled"] == 1
    listed = client.get("/api/memory").json()
    assert listed["enabled"] is True
    assert listed["memories"][0]["id"] == created["id"]

    updated = client.patch(f"/api/memory/{created['id']}", json={"content": "Prefers imperial"}).json()
    assert updated["content"] == "Prefers imperial"

    disabled = client.patch(f"/api/memory/{created['id']}", json={"enabled": False}).json()
    assert disabled["enabled"] == 0

    assert client.delete(f"/api/memory/{created['id']}").status_code == 200
    assert client.delete(f"/api/memory/{created['id']}").status_code == 404


def test_memory_validation(client):
    assert client.post("/api/memory", json={"content": "   "}).status_code in {400, 422}
    assert client.post("/api/memory", json={"content": "x", "kind": "secret"}).status_code == 400
    assert client.post("/api/memory", json={"content": "x", "scope": "project"}).status_code == 400


def test_global_memory_toggle(client):
    assert client.put("/api/memory/status", json={"enabled": False}).json()["enabled"] is False
    assert client.get("/api/memory").json()["enabled"] is False
    assert client.put("/api/memory/status", json={"enabled": True}).json()["enabled"] is True


def test_project_scoped_memory(client):
    project = client.post("/api/projects", json={"name": "Research"}).json()
    client.post(
        "/api/memory",
        json={"content": "Dataset is COCO", "scope": "project", "project_id": project["id"], "kind": "context"},
    )
    client.post("/api/memory", json={"content": "Global fact"})
    scoped = client.get(f"/api/memory?project_id={project['id']}").json()["memories"]
    assert {m["content"] for m in scoped} == {"Dataset is COCO", "Global fact"}


@pytest.mark.parametrize(
    "path",
    [
        "/api/status",
        "/api/models",
        "/api/conversations",
        "/api/files",
        "/api/documents",
        "/api/memory",
        "/api/agent/tools",
        "/api/providers",
    ],
)
def test_protected_endpoints_require_token(client, path):
    response = client.get(path, headers={"X-App-Token": "invalid"})
    assert response.status_code == 401


def test_health_stays_public(client):
    assert client.get("/api/health", headers={"X-App-Token": ""}).status_code == 200


def test_payload_size_limit(client, settings):
    settings.max_upload_mb = 1
    response = client.post(
        "/api/files/upload",
        files={"file": ("big.txt", b"x" * (2 * 1024 * 1024), "text/plain")},
    )
    assert response.status_code in {413, 400}


@pytest.mark.parametrize(
    "name,expected",
    [
        ("../../etc/passwd", "passwd"),
        ("..\\..\\windows\\system32\\config", "config"),
        ("report<final>.pdf", "report_final_.pdf"),
        ("   ", "file"),
        ("a" * 200 + ".txt", "a" * 80 + ".txt"),
    ],
)
def test_safe_filename(name, expected):
    assert safe_filename(name) == expected


def test_resolve_within_blocks_escape(tmp_path):
    from app.core.errors import AppError

    assert resolve_within(tmp_path, "sub/file.txt") == (tmp_path / "sub" / "file.txt").resolve()
    with pytest.raises(AppError):
        resolve_within(tmp_path, "../outside.txt")
    with pytest.raises(AppError):
        resolve_within(tmp_path, "sub/../../outside.txt")


def test_slugify():
    assert slugify("Hello, World! 2026") == "hello-world-2026"
    assert slugify("!!!") == "document"


class FakeStatusError(Exception):
    def __init__(self, status_code):
        self.status_code = status_code


@pytest.mark.parametrize(
    "status,fragment",
    [
        (401, "API key"),
        (404, "not found"),
        (429, "rate limit"),
        (500, "internal error"),
    ],
)
def test_provider_errors_are_sanitized(status, fragment):
    message = sanitize_provider_error(FakeStatusError(status))
    assert fragment.lower() in message.lower()


def test_secrets_never_appear_in_sanitized_error():
    class Leaky(Exception):
        status_code = 400

    error = Leaky("request failed with key sk-abcdef123456 and url https://internal")
    message = sanitize_provider_error(error)
    assert "sk-abcdef" not in message
    assert "internal" not in message


def test_payment_required_surfaces_the_provider_plan_message():
    class Billing(Exception):
        status_code = 402
        body = {
            "message": "Claude Fable 5 is not part of the free tier. Free accounts can use GPT-6 Luna.",
            "type": "insufficient_quota",
            "code": "payment_required",
        }

    message = sanitize_provider_error(Billing())
    assert "not part of the free tier" in message
    assert "GPT-6 Luna" in message


def test_payment_required_without_a_body_still_explains_itself():
    message = sanitize_provider_error(FakeStatusError(402))
    assert "plan" in message.lower()
    assert "backend log" not in message.lower()


def test_provider_detail_is_capped_and_ignores_non_text_bodies():
    class Verbose(Exception):
        status_code = 402
        body = {"message": "x" * 5000}

    assert len(sanitize_provider_error(Verbose())) == 400

    class OddBody(Exception):
        status_code = 402
        body = {"message": None}

    assert "plan" in sanitize_provider_error(OddBody()).lower()


def test_payment_required_reads_a_non_json_body():
    class PlainText(Exception):
        status_code = 402
        body = "Insufficient credits for this model."

    assert sanitize_provider_error(PlainText()) == "Insufficient credits for this model."


def test_payment_required_survives_the_real_sdk_error_path():
    """Guards the body shape: the SDK unwraps the ``error`` envelope for us."""
    import httpx
    from openai import OpenAI

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            402,
            json={"error": {"message": "Free accounts can use GPT-6 Luna.", "code": "payment_required"}},
        )

    client = OpenAI(
        api_key="test-key",
        base_url="https://provider.invalid/v1",
        http_client=httpx.Client(transport=httpx.MockTransport(handler)),
    )
    with pytest.raises(Exception) as caught:
        client.chat.completions.create(model="paid-model", messages=[{"role": "user", "content": "hi"}])

    assert "GPT-6 Luna" in sanitize_provider_error(caught.value)


def test_token_is_not_exposed_by_any_endpoint(client):
    for path in ["/api/status", "/api/providers", "/api/settings", "/api/models"]:
        assert TOKEN not in client.get(path).text


LOCAL_PEER = ("127.0.0.1", 50000)


def test_session_cookie_unlocks_the_bundled_ui(app):
    from fastapi.testclient import TestClient

    with TestClient(app, base_url="http://127.0.0.1", client=LOCAL_PEER) as browser:
        assert browser.get("/api/status").status_code == 401
        opened = browser.post("/api/session")
        assert opened.status_code == 200
        cookie = opened.headers["set-cookie"]
        assert "HttpOnly" in cookie
        assert "samesite=strict" in cookie.lower()
        assert TOKEN not in opened.text
        assert browser.get("/api/status").status_code == 200


def test_session_refuses_cross_site_origin(app):
    from fastapi.testclient import TestClient

    with TestClient(app, base_url="http://127.0.0.1", client=LOCAL_PEER) as browser:
        response = browser.post("/api/session", headers={"Origin": "https://evil.example"})
        assert response.status_code == 403
        assert browser.get("/api/status").status_code == 401


def test_session_refuses_non_loopback_client(app):
    from fastapi.testclient import TestClient

    with TestClient(app, base_url="http://127.0.0.1", client=("203.0.113.9", 5555)) as remote:
        assert remote.post("/api/session").status_code == 403


def test_session_refuses_non_loopback_host_header(app):
    from fastapi.testclient import TestClient

    with TestClient(app, base_url="http://rebind.example", client=LOCAL_PEER) as browser:
        assert browser.post("/api/session").status_code == 403