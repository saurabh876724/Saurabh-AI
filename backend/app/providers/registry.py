from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.core.config import Settings

BUNDLED_REGISTRY = Path(__file__).resolve().parent / "models.json"

CAPABILITY_KEYS = ("vision", "tool_calls", "streaming")

DEFAULT_PROVIDER = "coarena"


@dataclass
class ModelSpec:
    id: str
    display_name: str
    family: str
    vendor: str
    # None means "not verified yet" - never assume a capability.
    capabilities: dict[str, bool | None] = field(
        default_factory=lambda: {key: None for key in CAPABILITY_KEYS}
    )
    params: dict[str, Any] = field(default_factory=dict)
    enabled: bool = True
    provider: str = DEFAULT_PROVIDER

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "display_name": self.display_name,
            "family": self.family,
            "vendor": self.vendor,
            "provider": self.provider,
            "capabilities": dict(self.capabilities),
            "params": dict(self.params),
            "enabled": self.enabled,
        }


class ModelRegistry:
    """Bundled model list, overridable by storage/models.json.

    Adding a model or a whole provider means editing JSON, not code.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._models: dict[str, ModelSpec] = {}
        self.reload()

    @property
    def override_path(self) -> Path:
        return self._settings.storage_dir / "models.json"

    def reload(self) -> None:
        models: dict[str, ModelSpec] = {}
        for path in (BUNDLED_REGISTRY, self.override_path):
            if not path.exists():
                continue
            payload = json.loads(path.read_text(encoding="utf-8"))
            file_provider = payload.get("provider") or DEFAULT_PROVIDER
            for entry in payload.get("models", []):
                model_id = entry["id"]
                existing = models.get(model_id)
                capabilities = {key: None for key in CAPABILITY_KEYS}
                if existing:
                    capabilities.update(existing.capabilities)
                capabilities.update(
                    {k: v for k, v in entry.get("capabilities", {}).items() if k in CAPABILITY_KEYS}
                )
                models[model_id] = ModelSpec(
                    id=model_id,
                    display_name=entry.get("display_name") or (existing.display_name if existing else model_id),
                    family=entry.get("family") or (existing.family if existing else "Other"),
                    vendor=entry.get("vendor") or (existing.vendor if existing else "Unknown"),
                    capabilities=capabilities,
                    params={**(existing.params if existing else {}), **entry.get("params", {})},
                    enabled=entry.get("enabled", True),
                    provider=entry.get("provider") or (existing.provider if existing else file_provider),
                )
        self._models = models

    def all(self) -> list[ModelSpec]:
        return list(self._models.values())

    def get(self, model_id: str) -> ModelSpec | None:
        return self._models.get(model_id)

    def families(self) -> list[str]:
        seen: list[str] = []
        for spec in self._models.values():
            if spec.family not in seen:
                seen.append(spec.family)
        return seen