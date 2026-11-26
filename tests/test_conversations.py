from __future__ import annotations

from app.main import create_app
from fastapi.testclient import TestClient


def test_conversation_crud(client):
    created = client.post("/api/conversations", json={"title": "Planning", "model_id": "hy4"}).json()
    assert created["title"] == "Planning"

    listed = client.get("/api/conversations").json()["conversations"]
    assert [c["id"] for c in listed] == [created["id"]]

    fetched = client.get(f"/api/conversations/{created['id']}").json()
    assert fetched["conversation"]["id"] == created["id"]
    assert fetched["messages"] == []

    patched = client.patch(f"/api/conversations/{created['id']}", json={"title": "Renamed"}).json()
    assert patched["title"] == "Renamed"

    assert client.delete(f"/api/conversations/{created['id']}").json()["deleted"] == created["id"]
    assert client.get(f"/api/conversations/{created['id']}").status_code == 404


def test_history_persists_across_restart(settings, app):
    conversation = app.state.db
    from app.services import conversations

    record = conversations.create_conversation(conversation, title="Persisted")
    conversations.add_message(conversation, record["id"], role="user", content="remember this")
    conversations.add_message(conversation, record["id"], role="assistant", content="noted")

    restarted = create_app(settings)
    with TestClient(restarted, headers={"X-App-Token": "test-token"}) as client:
        body = client.get(f"/api/conversations/{record['id']}").json()
        assert [m["content"] for m in body["messages"]] == ["remember this", "noted"]
        assert body["conversation"]["title"] == "Persisted"


def test_search_matches_title_and_message_body(client):
    from app.services import conversations

    db = client.app.state.db
    first = conversations.create_conversation(db, title="Budget planning")
    second = conversations.create_conversation(db, title="Holiday ideas")
    conversations.add_message(db, second["id"], role="user", content="Find a cheap flight to Lisbon")

    assert [c["id"] for c in client.get("/api/conversations?search=Budget").json()["conversations"]] == [first["id"]]
    assert [c["id"] for c in client.get("/api/conversations?search=Lisbon").json()["conversations"]] == [second["id"]]
    assert client.get("/api/conversations?search=nonexistent").json()["conversations"] == []


def test_deleting_conversation_cascades_messages(client):
    from app.services import conversations

    db = client.app.state.db
    record = conversations.create_conversation(db)
    conversations.add_message(db, record["id"], role="user", content="hi")
    client.delete(f"/api/conversations/{record['id']}")
    assert db.query("SELECT * FROM messages WHERE conversation_id = ?", (record["id"],)) == []


def test_projects_crud_and_duplicates(client):
    project = client.post("/api/projects", json={"name": "Thesis", "description": "Final year"}).json()
    assert client.get("/api/projects").json()["projects"][0]["name"] == "Thesis"
    assert client.post("/api/projects", json={"name": "Thesis"}).status_code == 409

    conversation = client.post("/api/conversations", json={"project_id": project["id"]}).json()
    assert client.get(f"/api/conversations?project_id={project['id']}").json()["conversations"][0]["id"] == conversation["id"]

    client.delete(f"/api/projects/{project['id']}")
    assert client.get(f"/api/conversations/{conversation['id']}").json()["conversation"]["project_id"] is None


def test_message_edit_rejects_assistant_messages(client):
    from app.services import conversations

    db = client.app.state.db
    record = conversations.create_conversation(db)
    assistant = conversations.add_message(db, record["id"], role="assistant", content="answer")
    response = client.patch(f"/api/conversations/messages/{assistant['id']}", json={"content": "tampered"})
    assert response.status_code == 400


def test_message_edit_updates_user_message(client):
    from app.services import conversations

    db = client.app.state.db
    record = conversations.create_conversation(db)
    user = conversations.add_message(db, record["id"], role="user", content="original")
    response = client.patch(f"/api/conversations/messages/{user['id']}", json={"content": "corrected"})
    assert response.status_code == 200
    assert response.json()["content"] == "corrected"