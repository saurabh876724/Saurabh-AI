from __future__ import annotations

import asyncio

from conftest import make_png, read_sse
from app.services import chat as chat_service


def stream(client, **payload):
    body = {"model_id": "claude-fable-5", "content": "Hello there"}
    body.update(payload)
    return client.post("/api/chat/stream", json=body)


def test_stream_emits_events_and_persists(client):
    response = stream(client)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = read_sse(response)
    kinds = [kind for kind, _ in events]
    assert kinds[0] == "meta"
    assert "delta" in kinds
    assert "usage" in kinds
    assert kinds[-1] == "done"

    meta = events[0][1]
    done = events[-1][1]
    assert done["content"] == "Hello world"
    assert done["usage"] == {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18}

    stored = client.get(f"/api/conversations/{meta['conversation_id']}").json()
    assert [m["role"] for m in stored["messages"]] == ["user", "assistant"]
    assert stored["messages"][1]["content"] == "Hello world"
    assert stored["messages"][1]["status"] == "complete"
    assert stored["messages"][1]["usage"]["total_tokens"] == 18


def test_first_message_becomes_conversation_title(client):
    response = stream(client, content="Explain quantum tunnelling in simple terms please")
    conversation_id = read_sse(response)[0][1]["conversation_id"]
    title = client.get(f"/api/conversations/{conversation_id}").json()["conversation"]["title"]
    assert title.startswith("Explain quantum tunnelling")
    assert len(title) <= 60


def test_context_includes_previous_turns(client, provider):
    first = stream(client, content="My name is Saurabh")
    conversation_id = read_sse(first)[0][1]["conversation_id"]
    stream(client, content="What is my name?", conversation_id=conversation_id)
    messages = provider.calls[-1]["messages"]
    assert messages[0]["role"] == "system"
    assert [m["content"] for m in messages[1:]] == [
        "My name is Saurabh", "Hello world", "What is my name?"
    ]


def test_unconfigured_provider_is_reported_not_faked(client, provider):
    provider.configured = False
    response = stream(client)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "not_configured"


def test_unknown_model_rejected(client):
    assert stream(client, model_id="gpt-999").status_code == 404


def test_empty_message_rejected(client):
    assert stream(client, content="   ").status_code == 400


def test_provider_failure_is_sanitized_and_recorded(client, provider):
    provider.fail = RuntimeError("Bearer sk-secret-key-abc123 exploded")
    response = stream(client)
    events = read_sse(response)
    assert events[-1][0] == "error"
    assert "sk-secret-key" not in response.text
    message_id = events[0][1]["message_id"]
    conversation_id = events[0][1]["conversation_id"]
    stored = client.get(f"/api/conversations/{conversation_id}").json()
    assistant = next(m for m in stored["messages"] if m["id"] == message_id)
    assert assistant["status"] == "error"
    assert assistant["error"]


def test_regenerate_replaces_previous_answer(client):
    first = stream(client, content="Tell me a fact")
    events = read_sse(first)
    conversation_id = events[0][1]["conversation_id"]
    assistant_id = events[-1][1]["message_id"]

    second = stream(client, regenerate_message_id=assistant_id, conversation_id=conversation_id)
    assert second.status_code == 200
    stored = client.get(f"/api/conversations/{conversation_id}").json()
    assert len(stored["messages"]) == 2
    assert stored["messages"][1]["id"] != assistant_id


def test_edit_user_message_truncates_later_history(client):
    first = stream(client, content="First question")
    conversation_id = read_sse(first)[0][1]["conversation_id"]
    stored = client.get(f"/api/conversations/{conversation_id}").json()
    user_id = stored["messages"][0]["id"]

    stream(client, content="Second question", conversation_id=conversation_id)
    edited = stream(client, content="Corrected question", conversation_id=conversation_id, edit_message_id=user_id)
    assert edited.status_code == 200
    stored = client.get(f"/api/conversations/{conversation_id}").json()
    assert [m["content"] for m in stored["messages"]] == ["Corrected question", "Hello world"]


