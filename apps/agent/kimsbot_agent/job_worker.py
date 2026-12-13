"""Background cloud job worker and authenticated VS Code handoff."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

logger = logging.getLogger(__name__)

from apps.agent.kimsbot_agent.config import get_agent_settings
from apps.agent.kimsbot_agent.credential_store import get_device_credential
from apps.agent.kimsbot_agent.identity import get_device_id
from apps.agent.kimsbot_agent.job_client import CloudJobClient, JobClientError


class LocalJobWorker:
    """Claims cloud jobs, generates files and hands them to VS Code."""

    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None
        self._active: dict[str, Any] | None = None
        self._delivered = False
        self._lock = asyncio.Lock()
        self._last_error: str | None = None
        self._last_job_id: str | None = None
        self._authenticated = False
        self._credentials_available = False
        self._extension_last_seen_at: datetime | None = None
        self._event_condition = asyncio.Condition()
        self._event_revision = 0

    @property
    def status(self) -> dict[str, Any]:
        running = self._task is not None and not self._task.done()
        recovery_hold = (
            Path.home()
            / "KimsBotProjects"
            / ".kimsbot-recovery-hold"
        ).is_file()

        if not running:
            worker_state = "stopped"
        elif recovery_hold:
            worker_state = "paused_by_recovery_hold"
        elif self._active is not None:
            worker_state = "active"
        elif self._last_error:
            worker_state = "error"
        elif self._authenticated:
            worker_state = "authenticated"
        elif self._credentials_available:
            worker_state = "credentials_available"
        else:
            worker_state = "waiting_for_credentials"

        return {
            "job_worker_running": running,
            "job_worker_authenticated": self._authenticated,
            "job_worker_credentials_available": self._credentials_available,
            "job_worker_state": worker_state,
            "recovery_hold_active": recovery_hold,
            "active_job_id": (
                self._active.get("job_id") if self._active else None
            ),
            "last_job_id": self._last_job_id,
            "job_worker_error": self._last_error,
            "extension_installed": self.extension_installed,
            "extension_last_seen_at": (
                self._extension_last_seen_at.isoformat()
                if self._extension_last_seen_at else None
            ),
        }

    @property
    def extension_installed(self) -> bool:
        """True only while an authenticated extension heartbeat is recent."""
        last_seen = self._extension_last_seen_at
        return bool(
            last_seen
            and datetime.now(UTC) - last_seen <= timedelta(seconds=90)
        )

    def record_extension_heartbeat(self) -> None:
        """Record a heartbeat after the server middleware authenticates it."""
        self._extension_last_seen_at = datetime.now(UTC)

    async def _notify_extension(self) -> None:
        """Publish a revision change to any waiting authenticated extension."""
        async with self._event_condition:
            self._event_revision += 1
            self._event_condition.notify_all()

    async def wait_for_extension_change(
        self,
        revision: int,
        timeout: float = 20.0,
    ) -> dict[str, Any]:
        """Wait for a job lifecycle event, with a bounded recovery timeout."""
        async with self._event_condition:
            if self._event_revision == revision:
                try:
                    await asyncio.wait_for(
                        self._event_condition.wait_for(
                            lambda: self._event_revision != revision
                        ),
                        timeout=max(1.0, min(float(timeout), 25.0)),
                    )
                except asyncio.TimeoutError:
                    pass

            current_revision = self._event_revision

        # Use the existing lock-protected delivery method as the source
        # of truth; event notifications never carry mutable job state.
        job = await self.next_for_extension()

        return {
            "revision": current_revision,
            "job": job,
        }

    async def start(self) -> None:
        if self._task is not None and not self._task.done():
            return

        self._task = asyncio.create_task(
            self._run(),
            name="kimsbot-cloud-job-worker",
        )

    async def _client(self) -> CloudJobClient | None:
        device_id = await asyncio.to_thread(get_device_id)
        if not device_id:
            self._authenticated = False
            self._credentials_available = False
            return None

        credential = await asyncio.to_thread(
            get_device_credential,
            device_id,
        )
        if not credential:
            self._authenticated = False
            self._credentials_available = False
            return None

        self._credentials_available = True
        return CloudJobClient(device_id, credential)

    async def _plan_with_cancellation(
        self,
        client: CloudJobClient,
        job_id: str,
    ) -> dict[str, Any] | None:
        """Stop waiting for an AI plan when the owner cancels the cloud job."""

        planning_task = asyncio.create_task(client.plan(job_id))
        started = asyncio.get_running_loop().time()

        try:
            while not planning_task.done():
                await asyncio.wait({planning_task}, timeout=2.0)

                if planning_task.done():
                    break

                try:
                    current = await client.get_job_status(job_id)
                except Exception as exc:
                    logger.warning(
                        "Could not check cancellation status for job %s: %s",
                        job_id,
                        exc,
                    )
                    continue

                if current.get("status") == "cancelled":
                    logger.info(
                        "Cloud cancellation detected during planning: job=%s",
                        job_id,
                    )
                    planning_task.cancel()
                    await asyncio.gather(
                        planning_task,
                        return_exceptions=True,
                    )
                    return None

                if asyncio.get_running_loop().time() - started >= 240:
                    planning_task.cancel()
                    await asyncio.gather(
                        planning_task,
                        return_exceptions=True,
                    )
                    raise asyncio.TimeoutError(
                        "Cloud project planning exceeded the 4-minute timeout."
                    )

            planned = await planning_task

            # Check once more before handing the plan to the extension.
            try:
                current = await client.get_job_status(job_id)
            except Exception as exc:
                logger.warning(
                    "Could not perform final cancellation check for job %s: %s",
                    job_id,
                    exc,
                )
            else:
                if current.get("status") == "cancelled":
                    logger.info(
                        "Cloud cancellation detected before extension handoff: "
                        "job=%s",
                        job_id,
                    )
                    return None

            return planned

        finally:
            if not planning_task.done():
                planning_task.cancel()
                await asyncio.gather(
                    planning_task,
                    return_exceptions=True,
                )

    async def _run(self) -> None:
        settings = get_agent_settings()

        recovery_hold_logged = False
        parked_authorized_job_id = None

        while True:
            projects_dir = Path.home() / "KimsBotProjects"
            hold_file = projects_dir / ".kimsbot-recovery-hold"
            authorization_file = projects_dir / ".kimsbot-taskflow-authorization"
            recovery_hold_active = hold_file.is_file()
            authorized_job_id = None
            authorized_project_id = None

            if recovery_hold_active:
                try:
                    authorization_lines = authorization_file.read_text(
                        encoding="utf-8"
                    ).splitlines()
                    if len(authorization_lines) == 2:
                        authorized_job_id = authorization_lines[0].strip().lower()
                        authorized_project_id = authorization_lines[1].strip().lower()
                except (OSError, ValueError):
                    pass

                if not authorized_job_id or not authorized_project_id:
                    if not recovery_hold_logged:
                        logger.warning(
                            "Recovery hold is active and no valid two-ID "
                            "TaskFlow authorization exists. All claims remain blocked."
                        )
                        recovery_hold_logged = True
                    await asyncio.sleep(5)
                    continue

                if parked_authorized_job_id == authorized_job_id:
                    await asyncio.sleep(30)
                    continue

                if not recovery_hold_logged:
                    logger.warning(
                        "Recovery hold active. Only authorized job %s "
                        "for project %s may be claimed.",
                        authorized_job_id,
                        authorized_project_id,
                    )
                    recovery_hold_logged = True
            else:
                recovery_hold_logged = False
            try:
                # Do not claim another job until the current job is completed.
                if self._active is not None:
                    await asyncio.sleep(2)
                    continue

                client = await self._client()
                if client is None:
                    await asyncio.sleep(settings.heartbeat_interval_seconds)
                    continue

                self._authenticated = True

                if recovery_hold_active:
                    try:
                        claim = await client.claim_specific(authorized_job_id)
                    except JobClientError as claim_error:
                        # A 409 can mean this exact authorized job was
                        # already claimed before the local worker restarted.
                        # Inspect only that job; never claim an unrelated job.
                        if claim_error.status_code != 409:
                            raise

                        current = await client.get_job_status(
                            authorized_job_id
                        )
                        current_job_id = str(
                            current.get("job_id", "")
                        ).lower()
                        current_project_id = str(
                            current.get("project_id", "")
                        ).lower()
                        current_status = current.get("status")

                        if (
                            current_job_id != authorized_job_id.lower()
                            or current_project_id != authorized_project_id.lower()
                        ):
                            raise JobClientError(
                                "Cloud status response did not match both "
                                "explicitly authorized TaskFlow IDs."
                            )

                        logger.error(
                            "AUTHORIZED JOB RECOVERY: job=%s project=%s "
                            "cloud_status=%s response=%r",
                            authorized_job_id,
                            authorized_project_id,
                            current_status,
                            current,
                        )

                        if current_status == "succeeded":
                            checkpoint = current.get("checkpoint")
                            if not isinstance(checkpoint, dict):
                                checkpoint = {}

                            logger.critical(
                                "AUTHORIZED JOB PARKED: cloud reports succeeded "
                                "but checkpoint is incomplete. job=%s project=%s "
                                "planned=%r plan_file_count=%r "
                                "generated_file_count=%r next_file_index=%r. "
                                "No new claim will be attempted; local recovery "
                                "files remain untouched.",
                                authorized_job_id,
                                authorized_project_id,
                                checkpoint.get("planned"),
                                checkpoint.get("plan_file_count"),
                                checkpoint.get("generated_file_count"),
                                checkpoint.get("next_file_index"),
                            )
                            parked_authorized_job_id = authorized_job_id
                            await asyncio.sleep(1)
                            continue

                        if current_status not in {"claimed", "running"}:
                            raise claim_error

                        claim = {
                            "job_id": authorized_job_id,
                            "project_id": authorized_project_id,
                            "attempt_count": 0,
                        }

                        logger.warning(
                            "Resuming the existing authorized cloud job "
                            "without creating a new claim: job=%s status=%s",
                            authorized_job_id,
                            current_status,
                        )
                else:
                    claim = await client.claim_next()

                if claim is None and not recovery_hold_active:
                    autonomous = await client.create_autonomous_project()

                    if autonomous and autonomous.get("created") is True:
                        logger.info(
                            "Created autonomous cloud project: %s",
                            autonomous.get("title", "Untitled project"),
                        )
                        claim = await client.claim_next()

                if claim is None:
                    self._last_error = None
                    await asyncio.sleep(3)
                    continue

                job_id = claim.get("job_id")
                if not job_id:
                    raise JobClientError("Claimed job has no job identifier.")

                if (
                    recovery_hold_active
                    and str(claim.get("project_id", "")).lower()
                    != authorized_project_id
                ):
                    message = (
                        "Claimed job project does not match the explicitly "
                        "authorized TaskFlow project. Execution blocked."
                    )
                    await client.fail(job_id, message)
                    self._last_error = message
                    logger.error("%s job=%s", message, job_id)
                    await asyncio.sleep(1)
                    continue

                self._last_job_id = str(job_id)

                try:
                    await client.report_progress(
                        job_id,
                        {
                            "stage": "generating",
                            "message": "Generating project files with AI.",
                        },
                    )

                    logger.info(
                        "Starting AI file generation for cloud job %s",
                        job_id,
                    )

                    try:
                        planned = await self._plan_with_cancellation(
                            client,
                            str(job_id),
                        )
                    except asyncio.TimeoutError as exc:
                        raise JobClientError(
                            "Cloud project planning exceeded the 4-minute timeout."
                        ) from exc

                    if planned is None:
                        logger.info(
                            "Cancelled job stopped before VS Code handoff: %s",
                            job_id,
                        )
                        self._last_error = None
                        await asyncio.sleep(1)
                        continue

                    plan_files = planned.get("files")
                    if not isinstance(plan_files, list) or not plan_files:
                        raise JobClientError(
                            "Cloud returned no usable project file plan."
                        )

                    recovered_files = planned.get(
                        "generatedFiles",
                        planned.get("generated_files", []),
                    )
                    next_file_index = planned.get(
                        "nextFileIndex",
                        planned.get("next_file_index", len(recovered_files))
                        if isinstance(recovered_files, list)
                        else 0,
                    )

                    if not isinstance(recovered_files, list):
                        raise JobClientError(
                            "Cloud returned an invalid recovered-file checkpoint."
                        )

                    if (
                        not isinstance(next_file_index, int)
                        or isinstance(next_file_index, bool)
                        or next_file_index != len(recovered_files)
                        or next_file_index > len(plan_files)
                    ):
                        raise JobClientError(
                            "Cloud returned an inconsistent recovery file index."
                        )

                    for index, recovered_file in enumerate(recovered_files):
                        if (
                            not isinstance(recovered_file, dict)
                            or not isinstance(recovered_file.get("path"), str)
                            or not isinstance(recovered_file.get("content"), str)
                            or recovered_file["path"] != plan_files[index].get("path")
                        ):
                            raise JobClientError(
                                "Cloud returned a recovered file that does not "
                                "match the project manifest."
                            )

                    prepared = {
                        "job_id": str(job_id),
                        "project_id": str(
                            planned.get(
                                "projectId",
                                planned.get(
                                    "project_id",
                                    claim.get("project_id", ""),
                                ),
                            )
                        ),
                        "summary": planned.get("summary", ""),
                        "plan": plan_files,
                        "files": recovered_files,
                        "next_file_index": next_file_index,
                    }

                    async with self._lock:
                        self._active = prepared
                        self._delivered = False

                    await self._notify_extension()

                    logger.info(
                        "PROJECT READY FOR EXTENSION: job=%s files=%s",
                        job_id,
                        len(plan_files),
                    )
                    self._last_error = None

                except JobClientError as exc:
                    try:
                        await client.fail(job_id, str(exc))
                    except JobClientError:
                        pass
                    self._last_error = str(exc)

                await asyncio.sleep(1)

            except asyncio.CancelledError:
                raise
            except JobClientError as exc:
                logger.exception("Cloud job worker request failed")
                self._last_error = str(exc)
                await asyncio.sleep(5)
            except Exception as exc:
                logger.exception("Unexpected error in local cloud job worker")
                self._authenticated = False
                self._last_error = (
                    f"Worker error: {type(exc).__name__}: {str(exc)[:300]}"
                )
                await asyncio.sleep(5)

    async def next_for_extension(self) -> dict[str, Any] | None:
        """Return the active job until it is completed or failed.

        Repeated delivery allows a reconnected extension to resume after
        a temporary VS Code disconnect.
        """
        async with self._lock:
            if self._active is None:
                return None

            logger.info(
                "Delivering generated project to VS Code extension: job=%s",
                self._active["job_id"],
            )
            return dict(self._active)

    async def get_cloud_status(self, job_id: str) -> dict[str, Any]:
        """Read the cloud status for an extension-owned job."""
        client = await self._client()
        if client is None:
            raise JobClientError("The local agent is not paired.")
        return await client.get_job_status(job_id)

    async def acknowledge_cancelled(self, job_id: str) -> None:
        """Release only the matching active job after extension cancellation."""
        async with self._lock:
            active = self._active
            if active is None:
                return
            if active.get("job_id") != job_id:
                raise ValueError("No matching active job exists.")
            self._active = None
            self._delivered = False

        await self._notify_extension()
        logger.info("VS Code acknowledged cancellation: job=%s", job_id)

    async def acknowledge_stale(self, job_id: str) -> None:
        """Release only a matching local handoff whose cloud job no longer exists."""
        async with self._lock:
            active = self._active
            if active is None:
                return
            if active.get("job_id") != job_id:
                raise ValueError("No matching active job exists.")
            self._active = None
            self._delivered = False

        await self._notify_extension()
        logger.warning("VS Code released stale local handoff: job=%s", job_id)

    async def report_progress(
        self,
        job_id: str,
        progress: dict[str, Any],
    ) -> None:
        async with self._lock:
            active = self._active

        if active is None or active["job_id"] != job_id:
            raise ValueError("No matching active job exists.")

        client = await self._client()
        if client is None:
            raise JobClientError("The local agent is not paired.")

        await client.report_progress(job_id, progress, status="coding")

    async def generate_next_file(
        self,
        job_id: str,
        file_index: int,
    ) -> dict[str, Any]:
        """Generate the next planned file and persist it in the active manifest."""

        async with self._lock:
            active = self._active

            if active is None or active.get("job_id") != job_id:
                raise ValueError("No matching active job exists.")

            plan = active.get("plan")
            files = active.get("files")

            if not isinstance(plan, list) or not isinstance(files, list):
                raise ValueError("The active job has no valid file plan.")

            if not isinstance(file_index, int) or isinstance(file_index, bool):
                raise ValueError("File index must be an integer.")

            if file_index < len(files):
                existing = files[file_index]
                if isinstance(existing, dict):
                    return dict(existing)
                raise ValueError("The persisted generated file is invalid.")

            if file_index != len(files) or file_index >= len(plan):
                raise ValueError("File generation must follow the planned order.")

            client = await self._client()
            if client is None:
                raise JobClientError("The local agent is not paired.")

            generated_file = await client.generate_file(job_id, file_index)

            expected_path = plan[file_index].get("path")
            if generated_file.get("path") != expected_path:
                raise JobClientError(
                    "Generated file path does not match the project plan."
                )

            active["files"].append(generated_file)
            active["next_file_index"] = len(active["files"])

            logger.info(
                "Incremental file generated: job=%s index=%s path=%s",
                job_id,
                file_index,
                expected_path,
            )

        return dict(generated_file)

    async def repair(
        self,
        job_id: str,
        attempt: int,
        diagnostics: list[dict[str, Any]],
        files: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Relay a repair request for the currently active job."""

        async with self._lock:
            active = self._active

        if active is None or active["job_id"] != job_id:
            raise ValueError("No matching active job exists.")

        client = await self._client()
        if client is None:
            raise JobClientError("The local agent is not paired.")

        result = await client.repair(
            job_id,
            attempt,
            diagnostics,
            files,
        )

        corrected = result.get("files", [])
        async with self._lock:
            current = self._active

            if current is None or current["job_id"] != job_id:
                raise ValueError("The active job changed while repair was running.")

            active_files = current.get("files", [])
            by_path = {
                item["path"]: item
                for item in active_files
                if isinstance(item, dict) and isinstance(item.get("path"), str)
            }

            for item in corrected:
                if item["path"] not in by_path:
                    raise ValueError(
                        f"Cloud repair returned an unknown file: {item['path']}"
                    )
                by_path[item["path"]] = {
                    **by_path[item["path"]],
                    **item,
                }

            current["files"] = [
                by_path[item["path"]]
                for item in active_files
            ]

        return result

    async def complete(
        self,
        job_id: str,
        result: dict[str, Any],
    ) -> None:
        async with self._lock:
            active = self._active

        client = await self._client()
        if client is None:
            raise JobClientError("The local agent is not paired.")

        if active is None or active["job_id"] != job_id:
            # The cloud may have committed completion even if the local
            # response was lost or the worker restarted before acknowledging it.
            cloud_status = await client.get_job_status(job_id)
            if cloud_status.get("status") == "succeeded":
                return
            raise ValueError("No matching active job exists.")

        combined = {
            "summary": active.get("summary", ""),
            "files": active.get("files", []),
            **result,
        }

        await client.complete(job_id, combined)

        async with self._lock:
            # Never clear a different job that may have become active while
            # the cloud completion request was in flight.
            if (
                self._active is not None
                and self._active.get("job_id") == job_id
            ):
                self._active = None
                self._delivered = False

        await self._notify_extension()

    async def fail(self, job_id: str, error: str) -> None:
        async with self._lock:
            active = self._active

        if active is None or active["job_id"] != job_id:
            raise ValueError("No matching active job exists.")

        client = await self._client()
        if client is None:
            raise JobClientError("The local agent is not paired.")

        try:
            await client.fail(job_id, error)
        except JobClientError as exc:
            if (
                exc.status_code == 404
                and "Agent job not found." in str(exc)
            ):
                logger.warning(
                    "Cloud no longer recognizes job %s; releasing only "
                    "its stale local handoff. Workspace files are untouched.",
                    job_id,
                )
                await self.acknowledge_stale(job_id)
                return
            raise

        async with self._lock:
            if (
                self._active is not None
                and self._active.get("job_id") == job_id
            ):
                self._active = None
                self._delivered = False

        await self._notify_extension()

    async def shutdown(self) -> None:
        task = self._task

        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

        self._task = None
        self._authenticated = False


job_worker = LocalJobWorker()
