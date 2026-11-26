from __future__ import annotations

import uuid
from typing import Any

from app.core.errors import AppError
from app.database.db import Database, utc_now

MEMORY_ENABLED_KEY = "memory_enabled"
VALID_KINDS = ("preference", "fact", "instruction", "context")
VALID_SCOPES = ("global", "project")


def is_enabled(db: Database) -> bool:
    row = db.query_one("SELECT value FROM settings WHERE key = ?", (MEMORY_ENABLED_KEY,))
    return (row["value"] if row else "1") == "1"


def set_enabled(db: Database, enabled: bool) -> bool:
    now = utc_now()
    db.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        (MEMORY_ENABLED_KEY, "1" if enabled else "0", now),
    )
    return enabled


def list_memories(
    db: Database,
    *,
    scope: str | None = None,
    project_id: str | None = None,
    enabled_only: bool = False,
) -> list[dict[str, Any]]:
    sql = "SELECT * FROM memories WHERE 1=1"
    params: list[Any] = []
    if scope:
        sql += " AND scope = ?"
        params.append(scope)
    if project_id:
        sql += " AND (project_id = ? OR scope = 'global')"
        params.append(project_id)
    if enabled_only:
        sql += " AND enabled = 1"
    sql += " ORDER BY created_at DESC"
    return db.query(sql, params)


def create_memory(
    db: Database,
    *,
    content: str,
    kind: str = "fact",
    scope: str = "global",
    project_id: str | None = None,
) -> dict[str, Any]:
    content = content.strip()
    if not content:
        raise AppError("Memory content cannot be empty.")
    if kind not in VALID_KINDS:
        raise AppError(f"kind must be one of: {', '.join(VALID_KINDS)}.")
    if scope not in VALID_SCOPES:
        raise AppError(f"scope must be one of: {', '.join(VALID_SCOPES)}.")
    if scope == "project" and not project_id:
        raise AppError("Project-scoped memory needs a project_id.")
    now = utc_now()
    record = {
        "id": uuid.uuid4().hex,
        "scope": scope,
        "project_id": project_id if scope == "project" else None,
        "kind": kind,
        "content": content,
        "enabled": 1,
        "created_at": now,
        "updated_at": now,
    }
    columns = ", ".join(record)
    placeholders = ", ".join("?" for _ in record)
    db.execute(f"INSERT INTO memories ({columns}) VALUES ({placeholders})", tuple(record.values()))
    return record


def update_memory(db: Database, memory_id: str, **fields: Any) -> dict[str, Any]:
    allowed = {"content", "kind", "enabled", "scope", "project_id"}
    updates = {k: v for k, v in fields.items() if k in allowed and v is not None}
    if "kind" in updates and updates["kind"] not in VALID_KINDS:
        raise AppError(f"kind must be one of: {', '.join(VALID_KINDS)}.")
    if "content" in updates:
        updates["content"] = updates["content"].strip()
        if not updates["content"]:
            raise AppError("Memory content cannot be empty.")
    if updates:
        updates["updated_at"] = utc_now()
        assignments = ", ".join(f"{key} = ?" for key in updates)
        db.execute(f"UPDATE memories SET {assignments} WHERE id = ?", (*updates.values(), memory_id))
    row = db.query_one("SELECT * FROM memories WHERE id = ?", (memory_id,))
    if not row:
        raise AppError("Memory not found.", status_code=404, code="not_found")
    return row


def delete_memory(db: Database, memory_id: str) -> None:
    if not db.execute("DELETE FROM memories WHERE id = ?", (memory_id,)):
        raise AppError("Memory not found.", status_code=404, code="not_found")


def memory_prompt(db: Database, project_id: str | None = None) -> str:
    """Long-term memory is only ever what the user explicitly saved."""
    if not is_enabled(db):
        return ""
    rows = list_memories(db, project_id=project_id, enabled_only=True)
    if not rows:
        return ""
    lines = [f"- [{row['kind']}] {row['content']}" for row in rows]
    return "Saved user memory (apply when relevant):\n" + "\n".join(lines)