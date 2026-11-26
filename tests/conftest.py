from __future__ import annotations

import io
import sys
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.core.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from app.providers.base import Completion, StreamEvent, Usage  # noqa: E402
from app.providers.gateway import ChatGateway  # noqa: E402

TOKEN = "test-token"


class FakeProvider:
    """Stands in for a chat gateway so tests never touch the network or spend quota."""

    name = "coarena"
    label = "Coarena"
    key_field = "coarena_api_key"

    def __init__(self, configured: bool = True) -> None:
        self.configured = configured
        self.pieces = ["Hello", " world"]
        self.fail: Exception | None = None
        self.vision_supported = True
        self.tool_script: list[list[dict[str, Any]]] = []
        self.calls: list[dict[str, Any]] = []

    def is_configured(self) -> bool:
        return self.configured

    def update_settings(self, settings: Settings) -> None:
        self.configured = bool(getattr(settings, self.key_field))

    async def list_remote_models(self) -> list[str]:
        return ["claude-fable-5", "gpt-6-astra"]

    async def stream(self, model: str, messages: list[dict[str, Any]], **params: Any):
        self.calls.append({"model": model, "messages": messages, "params": params, "stream": True})
        if self.fail:
            raise self.fail
        for piece in self.pieces:
            yield StreamEvent("delta", text=piece)
        yield StreamEvent("usage", usage=Usage(11, 7, 18))
        yield StreamEvent("done")

    async def complete(self, model: str, messages: list[dict[str, Any]], **params: Any) -> Completion:
        self.calls.append({"model": model, "messages": messages, "params": params, "stream": False})
        if self.fail:
            raise self.fail
        has_image = any(
            isinstance(m.get("content"), list)
            and any(p.get("type") == "image_url" for p in m["content"])
            for m in messages
        )
        if has_image and not self.vision_supported:
            from openai import BadRequestError

            raise BadRequestError("model does not accept image input", response=None, body=None)
        if self.tool_script:
            return Completion(text="", tool_calls=self.tool_script.pop(0))
        return Completion(text="".join(self.pieces), usage=Usage(11, 7, 18))


class FakeCantrustProvider(FakeProvider):
    name = "cantrust"
    label = "CanTrustAI"
    key_field = "cantrust_api_key"

    def __init__(self) -> None:
        super().__init__(configured=False)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "notes.txt").write_text("hello workspace", encoding="utf-8")
    return Settings(
        _env_file=None,
        env_file_path=tmp_path / ".env",
        storage_dir=tmp_path / "storage",
        app_token=TOKEN,
        coarena_api_key="",
        agent_workspace=workspace,
        agent_allow_python=False,
        agent_allow_browser=False,
    )


@pytest.fixture
def app(settings: Settings):
    application = create_app(settings)
    fake = FakeProvider()
    cantrust = FakeCantrustProvider()
    # Route through the real gateway so provider selection is under test too.
    application.state.provider = ChatGateway([fake, cantrust], application.state.registry)
    application.state.fake_provider = fake
    application.state.fake_cantrust_provider = cantrust
    return application


@pytest.fixture
def client(app):
    with TestClient(app, headers={"X-App-Token": TOKEN}) as test_client:
        yield test_client


@pytest.fixture
def provider(app) -> FakeProvider:
    return app.state.fake_provider


@pytest.fixture
def cantrust_provider(app) -> FakeCantrustProvider:
    return app.state.fake_cantrust_provider


def auth_headers() -> dict[str, str]:
    return {"X-App-Token": TOKEN}


def make_pdf(text: str = "Report body text") -> bytes:
    import fitz

    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), text)
    data = doc.tobytes()
    doc.close()
    return data


def make_docx(text: str = "Assignment body") -> bytes:
    from docx import Document

    doc = Document()
    doc.add_heading("Title", level=1)
    doc.add_paragraph(text)
    buffer = io.BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


def make_xlsx() -> bytes:
    from openpyxl import Workbook

    wb = Workbook()
    sheet = wb.active
    sheet.append(["Name", "Score"])
    sheet.append(["Ada", 91])
    sheet.append(["Linus", 88])
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def make_pptx() -> bytes:
    from pptx import Presentation

    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "Deck title"
    slide.placeholders[1].text = "First bullet"
    buffer = io.BytesIO()
    prs.save(buffer)
    return buffer.getvalue()


def make_png() -> bytes:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (24, 24), (10, 120, 200)).save(buffer, format="PNG")
    return buffer.getvalue()


def read_sse(response) -> list[tuple[str, dict[str, Any]]]:
    import json

    events: list[tuple[str, dict[str, Any]]] = []
    event_name = ""
    for line in response.text.splitlines():
        if line.startswith("event: "):
            event_name = line[7:]
        elif line.startswith("data: "):
            events.append((event_name, json.loads(line[6:])))
    return events