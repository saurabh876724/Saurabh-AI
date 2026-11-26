from __future__ import annotations

import ast
import asyncio
import math
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable

from app.core.config import Settings
from app.core.errors import AppError
from app.database.db import Database
from app.providers.search import WebSearchProvider
from app.services import documents
from app.utils.paths import resolve_within

MAX_TOOL_OUTPUT = 20000


@dataclass
class ToolContext:
    db: Database
    settings: Settings
    search: WebSearchProvider
    conversation_id: str | None = None


@dataclass
class Tool:
    name: str
    description: str
    parameters: dict[str, Any]
    handler: Callable[[dict[str, Any], ToolContext], Awaitable[str]]
    requires_permission: bool = False

    def schema(self) -> dict[str, Any]:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


_ALLOWED_FUNCTIONS = {
    "abs": abs, "round": round, "min": min, "max": max, "sum": sum,
    "sqrt": math.sqrt, "log": math.log, "log10": math.log10, "log2": math.log2,
    "exp": math.exp, "sin": math.sin, "cos": math.cos, "tan": math.tan,
    "asin": math.asin, "acos": math.acos, "atan": math.atan,
    "floor": math.floor, "ceil": math.ceil, "pow": pow, "factorial": math.factorial,
}
_ALLOWED_CONSTANTS = {"pi": math.pi, "e": math.e, "tau": math.tau}
_ALLOWED_OPERATORS = (
    ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow, ast.UAdd, ast.USub
)


def _eval_node(node: ast.AST) -> Any:
    if isinstance(node, ast.Expression):
        return _eval_node(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.Name) and node.id in _ALLOWED_CONSTANTS:
        return _ALLOWED_CONSTANTS[node.id]
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, _ALLOWED_OPERATORS):
        value = _eval_node(node.operand)
        return value if isinstance(node.op, ast.UAdd) else -value
    if isinstance(node, ast.BinOp) and isinstance(node.op, _ALLOWED_OPERATORS):
        left, right = _eval_node(node.left), _eval_node(node.right)
        if isinstance(node.op, ast.Pow) and (abs(right) > 1000 or abs(left) > 1e6):
            raise AppError("Exponent too large for the calculator.", code="calc_overflow")
        if isinstance(node.op, ast.Add):
            return left + right
        if isinstance(node.op, ast.Sub):
            return left - right
        if isinstance(node.op, ast.Mult):
            return left * right
        if isinstance(node.op, ast.Div):
            return left / right
        if isinstance(node.op, ast.FloorDiv):
            return left // right
        if isinstance(node.op, ast.Mod):
            return left % right
        return left ** right
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _ALLOWED_FUNCTIONS:
        if node.keywords:
            raise AppError("Keyword arguments are not supported.", code="calc_syntax")
        return _ALLOWED_FUNCTIONS[node.func.id](*[_eval_node(arg) for arg in node.args])
    raise AppError("Only arithmetic, math functions and pi/e are allowed.", code="calc_syntax")


async def _calculator(args: dict[str, Any], ctx: ToolContext) -> str:
    expression = str(args.get("expression", "")).strip()
    if not expression or len(expression) > 200:
        raise AppError("Provide an arithmetic expression under 200 characters.")
    try:
        tree = ast.parse(expression, mode="eval")
    except SyntaxError as exc:
        raise AppError(f"Invalid expression: {exc.msg}", code="calc_syntax") from exc
    try:
        result = _eval_node(tree)
    except ZeroDivisionError as exc:
        raise AppError("Division by zero.", code="calc_error") from exc
    except (ValueError, OverflowError) as exc:
        raise AppError(f"Math error: {exc}", code="calc_error") from exc
    return f"{expression} = {result}"


async def _read_file(args: dict[str, Any], ctx: ToolContext) -> str:
    relative = str(args.get("path", ""))
    if not relative:
        raise AppError("Provide a path relative to the approved workspace.")
    path = resolve_within(ctx.settings.agent_workspace, relative)
    if not path.is_file():
        raise AppError(f"Not a file: {relative}", code="not_a_file")
    if path.stat().st_size > 2_000_000:
        raise AppError("File is too large to read (2 MB limit).", code="file_too_large")
    text = path.read_bytes().decode("utf-8", errors="replace")
    truncated = len(text) > MAX_TOOL_OUTPUT
    return text[:MAX_TOOL_OUTPUT] + ("\n[...truncated...]" if truncated else "")


