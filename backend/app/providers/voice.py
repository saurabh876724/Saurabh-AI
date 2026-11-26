from __future__ import annotations

import io
from typing import Any

import httpx

from app.core.config import Settings
from app.core.errors import AppError, NotConfiguredError


class VoiceProvider:
    """Server-side STT/TTS. The `browser` option needs no credentials at all."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def update_settings(self, settings: Settings) -> None:
        self._settings = settings

    def status(self) -> dict[str, Any]:
        server_stt = self._settings.stt_provider == "openai" and bool(self._settings.voice_api_key)
        server_tts = self._settings.tts_provider == "openai" and bool(self._settings.voice_api_key)
        return {
            "stt_provider": self._settings.stt_provider,
            "tts_provider": self._settings.tts_provider,
            "stt_configured": server_stt or self._settings.stt_provider == "browser",
            "tts_configured": server_tts or self._settings.tts_provider == "browser",
            "server_stt": server_stt,
            "server_tts": server_tts,
            "tts_voice": self._settings.tts_voice,
            "hint": (
                "Browser speech is active. Set STT_PROVIDER/TTS_PROVIDER=openai plus VOICE_API_KEY "
                "for server-side transcription and synthesis."
                if not (server_stt and server_tts)
                else None
            ),
        }

    async def transcribe(self, audio: bytes, filename: str) -> str:
        if self._settings.stt_provider != "openai" or not self._settings.voice_api_key:
            raise NotConfiguredError(
                "Server speech-to-text",
                "Use the browser microphone, or configure STT_PROVIDER=openai with VOICE_API_KEY.",
            )
        url = f"{self._settings.voice_base_url.rstrip('/')}/audio/transcriptions"
        async with httpx.AsyncClient(timeout=120) as client:
            response = await client.post(
                url,
                headers={"Authorization": f"Bearer {self._settings.voice_api_key}"},
                files={"file": (filename, io.BytesIO(audio), "audio/webm")},
                data={"model": self._settings.stt_model},
            )
        if response.status_code >= 400:
            raise AppError(
                f"Speech-to-text provider returned HTTP {response.status_code}.",
                status_code=502,
                code="stt_error",
            )
        return response.json().get("text", "")

    async def synthesize(self, text: str) -> bytes:
        if self._settings.tts_provider != "openai" or not self._settings.voice_api_key:
            raise NotConfiguredError(
                "Server text-to-speech",
                "Use browser speech, or configure TTS_PROVIDER=openai with VOICE_API_KEY.",
            )
        url = f"{self._settings.voice_base_url.rstrip('/')}/audio/speech"
        async with httpx.AsyncClient(timeout=120) as client:
            response = await client.post(
                url,
                headers={"Authorization": f"Bearer {self._settings.voice_api_key}"},
                json={
                    "model": self._settings.tts_model,
                    "voice": self._settings.tts_voice,
                    "input": text[:4000],
                },
            )
        if response.status_code >= 400:
            raise AppError(
                f"Text-to-speech provider returned HTTP {response.status_code}.",
                status_code=502,
                code="tts_error",
            )
        return response.content