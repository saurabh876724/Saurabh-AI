from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import Settings
from app.core.errors import AppError, NotConfiguredError


@dataclass
class SearchResult:
    title: str
    url: str
    snippet: str
    content: str = ""

    def as_dict(self) -> dict[str, str]:
        return {"title": self.title, "url": self.url, "snippet": self.snippet, "content": self.content}


class WebSearchProvider:
    """Pluggable web search. With no provider configured we refuse to pretend."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def update_settings(self, settings: Settings) -> None:
        self._settings = settings

    @property
    def name(self) -> str:
        return self._settings.search_provider

    def is_configured(self) -> bool:
        return self.name in {"tavily", "brave"} and bool(self._settings.search_api_key)

    def status(self) -> dict[str, Any]:
        return {
            "provider": self.name,
            "configured": self.is_configured(),
            "hint": (
                "Set SEARCH_PROVIDER=tavily (or brave) and SEARCH_API_KEY to enable web research."
                if not self.is_configured()
                else None
            ),
        }

    async def search(self, query: str, *, max_results: int | None = None) -> list[SearchResult]:
        if not self.is_configured():
            raise NotConfiguredError(
                "Web search",
                "No search provider is configured, so no internet search was performed.",
            )
        limit = max_results or self._settings.search_max_results
        if self.name == "tavily":
            return await self._tavily(query, limit)
        return await self._brave(query, limit)

    async def _tavily(self, query: str, limit: int) -> list[SearchResult]:
        async with httpx.AsyncClient(timeout=45) as client:
            response = await client.post(
                "https://api.tavily.com/search",
                json={
                    "api_key": self._settings.search_api_key,
                    "query": query,
                    "max_results": limit,
                    "include_raw_content": True,
                },
            )
        if response.status_code >= 400:
            raise AppError(
                f"Search provider returned HTTP {response.status_code}.",
                status_code=502,
                code="search_provider_error",
            )
        results = []
        for item in response.json().get("results", []):
            raw = item.get("raw_content") or ""
            results.append(
                SearchResult(
                    title=item.get("title", ""),
                    url=item.get("url", ""),
                    snippet=item.get("content", ""),
                    content=_strip_html(raw)[:8000] if raw else "",
                )
            )
        return results

    async def _brave(self, query: str, limit: int) -> list[SearchResult]:
        async with httpx.AsyncClient(timeout=45) as client:
            response = await client.get(
                "https://api.search.brave.com/res/v1/web/search",
                params={"q": query, "count": limit},
                headers={
                    "X-Subscription-Token": self._settings.search_api_key,
                    "Accept": "application/json",
                },
            )
        if response.status_code >= 400:
            raise AppError(
                f"Search provider returned HTTP {response.status_code}.",
                status_code=502,
                code="search_provider_error",
            )
        return [
            SearchResult(
                title=item.get("title", ""),
                url=item.get("url", ""),
                snippet=_strip_html(item.get("description", "")),
            )
            for item in response.json().get("web", {}).get("results", [])
        ]

    async def fetch_page(self, url: str) -> str:
        if not url.startswith(("http://", "https://")):
            raise AppError("Only http and https URLs can be fetched.", code="bad_url")
        async with httpx.AsyncClient(timeout=45, follow_redirects=True) as client:
            response = await client.get(url, headers={"User-Agent": "SaurabhAI/1.0"})
        response.raise_for_status()
        return _strip_html(response.text)[:20000]


def _strip_html(html: str) -> str:
    text = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", html)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    text = re.sub(r"&nbsp;?", " ", text)
    text = re.sub(r"&amp;", "&", text)
    text = re.sub(r"&lt;", "<", text)
    text = re.sub(r"&gt;", ">", text)
    text = re.sub(r"&quot;", '"', text)
    text = re.sub(r"&#39;", "'", text)
    return re.sub(r"\s+", " ", text).strip()