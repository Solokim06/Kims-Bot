"""One-time registration and authentication for the VS Code extension."""

import asyncio
import hashlib
import hmac
import secrets
import time

from apps.agent.kimsbot_agent.credential_store import (
    get_extension_credential,
    save_extension_credential,
)


BOOTSTRAP_TTL_SECONDS = 120

_bootstrap_lock = asyncio.Lock()
_bootstrap_hash: str | None = None
_bootstrap_expires_at: float = 0.0


def _hash_secret(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


async def create_bootstrap_code() -> str:
    """Create a new short-lived, single-use extension registration code."""

    global _bootstrap_hash, _bootstrap_expires_at

    code = secrets.token_urlsafe(32)

    async with _bootstrap_lock:
        _bootstrap_hash = _hash_secret(code)
        _bootstrap_expires_at = time.monotonic() + BOOTSTRAP_TTL_SECONDS

    return code


async def exchange_bootstrap_code(code: str) -> str | None:
    """Exchange a valid one-time code for a securely stored extension token."""

    global _bootstrap_hash, _bootstrap_expires_at

    if not code or len(code) < 32 or len(code) > 256:
        return None

    async with _bootstrap_lock:
        expected_hash = _bootstrap_hash
        expires_at = _bootstrap_expires_at

        _bootstrap_hash = None
        _bootstrap_expires_at = 0.0

        if expected_hash is None or time.monotonic() > expires_at:
            return None

        if not hmac.compare_digest(_hash_secret(code), expected_hash):
            return None

        credential = secrets.token_urlsafe(48)

        try:
            save_extension_credential(credential)
        except Exception:
            return None

        return credential


def verify_extension_credential(credential: str | None) -> bool:
    """Verify the extension's bearer credential against secure local storage."""

    if not credential or len(credential) < 32 or len(credential) > 256:
        return False

    try:
        stored = get_extension_credential(credential)
    except Exception:
        return False

    if not stored:
        return False

    return hmac.compare_digest(credential, stored)