def test_edit_rejects_assistant_message(client):
    first = stream(client)
    events = read_sse(first)
    response = stream(
        client,
        conversation_id=events[0][1]["conversation_id"],
        edit_message_id=events[-1][1]["message_id"],
        content="tampered",
    )
    assert response.status_code == 400


def test_stop_endpoint_reports_unknown_message(client):
    assert client.post("/api/chat/stop", json={"message_id": "nope"}).json()["stopped"] is False


async def test_cancel_event_stops_generation_and_keeps_partial(app, provider):
    cancel = asyncio.Event()

    class CancellingProvider(type(provider)):
        async def stream(self, model, messages, **params):
            from app.providers.base import StreamEvent

            yield StreamEvent("delta", text="partial answer")
            cancel.set()
            yield StreamEvent("delta", text=" never delivered")

    app.state.provider = CancellingProvider()
    db = app.state.db
    context = chat_service.prepare_chat(
        db,
        app.state.settings,
        app.state.registry,
        app.state.provider,
        chat_service.ChatRequest(model_id="claude-fable-5", content="long task"),
    )
    chunks = [
        chunk
        async for chunk in chat_service.stream_chat(
            db, app.state.provider, context, cancel_event=cancel
        )
    ]
    assert not any("event: done" in chunk for chunk in chunks)
    assert any("event: stopped" in chunk for chunk in chunks)
    message = db.query_one("SELECT * FROM messages WHERE id = ?", (context.assistant_message_id,))
    assert message["status"] == "stopped"
    assert message["content"] == "partial answer"


def test_memory_is_injected_into_system_prompt(client, provider):
    client.post("/api/memory", json={"content": "User prefers metric units.", "kind": "preference"})
    stream(client)
    system = provider.calls[-1]["messages"][0]["content"]
    assert "metric units" in system


def test_disabled_memory_is_not_injected(client, provider):
    client.post("/api/memory", json={"content": "User prefers metric units."})
    client.put("/api/memory/status", json={"enabled": False})
    stream(client)
    assert "metric units" not in provider.calls[-1]["messages"][0]["content"]


def test_search_without_provider_emits_honest_notice(client):
    response = stream(client, use_search=True)
    events = read_sse(response)
    notices = [data["message"] for kind, data in events if kind == "notice"]
    assert any("no internet search was performed" in notice for notice in notices)
    assert not any(kind == "sources" for kind, _ in events)


def test_image_attachment_requires_verified_vision(client):
    upload = client.post("/api/files/upload", files={"file": ("shot.png", make_png(), "image/png")}).json()
    response = stream(client, content="What is this?", attachment_ids=[upload["id"]])
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "vision_unverified"


def test_verified_vision_model_receives_image_parts(client, provider):
    client.post("/api/models/claude-fable-5/verify?vision=true")
    upload = client.post("/api/files/upload", files={"file": ("shot.png", make_png(), "image/png")}).json()
    response = stream(client, content="What colour?", attachment_ids=[upload["id"]])
    assert response.status_code == 200
    content = provider.calls[-1]["messages"][-1]["content"]
    assert isinstance(content, list)
    assert any(part["type"] == "image_url" for part in content)


def test_document_text_is_injected_with_partial_warning(client, provider):
    long_text = "word " * 20000
    upload = client.post("/api/files/upload", files={"file": ("big.txt", long_text.encode(), "text/plain")}).json()
    assert upload["extraction_status"] == "partial"
    stream(client, content="Summarise", attachment_ids=[upload["id"]])
    system = provider.calls[-1]["messages"][0]["content"]
    assert "big.txt" in system
    assert "PARTIAL EXTRACTION" in system


def test_missing_attachment_rejected(client):
    assert stream(client, attachment_ids=["does-not-exist"]).status_code == 404