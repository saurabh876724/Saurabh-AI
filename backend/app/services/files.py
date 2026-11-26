from __future__ import annotations

import csv
import io
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import fitz
from docx import Document as DocxDocument
from openpyxl import load_workbook
from pptx import Presentation

from app.core.config import Settings
from app.core.errors import AppError
from app.database.db import Database, utc_now
from app.utils.paths import safe_filename

# extension -> (mime type, kind)
ALLOWED_TYPES: dict[str, tuple[str, str]] = {
    ".pdf": ("application/pdf", "document"),
    ".docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document"),
    ".pptx": ("application/vnd.openxmlformats-officedocument.presentationml.presentation", "document"),
    ".txt": ("text/plain", "text"),
    ".csv": ("text/csv", "spreadsheet"),
    ".xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "spreadsheet"),
    ".png": ("image/png", "image"),
    ".jpg": ("image/jpeg", "image"),
    ".jpeg": ("image/jpeg", "image"),
}

MAX_SPREADSHEET_ROWS = 400


@dataclass
class Extraction:
    text: str
    status: str  # complete | partial | failed | not_applicable
    total_units: int | None = None
    extracted_units: int | None = None
    unit_label: str | None = None
    note: str | None = None


def validate_upload(filename: str, content_type: str | None, size: int, settings: Settings) -> tuple[str, str, str]:
    if size == 0:
        raise AppError("The uploaded file is empty.", code="empty_file")
    if size > settings.max_upload_bytes:
        raise AppError(
            f"File is larger than the {settings.max_upload_mb} MB limit.",
            status_code=413,
            code="file_too_large",
        )
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_TYPES:
        supported = ", ".join(sorted(ALLOWED_TYPES))
        raise AppError(f"Unsupported file type '{ext or filename}'. Supported: {supported}.", code="bad_type")
    mime, kind = ALLOWED_TYPES[ext]
    return ext, mime, kind


def sniff_content(ext: str, data: bytes) -> None:
    """Reject a file whose bytes do not match its claimed extension."""
    signatures = {
        ".pdf": (b"%PDF",),
        ".png": (b"\x89PNG\r\n\x1a\n",),
        ".jpg": (b"\xff\xd8\xff",),
        ".jpeg": (b"\xff\xd8\xff",),
        ".docx": (b"PK\x03\x04",),
        ".xlsx": (b"PK\x03\x04",),
        ".pptx": (b"PK\x03\x04",),
    }
    expected = signatures.get(ext)
    if expected and not data.startswith(expected):
        raise AppError(
            f"The file contents do not match a valid {ext} file.",
            code="content_mismatch",
        )


def extract_text(path: Path, ext: str, max_chars: int) -> Extraction:
    try:
        if ext == ".pdf":
            return _extract_pdf(path, max_chars)
        if ext == ".docx":
            return _extract_docx(path, max_chars)
        if ext == ".pptx":
            return _extract_pptx(path, max_chars)
        if ext == ".xlsx":
            return _extract_xlsx(path, max_chars)
        if ext == ".csv":
            return _extract_csv(path, max_chars)
        if ext == ".txt":
            return _extract_txt(path, max_chars)
        if ext in {".png", ".jpg", ".jpeg"}:
            return Extraction("", "not_applicable", note="Image sent to a vision-capable model.")
    except AppError:
        raise
    except Exception as exc:
        return Extraction("", "failed", note=f"Could not read this file: {type(exc).__name__}.")
    return Extraction("", "failed", note="Unsupported extraction path.")


def _bounded(chunks: list[str], max_chars: int) -> tuple[str, bool]:
    text = "\n".join(chunks)
    if len(text) <= max_chars:
        return text, False
    return text[:max_chars], True


def _extract_pdf(path: Path, max_chars: int) -> Extraction:
    chunks: list[str] = []
    empty_pages = 0
    with fitz.open(path) as doc:
        total = doc.page_count
        for index, page in enumerate(doc, start=1):
            page_text = page.get_text().strip()
            if not page_text:
                empty_pages += 1
            chunks.append(f"[Page {index}]\n{page_text}")
            if sum(len(c) for c in chunks) > max_chars:
                text, _ = _bounded(chunks, max_chars)
                return Extraction(
                    text,
                    "partial",
                    total_units=total,
                    extracted_units=index,
                    unit_label="pages",
                    note=f"Only the first {index} of {total} pages fit in the prompt budget.",
                )
    text, truncated = _bounded(chunks, max_chars)
    notes = []
    if empty_pages:
        notes.append(f"{empty_pages} page(s) had no embedded text (possibly scanned images).")
    if truncated:
        notes.append("Text was cut to fit the prompt budget.")
    return Extraction(
        text,
        "partial" if (truncated or empty_pages == total) else "complete",
        total_units=total,
        extracted_units=total,
        unit_label="pages",
        note=" ".join(notes) or None,
    )


def _extract_docx(path: Path, max_chars: int) -> Extraction:
    doc = DocxDocument(str(path))
    chunks = [p.text for p in doc.paragraphs if p.text.strip()]
    for table in doc.tables:
        for row in table.rows:
            chunks.append(" | ".join(cell.text.strip() for cell in row.cells))
    text, truncated = _bounded(chunks, max_chars)
    return Extraction(
        text,
        "partial" if truncated else "complete",
        total_units=len(doc.paragraphs),
        extracted_units=len(doc.paragraphs),
        unit_label="paragraphs",
        note="Text cut to fit the prompt budget." if truncated else None,
    )


