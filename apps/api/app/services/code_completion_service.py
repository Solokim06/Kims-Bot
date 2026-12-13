"""Bounded AI code completions for the Kims Bot editor."""

import json
from typing import Any

from apps.api.app.services.ai_provider_service import (
    MultiProviderClient,
    ProviderError,
    get_primary_configuration,
)


MAX_CONTEXT_CHARS = 12_000
MAX_COMPLETION_CHARS = 2_000
MAX_SUGGESTIONS = 5


class CodeCompletionError(RuntimeError):
    """Raised when an editor completion cannot be generated safely."""


def _clean_code(value: str) -> str:
    # Remove surrounding line breaks without destroying code indentation.
    value = value.strip("\r\n")

    # Remove optional Markdown fences while preserving indentation inside.
    fence_candidate = value.strip()
    if fence_candidate.startswith("```"):
        lines = fence_candidate.splitlines()

        if len(lines) >= 2 and lines[-1].strip() == "```":
            value = "\n".join(lines[1:-1]).strip("\r\n")

    return value[:MAX_COMPLETION_CHARS]


async def generate_code_completion(
    *,
    language: str,
    prefix: str,
    suffix: str = "",
    mode: str = "inline",
    trigger: str = "",
) -> dict[str, Any]:
    """Generate an inline continuation or a small dropdown suggestion list."""

    language = language.strip()[:80]
    prefix = prefix[-MAX_CONTEXT_CHARS:]
    suffix = suffix[:2_000]
    trigger = trigger[:80]

    if not language or not prefix.strip():
        raise CodeCompletionError("A language and non-empty code context are required.")

    if mode not in {"inline", "list"}:
        raise CodeCompletionError("Unsupported completion mode.")

    if not prefix.strip():
        raise CodeCompletionError("The code context is empty.")

    if mode == "inline":
        system_prompt = (
            "You are Kims Bot, an expert programming autocomplete engine. "
            "Continue the code exactly where the cursor is. Return only the "
            "new code to insert. Do not repeat existing code, explain, use "
            "Markdown fences, or add unrelated changes. Preserve the language "
            "and coding style. Keep the completion concise."
        )
        user_prompt = (
            f"LANGUAGE: {language}\n"
            f"TRIGGER: {trigger or 'normal typing'}\n\n"
            f"CODE BEFORE CURSOR:\n{prefix}\n\n"
            f"CODE AFTER CURSOR:\n{suffix}\n\n"
            "Return only the code that belongs at the cursor."
        )
        response_format = None
        max_tokens = 256
    else:
        system_prompt = (
            "You are Kims Bot, an expert programming IntelliSense engine. "
            "Suggest up to five useful completions that fit the current code "
            "context. Return only a JSON object with this exact shape: "
            '{"suggestions":[{"label":"short name","insert_text":"code to insert",'
            '"detail":"brief explanation"}]}. Do not include Markdown."'
        )
        user_prompt = (
            f"LANGUAGE: {language}\n"
            f"TRIGGER: {trigger or 'normal typing'}\n\n"
            f"CODE BEFORE CURSOR:\n{prefix}\n\n"
            f"CODE AFTER CURSOR:\n{suffix}\n\n"
            "Suggest relevant variables, functions, methods, imports, or "
            "language constructs. Do not invent project-specific symbols "
            "that are unsupported by the supplied context."
        )
        response_format = {"type": "json_object"}
        max_tokens = 700

    try:
        api_key, model = get_primary_configuration()
        client = MultiProviderClient(
            api_key=api_key,
            timeout=20.0,
            max_retries=0,
        )
        completion = await client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.15,
            max_completion_tokens=max_tokens,
            **(
                {"response_format": response_format}
                if response_format else {}
            ),
        )
    except ProviderError as exc:
        raise CodeCompletionError(str(exc)) from exc
    except Exception as exc:
        raise CodeCompletionError(
            "The AI completion provider could not generate a suggestion."
        ) from exc

    content = completion.choices[0].message.content or ""

    if mode == "inline":
        text = _clean_code(content)
        return {"text": text, "suggestions": []}

    try:
        parsed = json.loads(content)
    except (json.JSONDecodeError, TypeError) as exc:
        raise CodeCompletionError(
            "The AI provider returned an invalid suggestion list."
        ) from exc

    raw_suggestions = parsed.get("suggestions", []) if isinstance(parsed, dict) else []
    suggestions: list[dict[str, str]] = []

    for item in raw_suggestions[:MAX_SUGGESTIONS]:
        if not isinstance(item, dict):
            continue

        label = str(item.get("label") or "").strip()[:120]
        insert_text = str(item.get("insert_text") or "").strip()
        detail = str(item.get("detail") or "").strip()[:240]

        if not label or not insert_text:
            continue

        suggestions.append({
            "label": label,
            "insert_text": insert_text[:MAX_COMPLETION_CHARS],
            "detail": detail,
        })

    return {"text": "", "suggestions": suggestions}
