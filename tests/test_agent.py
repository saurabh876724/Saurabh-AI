from __future__ import annotations

import json

import httpx
import pytest
from httpx import ASGITransport

from app.agents.runner import prepare_agent, run_agent
from app.agents.tools import ToolContext, build_tools, validate_arguments
from app.core.errors import AppError


def parse_chunk(chunk: str) -> tuple[str, dict]:
    name = ""
    data = {}
    for line in chunk.splitlines():
        if line.startswith("event: "):
            name = line[7:]
        elif line.startswith("data: "):
            data = json.loads(line[6:])
    return name, data


async def drive_agent(app, provider, *, prompt="Do the task", tools=None, on_permission=None, cancel=False):
    """Drive the real runner coroutine so permission decisions can interleave."""
    manager = app.state.agent_manager
    plan = prepare_agent(
        app.state.db,
        app.state.registry,
        provider,
        model_id="claude-fable-5",
        prompt=prompt,
        conversation_id=None,
        enabled_tools=tools,
    )
    run = manager.create()
    events = []
    async for chunk in run_agent(
        app.state.db, app.state.settings, provider, app.state.search, manager, run=run, plan=plan
    ):
        name, data = parse_chunk(chunk)
        events.append((name, data))
        if name == "meta" and cancel:
            manager.cancel(run.id)
        if name == "permission" and on_permission:
            on_permission(manager, run.id, data)
    return events


def test_tool_registry_marks_permission_gated_tools(client):
    tools = {tool["name"]: tool for tool in client.get("/api/agent/tools").json()["tools"]}
    assert tools["run_python"]["requires_permission"] is True
    assert tools["browser_visit"]["requires_permission"] is True
    assert tools["calculator"]["requires_permission"] is False
    assert tools["read_file"]["requires_permission"] is False
    assert "AGENT_ALLOW_PYTHON" in tools["run_python"]["disabled_reason"]


async def test_calculator_evaluates_arithmetic(app):
    ctx = ToolContext(db=app.state.db, settings=app.state.settings, search=app.state.search)
    tool = build_tools()["calculator"]
    assert "144" in await tool.handler({"expression": "sqrt(144) * 12"}, ctx)
    assert "3.14159" in await tool.handler({"expression": "pi"}, ctx)


@pytest.mark.parametrize(
    "expression",
    [
        "__import__('os').system('calc')",
        "open('secret.txt').read()",
        "().__class__.__bases__",
        "2 ** 99999",
        "lambda: 1",
    ],
)
async def test_calculator_rejects_code_execution(app, expression):
    ctx = ToolContext(db=app.state.db, settings=app.state.settings, search=app.state.search)
    with pytest.raises(AppError):
        await build_tools()["calculator"].handler({"expression": expression}, ctx)


async def test_read_file_cannot_escape_workspace(app):
    ctx = ToolContext(db=app.state.db, settings=app.state.settings, search=app.state.search)
    tool = build_tools()["read_file"]
    assert "hello workspace" in await tool.handler({"path": "notes.txt"}, ctx)
    with pytest.raises(AppError):
        await tool.handler({"path": "../../../windows/win.ini"}, ctx)


async def test_python_tool_disabled_by_default(app):
    ctx = ToolContext(db=app.state.db, settings=app.state.settings, search=app.state.search)
    with pytest.raises(AppError) as excinfo:
        await build_tools()["run_python"].handler({"code": "print(1)"}, ctx)
    assert excinfo.value.status_code == 403


async def test_python_tool_executes_when_enabled(app):
    app.state.settings.agent_allow_python = True
    ctx = ToolContext(db=app.state.db, settings=app.state.settings, search=app.state.search)
    result = await build_tools()["run_python"].handler({"code": "print(6 * 7)"}, ctx)
    assert "exit_code=0" in result
    assert "42" in result


def test_argument_validation():
    tool = build_tools()["generate_document"]
    with pytest.raises(AppError):
        validate_arguments(tool, {"format": "pdf"})
    with pytest.raises(AppError):
        validate_arguments(tool, {"format": "exe", "title": "x"})
    with pytest.raises(AppError):
        validate_arguments(tool, {"format": "pdf", "title": "x", "surprise": 1})
    assert validate_arguments(tool, {"format": "pdf", "title": "x"})


