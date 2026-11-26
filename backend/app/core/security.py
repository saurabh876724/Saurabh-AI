from __future__ import annotations

import secrets
import time
from collections import deque

from urllib.parse import urlparse

from fastapi import Header, HTTPException, Request

from app.core.config import get_settings

SESSION_COOKIE = "saurabh_session"
LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost"}


def is_loopback(request: Request) -> bool:
    client = request.client.host if request.client else ""
    host = urlparse(f"//{request.headers.get('host', '')}").hostname or ""
    return client in LOOPBACK_HOSTS and host in LOOPBACK_HOSTS


def require_app_token(
    request: Request,
    x_app_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> None:
    expected = request.app.state.app_token
    supplied = x_app_token or request.cookies.get(SESSION_COOKIE)
    if not supplied and authorization and authorization.lower().startswith("bearer "):
        supplied = authorization[7:]
    if not supplied or not secrets.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing local access token.")


class SlidingWindowLimiter:
    """Requests-per-minute guard so we stay inside the provider's free tier."""

    def __init__(self, max_per_minute: int) -> None:
        self.max_per_minute = max(1, max_per_minute)
        self._hits: deque[float] = deque()

    def check(self) -> None:
        now = time.monotonic()
        while self._hits and now - self._hits[0] > 60:
            self._hits.popleft()
        if len(self._hits) >= self.max_per_minute:
            raise HTTPException(
                status_code=429,
                detail=f"Local limit of {self.max_per_minute} requests/minute reached. Retry shortly.",
            )
        self._hits.append(now)


def build_limiter() -> SlidingWindowLimiter:
    return SlidingWindowLimiter(get_settings().coarena_max_rpm)