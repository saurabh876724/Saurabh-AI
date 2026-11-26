from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.api.deps import get_db, get_image_provider, get_settings, get_voice_provider
from app.core.config import Settings
from app.core.errors import AppError
from app.core.security import require_app_token
from app.database.db import Database, utc_now
from app.providers.image_gen import ImageGenerationProvider
from app.providers.voice import VoiceProvider
from app.utils.paths import slugify

router = APIRouter(tags=["media"])


class SpeakPayload(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class ImagePayload(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)
    size: str = "1024x1024"
    count: int = Field(default=1, ge=1, le=4)
    conversation_id: str | None = None


@router.get("/voice/status", dependencies=[Depends(require_app_token)])
def voice_status(voice: VoiceProvider = Depends(get_voice_provider)) -> dict[str, Any]:
    return voice.status()


@router.post("/voice/transcribe", dependencies=[Depends(require_app_token)])
async def transcribe(
    audio: UploadFile = File(...),
    voice: VoiceProvider = Depends(get_voice_provider),
) -> dict[str, Any]:
    data = await audio.read()
    if not data:
        raise AppError("Audio upload is empty.")
    if len(data) > 25 * 1024 * 1024:
        raise AppError("Audio exceeds the 25 MB limit.", status_code=413, code="audio_too_large")
    text = await voice.transcribe(data, audio.filename or "audio.webm")
    return {"text": text}


@router.post("/voice/speak", dependencies=[Depends(require_app_token)])
async def speak(
    payload: SpeakPayload, voice: VoiceProvider = Depends(get_voice_provider)
) -> Response:
    audio = await voice.synthesize(payload.text)
    return Response(content=audio, media_type="audio/mpeg")


@router.get("/images/status", dependencies=[Depends(require_app_token)])
def image_status(
    image_provider: ImageGenerationProvider = Depends(get_image_provider),
) -> dict[str, Any]:
    return image_provider.status()


@router.post("/images/generate", dependencies=[Depends(require_app_token)])
async def generate_image(
    payload: ImagePayload,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    image_provider: ImageGenerationProvider = Depends(get_image_provider),
) -> dict[str, Any]:
    images = await image_provider.generate(payload.prompt, size=payload.size, count=payload.count)
    records = []
    for index, image in enumerate(images, start=1):
        extension = "png" if image.mime_type == "image/png" else "jpg"
        file_id = uuid.uuid4().hex
        name = f"{slugify(payload.prompt, fallback='image', max_length=40)}-{file_id[:6]}-{index}.{extension}"
        folder = settings.uploads_dir / file_id
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / name
        path.write_bytes(image.data)
        record = {
            "id": file_id,
            "conversation_id": payload.conversation_id,
            "original_name": name,
            "stored_name": name,
            "mime_type": image.mime_type,
            "size_bytes": len(image.data),
            "kind": "image",
            "extraction_status": "not_applicable",
            "extracted_text": "",
            "extracted_chars": 0,
            "total_units": None,
            "extracted_units": None,
            "unit_label": None,
            "extraction_note": f"Generated image: {payload.prompt[:200]}",
            "created_at": utc_now(),
        }
        columns = ", ".join(record)
        placeholders = ", ".join("?" for _ in record)
        db.execute(f"INSERT INTO files ({columns}) VALUES ({placeholders})", tuple(record.values()))
        records.append(
            {
                "id": record["id"],
                "url": f"/api/files/{record['id']}/download",
                "filename": name,
                "revised_prompt": image.revised_prompt,
            }
        )
    return {"images": records, "provider": image_provider.name}