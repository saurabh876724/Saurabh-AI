from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from docx import Document as DocxDocument
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt, RGBColor
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from pptx import Presentation
from pptx.dml.color import RGBColor as PptxRGBColor
from pptx.util import Inches, Pt as PptxPt
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.core.config import Settings
from app.core.errors import AppError
from app.database.db import Database, utc_now
from app.utils.markdown import Block, inline_runs, parse_markdown, plain_text
from app.utils.paths import slugify

SUPPORTED_FORMATS = ("pdf", "docx", "xlsx", "pptx")

ACCENT = "#1F4E79"
MUTED = "#5A6472"


def generate_document(
    db: Database,
    settings: Settings,
    *,
    fmt: str,
    title: str,
    markdown: str = "",
    table: dict[str, Any] | None = None,
    conversation_id: str | None = None,
    message_id: str | None = None,
) -> dict[str, Any]:
    fmt = fmt.lower().lstrip(".")
    if fmt not in SUPPORTED_FORMATS:
        raise AppError(f"Unsupported format '{fmt}'. Use one of: {', '.join(SUPPORTED_FORMATS)}.")
    if not markdown.strip() and not table:
        raise AppError("Provide document content (markdown) or table data.")

    blocks = parse_markdown(markdown) if markdown.strip() else []
    doc_id = uuid.uuid4().hex
    filename = f"{slugify(title, fallback='document')}-{doc_id[:6]}.{fmt}"
    path = settings.documents_dir / filename
    settings.documents_dir.mkdir(parents=True, exist_ok=True)

    if fmt == "pdf":
        _render_pdf(blocks, title, path)
    elif fmt == "docx":
        _render_docx(blocks, title, path)
    elif fmt == "pptx":
        _render_pptx(blocks, title, path)
    else:
        headers, rows = _table_data(table, blocks)
        _render_xlsx(headers, rows, title, path)

    record = {
        "id": doc_id,
        "conversation_id": conversation_id,
        "message_id": message_id,
        "title": title,
        "format": fmt,
        "stored_name": filename,
        "size_bytes": path.stat().st_size,
        "created_at": utc_now(),
    }
    columns = ", ".join(record)
    placeholders = ", ".join("?" for _ in record)
    db.execute(f"INSERT INTO documents ({columns}) VALUES ({placeholders})", tuple(record.values()))
    return record


def _table_data(table: dict[str, Any] | None, blocks: list[Block]) -> tuple[list[str], list[list[str]]]:
    if table and table.get("headers"):
        headers = [str(h) for h in table["headers"]]
        rows = [[str(cell) for cell in row] for row in table.get("rows", [])]
        width = len(headers)
        return headers, [(row + [""] * width)[:width] for row in rows]
    for block in blocks:
        if block.kind == "table":
            return block.headers, block.rows
    raise AppError(
        "XLSX needs a table. Include a markdown table in the content or pass explicit headers and rows."
    )


def _pdf_markup(text: str) -> str:
    out: list[str] = []
    for chunk, bold, italic, code in inline_runs(text):
        safe = escape(chunk)
        if code:
            out.append(f'<font face="Courier" size="9">{safe}</font>')
        elif bold:
            out.append(f"<b>{safe}</b>")
        elif italic:
            out.append(f"<i>{safe}</i>")
        else:
            out.append(safe)
    return "".join(out) or "&nbsp;"


def _pdf_styles() -> dict[str, ParagraphStyle]:
    return {
        "title": ParagraphStyle(
            "DocTitle", fontName="Helvetica-Bold", fontSize=22, leading=27,
            textColor=colors.HexColor(ACCENT), spaceAfter=4,
        ),
        "subtitle": ParagraphStyle(
            "DocSubtitle", fontName="Helvetica", fontSize=9, leading=12,
            textColor=colors.HexColor(MUTED), spaceAfter=14,
        ),
        "h1": ParagraphStyle(
            "H1", fontName="Helvetica-Bold", fontSize=15, leading=19,
            textColor=colors.HexColor(ACCENT), spaceBefore=14, spaceAfter=6,
        ),
        "h2": ParagraphStyle(
            "H2", fontName="Helvetica-Bold", fontSize=12.5, leading=16,
            textColor=colors.HexColor(ACCENT), spaceBefore=11, spaceAfter=5,
        ),
        "h3": ParagraphStyle(
            "H3", fontName="Helvetica-Bold", fontSize=11, leading=14,
            textColor=colors.HexColor("#2E3A46"), spaceBefore=9, spaceAfter=4,
        ),
        "body": ParagraphStyle(
            "Body", fontName="Helvetica", fontSize=10.5, leading=15,
            textColor=colors.HexColor("#1B1F24"), spaceAfter=7,
        ),
        "bullet": ParagraphStyle(
            "Bullet", fontName="Helvetica", fontSize=10.5, leading=15,
            textColor=colors.HexColor("#1B1F24"), leftIndent=12, bulletIndent=2, spaceAfter=3,
        ),
        "code": ParagraphStyle(
            "Code", fontName="Courier", fontSize=8.5, leading=11,
            textColor=colors.HexColor("#1B1F24"),
        ),
        "cell": ParagraphStyle(
            "Cell", fontName="Helvetica", fontSize=9, leading=12,
            textColor=colors.HexColor("#1B1F24"),
        ),
        "cell_head": ParagraphStyle(
            "CellHead", fontName="Helvetica-Bold", fontSize=9, leading=12,
            textColor=colors.white,
        ),
    }


