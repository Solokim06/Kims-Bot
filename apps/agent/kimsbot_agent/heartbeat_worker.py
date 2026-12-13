"""Background worker maintaining the authenticated cloud connection."""

import asyncio
from datetime import UTC, datetime
from typing import Any

from apps.agent.kimsbot_agent.config import get_agent_settings
from apps.agent.kimsbot_agent.credential_store import (
    get_device_credential,
)
from apps.agent.kimsbot_agent.heartbeat_client import (
    DeviceCredentialRejected,
    HeartbeatError,
    send_heartbeat,
)
from apps.agent.kimsbot_agent.identity import get_device_id


class HeartbeatWorker:
    """Sends periodic authenticated heartbeats for the paired device."""

    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None
        self._authenticated = False
        self._last_heartbeat_at: str | None = None
        self._error: str | None = None
        self._device_id: str | None = None
        self._revoked = False

    @property
    def status(self) -> dict[str, Any]:
        return {
            "cloud_authenticated": self._authenticated,
            "heartbeat_at": self._last_heartbeat_at,
            "heartbeat_error": self._error,
            "device_id": self._device_id,
            "device_revoked": self._revoked,
        }

    async def start(self) -> None:
        """Start the worker once during application startup."""

        if self._task is not None and not self._task.done():
            return

        self._task = asyncio.create_task(
            self._run(),
            name="kimsbot-cloud-heartbeat",
        )

    async def _run(self) -> None:
        settings = get_agent_settings()

        while True:
            try:
                device_id = await asyncio.to_thread(get_device_id)
                self._device_id = device_id

                if not device_id:
                    self._authenticated = False
                    self._error = "This installation has not been paired."
                    await asyncio.sleep(settings.heartbeat_interval_seconds)
                    continue

                credential = await asyncio.to_thread(
                    get_device_credential,
                    device_id,
                )

                if not credential:
                    self._authenticated = False
                    self._error = (
                        "The paired device credential is unavailable."
                    )
                    await asyncio.sleep(settings.heartbeat_interval_seconds)
                    continue

                try:
                    result = await send_heartbeat(device_id, credential)
                except DeviceCredentialRejected:
                    self._authenticated = False
                    self._revoked = True
                    self._error = (
                        "The cloud rejected this device. Re-pairing is required."
                    )
                    await asyncio.sleep(settings.heartbeat_interval_seconds)
                    continue
                except HeartbeatError as exc:
                    self._authenticated = False
                    self._error = str(exc)
                    await asyncio.sleep(settings.heartbeat_interval_seconds)
                    continue

                self._authenticated = True
                self._revoked = False
                self._last_heartbeat_at = result.get("lastSeenAt")
                self._error = None

                await asyncio.sleep(settings.heartbeat_interval_seconds)

            except asyncio.CancelledError:
                raise
            except Exception:
                self._authenticated = False
                self._error = "The local heartbeat worker encountered an error."
                await asyncio.sleep(settings.heartbeat_interval_seconds)

    async def shutdown(self) -> None:
        """Stop the worker cleanly."""

        task = self._task

        if task is not None and not task.done():
            task.cancel()

            try:
                await task
            except asyncio.CancelledError:
                pass

        self._task = None
        self._authenticated = False


heartbeat_worker = HeartbeatWorker()
