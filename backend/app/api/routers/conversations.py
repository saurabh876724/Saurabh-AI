from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.api.deps import get_db
from app.core.errors import AppError
from app.core.security import require_app_token
from app.database.db import Database, utc_now
from app.services import conversations

router = APIRouter(prefix="/conversations", tags=["conversations"])
projects_router = APIRouter(prefix="/projects", tags=["projects"])


class ConversationPayload(BaseModel):
    title: str = "New chat"
    model_id: str | None = None
    project_id: str | None = None
    system_prompt: str = ""


class ConversationUpdate(BaseModel):
    title: str | None = None
    model_id: str | None = None
    project_id: str | None = None
    system_prompt: str | None = None
    archived: bool | None = None


class MessageUpdate(BaseModel):
    content: str = Field(min_length=1)


@router.get("", dependencies=[Depends(require_app_token)])
def list_conversations(
    search: str = Query(default=""),
    project_id: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    return {
        "conversations": conversations.list_conversations(
            db, search=search, project_id=project_id, include_archived=include_archived
        )
    }


@router.post("", dependencies=[Depends(require_app_token)])
def create_conversation(
    payload: ConversationPayload, db: Database = Depends(get_db)
) -> dict[str, Any]:
    return conversations.create_conversation(
        db,
        title=payload.title,
        model_id=payload.model_id,
        project_id=payload.project_id,
        system_prompt=payload.system_prompt,
    )


@router.get("/{conversation_id}", dependencies=[Depends(require_app_token)])
def get_conversation(conversation_id: str, db: Database = Depends(get_db)) -> dict[str, Any]:
    conversation = conversations.get_conversation(db, conversation_id)
    return {
        "conversation": conversation,
        "messages": conversations.list_messages(db, conversation_id),
    }


@router.patch("/{conversation_id}", dependencies=[Depends(require_app_token)])
def update_conversation(
    conversation_id: str, payload: ConversationUpdate, db: Database = Depends(get_db)
) -> dict[str, Any]:
    return conversations.update_conversation(db, conversation_id, **payload.model_dump(exclude_none=True))


@router.delete("/{conversation_id}", dependencies=[Depends(require_app_token)])
def delete_conversation(conversation_id: str, db: Database = Depends(get_db)) -> dict[str, Any]:
    conversations.delete_conversation(db, conversation_id)
    return {"deleted": conversation_id}


@router.patch("/messages/{message_id}", dependencies=[Depends(require_app_token)])
def update_message(
    message_id: str, payload: MessageUpdate, db: Database = Depends(get_db)
) -> dict[str, Any]:
    message = conversations.get_message(db, message_id)
    if message["role"] != "user":
        raise AppError("Only user messages can be edited directly.", code="bad_edit")
    return conversations.update_message(db, message_id, content=payload.content)


class ProjectPayload(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = ""


@projects_router.get("", dependencies=[Depends(require_app_token)])
def list_projects(db: Database = Depends(get_db)) -> dict[str, Any]:
    return {
        "projects": db.query(
            "SELECT p.*, (SELECT COUNT(*) FROM conversations c WHERE c.project_id = p.id) AS conversation_count "
            "FROM projects p ORDER BY p.created_at DESC"
        )
    }


@projects_router.post("", dependencies=[Depends(require_app_token)])
def create_project(payload: ProjectPayload, db: Database = Depends(get_db)) -> dict[str, Any]:
    if db.query_one("SELECT id FROM projects WHERE name = ?", (payload.name,)):
        raise AppError("A project with that name already exists.", status_code=409, code="duplicate")
    record = {
        "id": uuid.uuid4().hex,
        "name": payload.name.strip(),
        "description": payload.description,
        "created_at": utc_now(),
    }
    db.execute(
        "INSERT INTO projects (id, name, description, created_at) VALUES (?, ?, ?, ?)",
        tuple(record.values()),
    )
    return record


@projects_router.delete("/{project_id}", dependencies=[Depends(require_app_token)])
def delete_project(project_id: str, db: Database = Depends(get_db)) -> dict[str, Any]:
    if not db.execute("DELETE FROM projects WHERE id = ?", (project_id,)):
        raise AppError("Project not found.", status_code=404, code="not_found")
    return {"deleted": project_id}