def _render_pdf(blocks: list[Block], title: str, path: Path) -> None:
    styles = _pdf_styles()

    def footer(canvas: Any, doc: Any) -> None:
        canvas.saveState()
        canvas.setStrokeColor(colors.HexColor("#D8DEE6"))
        canvas.setLineWidth(0.5)
        canvas.line(20 * mm, 15 * mm, A4[0] - 20 * mm, 15 * mm)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor(MUTED))
        canvas.drawString(20 * mm, 10 * mm, "Generated by Saurabh AI")
        canvas.drawRightString(A4[0] - 20 * mm, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(
        str(path),
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=20 * mm,
        bottomMargin=22 * mm,
        title=title,
        author="Saurabh AI",
    )
    story: list[Any] = [
        Paragraph(escape(title), styles["title"]),
        Paragraph(f"Generated {utc_now()[:10]}", styles["subtitle"]),
        HRFlowable(width="100%", thickness=1, color=colors.HexColor("#D8DEE6"), spaceAfter=12),
    ]
    story.extend(_pdf_blocks(blocks, styles))
    doc.build(story, onFirstPage=footer, onLaterPages=footer)


def _pdf_blocks(blocks: list[Block], styles: dict[str, ParagraphStyle]) -> list[Any]:
    flow: list[Any] = []
    for block in blocks:
        if block.kind == "heading":
            key = {1: "h1", 2: "h2"}.get(block.level, "h3")
            flow.append(Paragraph(_pdf_markup(block.text), styles[key]))
        elif block.kind == "paragraph":
            flow.append(Paragraph(_pdf_markup(block.text), styles["body"]))
        elif block.kind == "bullets":
            for item in block.items:
                flow.append(Paragraph(_pdf_markup(item), styles["bullet"], bulletText="\u2022"))
            flow.append(Spacer(1, 5))
        elif block.kind == "code":
            code_table = Table([[Preformatted(block.text, styles["code"])]], hAlign="LEFT")
            code_table.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F4F6F8")),
                        ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#D8DEE6")),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                        ("TOPPADDING", (0, 0), (-1, -1), 6),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ]
                )
            )
            flow.extend([code_table, Spacer(1, 8)])
        elif block.kind == "table":
            data = [[Paragraph(_pdf_markup(h), styles["cell_head"]) for h in block.headers]]
            data.extend([Paragraph(_pdf_markup(cell), styles["cell"]) for cell in row] for row in block.rows)
            table = Table(data, repeatRows=1, hAlign="LEFT")
            table.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(ACCENT)),
                        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#C9D2DC")),
                        ("VALIGN", (0, 0), (-1, -1), "TOP"),
                        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F7F9FB")]),
                        ("LEFTPADDING", (0, 0), (-1, -1), 6),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            flow.extend([table, Spacer(1, 10)])
        elif block.kind == "hr":
            flow.append(HRFlowable(width="100%", thickness=0.6, color=colors.HexColor("#D8DEE6"), spaceAfter=10))
    return flow


def _render_docx(blocks: list[Block], title: str, path: Path) -> None:
    doc = DocxDocument()
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)

    heading = doc.add_heading(title, level=0)
    heading.alignment = WD_ALIGN_PARAGRAPH.LEFT
    for run in heading.runs:
        run.font.color.rgb = RGBColor(0x1F, 0x4E, 0x79)

    subtitle = doc.add_paragraph(f"Generated {utc_now()[:10]} · Saurabh AI")
    subtitle.runs[0].font.size = Pt(9)
    subtitle.runs[0].font.color.rgb = RGBColor(0x5A, 0x64, 0x72)

    for block in blocks:
        if block.kind == "heading":
            doc.add_heading(plain_text(block.text), level=min(block.level, 4))
        elif block.kind == "paragraph":
            paragraph = doc.add_paragraph()
            _docx_runs(paragraph, block.text)
        elif block.kind == "bullets":
            for item in block.items:
                paragraph = doc.add_paragraph(style="List Bullet")
                _docx_runs(paragraph, item)
        elif block.kind == "code":
            paragraph = doc.add_paragraph()
            run = paragraph.add_run(block.text)
            run.font.name = "Consolas"
            run.font.size = Pt(9)
        elif block.kind == "table":
            table = doc.add_table(rows=1, cols=len(block.headers))
            table.style = "Light Grid Accent 1"
            for cell, header in zip(table.rows[0].cells, block.headers):
                cell.text = plain_text(header)
                for paragraph in cell.paragraphs:
                    for run in paragraph.runs:
                        run.bold = True
            for row in block.rows:
                cells = table.add_row().cells
                for cell, value in zip(cells, row):
                    cell.text = plain_text(value)
            doc.add_paragraph()
        elif block.kind == "hr":
            doc.add_paragraph("_" * 60)
    doc.save(str(path))


