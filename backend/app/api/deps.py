from __future__ import annotations

from fastapi import Request

from app.agents.runner import AgentManager
from app.core.config import Settings
from app.database.db import Database
from app.providers.gateway import ChatGateway
from app.providers.image_gen import ImageGenerationProvider
from app.providers.registry import ModelRegistry
from app.providers.search import WebSearchProvider
from app.providers.voice import VoiceProvider


def get_db(request: Request) -> Database:
    return request.app.state.db


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_registry(request: Request) -> ModelRegistry:
    return request.app.state.registry


def get_provider(request: Request) -> ChatGateway:
    return request.app.state.provider


def get_search(request: Request) -> WebSearchProvider:
    return request.app.state.search


def get_image_provider(request: Request) -> ImageGenerationProvider:
    return request.app.state.image_provider


def get_voice_provider(request: Request) -> VoiceProvider:
    return request.app.state.voice_provider


def get_agent_manager(request: Request) -> AgentManager:
    return request.app.state.agent_manager