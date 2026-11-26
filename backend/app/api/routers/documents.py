from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.api.deps import get_db, get_settings
from app.core.config import Settings
from app.core.errors import AppError
from app.core.security import require_app_token
from app.database.db import Database
from app.services import conversations, documents

router = APIRouter(prefix="/documents", tags=["documents"])

MEDIA_TYPES = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}


class TablePayload(BaseModel):
    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)


class GeneratePayload(BaseModel):
    format: str
    title: str = Field(min_length=1, max_length=120)
    markdown: str = ""
    table: TablePayload | None = None
    conversation_id: str | None = None
    message_id: str | None = None


class FromMessagePayload(BaseModel):
    message_id: str
    format: str
    title: str | None = None


@router.post("/generate", dependencies=[Depends(require_app_token)])
def generate(
    payload: GeneratePayload,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    return documents.generate_document(
        db,
        settings,
        fmt=payload.format,
        title=payload.title,
        markdown=payload.markdown,
        table=payload.table.model_dump() if payload.table else None,
        conversation_id=payload.conversation_id,
        message_id=payload.message_id,
    )


@router.post("/from-message", dependencies=[Depends(require_app_token)])
def from_message(
    payload: FromMessagePayload,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    message = conversations.get_message(db, payload.message_id)
    if not message["content"].strip():
        raise AppError("That message has no content to export.")
    title = payload.title or conversations.derive_title(message["content"])
    return documents.generate_document(
        db,
        settings,
        fmt=payload.format,
        title=title,
        markdown=message["content"],
        conversation_id=message["conversation_id"],
        message_id=message["id"],
    )


@router.get("", dependencies=[Depends(require_app_token)])
def list_documents(
    conversation_id: str | None = Query(default=None),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    if conversation_id:
        rows = db.query(
            "SELECT * FROM documents WHERE conversation_id = ? ORDER BY created_at DESC",
            (conversation_id,),
        )
    else:
        rows = db.query("SELECT * FROM documents ORDER BY created_at DESC LIMIT 200")
    return {"documents": rows}


@router.get("/{document_id}/download", dependencies=[Depends(require_app_token)])
def download(
    document_id: str,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    row = db.query_one("SELECT * FROM documents WHERE id = ?", (document_id,))
    if not row:
        raise AppError("Document not found.", status_code=404, code="not_found")
    path = settings.documents_dir / row["stored_name"]
    if not path.is_file():
        raise AppError("Generated file is missing on disk.", status_code=410, code="file_gone")
    return FileResponse(
        path,
        media_type=MEDIA_TYPES.get(row["format"], "application/octet-stream"),
        filename=row["stored_name"],
    )


@router.delete("/{document_id}", dependencies=[Depends(require_app_token)])
def delete_document(
    document_id: str,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    row = db.query_one("SELECT * FROM documents WHERE id = ?", (document_id,))
    if not row:
        raise AppError("Document not found.", status_code=404, code="not_found")
    db.execute("DELETE FROM documents WHERE id = ?", (document_id,))
    path = settings.documents_dir / row["stored_name"]
    if path.is_file():
        path.unlink()
    return {"deleted": document_id}