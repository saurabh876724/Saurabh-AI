from __future__ import annotations

import re
import unicodedata
from pathlib import Path

from app.core.errors import AppError

_SAFE_NAME = re.compile(r"[^A-Za-z0-9._ -]+")


def safe_filename(name: str, *, fallback: str = "file") -> str:
    """Strip directory components and characters that are unsafe on Windows."""
    base = Path(name.replace("\\", "/")).name
    base = unicodedata.normalize("NFKD", base).encode("ascii", "ignore").decode("ascii")
    base = _SAFE_NAME.sub("_", base).strip(" .")
    base = re.sub(r"\s+", " ", base)
    if not base:
        base = fallback
    stem, dot, ext = base.rpartition(".")
    if dot and len(ext) <= 10:
        return f"{stem[:80]}.{ext.lower()}"
    return base[:80]


def resolve_within(root: Path, relative: str) -> Path:
    """Resolve a relative path and refuse anything escaping the sandbox root."""
    root = root.resolve()
    candidate = (root / relative).resolve()
    if candidate != root and root not in candidate.parents:
        raise AppError("Path is outside the approved workspace.", status_code=403, code="path_denied")
    return candidate


def slugify(text: str, *, fallback: str = "document", max_length: int = 60) -> str:
    base = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    base = re.sub(r"[^A-Za-z0-9]+", "-", base).strip("-").lower()
    return (base[:max_length].rstrip("-") or fallback)