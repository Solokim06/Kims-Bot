"""Background worker for owner-approved device pairing."""

import asyncio
from typing import Any

from apps.agent.kimsbot_agent.identity import save_device_id
from apps.agent.kimsbot_agent.credential_store import (
    check_credential_store,
    save_device_credential,
)
from apps.agent.kimsbot_agent.pairing_client import (
    PairingClientError,
    claim_pairing,
    complete_pairing,
)


TERMINAL_STATUSES = {
    "expired",
    "rejected",
    "cancelled",
    "failed",
}


class PairingWorker:
    """Coordinates one temporary pairing session at a time."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._task: asyncio.Task[None] | None = None
        self._session_id: str | None = None
        self._last_status = "idle"
        self._paired_device_id: str | None = None

    @property
    def is_active(self) -> bool:
        return self._task is not None and not self._task.done()

    @property
    def status(self) -> dict[str, Any]:
        return {
            "pairing": self.is_active,
            "pairing_status": self._last_status,
            "session_id": self._session_id,
            "device_id": self._paired_device_id,
        }

    async def start(self, challenge: str) -> dict[str, Any]:
        """Claim a cloud pairing session and begin polling for approval."""

        if not challenge or len(challenge) < 32 or len(challenge) > 256:
            raise ValueError("Invalid pairing challenge.")

        async with self._lock:
            if self.is_active:
                raise RuntimeError("A device pairing is already in progress.")

            # Verify secure storage before the backend can issue a credential.
            await asyncio.to_thread(check_credential_store)

            claim = await claim_pairing(challenge)

            self._session_id = claim["session_id"]
            self._last_status = "review"
            self._paired_device_id = None

            self._task = asyncio.create_task(
                self._poll_for_approval(
                    challenge=challenge,
                    poll_interval=claim["poll_interval_seconds"],
                ),
                name="kimsbot-device-pairing",
            )

            return {
                "accepted": True,
                "session_id": self._session_id,
                "status": "review",
            }

    async def _poll_for_approval(
        self,
        challenge: str,
        poll_interval: int,
    ) -> None:
        """Poll until approval, a terminal state, or the session timeout."""

        max_attempts = max(1, 300 // poll_interval)
        consecutive_errors = 0

        try:
            for _ in range(max_attempts):
                await asyncio.sleep(poll_interval)

                try:
                    result = await complete_pairing(challenge)
                    consecutive_errors = 0
                except PairingClientError:
                    consecutive_errors += 1

                    if consecutive_errors >= 5:
                        self._last_status = "connection_error"
                        return

                    continue

                status = result["status"]
                approved = result["approved"]

                if approved:
                    credential = result["credential"]
                    device_id = result["device_id"]

                    # Save immediately; never send the credential to the browser.
                    await asyncio.to_thread(
                        save_device_credential,
                        device_id,
                        credential,
                    )

                    await asyncio.to_thread(save_device_id, device_id)

                    self._paired_device_id = device_id
                    self._last_status = "approved"
                    return

                self._last_status = status

                if status in TERMINAL_STATUSES:
                    return

            self._last_status = "expired"

        except asyncio.CancelledError:
            self._last_status = "cancelled"
            raise
        except Exception:
            # Do not expose challenge or credential data in error messages.
            self._last_status = "error"
        finally:
            # Drop the in-memory challenge reference when the worker finishes.
            challenge = ""

    async def shutdown(self) -> None:
        """Cancel an active pairing worker during application shutdown."""

        task = self._task

        if task is not None and not task.done():
            task.cancel()

            try:
                await task
            except asyncio.CancelledError:
                pass

        self._task = None


pairing_worker = PairingWorker()
