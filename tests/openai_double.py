"""Local OpenAI-compatible stand-in used to verify the chat path without a real key.

Test fixture only. It is never imported by the application and never shipped as a
provider: point COARENA_BASE_URL at it to exercise the real OpenAI SDK, the real
SSE parser and the real UI, then point the setting back at Coarena.

Run:  python tests/openai_double.py --port 8099
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

MODELS = [
    "claude-fable-5",
    "gpt-6-astra",
    "gemini-4-argon",
]

REPLY = "Verified streaming reply: the total is 42."
MARKDOWN_REPLY = """# Heading one

Some **bold** text and a [link](https://example.com).

- first item
- second item

```python
def merge(a: list[int], b: list[int]) -> list[int]:
    return sorted(a + b)
```

| Name | Score |
| --- | --- |
| Ada | 91 |
"""
LOG_PATH = Path(__file__).resolve().parents[1] / "storage" / "double_requests.json"

app = FastAPI()
requests_seen: list[dict[str, Any]] = []


def _chunk(model: str, delta: dict[str, Any], finish: str | None = None) -> str:
    payload = {
        "id": "chatcmpl-double",
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
    }
    return f"data: {json.dumps(payload)}\n\n"


def _usage_chunk(model: str) -> str:
    payload = {
        "id": "chatcmpl-double",
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": model,
        "choices": [],
        "usage": {"prompt_tokens": 12, "completion_tokens": 9, "total_tokens": 21},
    }
    return f"data: {json.dumps(payload)}\n\n"


def _last_user_text(body: dict[str, Any]) -> str:
    for message in reversed(body.get("messages", [])):
        if message.get("role") == "user" and isinstance(message.get("content"), str):
            return message["content"]
    return ""


def _wants_tool(body: dict[str, Any]) -> bool:
    return bool(body.get("tools")) and "CALCULATE" in _last_user_text(body)


@app.get("/models")
def models() -> JSONResponse:
    return JSONResponse(
        {"object": "list", "data": [{"id": m, "object": "model", "owned_by": "double"} for m in MODELS]}
    )


@app.post("/chat/completions")
async def completions(request: Request) -> Any:
    body = await request.json()
    requests_seen.append(body)
    LOG_PATH.write_text(json.dumps(requests_seen, indent=2), encoding="utf-8")
    model = body.get("model", MODELS[0])

    if _wants_tool(body):
        call = {
            "id": "call_double_1",
            "type": "function",
            "function": {"name": "calculator", "arguments": json.dumps({"expression": "6 * 7"})},
        }
        if body.get("stream"):
            async def tool_stream():
                yield _chunk(model, {"role": "assistant", "tool_calls": [call]})
                yield _chunk(model, {}, finish="tool_calls")
                yield _usage_chunk(model)
                yield "data: [DONE]\n\n"

            return StreamingResponse(tool_stream(), media_type="text/event-stream")
        return JSONResponse(
            {
                "id": "chatcmpl-double",
                "object": "chat.completion",
                "created": int(time.time()),
                "model": model,
                "choices": [
                    {"index": 0, "message": {"role": "assistant", "content": None, "tool_calls": [call]}, "finish_reason": "tool_calls"}
                ],
                "usage": {"prompt_tokens": 12, "completion_tokens": 9, "total_tokens": 21},
            }
        )

    text = _last_user_text(body)
    reply = MARKDOWN_REPLY if "MARKDOWN" in text else REPLY
    slow = "SLOW" in text

    if body.get("stream"):
        async def stream():
            import asyncio

            yield _chunk(model, {"role": "assistant"})
            pieces = reply.split("\n") if "MARKDOWN" in text else [w + " " for w in reply.split(" ")]
            for piece in pieces:
                if slow:
                    await asyncio.sleep(0.4)
                yield _chunk(model, {"content": piece + ("\n" if "MARKDOWN" in text else "")})
            yield _chunk(model, {}, finish="stop")
            yield _usage_chunk(model)
            yield "data: [DONE]\n\n"

        return StreamingResponse(stream(), media_type="text/event-stream")

    return JSONResponse(
        {
            "id": "chatcmpl-double",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": model,
            "choices": [
                {"index": 0, "message": {"role": "assistant", "content": reply}, "finish_reason": "stop"}
            ],
            "usage": {"prompt_tokens": 12, "completion_tokens": 9, "total_tokens": 21},
        }
    )


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8099)
    args = parser.parse_args()
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")