from __future__ import annotations

import re
from dataclasses import dataclass, field


@dataclass
class Block:
    kind: str  # heading | paragraph | bullets | code | table | hr
    text: str = ""
    level: int = 1
    lang: str = ""
    items: list[str] = field(default_factory=list)
    headers: list[str] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)


_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
_BULLET = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(.*)$")
_FENCE = re.compile(r"^\s*```(\w*)\s*$")
_TABLE_DIVIDER = re.compile(r"^\s*\|?[\s:|-]+\|[\s:|-]*$")
_HR = re.compile(r"^\s*(?:---+|\*\*\*+|___+)\s*$")


def parse_markdown(text: str) -> list[Block]:
    """Parse the markdown subset that document generators can render faithfully."""
    lines = text.replace("\r\n", "\n").split("\n")
    blocks: list[Block] = []
    paragraph: list[str] = []
    bullets: list[str] = []
    index = 0

    def flush_paragraph() -> None:
        nonlocal paragraph
        if paragraph:
            blocks.append(Block("paragraph", text=" ".join(paragraph).strip()))
            paragraph = []

    def flush_bullets() -> None:
        nonlocal bullets
        if bullets:
            blocks.append(Block("bullets", items=bullets))
            bullets = []

    while index < len(lines):
        line = lines[index]

        fence = _FENCE.match(line)
        if fence:
            flush_paragraph()
            flush_bullets()
            index += 1
            code: list[str] = []
            while index < len(lines) and not _FENCE.match(lines[index]):
                code.append(lines[index])
                index += 1
            index += 1
            blocks.append(Block("code", text="\n".join(code), lang=fence.group(1)))
            continue

        if not line.strip():
            flush_paragraph()
            flush_bullets()
            index += 1
            continue

        if _HR.match(line):
            flush_paragraph()
            flush_bullets()
            blocks.append(Block("hr"))
            index += 1
            continue

        heading = _HEADING.match(line)
        if heading:
            flush_paragraph()
            flush_bullets()
            blocks.append(Block("heading", text=heading.group(2).strip(), level=len(heading.group(1))))
            index += 1
            continue

        if line.lstrip().startswith("|") and index + 1 < len(lines) and _TABLE_DIVIDER.match(lines[index + 1]):
            flush_paragraph()
            flush_bullets()
            headers = _split_row(line)
            index += 2
            rows: list[list[str]] = []
            while index < len(lines) and lines[index].lstrip().startswith("|"):
                rows.append(_split_row(lines[index]))
                index += 1
            width = len(headers)
            rows = [(row + [""] * width)[:width] for row in rows]
            blocks.append(Block("table", headers=headers, rows=rows))
            continue

        bullet = _BULLET.match(line)
        if bullet:
            flush_paragraph()
            bullets.append(bullet.group(1).strip())
            index += 1
            continue

        flush_bullets()
        paragraph.append(line.strip())
        index += 1

    flush_paragraph()
    flush_bullets()
    return blocks


def _split_row(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


_INLINE = re.compile(r"(\*\*.+?\*\*|__.+?__|\*[^*]+?\*|_[^_]+?_|`[^`]+?`|\[[^\]]+?\]\([^)]+?\))")
_LINK = re.compile(r"\[([^\]]+)\]\(([^)]+)\)")


def inline_runs(text: str) -> list[tuple[str, bool, bool, bool]]:
    """Split inline markdown into (text, bold, italic, code) runs."""
    runs: list[tuple[str, bool, bool, bool]] = []
    for piece in _INLINE.split(text):
        if not piece:
            continue
        if piece.startswith(("**", "__")) and piece.endswith(("**", "__")) and len(piece) > 4:
            runs.append((piece[2:-2], True, False, False))
        elif piece.startswith("`") and piece.endswith("`") and len(piece) > 2:
            runs.append((piece[1:-1], False, False, True))
        elif piece.startswith(("*", "_")) and piece.endswith(("*", "_")) and len(piece) > 2:
            runs.append((piece[1:-1], False, True, False))
        else:
            link = _LINK.fullmatch(piece)
            if link:
                runs.append((f"{link.group(1)} ({link.group(2)})", False, False, False))
            else:
                runs.append((piece, False, False, False))
    return runs


def plain_text(text: str) -> str:
    return "".join(run[0] for run in inline_runs(text))


def blocks_to_text(blocks: list[Block]) -> str:
    out: list[str] = []
    for block in blocks:
        if block.kind == "heading":
            out.append(plain_text(block.text))
        elif block.kind == "paragraph":
            out.append(plain_text(block.text))
        elif block.kind == "bullets":
            out.extend(f"- {plain_text(item)}" for item in block.items)
        elif block.kind == "code":
            out.append(block.text)
        elif block.kind == "table":
            out.append(" | ".join(block.headers))
            out.extend(" | ".join(row) for row in block.rows)
    return "\n\n".join(out)