from __future__ import annotations

import shutil
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import FileResponse

from app.api.deps import get_db, get_settings
from app.core.config import Settings
from app.core.errors import AppError
from app.core.security import require_app_token
from app.database.db import Database
from app.services import files as file_service

router = APIRouter(prefix="/files", tags=["files"])


@router.post("/upload", dependencies=[Depends(require_app_token)])
async def upload(
    file: UploadFile = File(...),
    conversation_id: str | None = Form(default=None),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    data = await file.read()
    record = file_service.store_file(
        db,
        settings,
        conversation_id=conversation_id,
        filename=file.filename or "upload",
        content_type=file.content_type,
        data=data,
    )
    return record


@router.get("", dependencies=[Depends(require_app_token)])
def list_files(
    conversation_id: str | None = Query(default=None),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    if conversation_id:
        rows = db.query(
            "SELECT * FROM files WHERE conversation_id = ? ORDER BY created_at DESC", (conversation_id,)
        )
    else:
        rows = db.query("SELECT * FROM files ORDER BY created_at DESC LIMIT 200")
    return {"files": [file_service.public_file(row) for row in rows]}


@router.get("/{file_id}", dependencies=[Depends(require_app_token)])
def get_file(
    file_id: str,
    include_text: bool = Query(default=False),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    row = db.query_one("SELECT * FROM files WHERE id = ?", (file_id,))
    if not row:
        raise AppError("File not found.", status_code=404, code="not_found")
    return row if include_text else file_service.public_file(row)


@router.get("/{file_id}/download", dependencies=[Depends(require_app_token)])
def download_file(
    file_id: str,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    row = db.query_one("SELECT * FROM files WHERE id = ?", (file_id,))
    if not row:
        raise AppError("File not found.", status_code=404, code="not_found")
    path = file_service.file_path(settings, row)
    if not path.is_file():
        raise AppError("Stored file is missing on disk.", status_code=410, code="file_gone")
    return FileResponse(path, media_type=row["mime_type"], filename=row["original_name"])


@router.delete("/{file_id}", dependencies=[Depends(require_app_token)])
def delete_file(
    file_id: str,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    row = db.query_one("SELECT * FROM files WHERE id = ?", (file_id,))
    if not row:
        raise AppError("File not found.", status_code=404, code="not_found")
    folder = settings.uploads_dir / file_id
    db.execute("DELETE FROM files WHERE id = ?", (file_id,))
    if folder.is_dir():
        shutil.rmtree(folder, ignore_errors=True)
    return {"deleted": file_id}