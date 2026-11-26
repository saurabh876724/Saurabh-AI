from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.api.deps import get_db
from app.core.security import require_app_token
from app.database.db import Database
from app.services import memory

router = APIRouter(prefix="/memory", tags=["memory"])


class MemoryPayload(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    kind: str = "fact"
    scope: str = "global"
    project_id: str | None = None


class MemoryUpdate(BaseModel):
    content: str | None = None
    kind: str | None = None
    enabled: bool | None = None


class MemoryToggle(BaseModel):
    enabled: bool


@router.get("", dependencies=[Depends(require_app_token)])
def list_memories(
    scope: str | None = Query(default=None),
    project_id: str | None = Query(default=None),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    return {
        "enabled": memory.is_enabled(db),
        "memories": memory.list_memories(db, scope=scope, project_id=project_id),
    }


@router.post("", dependencies=[Depends(require_app_token)])
def create_memory(payload: MemoryPayload, db: Database = Depends(get_db)) -> dict[str, Any]:
    return memory.create_memory(
        db,
        content=payload.content,
        kind=payload.kind,
        scope=payload.scope,
        project_id=payload.project_id,
    )


@router.patch("/{memory_id}", dependencies=[Depends(require_app_token)])
def update_memory(
    memory_id: str, payload: MemoryUpdate, db: Database = Depends(get_db)
) -> dict[str, Any]:
    return memory.update_memory(db, memory_id, **payload.model_dump(exclude_none=True))


@router.delete("/{memory_id}", dependencies=[Depends(require_app_token)])
def delete_memory(memory_id: str, db: Database = Depends(get_db)) -> dict[str, Any]:
    memory.delete_memory(db, memory_id)
    return {"deleted": memory_id}


@router.put("/status", dependencies=[Depends(require_app_token)])
def set_status(payload: MemoryToggle, db: Database = Depends(get_db)) -> dict[str, Any]:
    return {"enabled": memory.set_enabled(db, payload.enabled)}