def _extract_pptx(path: Path, max_chars: int) -> Extraction:
    prs = Presentation(str(path))
    chunks: list[str] = []
    for index, slide in enumerate(prs.slides, start=1):
        parts = [f"[Slide {index}]"]
        for shape in slide.shapes:
            if shape.has_text_frame:
                parts.append(shape.text_frame.text)
            if shape.has_table:
                for row in shape.table.rows:
                    parts.append(" | ".join(cell.text for cell in row.cells))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
            parts.append(f"Notes: {slide.notes_slide.notes_text_frame.text}")
        chunks.append("\n".join(p for p in parts if p.strip()))
    text, truncated = _bounded(chunks, max_chars)
    return Extraction(
        text,
        "partial" if truncated else "complete",
        total_units=len(prs.slides),
        extracted_units=len(chunks),
        unit_label="slides",
        note="Text cut to fit the prompt budget." if truncated else None,
    )


def _extract_xlsx(path: Path, max_chars: int) -> Extraction:
    wb = load_workbook(str(path), read_only=True, data_only=True)
    chunks: list[str] = []
    rows_seen = 0
    truncated_rows = False
    total_rows = 0
    for sheet in wb.worksheets:
        chunks.append(f"[Sheet: {sheet.title}]")
        for row in sheet.iter_rows(values_only=True):
            total_rows += 1
            if rows_seen >= MAX_SPREADSHEET_ROWS:
                truncated_rows = True
                break
            if all(value is None for value in row):
                continue
            chunks.append(" | ".join("" if v is None else str(v) for v in row))
            rows_seen += 1
        if truncated_rows:
            break
    wb.close()
    text, truncated_chars = _bounded(chunks, max_chars)
    notes = []
    if truncated_rows:
        notes.append(f"Only the first {rows_seen} rows were read.")
    if truncated_chars:
        notes.append("Text cut to fit the prompt budget.")
    return Extraction(
        text,
        "partial" if (truncated_rows or truncated_chars) else "complete",
        total_units=total_rows,
        extracted_units=rows_seen,
        unit_label="rows",
        note=" ".join(notes) or None,
    )


def _extract_csv(path: Path, max_chars: int) -> Extraction:
    raw = path.read_bytes().decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(raw))
    chunks: list[str] = []
    rows_seen = 0
    truncated_rows = False
    for row in reader:
        if rows_seen >= MAX_SPREADSHEET_ROWS:
            truncated_rows = True
            break
        chunks.append(" | ".join(row))
        rows_seen += 1
    text, truncated_chars = _bounded(chunks, max_chars)
    notes = []
    if truncated_rows:
        notes.append(f"Only the first {rows_seen} rows were read.")
    if truncated_chars:
        notes.append("Text cut to fit the prompt budget.")
    return Extraction(
        text,
        "partial" if (truncated_rows or truncated_chars) else "complete",
        total_units=rows_seen,
        extracted_units=rows_seen,
        unit_label="rows",
        note=" ".join(notes) or None,
    )


def _extract_txt(path: Path, max_chars: int) -> Extraction:
    text = path.read_bytes().decode("utf-8-sig", errors="replace")
    truncated = len(text) > max_chars
    return Extraction(
        text[:max_chars],
        "partial" if truncated else "complete",
        note="Text cut to fit the prompt budget." if truncated else None,
    )


def store_file(
    db: Database,
    settings: Settings,
    *,
    conversation_id: str | None,
    filename: str,
    content_type: str | None,
    data: bytes,
) -> dict[str, Any]:
    ext, mime, kind = validate_upload(filename, content_type, len(data), settings)
    sniff_content(ext, data)

    file_id = uuid.uuid4().hex
    folder = settings.uploads_dir / file_id
    folder.mkdir(parents=True, exist_ok=True)
    stored_name = safe_filename(filename, fallback=f"upload{ext}")
    path = folder / stored_name
    path.write_bytes(data)

    extraction = extract_text(path, ext, settings.max_context_chars)
    record = {
        "id": file_id,
        "conversation_id": conversation_id,
        "original_name": filename,
        "stored_name": stored_name,
        "mime_type": mime,
        "size_bytes": len(data),
        "kind": kind,
        "extraction_status": extraction.status,
        "extracted_text": extraction.text,
        "extracted_chars": len(extraction.text),
        "total_units": extraction.total_units,
        "extracted_units": extraction.extracted_units,
        "unit_label": extraction.unit_label,
        "extraction_note": extraction.note,
        "created_at": utc_now(),
    }
    columns = ", ".join(record)
    placeholders = ", ".join("?" for _ in record)
    db.execute(f"INSERT INTO files ({columns}) VALUES ({placeholders})", tuple(record.values()))
    return public_file(record)


def public_file(record: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in record.items() if key != "extracted_text"}


def file_path(settings: Settings, record: dict[str, Any]) -> Path:
    return settings.uploads_dir / record["id"] / record["stored_name"]