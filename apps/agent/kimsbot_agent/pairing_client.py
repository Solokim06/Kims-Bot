"""Secure communication with the Kims Bot cloud pairing API."""

import platform
from typing import Any

import httpx

from apps.agent.kimsbot_agent import __version__
from apps.agent.kimsbot_agent.config import get_agent_settings
from apps.agent.kimsbot_agent.identity import get_installation_id


class PairingClientError(RuntimeError):
    """Raised when communication with the pairing API fails."""


def _base_url() -> str:
    return get_agent_settings().api_base_url


def _timeout() -> httpx.Timeout:
    seconds = get_agent_settings().request_timeout_seconds
    return httpx.Timeout(seconds, connect=min(seconds, 5.0))


async def claim_pairing(challenge: str) -> dict[str, Any]:
    """Register this installation against a temporary pairing challenge."""

    if not challenge or len(challenge) < 32 or len(challenge) > 256:
        raise ValueError("Invalid pairing challenge.")

    payload = {
        "challenge": challenge,
        "installation_id": get_installation_id(),
        "name": "Kims Bot Desktop Agent",
        "platform": platform.system() or "Unknown",
        "hostname": platform.node() or None,
        "agent_version": __version__,
        "extension_installed": False,
        "metadata": {
            "platform_release": platform.release()[:120],
            "python_version": platform.python_version(),
        },
    }

    try:
        async with httpx.AsyncClient(timeout=_timeout()) as client:
            response = await client.post(
                f"{_base_url()}/api/agent/pairing/claim",
                json=payload,
            )

        if response.status_code != 200:
            raise PairingClientError(
                f"The cloud service rejected the pairing claim "
                f"(HTTP {response.status_code})."
            )

        data = response.json()

        session_id = data.get("sessionId", data.get("session_id"))
        status = data.get("status")
        poll_interval = data.get(
            "pollIntervalSeconds",
            data.get("poll_interval_seconds", 3),
        )

        if (
            not isinstance(session_id, str)
            or not session_id
            or status != "review"
            or not isinstance(poll_interval, int)
            or not 1 <= poll_interval <= 15
        ):
            raise PairingClientError(
                "The cloud service returned an invalid pairing response."
            )

        return {
            "session_id": session_id,
            "status": status,
            "poll_interval_seconds": poll_interval,
        }

    except PairingClientError:
        raise
    except (httpx.HTTPError, ValueError):
        raise PairingClientError(
            "Unable to contact the Kims Bot cloud pairing service."
        ) from None


async def complete_pairing(challenge: str) -> dict[str, Any]:
    """Poll for approval and normalize the one-time credential response."""

    if not challenge or len(challenge) < 32 or len(challenge) > 256:
        raise ValueError("Invalid pairing challenge.")

    try:
        async with httpx.AsyncClient(timeout=_timeout()) as client:
            response = await client.post(
                f"{_base_url()}/api/agent/pairing/complete",
                json={"challenge": challenge},
            )

        if response.status_code != 200:
            raise PairingClientError(
                f"The cloud pairing check failed "
                f"(HTTP {response.status_code})."
            )

        data = response.json()

        if not isinstance(data, dict):
            raise PairingClientError(
                "The cloud service returned an invalid pairing response."
            )

        approved = data.get("approved")
        status = data.get("status")

        if not isinstance(approved, bool) or not isinstance(status, str):
            raise PairingClientError(
                "The cloud service returned an invalid pairing status."
            )

        credential = None
        device_id = None

        if approved:
            credential = data.get("credential")
            device_id = data.get("deviceId", data.get("device_id"))

            if (
                not isinstance(credential, str)
                or len(credential) < 32
                or not isinstance(device_id, str)
                or not device_id
            ):
                raise PairingClientError(
                    "The approved pairing response is missing its credentials."
                )

        return {
            "approved": approved,
            "status": status,
            "credential": credential,
            "device_id": device_id,
            "message": data.get("message", ""),
        }

    except PairingClientError:
        raise
    except (httpx.HTTPError, ValueError):
        raise PairingClientError(
            "Unable to check the cloud pairing status."
        ) from None