async def test_agent_runs_tool_and_records_log(app, provider):
    provider.tool_script = [
        [{"id": "call_1", "name": "calculator", "arguments": '{"expression": "21 * 2"}'}],
        [],
    ]
    events = await drive_agent(app, provider, prompt="What is 21 times 2?")
    kinds = [kind for kind, _ in events]
    assert "tool_call" in kinds
    assert "tool_result" in kinds
    assert kinds[-1] == "done"
    result = next(data for kind, data in events if kind == "tool_result")
    assert "42" in result["result"]

    logs = app.state.db.query("SELECT * FROM tool_logs")
    assert len(logs) == 1
    assert logs[0]["tool"] == "calculator"
    assert logs[0]["status"] == "complete"


async def test_agent_permission_denied_is_reported(app, provider):
    app.state.settings.agent_allow_python = True
    provider.tool_script = [
        [{"id": "call_1", "name": "run_python", "arguments": '{"code": "print(1)"}'}],
        [],
    ]
    events = await drive_agent(
        app,
        provider,
        prompt="Run python",
        on_permission=lambda manager, run_id, data: manager.decide(run_id, data["call_id"], False),
    )
    assert any(kind == "permission" for kind, _ in events)
    result = next(data for kind, data in events if kind == "tool_result")
    assert result["status"] == "denied"
    assert app.state.db.query("SELECT * FROM tool_logs")[0]["status"] == "denied"


async def test_agent_permission_approved_executes(app, provider):
    app.state.settings.agent_allow_python = True
    provider.tool_script = [
        [{"id": "call_1", "name": "run_python", "arguments": '{"code": "print(99)"}'}],
        [],
    ]
    events = await drive_agent(
        app,
        provider,
        prompt="Run python",
        on_permission=lambda manager, run_id, data: manager.decide(run_id, data["call_id"], True),
    )
    result = next(data for kind, data in events if kind == "tool_result")
    assert result["status"] == "complete"
    assert "99" in result["result"]
    assert app.state.db.query("SELECT * FROM tool_logs")[0]["status"] == "complete"


async def test_agent_cancel_stops_before_executing(app, provider):
    provider.tool_script = [
        [{"id": "call_1", "name": "calculator", "arguments": '{"expression": "1+1"}'}],
        [],
    ]
    events = await drive_agent(app, provider, cancel=True)
    assert not any(kind == "tool_call" for kind, _ in events)
    assert events[-1][0] == "done"
    assert events[-1][1]["status"] == "stopped"


async def test_agent_invalid_tool_arguments_are_logged(app, provider):
    provider.tool_script = [
        [{"id": "call_1", "name": "generate_document", "arguments": '{"format": "pdf"}'}],
        [],
    ]
    events = await drive_agent(app, provider)
    result = next(data for kind, data in events if kind == "tool_result")
    assert result["status"] == "error"
    assert "title" in result["result"]
    assert app.state.db.query("SELECT * FROM tool_logs")[0]["status"] == "error"


async def test_agent_rejects_unknown_tool_before_streaming(app):
    transport = ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.post(
            "/api/agent/run",
            json={"model_id": "claude-fable-5", "prompt": "x", "tools": ["format_hard_drive"]},
            headers={"X-App-Token": "test-token"},
        )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "unknown_tool"


async def test_agent_rejects_unknown_model_before_streaming(app):
    transport = ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.post(
            "/api/agent/run",
            json={"model_id": "nope", "prompt": "x"},
            headers={"X-App-Token": "test-token"},
        )
    assert response.status_code == 404


async def test_agent_http_run_completes(app, provider):
    provider.tool_script = [
        [{"id": "call_1", "name": "calculator", "arguments": '{"expression": "5 + 5"}'}],
        [],
    ]
    transport = ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test", timeout=60) as ac:
        response = await ac.post(
            "/api/agent/run",
            json={"model_id": "claude-fable-5", "prompt": "add", "tools": ["calculator"]},
            headers={"X-App-Token": "test-token"},
        )
    assert response.status_code == 200
    assert "event: tool_result" in response.text
    assert "event: done" in response.text