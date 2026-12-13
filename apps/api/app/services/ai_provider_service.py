"""Free multi-provider AI transport for Kims Bot."""

import os
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
from dotenv import dotenv_values
from groq import AsyncGroq

ROOT_ENV_FILE = Path(__file__).resolve().parents[4] / ".env.local"


class ProviderError(RuntimeError):
    """Raised when all configured free AI providers fail."""


def _configuration() -> dict[str, str]:
    values = dotenv_values(ROOT_ENV_FILE)
    result: dict[str, str] = {}

    for key, value in values.items():
        if value:
            result[key] = str(value)

    for key, value in os.environ.items():
        if value:
            result[key] = value

    return result


def get_primary_configuration() -> tuple[str, str]:
    """Return the first configured provider's key and model."""
    cfg = _configuration()

    for provider in ("cerebras", "gemini", "groq"):
        key = cfg.get(f"{provider.upper()}_API_KEY", "").strip()
        model = cfg.get(f"{provider.upper()}_MODEL", "").strip()

        if provider == "gemini":
            model = model or "gemini-2.5-flash"
        elif provider == "cerebras":
            model = model or "gpt-oss-120b"

        if provider == "groq":
            model = model or cfg.get("GROQ_MODEL", "").strip()

        if key and model:
            return key, model

    raise ProviderError(
        "No free AI provider is configured. Check the API keys in the root .env.local."
    )


def _provider_order(cfg: dict[str, str]) -> list[str]:
    requested = cfg.get(
        "AI_PROVIDER_ORDER", "cerebras,gemini,groq"
    ).lower()

    allowed = {"cerebras", "gemini", "groq"}
    return [
        item.strip()
        for item in requested.split(",")
        if item.strip() in allowed
    ]


def _messages_to_gemini(messages: list[dict[str, Any]]) -> tuple[str, list[str]]:
    system_parts: list[str] = []
    user_parts: list[str] = []

    for message in messages:
        role = str(message.get("role", "user")).lower()
        content = str(message.get("content", ""))

        if role == "system":
            system_parts.append(content)
        else:
            prefix = "Assistant" if role == "assistant" else "User"
            user_parts.append(f"{prefix}:\n{content}")

    return "\n\n".join(system_parts), user_parts


def _result(content: str, model: str, provider: str) -> Any:
    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(content=content)
            )
        ],
        model=model,
        provider=provider,
    )


class _CompletionEndpoint:
    async def create(self, **kwargs: Any) -> Any:
        cfg = _configuration()
        errors: list[str] = []
        messages = kwargs.get("messages", [])
        temperature = kwargs.get("temperature", 0.2)
        max_tokens = kwargs.get(
            "max_completion_tokens",
            kwargs.get("max_tokens", 4096),
        )
        response_format = kwargs.get("response_format")

        for provider in _provider_order(cfg):
            api_key = cfg.get(f"{provider.upper()}_API_KEY", "").strip()
            if not api_key:
                continue

            model = cfg.get(f"{provider.upper()}_MODEL", "").strip()
            if not model:
                model = {
                    "cerebras": "gpt-oss-120b",
                    "gemini": "gemini-2.5-flash",
                    "groq": cfg.get("GROQ_MODEL", "").strip(),
                }.get(provider, "")

            if not model:
                continue

            try:
                if provider == "cerebras":
                    async with httpx.AsyncClient(timeout=120.0) as http:
                        response = await http.post(
                            "https://api.cerebras.ai/v1/chat/completions",
                            headers={
                                "Authorization": f"Bearer {api_key}",
                                "Content-Type": "application/json",
                            },
                            json={
                                "model": model,
                                "messages": messages,
                                "temperature": temperature,
                                "max_completion_tokens": max_tokens,
                                **(
                                    {"response_format": response_format}
                                    if response_format else {}
                                ),
                            },
                        )
                        response.raise_for_status()
                        data = response.json()

                    content = data["choices"][0]["message"]["content"]
                    if not content:
                        raise ValueError("Cerebras returned an empty response.")
                    return _result(content, model, provider)

                if provider == "gemini":
                    from google import genai
                    from google.genai import types

                    system_instruction, contents = _messages_to_gemini(messages)
                    client = genai.Client(api_key=api_key)

                    config_args: dict[str, Any] = {
                        "temperature": temperature,
                        "max_output_tokens": max_tokens,
                    }

                    if system_instruction:
                        config_args["system_instruction"] = system_instruction

                    if response_format and response_format.get("type") == "json_object":
                        config_args["response_mime_type"] = "application/json"

                    response = await client.aio.models.generate_content(
                        model=model,
                        contents="\n\n".join(contents),
                        config=types.GenerateContentConfig(**config_args),
                    )

                    content = response.text
                    if not content:
                        raise ValueError("Gemini returned an empty response.")
                    return _result(content, model, provider)

                if provider == "groq":
                    client = AsyncGroq(
                        api_key=api_key,
                        timeout=120.0,
                        max_retries=1,
                    )
                    try:
                        response = await client.chat.completions.create(
                            model=model,
                            messages=messages,
                            temperature=temperature,
                            max_completion_tokens=max_tokens,
                            **(
                                {"response_format": response_format}
                                if response_format else {}
                            ),
                        )
                        content = response.choices[0].message.content
                        if not content:
                            raise ValueError("Groq returned an empty response.")
                        return _result(content, model, provider)
                    finally:
                        await client.close()

            except Exception as exc:
                errors.append(f"{provider}: {type(exc).__name__}: {exc}")
                continue

        details = "\n".join(errors) if errors else "No configured provider keys were found."
        raise ProviderError(
            "All configured free AI providers failed. The job can be retried "
            "without creating a new project.\n" + details
        )


class _ChatEndpoint:
    def __init__(self) -> None:
        self.completions = _CompletionEndpoint()


class MultiProviderClient:
    """Compatibility wrapper for existing Groq-style generation calls."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        self.chat = _ChatEndpoint()

    async def close(self) -> None:
        return None
