from __future__ import annotations


class AppError(Exception):
    """An error whose message is safe to show to the user."""

    def __init__(self, message: str, *, status_code: int = 400, code: str = "bad_request") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


class NotConfiguredError(AppError):
    def __init__(self, feature: str, hint: str) -> None:
        super().__init__(
            f"{feature} is not configured yet. {hint}",
            status_code=503,
            code="not_configured",
        )


def _provider_detail(exc: Exception) -> str:
    """The provider's own error text, capped.

    Billing and plan errors carry the only actionable detail (which models the
    account may use). It comes from the response body, never from headers.
    The OpenAI SDK already unwraps the ``error`` envelope, so ``body`` is either
    the inner object or the raw text when the response was not JSON.
    """
    body = getattr(exc, "body", None)
    message = body.get("message") if isinstance(body, dict) else body
    if isinstance(message, str) and message.strip():
        return message.strip()[:400]
    return ""


def sanitize_provider_error(exc: Exception) -> str:
    """Turn an SDK exception into a useful message without leaking credentials.

    Provider SDK errors can embed request headers, keys and internal URLs, so
    only a mapped, human-readable summary is returned to the client.
    """
    status = getattr(exc, "status_code", None)
    name = type(exc).__name__

    if status == 401 or name in {"AuthenticationError", "PermissionDeniedError"}:
        return "The provider rejected the API key. Check the key in Settings and try again."
    if status == 402:
        return _provider_detail(exc) or (
            "Your provider plan does not cover this model. Choose a model included in your "
            "plan, or add credits with the provider."
        )
    if status == 403:
        return "The provider denied access to this model for your account."
    if status == 404 or name == "NotFoundError":
        return "This model ID was not found on the provider. It may have been renamed or retired."
    if status == 429 or name == "RateLimitError":
        return "Provider rate limit or daily quota reached. Wait a moment and retry."
    if status == 400 or name == "BadRequestError":
        return "The provider rejected this request. The model may not support the attached input."
    if status and 500 <= status < 600:
        return "The provider had an internal error. Retry in a moment."
    if name in {"APITimeoutError", "TimeoutError"}:
        return "The provider timed out before responding. Retry, or pick a faster model."
    if name in {"APIConnectionError", "ConnectError", "ConnectionError"}:
        return "Could not reach the provider. Check your internet connection."
    return "The model request failed. See the backend log for details."