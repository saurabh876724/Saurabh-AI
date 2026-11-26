from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import Settings
from app.core.errors import AppError, NotConfiguredError


@dataclass
class GeneratedImage:
    data: bytes
    mime_type: str
    revised_prompt: str | None = None


class ImageGenerationProvider:
    """Image generation is a separate concern from Coarena chat.

    Coarena documents image *input* on some models but no image generation
    endpoint, so this layer talks to a real image API and stays explicitly
    unconfigured until the user supplies one.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def update_settings(self, settings: Settings) -> None:
        self._settings = settings

    @property
    def name(self) -> str:
        return self._settings.image_provider

    def is_configured(self) -> bool:
        return self.name == "openai" and bool(self._settings.image_api_key)

    def status(self) -> dict[str, Any]:
        return {
            "provider": self.name,
            "configured": self.is_configured(),
            "model": self._settings.image_model if self.is_configured() else None,
            "hint": (
                "Set IMAGE_PROVIDER=openai and IMAGE_API_KEY in .env, or use Settings -> Providers."
                if not self.is_configured()
                else None
            ),
        }

    async def generate(self, prompt: str, *, size: str = "1024x1024", count: int = 1) -> list[GeneratedImage]:
        if not self.is_configured():
            raise NotConfiguredError(
                "Image generation",
                "Coarena does not provide image generation. Configure a dedicated image provider first.",
            )
        url = f"{self._settings.image_base_url.rstrip('/')}/images/generations"
        payload = {
            "model": self._settings.image_model,
            "prompt": prompt,
            "size": size,
            "n": max(1, min(count, 4)),
        }
        async with httpx.AsyncClient(timeout=180) as client:
            response = await client.post(
                url,
                json=payload,
                headers={"Authorization": f"Bearer {self._settings.image_api_key}"},
            )
        if response.status_code >= 400:
            raise AppError(
                f"Image provider returned HTTP {response.status_code}. Check the key, model and quota.",
                status_code=502,
                code="image_provider_error",
            )
        body = response.json()
        images: list[GeneratedImage] = []
        for item in body.get("data", []):
            if item.get("b64_json"):
                images.append(
                    GeneratedImage(
                        data=base64.b64decode(item["b64_json"]),
                        mime_type="image/png",
                        revised_prompt=item.get("revised_prompt"),
                    )
                )
            elif item.get("url"):
                async with httpx.AsyncClient(timeout=180) as client:
                    fetched = await client.get(item["url"])
                fetched.raise_for_status()
                images.append(
                    GeneratedImage(
                        data=fetched.content,
                        mime_type=fetched.headers.get("content-type", "image/png"),
                        revised_prompt=item.get("revised_prompt"),
                    )
                )
        if not images:
            raise AppError("Image provider returned no images.", status_code=502, code="image_empty")
        return images