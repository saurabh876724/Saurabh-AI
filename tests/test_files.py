from __future__ import annotations

from conftest import make_docx, make_pdf, make_png, make_pptx, make_xlsx


def upload(client, name, data, mime):
    return client.post("/api/files/upload", files={"file": (name, data, mime)})


def test_upload_and_extract_every_supported_type(client):
    cases = [
        ("report.pdf", make_pdf("Quarterly revenue grew"), "application/pdf", "document", "Quarterly revenue grew"),
        ("essay.docx", make_docx("Thesis paragraph"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document", "Thesis paragraph"),
        ("deck.pptx", make_pptx(), "application/vnd.openxmlformats-officedocument.presentationml.presentation", "document", "Deck title"),
        ("data.xlsx", make_xlsx(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "spreadsheet", "Ada"),
        ("notes.txt", b"plain text body", "text/plain", "text", "plain text body"),
        ("rows.csv", b"a,b\n1,2\n", "text/csv", "spreadsheet", "1 | 2"),
    ]
    for name, data, mime, kind, expected in cases:
        response = upload(client, name, data, mime)
        assert response.status_code == 200, name
        body = response.json()
        assert body["kind"] == kind
        assert body["extraction_status"] in {"complete", "partial"}
        detail = client.get(f"/api/files/{body['id']}?include_text=true").json()
        assert expected in detail["extracted_text"], name


def test_pdf_extraction_reports_page_units(client):
    body = upload(client, "report.pdf", make_pdf("Page one text"), "application/pdf").json()
    assert body["unit_label"] == "pages"
    assert body["total_units"] == 1
    detail = client.get(f"/api/files/{body['id']}?include_text=true").json()
    assert "[Page 1]" in detail["extracted_text"]


def test_image_upload_is_not_pretending_to_extract_text(client):
    body = upload(client, "photo.png", make_png(), "image/png").json()
    assert body["kind"] == "image"
    assert body["extraction_status"] == "not_applicable"
    assert body["extracted_chars"] == 0


def test_unsupported_extension_rejected(client):
    response = upload(client, "malware.exe", b"MZ\x90\x00", "application/octet-stream")
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "bad_type"


def test_empty_file_rejected(client):
    assert upload(client, "empty.txt", b"", "text/plain").status_code == 400


def test_oversize_file_rejected(client, settings):
    settings.max_upload_mb = 1
    response = upload(client, "big.txt", b"x" * (1024 * 1024 + 10), "text/plain")
    assert response.status_code == 413


def test_content_must_match_extension(client):
    response = upload(client, "fake.png", b"this is not a png", "image/png")
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "content_mismatch"


def test_traversal_filename_is_neutralised(client, settings):
    response = upload(client, "../../evil.txt", b"payload", "text/plain")
    assert response.status_code == 200
    body = response.json()
    assert ".." not in body["stored_name"]
    assert "/" not in body["stored_name"]
    stored = settings.uploads_dir / body["id"] / body["stored_name"]
    assert stored.is_file()
    assert stored.resolve().is_relative_to(settings.uploads_dir.resolve())


def test_partial_extraction_is_declared(client):
    body = upload(client, "huge.txt", ("line\n" * 20000).encode(), "text/plain").json()
    assert body["extraction_status"] == "partial"
    assert "prompt budget" in body["extraction_note"]


def test_spreadsheet_row_cap_is_declared(client):
    csv_data = ("col\n" + "value\n" * 900).encode()
    body = upload(client, "many.csv", csv_data, "text/csv").json()
    assert body["extraction_status"] == "partial"
    assert body["extracted_units"] == 400
    assert "400 rows" in body["extraction_note"]


def test_download_returns_original_bytes(client):
    data = make_png()
    body = upload(client, "photo.png", data, "image/png").json()
    response = client.get(f"/api/files/{body['id']}/download")
    assert response.status_code == 200
    assert response.content == data


def test_delete_removes_record_and_disk_folder(client, settings):
    body = upload(client, "notes.txt", b"body", "text/plain").json()
    folder = settings.uploads_dir / body["id"]
    assert folder.is_dir()
    assert client.delete(f"/api/files/{body['id']}").status_code == 200
    assert not folder.exists()
    assert client.get(f"/api/files/{body['id']}").status_code == 404


def test_missing_file_returns_404(client):
    assert client.get("/api/files/missing").status_code == 404
    assert client.get("/api/files/missing/download").status_code == 404