def _docx_runs(paragraph: Any, text: str) -> None:
    for chunk, bold, italic, code in inline_runs(text):
        run = paragraph.add_run(chunk)
        run.bold = bold
        run.italic = italic
        if code:
            run.font.name = "Consolas"
            run.font.size = Pt(9.5)


def _render_xlsx(headers: list[str], rows: list[list[str]], title: str, path: Path) -> None:
    wb = Workbook()
    sheet = wb.active
    sheet.title = slugify(title, fallback="Sheet", max_length=31).replace("-", " ").title()[:31]

    header_fill = PatternFill("solid", fgColor="1F4E79")
    header_font = Font(bold=True, color="FFFFFF", size=11)
    for column, header in enumerate(headers, start=1):
        cell = sheet.cell(row=1, column=column, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(vertical="center", wrap_text=True)

    for row_index, row in enumerate(rows, start=2):
        for column, value in enumerate(row, start=1):
            sheet.cell(row=row_index, column=column, value=_coerce(value))

    for column in range(1, len(headers) + 1):
        width = max(
            [len(str(headers[column - 1]))]
            + [len(str(row[column - 1])) for row in rows if column - 1 < len(row)]
        )
        sheet.column_dimensions[get_column_letter(column)].width = min(max(width + 3, 12), 60)

    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(len(rows) + 1, 2)}"
    wb.save(str(path))


def _coerce(value: str) -> Any:
    text = value.strip()
    try:
        return int(text)
    except ValueError:
        pass
    try:
        return float(text)
    except ValueError:
        return value


def _render_pptx(blocks: list[Block], title: str, path: Path) -> None:
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    title_slide = prs.slides.add_slide(prs.slide_layouts[0])
    title_slide.shapes.title.text = title
    subtitle = title_slide.placeholders[1]
    subtitle.text = f"Generated {utc_now()[:10]} · Saurabh AI"
    for paragraph in title_slide.shapes.title.text_frame.paragraphs:
        for run in paragraph.runs:
            run.font.color.rgb = PptxRGBColor(0x1F, 0x4E, 0x79)
            run.font.size = PptxPt(40)

    buffer: list[Block] = []
    heading = ""

    def flush() -> None:
        nonlocal buffer
        if not buffer:
            return
        slide = prs.slides.add_slide(prs.slide_layouts[1])
        slide.shapes.title.text = heading or title
        body = slide.placeholders[1].text_frame
        body.clear()
        first = True
        for block in buffer:
            texts = (
                block.items
                if block.kind == "bullets"
                else [plain_text(block.text)] if block.kind in {"paragraph", "heading"} else []
            )
            for text in texts:
                paragraph = body.paragraphs[0] if first else body.add_paragraph()
                first = False
                paragraph.text = text[:300]
                paragraph.level = 1 if block.kind == "bullets" else 0
                for run in paragraph.runs:
                    run.font.size = PptxPt(18)
        buffer = []

    weight = 0
    for block in blocks:
        if block.kind == "heading" and block.level <= 2:
            flush()
            heading = plain_text(block.text)
            weight = 0
            continue
        if block.kind == "table":
            flush()
            _pptx_table_slide(prs, block, heading or title)
            weight = 0
            continue
        if block.kind == "code":
            flush()
            _pptx_code_slide(prs, block, heading or title)
            weight = 0
            continue
        buffer.append(block)
        weight += len(block.items) if block.kind == "bullets" else 1
        if weight >= 6:
            flush()
            weight = 0
    flush()

    if len(prs.slides) == 1:
        slide = prs.slides.add_slide(prs.slide_layouts[1])
        slide.shapes.title.text = "Summary"
        slide.placeholders[1].text = "No structured content was supplied for this presentation."
    prs.save(str(path))


def _pptx_table_slide(prs: Any, block: Block, heading: str) -> None:
    slide = prs.slides.add_slide(prs.slide_layouts[5])
    slide.shapes.title.text = heading
    rows = min(len(block.rows), 8) + 1
    cols = max(len(block.headers), 1)
    table = slide.shapes.add_table(rows, cols, Inches(0.6), Inches(1.7), Inches(12.1), Inches(4.8)).table
    for column, header in enumerate(block.headers):
        table.cell(0, column).text = plain_text(header)[:60]
    for row_index, row in enumerate(block.rows[:8], start=1):
        for column, value in enumerate(row):
            table.cell(row_index, column).text = plain_text(value)[:80]


def _pptx_code_slide(prs: Any, block: Block, heading: str) -> None:
    slide = prs.slides.add_slide(prs.slide_layouts[5])
    slide.shapes.title.text = heading
    box = slide.shapes.add_textbox(Inches(0.6), Inches(1.7), Inches(12.1), Inches(4.8))
    frame = box.text_frame
    frame.word_wrap = True
    frame.text = block.text[:1200]
    for paragraph in frame.paragraphs:
        for run in paragraph.runs:
            run.font.name = "Consolas"
            run.font.size = PptxPt(14)