async def _list_directory(args: dict[str, Any], ctx: ToolContext) -> str:
    relative = str(args.get("path", "."))
    path = resolve_within(ctx.settings.agent_workspace, relative)
    if not path.is_dir():
        raise AppError(f"Not a directory: {relative}", code="not_a_directory")
    entries = sorted(path.iterdir(), key=lambda p: (p.is_file(), p.name.lower()))[:300]
    lines = [f"{'DIR ' if entry.is_dir() else 'FILE'} {entry.name}" for entry in entries]
    return "\n".join(lines) or "(empty directory)"


async def _project_summary(args: dict[str, Any], ctx: ToolContext) -> str:
    relative = str(args.get("path", "."))
    root = resolve_within(ctx.settings.agent_workspace, relative)
    if not root.is_dir():
        raise AppError(f"Not a directory: {relative}", code="not_a_directory")
    counts: dict[str, int] = {}
    total = 0
    skipped = {"node_modules", ".git", ".venv", "__pycache__", "dist", "target", "storage"}
    for path in root.rglob("*"):
        if any(part in skipped for part in path.parts):
            continue
        if path.is_file():
            total += 1
            counts[path.suffix.lower() or "(no extension)"] = counts.get(path.suffix.lower() or "(no extension)", 0) + 1
        if total >= 5000:
            break
    top = sorted(counts.items(), key=lambda item: -item[1])[:15]
    lines = [f"Workspace: {root}", f"Files counted: {total}", "By extension:"]
    lines.extend(f"  {ext}: {count}" for ext, count in top)
    return "\n".join(lines)


async def _generate_document(args: dict[str, Any], ctx: ToolContext) -> str:
    record = documents.generate_document(
        ctx.db,
        ctx.settings,
        fmt=str(args.get("format", "")),
        title=str(args.get("title", "Untitled")),
        markdown=str(args.get("markdown", "")),
        table=args.get("table"),
        conversation_id=ctx.conversation_id,
    )
    return (
        f"Created {record['format'].upper()} '{record['title']}' "
        f"({record['size_bytes']} bytes). Download: /api/documents/{record['id']}/download"
    )


async def _web_search(args: dict[str, Any], ctx: ToolContext) -> str:
    query = str(args.get("query", "")).strip()
    if not query:
        raise AppError("Provide a search query.")
    results = await ctx.search.search(query)
    if not results:
        return "No results."
    return "\n\n".join(
        f"[{index}] {result.title}\n{result.url}\n{result.snippet}"
        for index, result in enumerate(results, start=1)
    )[:MAX_TOOL_OUTPUT]


async def _run_python(args: dict[str, Any], ctx: ToolContext) -> str:
    if not ctx.settings.agent_allow_python:
        raise AppError(
            "Python execution is disabled. Set AGENT_ALLOW_PYTHON=true to enable it.",
            status_code=403,
            code="tool_disabled",
        )
    code = str(args.get("code", ""))
    if not code.strip():
        raise AppError("Provide Python code to run.")
    if len(code) > 20000:
        raise AppError("Code exceeds the 20,000 character limit.")
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-c",
        code,
        cwd=str(ctx.settings.agent_workspace),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(
            process.communicate(), timeout=ctx.settings.agent_tool_timeout_seconds
        )
    except asyncio.TimeoutError:
        process.kill()
        raise AppError(
            f"Python execution exceeded {ctx.settings.agent_tool_timeout_seconds}s and was killed.",
            code="tool_timeout",
        )
    output = stdout.decode("utf-8", errors="replace")
    errors = stderr.decode("utf-8", errors="replace")
    result = f"exit_code={process.returncode}\nstdout:\n{output}"
    if errors:
        result += f"\nstderr:\n{errors}"
    return result[:MAX_TOOL_OUTPUT]


async def _browser_visit(args: dict[str, Any], ctx: ToolContext) -> str:
    if not ctx.settings.agent_allow_browser:
        raise AppError(
            "Browser automation is disabled. Set AGENT_ALLOW_BROWSER=true to enable it.",
            status_code=403,
            code="tool_disabled",
        )
    try:
        from playwright.async_api import async_playwright
    except ImportError as exc:
        raise AppError(
            "Playwright is not installed. Run: pip install playwright && playwright install chromium",
            status_code=503,
            code="tool_unavailable",
        ) from exc
    url = str(args.get("url", ""))
    if not url.startswith(("http://", "https://")):
        raise AppError("Only http and https URLs are allowed.")
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        try:
            page = await browser.new_page()
            await page.goto(url, timeout=ctx.settings.agent_tool_timeout_seconds * 1000)
            title = await page.title()
            body = await page.inner_text("body")
            shot = ctx.settings.images_dir / f"browser-{abs(hash(url)) % 10**8}.png"
            await page.screenshot(path=str(shot))
        finally:
            await browser.close()
    return f"Title: {title}\nURL: {url}\nScreenshot: {shot.name}\n\n{body[:MAX_TOOL_OUTPUT]}"


