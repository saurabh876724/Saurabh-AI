from __future__ import annotations

import io

MARKDOWN = """# Quarterly Report

## Summary

Revenue grew **18%** while costs stayed flat.

- Margin improved
- Churn fell to 2%

| Region | Revenue |
| --- | --- |
| North | 120 |
| South | 95 |

```python
print("hello")
```
"""


def generate(client, fmt, **kwargs):
    payload = {"format": fmt, "title": "Quarterly Report", "markdown": MARKDOWN}
    payload.update(kwargs)
    return client.post("/api/documents/generate", json=payload)


def test_pdf_is_a_real_pdf(client):
    response = generate(client, "pdf")
    assert response.status_code == 200
    record = response.json()
    download = client.get(f"/api/documents/{record['id']}/download")
    assert download.status_code == 200
    assert download.content.startswith(b"%PDF")
    assert record["size_bytes"] == len(download.content)

    import fitz

    with fitz.open(stream=download.content, filetype="pdf") as doc:
        text = "".join(page.get_text() for page in doc)
    assert "Quarterly Report" in text
    assert "Revenue grew" in text
    assert "North" in text


def test_docx_is_a_real_word_file(client):
    record = generate(client, "docx").json()
    content = client.get(f"/api/documents/{record['id']}/download").content
    assert content.startswith(b"PK\x03\x04")

    from docx import Document

    doc = Document(io.BytesIO(content))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "Quarterly Report" in text
    assert "Margin improved" in text
    assert len(doc.tables) == 1
    assert doc.tables[0].cell(1, 0).text == "North"


def test_pptx_is_a_real_presentation(client):
    record = generate(client, "pptx").json()
    content = client.get(f"/api/documents/{record['id']}/download").content
    assert content.startswith(b"PK\x03\x04")

    from pptx import Presentation

    prs = Presentation(io.BytesIO(content))
    assert len(prs.slides) >= 2
    assert prs.slides[0].shapes.title.text == "Quarterly Report"
    all_text = "\n".join(
        shape.text_frame.text
        for slide in prs.slides
        for shape in slide.shapes
        if shape.has_text_frame
    )
    assert "Margin improved" in all_text


def test_xlsx_from_markdown_table(client):
    record = generate(client, "xlsx").json()
    content = client.get(f"/api/documents/{record['id']}/download").content

    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(content))
    sheet = wb.active
    assert sheet["A1"].value == "Region"
    assert sheet["B2"].value == 120
    assert sheet.freeze_panes == "A2"


def test_xlsx_from_explicit_table(client):
    record = generate(
        client,
        "xlsx",
        markdown="",
        table={"headers": ["Item", "Qty"], "rows": [["Bolt", "4"], ["Nut", "9"]]},
    ).json()
    content = client.get(f"/api/documents/{record['id']}/download").content

    from openpyxl import load_workbook

    sheet = load_workbook(io.BytesIO(content)).active
    assert sheet["A2"].value == "Bolt"
    assert sheet["B3"].value == 9


def test_xlsx_without_table_is_rejected(client):
    response = client.post(
        "/api/documents/generate", json={"format": "xlsx", "title": "No table", "markdown": "# Just text"}
    )
    assert response.status_code == 400
    assert "table" in response.json()["error"]["message"].lower()


def test_unsupported_format_rejected(client):
    assert generate(client, "rtf").status_code == 400


def test_empty_content_rejected(client):
    response = client.post("/api/documents/generate", json={"format": "pdf", "title": "Empty"})
    assert response.status_code == 400


def test_filename_is_sensible_and_safe(client):
    record = generate(client, "pdf", title="My Report: Q3 / 2026").json()
    name = record["stored_name"]
    assert name.endswith(".pdf")
    assert "/" not in name and ":" not in name
    assert name.startswith("my-report-q3-2026")


def test_from_message_exports_answer(client):
    from app.services import conversations

    db = client.app.state.db
    conversation = conversations.create_conversation(db)
    message = conversations.add_message(db, conversation["id"], role="assistant", content=MARKDOWN)
    response = client.post(
        "/api/documents/from-message", json={"message_id": message["id"], "format": "docx"}
    )
    assert response.status_code == 200
    assert response.json()["conversation_id"] == conversation["id"]


def test_document_list_and_delete(client, settings):
    record = generate(client, "pdf").json()
    assert client.get("/api/documents").json()["documents"][0]["id"] == record["id"]
    path = settings.documents_dir / record["stored_name"]
    assert path.is_file()
    assert client.delete(f"/api/documents/{record['id']}").status_code == 200
    assert not path.exists()
    assert client.get(f"/api/documents/{record['id']}/download").status_code == 404