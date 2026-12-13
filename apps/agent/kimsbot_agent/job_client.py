"""Authenticated cloud job operations for the Kims Bot local agent."""

from typing import Any
from uuid import UUID

import httpx

from apps.agent.kimsbot_agent.config import get_agent_settings


class JobClientError(RuntimeError):
    """Raised when a cloud job operation fails."""

    def __init__(
        self,
        message: str,
        status_code: int | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code


class CloudJobClient:
    """Communicate with the cloud using the paired device credential."""

    def __init__(self, device_id: str, credential: str) -> None:
        self.device_id = device_id
        self._credential = credential
        self._settings = get_agent_settings()

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._credential}"}

    async def _request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        timeout: float | httpx.Timeout | None = None,
    ) -> Any:
        url = f"{self._settings.api_base_url}/api/agent{path}"

        try:
            async with httpx.AsyncClient(
                timeout=(
                    timeout
                    if timeout is not None
                    else self._settings.request_timeout_seconds
                ),
            ) as client:
                response = await client.request(
                    method,
                    url,
                    headers=self._headers(),
                    json=payload,
                )

            if response.status_code in {401, 403}:
                raise JobClientError(
                    "Cloud rejected the paired device credential.",
                    status_code=response.status_code,
                )

            if response.status_code >= 400:
                raise JobClientError(
                    f"Cloud job request failed with HTTP "
                    f"{response.status_code}: {response.text[:500]}",
                    status_code=response.status_code,
                )

            if response.status_code == 204 or not response.content:
                return None

            return response.json()

        except JobClientError:
            raise
        except httpx.TimeoutException as exc:
            raise JobClientError(
                f"Cloud job request timed out: {method} {path}."
            ) from exc
        except httpx.HTTPError as exc:
            raise JobClientError(
                "Could not communicate with the Kims Bot cloud API."
            ) from exc
        except ValueError as exc:
            raise JobClientError(
                "Cloud returned an invalid job response."
            ) from exc

    async def claim_specific(self, job_id: str) -> dict[str, Any]:
        """Claim only the explicitly authorized cloud job."""

        try:
            normalized_id = str(UUID(job_id))
        except (ValueError, TypeError, AttributeError) as exc:
            raise JobClientError("Invalid explicit cloud job identifier.") from exc

        result = await self._request(
            "POST",
            f"/jobs/{normalized_id}/claim",
        )

        if not isinstance(result, dict):
            raise JobClientError("Cloud returned an invalid exact-job claim.")

        normalized = dict(result)
        normalized["job_id"] = result.get("job_id") or result.get("jobId")
        normalized["project_id"] = (
            result.get("project_id") or result.get("projectId")
        )
        normalized["attempt_count"] = (
            result.get("attempt_count", result.get("attemptCount", 0))
        )

        if str(normalized["job_id"]) != normalized_id:
            raise JobClientError(
                "Cloud returned a job different from the explicitly authorized job."
            )

        if not normalized["project_id"]:
            raise JobClientError("Cloud exact-job claim omitted projectId.")

        return normalized

    async def claim_next(self) -> dict[str, Any] | None:
        result = await self._request("POST", "/jobs/claim")

        if result is None:
            return None

        if not isinstance(result, dict):
            raise JobClientError("Cloud returned an invalid job payload.")

        # FastAPI serializes ApiSchema fields using camelCase aliases.
        # Normalize both API naming formats for the local worker.
        normalized = dict(result)
        normalized["job_id"] = result.get("job_id") or result.get("jobId")
        normalized["project_id"] = (
            result.get("project_id") or result.get("projectId")
        )
        normalized["attempt_count"] = (
            result.get("attempt_count", result.get("attemptCount", 0))
        )

        if not normalized["job_id"]:
            raise JobClientError(
                "Cloud returned a claimed job without jobId or job_id."
            )

        return normalized

    async def create_autonomous_project(self):
        """Request a new cloud project only when the owner's queue is empty."""

        result = await self._request("POST", "/jobs/autonomous")

        if result is not None and not isinstance(result, dict):
            raise RuntimeError(
                "Cloud returned an invalid autonomous project response."
            )

        return result


    async def get_job_status(self, job_id: str) -> dict[str, Any]:
        """Read the latest cloud status for a claimed job."""
        result = await self._request(
            "GET",
            f"/jobs/{job_id}/status",
        )
        if not isinstance(result, dict):
            raise JobClientError("Cloud returned an invalid job status.")
        return result

    async def plan(
        self,
        job_id: UUID | str,
    ) -> dict[str, Any]:
        """Request an ordered project manifest without generating source files."""

        result = await self._request(
            "POST",
            f"/jobs/{job_id}/plan",
            timeout=httpx.Timeout(180.0, connect=10.0),
        )

        if not isinstance(result, dict):
            raise JobClientError("Cloud returned an invalid project plan.")

        files = result.get("files")
        if not isinstance(files, list) or not files:
            raise JobClientError("Cloud project plan contains no files.")

        for item in files:
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("path"), str)
                or not isinstance(item.get("purpose"), str)
            ):
                raise JobClientError("Cloud returned an invalid planned file.")

        return result

    async def generate_file(
        self,
        job_id: UUID | str,
        file_index: int,
    ) -> dict[str, Any]:
        """Generate exactly one file from the cloud's ordered project plan."""

        if not isinstance(file_index, int) or isinstance(file_index, bool):
            raise ValueError("File index must be an integer.")
        if file_index < 0:
            raise ValueError("File index cannot be negative.")

        result = await self._request(
            "POST",
            f"/jobs/{job_id}/files/{file_index}/generate",
            timeout=httpx.Timeout(240.0, connect=10.0),
        )

        if not isinstance(result, dict):
            raise JobClientError("Cloud returned an invalid file response.")

        item = result.get("file")
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("path"), str)
            or not isinstance(item.get("content"), str)
        ):
            raise JobClientError("Cloud returned an invalid generated file.")

        # FastAPI serializes response schema fields using camelCase aliases.
        # Accept both formats so the local worker validates the actual index.
        returned_file_index = result.get(
            "file_index",
            result.get("fileIndex"),
        )

        if returned_file_index != file_index:
            raise JobClientError(
                f"Cloud returned file index {returned_file_index!r}; "
                f"expected {file_index}."
            )

        return item

    async def generate(
        self,
        job_id: UUID | str,
    ) -> dict[str, Any]:
        # AI generation can take considerably longer than normal API calls.
        result = await self._request(
            "POST",
            f"/jobs/{job_id}/generate",
            timeout=httpx.Timeout(240.0, connect=10.0),
        )

        if not isinstance(result, dict):
            raise JobClientError("Cloud returned an invalid generation result.")

        if not isinstance(result.get("files"), list):
            raise JobClientError("Cloud generation result has no valid files.")

        if not result["files"]:
            raise JobClientError("Cloud generation returned no project files.")

        for item in result["files"]:
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("path"), str)
                or not isinstance(item.get("content"), str)
            ):
                raise JobClientError("Cloud returned an invalid generated file.")

        return result

    async def repair(
        self,
        job_id: UUID | str,
        attempt: int,
        diagnostics: list[dict[str, Any]],
        files: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Request bounded diagnostic-driven repairs from the authenticated cloud."""

        result = await self._request(
            "POST",
            f"/jobs/{job_id}/repair",
            {
                "attempt": attempt,
                "diagnostics": diagnostics,
                "files": files,
            },
            timeout=httpx.Timeout(180.0, connect=10.0),
        )

        if not isinstance(result, dict) or not isinstance(result.get("files"), list):
            raise JobClientError("Cloud returned an invalid repair response.")

        if not result["files"]:
            raise JobClientError("Cloud returned no corrected files.")

        for item in result["files"]:
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("path"), str)
                or not isinstance(item.get("content"), str)
            ):
                raise JobClientError("Cloud returned an invalid repaired file.")

        return result

    async def complete_code(
        self,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Request an editor completion without touching project jobs."""

        result = await self._request(
            "POST",
            "/completions",
            payload,
            timeout=httpx.Timeout(25.0, connect=5.0),
        )

        if not isinstance(result, dict):
            raise JobClientError("Cloud returned an invalid code completion.")

        text = result.get("text", "")
        suggestions = result.get("suggestions", [])

        if not isinstance(text, str) or not isinstance(suggestions, list):
            raise JobClientError("Cloud returned malformed code completions.")

        if len(text) > 2_000 or len(suggestions) > 5:
            raise JobClientError("Cloud returned oversized code completions.")

        for item in suggestions:
            if (
                not isinstance(item, dict)
                or not isinstance(item.get("label"), str)
                or not isinstance(item.get("insertText", item.get("insert_text")), str)
            ):
                raise JobClientError("Cloud returned an invalid completion suggestion.")

        return result

    async def report_progress(
        self,
        job_id: UUID | str,
        progress: dict[str, Any],
        status: str = "running",
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"/jobs/{job_id}/progress",
            {"status": status, "progress": progress},
        )

    async def complete(
        self,
        job_id: UUID | str,
        result: dict[str, Any],
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"/jobs/{job_id}/complete",
            {"result": result},
        )

    async def fail(
        self,
        job_id: UUID | str,
        error: str,
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"/jobs/{job_id}/failed",
            {"error": error[:10_000]},
        )
