"""Authenticated communication between the local agent and cloud API."""

import httpx

from apps.agent.kimsbot_agent.config import get_agent_settings
from apps.agent.kimsbot_agent import __version__


class HeartbeatError(RuntimeError):
    """A cloud heartbeat request failed."""


class DeviceCredentialRejected(HeartbeatError):
    """The cloud rejected the device credential."""


async def send_heartbeat(
    device_id: str,
    credential: str,
) -> dict:
    """Send an authenticated heartbeat without logging its credential."""

    settings = get_agent_settings()
    url = f"{settings.api_base_url}/api/agent/heartbeat"

    try:
        async with httpx.AsyncClient(
            timeout=settings.request_timeout_seconds,
        ) as client:
            response = await client.post(
                url,
                headers={"Authorization": f"Bearer {credential}"},
                json={
                    "agentVersion": __version__,
                    "extensionInstalled": False,
                },
            )

        if response.status_code in {401, 403}:
            raise DeviceCredentialRejected(
                "The cloud rejected this device credential."
            )

        if response.status_code >= 400:
            raise HeartbeatError(
                f"The cloud heartbeat returned HTTP {response.status_code}."
            )

        data = response.json()

        if (
            not isinstance(data, dict)
            or data.get("authenticated") is not True
            or str(data.get("deviceId")) != device_id
        ):
            raise HeartbeatError(
                "The cloud returned an invalid heartbeat response."
            )

        return data

    except DeviceCredentialRejected:
        raise
    except httpx.TimeoutException as exc:
        raise HeartbeatError("The cloud heartbeat timed out.") from exc
    except httpx.HTTPError as exc:
        raise HeartbeatError(
            "The local agent could not reach the cloud API."
        ) from exc
    except ValueError as exc:
        raise HeartbeatError(
            "The cloud returned an invalid heartbeat response."
        ) from exc
