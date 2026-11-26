from __future__ import annotations

import json
import uuid
from typing import Any

from app.core.errors import AppError
from app.database.db import Database, utc_now

MESSAGE_JSON_FIELDS = ("attachments", "usage")


def _decode_message(row: dict[str, Any]) -> dict[str, Any]:
    for field in MESSAGE_JSON_FIELDS:
        raw = row.get(field)
        if isinstance(raw, str):
            try:
                row[field] = json.loads(raw) if raw else ([] if field == "attachments" else None)
            except json.JSONDecodeError:
                row[field] = [] if field == "attachments" else None
    return row


def create_conversation(
    db: Database,
    *,
    title: str = "New chat",
    model_id: str | None = None,
    project_id: str | None = None,
    system_prompt: str = "",
) -> dict[str, Any]:
    now = utc_now()
    record = {
        "id": uuid.uuid4().hex,
        "title": title,
        "project_id": project_id,
        "model_id": model_id,
        "system_prompt": system_prompt,
        "archived": 0,
        "created_at": now,
        "updated_at": now,
    }
    columns = ", ".join(record)
    placeholders = ", ".join("?" for _ in record)
    db.execute(f"INSERT INTO conversations ({columns}) VALUES ({placeholders})", tuple(record.values()))
    return record


def list_conversations(
    db: Database,
    *,
    search: str = "",
    project_id: str | None = None,
    include_archived: bool = False,
    limit: int = 200,
) -> list[dict[str, Any]]:
    sql = (
        "SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count "
        "FROM conversations c WHERE 1=1"
    )
    params: list[Any] = []
    if not include_archived:
        sql += " AND c.archived = 0"
    if project_id:
        sql += " AND c.project_id = ?"
        params.append(project_id)
    if search:
        sql += " AND (c.title LIKE ? OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ?))"
        params.extend([f"%{search}%", f"%{search}%"])
    sql += " ORDER BY c.updated_at DESC LIMIT ?"
    params.append(limit)
    return db.query(sql, params)


def get_conversation(db: Database, conversation_id: str) -> dict[str, Any]:
    row = db.query_one("SELECT * FROM conversations WHERE id = ?", (conversation_id,))
    if not row:
        raise AppError("Conversation not found.", status_code=404, code="not_found")
    return row


def update_conversation(db: Database, conversation_id: str, **fields: Any) -> dict[str, Any]:
    allowed = {"title", "project_id", "model_id", "system_prompt", "archived"}
    updates = {k: v for k, v in fields.items() if k in allowed and v is not None}
    if updates:
        updates["updated_at"] = utc_now()
        assignments = ", ".join(f"{key} = ?" for key in updates)
        db.execute(
            f"UPDATE conversations SET {assignments} WHERE id = ?",
            (*updates.values(), conversation_id),
        )
    return get_conversation(db, conversation_id)


def delete_conversation(db: Database, conversation_id: str) -> None:
    get_conversation(db, conversation_id)
    db.execute("DELETE FROM conversations WHERE id = ?", (conversation_id,))


def touch(db: Database, conversation_id: str) -> None:
    db.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (utc_now(), conversation_id))


def list_messages(db: Database, conversation_id: str) -> list[dict[str, Any]]:
    rows = db.query(
        "SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq ASC", (conversation_id,)
    )
    return [_decode_message(row) for row in rows]


def get_message(db: Database, message_id: str) -> dict[str, Any]:
    row = db.query_one("SELECT * FROM messages WHERE id = ?", (message_id,))
    if not row:
        raise AppError("Message not found.", status_code=404, code="not_found")
    return _decode_message(row)


def add_message(
    db: Database,
    conversation_id: str,
    *,
    role: str,
    content: str = "",
    model_id: str | None = None,
    attachments: list[dict[str, Any]] | None = None,
    status: str = "complete",
    usage: dict[str, Any] | None = None,
    error: str | None = None,
) -> dict[str, Any]:
    seq_row = db.query_one(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM messages WHERE conversation_id = ?",
        (conversation_id,),
    )
    record = {
        "id": uuid.uuid4().hex,
        "conversation_id": conversation_id,
        "seq": seq_row["next_seq"] if seq_row else 1,
        "role": role,
        "content": content,
        "model_id": model_id,
        "attachments": json.dumps(attachments or []),
        "usage": json.dumps(usage) if usage else None,
        "status": status,
        "error": error,
        "created_at": utc_now(),
    }
    columns = ", ".join(record)
    placeholders = ", ".join("?" for _ in record)
    db.execute(f"INSERT INTO messages ({columns}) VALUES ({placeholders})", tuple(record.values()))
    touch(db, conversation_id)
    return _decode_message(dict(record))


def update_message(db: Database, message_id: str, **fields: Any) -> dict[str, Any]:
    allowed = {"content", "status", "error", "model_id", "usage", "attachments"}
    updates: dict[str, Any] = {}
    for key, value in fields.items():
        if key not in allowed:
            continue
        updates[key] = json.dumps(value) if key in MESSAGE_JSON_FIELDS and value is not None else value
    if updates:
        assignments = ", ".join(f"{key} = ?" for key in updates)
        db.execute(f"UPDATE messages SET {assignments} WHERE id = ?", (*updates.values(), message_id))
    return get_message(db, message_id)


def delete_messages_from(db: Database, conversation_id: str, seq: int) -> int:
    return db.execute(
        "DELETE FROM messages WHERE conversation_id = ? AND seq >= ?", (conversation_id, seq)
    )


def derive_title(content: str) -> str:
    first_line = content.strip().split("\n")[0].strip()
    if len(first_line) > 60:
        return first_line[:57].rstrip() + "..."
    return first_line or "New chat"