def build_tools() -> dict[str, Tool]:
    tools = [
        Tool(
            name="calculator",
            description="Evaluate an arithmetic expression. Supports + - * / // % ** and math functions.",
            parameters={
                "type": "object",
                "properties": {"expression": {"type": "string", "description": "e.g. sqrt(144) * 3"}},
                "required": ["expression"],
            },
            handler=_calculator,
        ),
        Tool(
            name="read_file",
            description="Read a text file inside the approved workspace.",
            parameters={
                "type": "object",
                "properties": {"path": {"type": "string", "description": "Path relative to the workspace root"}},
                "required": ["path"],
            },
            handler=_read_file,
        ),
        Tool(
            name="list_directory",
            description="List files and folders inside the approved workspace.",
            parameters={
                "type": "object",
                "properties": {"path": {"type": "string", "description": "Relative directory, defaults to root"}},
            },
            handler=_list_directory,
        ),
        Tool(
            name="project_summary",
            description="Summarise a project tree: file counts grouped by extension.",
            parameters={
                "type": "object",
                "properties": {"path": {"type": "string", "description": "Relative directory, defaults to root"}},
            },
            handler=_project_summary,
        ),
        Tool(
            name="generate_document",
            description="Create a downloadable PDF, DOCX, XLSX or PPTX from markdown content.",
            parameters={
                "type": "object",
                "properties": {
                    "format": {"type": "string", "enum": ["pdf", "docx", "xlsx", "pptx"]},
                    "title": {"type": "string"},
                    "markdown": {"type": "string"},
                    "table": {
                        "type": "object",
                        "properties": {
                            "headers": {"type": "array", "items": {"type": "string"}},
                            "rows": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}},
                        },
                    },
                },
                "required": ["format", "title"],
            },
            handler=_generate_document,
        ),
        Tool(
            name="web_search",
            description="Search the internet through the configured search provider and return sources.",
            parameters={
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
            handler=_web_search,
        ),
        Tool(
            name="run_python",
            description="Execute Python code in a subprocess inside the workspace. Requires user approval.",
            parameters={
                "type": "object",
                "properties": {"code": {"type": "string"}},
                "required": ["code"],
            },
            handler=_run_python,
            requires_permission=True,
        ),
        Tool(
            name="browser_visit",
            description="Open a URL in a headless browser, return its text and save a screenshot. Requires user approval.",
            parameters={
                "type": "object",
                "properties": {"url": {"type": "string"}},
                "required": ["url"],
            },
            handler=_browser_visit,
            requires_permission=True,
        ),
    ]
    return {tool.name: tool for tool in tools}


def validate_arguments(tool: Tool, arguments: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(arguments, dict):
        raise AppError(f"Arguments for {tool.name} must be an object.", code="bad_tool_args")
    schema = tool.parameters
    for required in schema.get("required", []):
        if required not in arguments:
            raise AppError(f"Missing required argument '{required}' for {tool.name}.", code="bad_tool_args")
    properties = schema.get("properties", {})
    for key, value in arguments.items():
        if key not in properties:
            raise AppError(f"Unknown argument '{key}' for {tool.name}.", code="bad_tool_args")
        expected = properties[key].get("type")
        if expected == "string" and not isinstance(value, str):
            raise AppError(f"Argument '{key}' must be a string.", code="bad_tool_args")
        if expected == "object" and not isinstance(value, dict):
            raise AppError(f"Argument '{key}' must be an object.", code="bad_tool_args")
        if expected == "array" and not isinstance(value, list):
            raise AppError(f"Argument '{key}' must be an array.", code="bad_tool_args")
        enum = properties[key].get("enum")
        if enum and value not in enum:
            raise AppError(f"Argument '{key}' must be one of: {', '.join(enum)}.", code="bad_tool_args")
    return arguments


def workspace_root(settings: Settings) -> Path:
    return settings.agent_workspace.resolve()