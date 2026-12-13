"""Secure cloud job lifecycle for authenticated local agents."""

import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.app.core.agent_auth import AuthenticatedDevice
from apps.api.app.models import (
    AgentDevice,
    Notification,
    Project,
    ProjectFile,
    ProjectJob,
)
from apps.api.app.services.generation_service import (
    GenerationError,
    generate_project_files,
    generate_single_project_file,
    plan_project_files,
    repair_project_files,
)

from apps.api.app.schemas.agent import (
    AgentJobActionResponse,
    AgentJobClaimResponse,
    AgentJobFailureRequest,
    AgentJobProgressRequest,
    AgentJobResultRequest,
)


async def _queue_job_notification(
    db: AsyncSession,
    *,
    user_id: UUID,
    job_id: UUID,
    project: Project,
    event: str,
    title: str,
    message: str,
    notification_type: str,
) -> None:
    """Add one durable notification per job lifecycle event."""

    event_key = f"job:{job_id}:{event}"

    existing = await db.scalar(
        select(Notification.id).where(
            Notification.event_key == event_key
        )
    )
    if existing is not None:
        return

    db.add(
        Notification(
            user_id=user_id,
            title=title,
            message=message,
            type=notification_type,
            is_read=False,
            action_url=f"/projects/{project.id}",
            metadata_json={
                "project_id": str(project.id),
                "job_id": str(job_id),
                "status": event,
            },
            event_key=event_key,
        )
    )



async def claim_next_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
) -> AgentJobClaimResponse | None:
    """Atomically claim the oldest available job for this device owner."""

    now = datetime.now(UTC)

    # RECOVER ABANDONED GENERATED JOBS
    # Cached results can be recovered quickly without consuming another attempt.
    # Jobs still generating without a cached result receive a longer lease.
    stale_result = await db.scalars(
        select(ProjectJob)
        .join(
            Project,
            Project.id == ProjectJob.project_id,
        )
        .where(
            ProjectJob.owner_id == device.owner_id,
            Project.owner_id == device.owner_id,
            ProjectJob.status.in_(("claimed", "running")),
            ProjectJob.claimed_at.is_not(None),
            ProjectJob.claimed_at <= now - timedelta(seconds=60),
        )
        .order_by(ProjectJob.claimed_at.asc())
        .limit(20)
        .with_for_update(skip_locked=True)
    )

    for candidate in stale_result.all():
        claimed_at = candidate.claimed_at
        if claimed_at.tzinfo is None:
            claimed_at = claimed_at.replace(tzinfo=UTC)

        age_seconds = (now - claimed_at).total_seconds()
        cached = candidate.result if isinstance(candidate.result, dict) else {}
        has_cached_files = (
            cached.get("generated") is True
            and isinstance(cached.get("files"), list)
            and bool(cached.get("files"))
        )

        if not (
            (has_cached_files and age_seconds >= 60)
            or age_seconds >= 600
        ):
            continue

        recovered_project = await db.scalar(
            select(Project).where(
                Project.id == candidate.project_id,
                Project.owner_id == device.owner_id,
            )
        )

        if recovered_project is None:
            continue

        candidate.status = "claimed"
        candidate.claimed_at = now
        candidate.started_at = None
        candidate.error = None

        recovered_project.status = "generating"
        recovered_project.error = None

        await _queue_job_notification(
            db,
            user_id=device.owner_id,
            job_id=candidate.id,
            project=recovered_project,
            event="picked_up",
            title="Project picked up",
            message=f"{recovered_project.title} has been picked up by your Kims Bot agent.",
            notification_type="agent",
        )

        await db.commit()

        return AgentJobClaimResponse(
            job_id=candidate.id,
            project_id=recovered_project.id,
            status="claimed",
            payload=candidate.request_payload or {},
            attempt_count=candidate.attempt_count,
        )

    job = await db.scalar(
        select(ProjectJob)
        .join(
            Project,
            Project.id == ProjectJob.project_id,
        )
        .where(
            ProjectJob.owner_id == device.owner_id,
            Project.owner_id == device.owner_id,
            ProjectJob.status == "queued",
            ProjectJob.available_at <= now,
            ProjectJob.attempt_count < ProjectJob.max_attempts,
        )
        .order_by(ProjectJob.created_at.asc())
        .limit(1)
        .with_for_update(skip_locked=True)
    )

    if job is None:
        return None

    project = await db.scalar(
        select(Project).where(
            Project.id == job.project_id,
            Project.owner_id == device.owner_id,
        )
    )

    if project is None:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The project associated with this job was not found.",
        )

    job.status = "claimed"
    job.claimed_at = now
    job.started_at = None
    job.error = None
    job.attempt_count += 1

    project.status = "generating"
    project.error = None

    await _queue_job_notification(
        db,
        user_id=device.owner_id,
        job_id=job.id,
        project=project,
        event="picked_up",
        title="Project picked up",
        message=f"{project.title} has been picked up by your Kims Bot agent.",
        notification_type="agent",
    )

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentJobClaimResponse(
        job_id=job.id,
        project_id=project.id,
        status="claimed",
        payload=job.request_payload or {},
        attempt_count=job.attempt_count,
    )


async def claim_specific_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
) -> AgentJobClaimResponse:
    """Claim exactly one owned queued job without stale-job recovery."""

    now = datetime.now(UTC)

    job = await db.scalar(
        select(ProjectJob)
        .join(Project, Project.id == ProjectJob.project_id)
        .where(
            ProjectJob.id == job_id,
            ProjectJob.owner_id == device.owner_id,
            Project.owner_id == device.owner_id,
            ProjectJob.status.in_({"queued", "failed"}),
            ProjectJob.available_at <= now,
        )
        .with_for_update(skip_locked=True)
    )

    if job is None:
        owned_status = await db.scalar(
            select(ProjectJob.status).where(
                ProjectJob.id == job_id,
                ProjectJob.owner_id == device.owner_id,
            )
        )

        if owned_status is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Agent job not found.",
            )

        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The specified job is not currently claimable.",
        )

    if job.status == "queued" and job.attempt_count >= job.max_attempts:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The specified job has exhausted its attempts.",
        )

    if job.status == "failed":
        previous_error = str(job.error or "")
        saved_result = job.result if isinstance(job.result, dict) else {}
        saved_plan = saved_result.get("plan")

        if not previous_error.startswith(
            "Writer stopped to preserve unsaved editor changes:"
        ):
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Job failure is not eligible for editor recovery.",
            )

        if saved_result.get("planned") is not True or not isinstance(
            saved_plan, list
        ) or not saved_plan:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="The saved project plan is missing or invalid.",
            )

        saved_result = dict(saved_result)
        saved_result["recovery_previous_error"] = previous_error
        saved_result["recovery_reason"] = "authorized_editor_buffer_recovery"
        job.result = saved_result

    project = await db.scalar(
        select(Project).where(
            Project.id == job.project_id,
            Project.owner_id == device.owner_id,
        )
    )

    if project is None:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The project associated with this job was not found.",
        )

    job.status = "claimed"
    job.claimed_at = now
    job.started_at = None
    job.error = None
    job.attempt_count += 1

    project.status = "generating"
    project.error = None

    await _queue_job_notification(
        db,
        user_id=device.owner_id,
        job_id=job.id,
        project=project,
        event="picked_up",
        title="Project picked up",
        message=f"{project.title} has been picked up by your Kims Bot agent.",
        notification_type="agent",
    )

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentJobClaimResponse(
        job_id=job.id,
        project_id=project.id,
        status="claimed",
        payload=job.request_payload or {},
        attempt_count=job.attempt_count,
    )


async def _load_owned_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
) -> tuple[ProjectJob, Project]:
    """Load a job and project belonging to the authenticated device owner."""

    job = await db.scalar(
        select(ProjectJob)
        .where(
            ProjectJob.id == job_id,
            ProjectJob.owner_id == device.owner_id,
        )
        .with_for_update()
    )

    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Agent job not found.",
        )

    project = await db.scalar(
        select(Project)
        .where(
            Project.id == job.project_id,
            Project.owner_id == device.owner_id,
        )
        .with_for_update()
    )

    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The project associated with this job was not found.",
        )

    return job, project


async def update_job_progress(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
    payload: AgentJobProgressRequest,
) -> AgentJobActionResponse:
    """Record progress reported by the executing local agent."""

    job, project = await _load_owned_job(db, device, job_id)

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This job is no longer available for progress updates.",
        )

    now = datetime.now(UTC)
    job.status = "running"
    job.started_at = job.started_at or now

    project.status = "generating" if payload.status == "running" else "coding"

    progress_data = dict(payload.progress)

    # Normalize the extension's field names to the project response schema.
    if "filesTotal" in progress_data:
        progress_data["totalFiles"] = progress_data.pop("filesTotal")

    if "currentFile" in progress_data:
        progress_data["file"] = progress_data.pop("currentFile")

    project.progress = {
        **progress_data,
        "updatedAt": now.isoformat(),
    }

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentJobActionResponse(updated=True, status="running")


async def complete_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
    payload: AgentJobResultRequest,
) -> AgentJobActionResponse:
    """Mark a running job and its project as completed."""

    job, project = await _load_owned_job(db, device, job_id)

    # A completion response may be lost after the database commit.
    # Accept a repeated request for this same owned, succeeded job
    # without rewriting its result or duplicating lifecycle side effects.
    if job.status == "succeeded":
        return AgentJobActionResponse(updated=True, status="succeeded")

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This job cannot be completed in its current state.",
        )

    now = datetime.now(UTC)

    # Persist files actually written by the local agent. Fall back to the
    # generated cloud files for completion payloads without writtenFiles.
    generated_files = payload.result.get("files", [])

    # Use the local report only when it contains complete file contents.
    if not isinstance(generated_files, list) or not generated_files:
        written_files = payload.result.get("writtenFiles", [])
        generated_files = [
            item for item in written_files
            if isinstance(item, dict) and isinstance(item.get("content"), str)
        ]

    existing_result = await db.execute(
        select(ProjectFile).where(ProjectFile.project_id == project.id)
    )
    existing_files = {
        item.path: item for item in existing_result.scalars().all()
    }

    for item in generated_files:
        if not isinstance(item, dict):
            continue

        file_path = item.get("path")
        content = item.get("content")
        language = item.get("language") or "text"

        if (
            not isinstance(file_path, str)
            or not file_path
            or len(file_path) > 1000
            or not isinstance(content, str)
            or len(content) > 1_000_000
        ):
            continue

        saved_file = existing_files.get(file_path)

        if saved_file is None:
            saved_file = ProjectFile(
                project_id=project.id,
                path=file_path,
                content=content,
                language=language,
                size=len(content),
            )
            db.add(saved_file)
            existing_files[file_path] = saved_file
        else:
            saved_file.content = content
            saved_file.language = language
            saved_file.size = len(content)

    total_files = len(existing_files)

    # Never report success for a project with no persisted source files.
    # Existing project files are valid when the completion report omits them.
    if total_files == 0:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Project completion was rejected because no valid generated "
                "files have been saved. The job remains available for recovery."
            ),
        )

    job.status = "succeeded"
    job.result = payload.result
    job.error = None
    job.completed_at = now

    project.status = "completed"
    project.completed_at = now
    project.error = None

    project.progress = {
        "percentage": 100,
        "filesDone": total_files,
        "totalFiles": total_files,
        "message": "Project execution completed.",
        "updatedAt": now.isoformat(),
    }

    await _queue_job_notification(
        db,
        user_id=device.owner_id,
        job_id=job.id,
        project=project,
        event="completed",
        title="Project completed",
        message=f"{project.title} was completed successfully.",
        notification_type="success",
    )

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentJobActionResponse(updated=True, status="succeeded")


async def get_job_status(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
) -> dict[str, str]:
    """Read an owned job status without locking its row."""

    job, project = await _load_owned_job(db, device, job_id)

    result = job.result if isinstance(job.result, dict) else {}
    plan = result.get("plan", [])
    generated_files = result.get("generated_files", [])

    return {
        "job_id": str(job.id),
        "project_id": str(project.id),
        "status": str(job.status),
        "error": job.error,
        "checkpoint": {
            "planned": result.get("planned") is True,
            "plan_file_count": len(plan) if isinstance(plan, list) else 0,
            "generated_file_count": (
                len(generated_files)
                if isinstance(generated_files, list)
                else 0
            ),
            "next_file_index": result.get("next_file_index", 0),
        },
    }


async def fail_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
    payload: AgentJobFailureRequest,
) -> AgentJobActionResponse:
    """Record an execution failure without hiding the actual error."""

    job, project = await _load_owned_job(db, device, job_id)

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This job cannot be failed in its current state.",
        )

    now = datetime.now(UTC)
    error = payload.error.strip()

    if not error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A failure description is required.",
        )

    job.status = "failed"
    job.error = error
    job.completed_at = now

    project.status = "failed"
    project.error = error

    await _queue_job_notification(
        db,
        user_id=device.owner_id,
        job_id=job.id,
        project=project,
        event="failed",
        title="Project failed",
        message=(
            f"{project.title} could not be completed. "
            "Open the project to review the execution error."
        ),
        notification_type="error",
    )

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentJobActionResponse(updated=True, status="failed")



async def generate_claimed_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
):
    """Generate files for an owned, claimed job without holding DB locks."""

    # Verify ownership and state before calling the external AI provider.
    job = await db.scalar(
        select(ProjectJob).where(
            ProjectJob.id == job_id,
            ProjectJob.owner_id == device.owner_id,
        )
    )

    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Agent job not found.",
        )

    project = await db.scalar(
        select(Project).where(
            Project.id == job.project_id,
            Project.owner_id == device.owner_id,
        )
    )

    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The project associated with this job was not found.",
        )

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This job must be claimed before files can be generated.",
        )

    project_id = project.id

    existing = job.result if isinstance(job.result, dict) else {}

    existing_files = existing.get("files")
    existing_cache_is_valid = (
        existing.get("generated") is True
        and isinstance(existing.get("summary"), str)
        and isinstance(existing_files, list)
        and len(existing_files) > 0
    )

    if existing_cache_is_valid:
        from apps.api.app.schemas.agent import AgentJobGenerateResponse

        return AgentJobGenerateResponse(
            job_id=job_id,
            project_id=project_id,
            summary=existing["summary"],
            files=existing_files,
        )

    generation_payload = dict(job.request_payload or {})

    if not generation_payload.get("title"):
        generation_payload["title"] = (
            getattr(project, "name", None)
            or getattr(project, "title", None)
            or "New project"
        )

    if not generation_payload.get("description"):
        generation_payload["description"] = (
            generation_payload.get("prompt")
            or generation_payload.get("instructions")
            or getattr(project, "description", None)
            or ""
        )

    # Always enforce the hard project file limit at this service boundary.
    generation_payload.setdefault("maxFiles", 100)

    try:
        generated = await generate_project_files(generation_payload)
    except GenerationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    generated_files = [
        {
            "path": item.path,
            "content": item.content,
            "language": item.language,
        }
        for item in generated.files
    ]

    # Reacquire locks after the AI call and verify the job is still active.
    job, project = await _load_owned_job(db, device, job_id)

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The job changed state while generation was running.",
        )

    current_result = job.result if isinstance(job.result, dict) else {}

    current_files = current_result.get("files")
    current_cache_is_valid = (
        current_result.get("generated") is True
        and isinstance(current_result.get("summary"), str)
        and isinstance(current_files, list)
        and len(current_files) > 0
    )

    if current_cache_is_valid:
        summary = current_result["summary"]
        generated_files = current_files
    else:
        # Replace invalid or oversized cached output with the complete
        # newly generated project. Never truncate a project to meet the cap.
        summary = generated.summary

        job.result = {
            "generated": True,
            "summary": summary,
            "files": generated_files,
        }

        try:
            await db.commit()
        except Exception:
            await db.rollback()
            raise

    from apps.api.app.schemas.agent import AgentJobGenerateResponse

    return AgentJobGenerateResponse(
        job_id=job_id,
        project_id=project_id,
        summary=summary,
        files=generated_files,
    )



def _build_job_generation_payload(job: ProjectJob, project: Project) -> dict[str, Any]:
    """Build the validated generation context shared by incremental operations."""

    payload = dict(job.request_payload or {})

    if not payload.get("title"):
        payload["title"] = (
            getattr(project, "name", None)
            or getattr(project, "title", None)
            or "New project"
        )

    if not payload.get("description"):
        payload["description"] = (
            payload.get("prompt")
            or payload.get("instructions")
            or getattr(project, "description", None)
            or ""
        )

    payload.setdefault("maxFiles", 100)
    return payload


async def plan_claimed_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
):
    """Create and persist an ordered file manifest for an owned active job."""

    from apps.api.app.schemas.agent import AgentJobPlanResponse

    job, project = await _load_owned_job(db, device, job_id)

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This job must be claimed before it can be planned.",
        )

    existing = job.result if isinstance(job.result, dict) else {}
    existing_plan = existing.get("plan")

    if (
        existing.get("planned") is True
        and isinstance(existing.get("summary"), str)
        and isinstance(existing_plan, list)
        and len(existing_plan) > 0
    ):
        return AgentJobPlanResponse(
            job_id=job_id,
            project_id=project.id,
            summary=existing["summary"],
            files=existing_plan,
            generated_files=(
                existing.get("files", [])
                if isinstance(existing.get("files", []), list)
                else []
            ),
            next_file_index=(
                len(existing.get("files", []))
                if isinstance(existing.get("files", []), list)
                else 0
            ),
        )

    generation_payload = _build_job_generation_payload(job, project)

    # Release row locks while the external AI planner is running.
    # This allows the owner to cancel the job during planning.
    await db.commit()

    try:
        plan = await plan_project_files(generation_payload)
    except GenerationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    # Recheck ownership and job state after the external AI call.
    job, project = await _load_owned_job(db, device, job_id)

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The job changed state while its project plan was being created.",
        )

    current = job.result if isinstance(job.result, dict) else {}
    current_plan = current.get("plan")

    if (
        current.get("planned") is True
        and isinstance(current.get("summary"), str)
        and isinstance(current_plan, list)
        and len(current_plan) > 0
    ):
        return AgentJobPlanResponse(
            job_id=job_id,
            project_id=project.id,
            summary=current["summary"],
            files=current_plan,
            generated_files=(
                current.get("files", [])
                if isinstance(current.get("files", []), list)
                else []
            ),
            next_file_index=(
                len(current.get("files", []))
                if isinstance(current.get("files", []), list)
                else 0
            ),
        )

    planned_files = [item.model_dump() for item in plan.files]

    job.result = {
        **current,
        "planned": True,
        "generated": False,
        "summary": plan.summary,
        "plan": planned_files,
        "files": [],
        "next_file_index": 0,
    }

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentJobPlanResponse(
        job_id=job_id,
        project_id=project.id,
        summary=plan.summary,
        files=planned_files,
        generated_files=[],
        next_file_index=0,
    )


async def generate_claimed_job_file(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
    file_index: int,
):
    """Generate and persist exactly the next planned file for an active job."""

    from apps.api.app.schemas.agent import AgentJobFileGenerateResponse

    if file_index < 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="The requested file index is outside the supported range.",
        )

    # Serialize file generation for this job. The row lock is held until
    # the generated file is persisted, preventing duplicate concurrent work.
    job = await db.scalar(
        select(ProjectJob)
        .where(
            ProjectJob.id == job_id,
            ProjectJob.owner_id == device.owner_id,
        )
        .with_for_update()
    )

    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Agent job not found.",
        )

    project = await db.scalar(
        select(Project).where(
            Project.id == job.project_id,
            Project.owner_id == device.owner_id,
        )
    )

    if project is None:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The project associated with this job was not found.",
        )

    if job.status not in {"claimed", "running"}:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This job is no longer active.",
        )

    result = job.result if isinstance(job.result, dict) else {}
    plan = result.get("plan")
    generated_files = result.get("files", [])

    if (
        result.get("planned") is not True
        or not isinstance(plan, list)
        or not plan
        or not isinstance(generated_files, list)
    ):
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The project must have a valid file plan before file generation.",
        )

    if file_index >= len(plan):
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The requested file is not present in the project plan.",
        )

    # Idempotent retry: return a previously persisted file.
    if file_index < len(generated_files):
        stored = generated_files[file_index]
        await db.rollback()
        return AgentJobFileGenerateResponse(
            job_id=job_id,
            project_id=project.id,
            file_index=file_index,
            file=stored,
        )

    if file_index != len(generated_files):
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Files must be generated in order. "
                f"The next expected file index is {len(generated_files)}."
            ),
        )

    generation_payload = _build_job_generation_payload(job, project)

    try:
        generated = await generate_single_project_file(
            payload=generation_payload,
            planned_file=plan[file_index],
            previous_files=generated_files,
        )
    except GenerationError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    except Exception:
        await db.rollback()
        raise

    # Confirm the job is still active before persisting the new source.
    await db.refresh(job)

    if job.status not in {"claimed", "running"}:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The job changed state during file generation.",
        )

    current_result = job.result if isinstance(job.result, dict) else {}
    current_files = current_result.get("files", [])

    if not isinstance(current_files, list) or len(current_files) != file_index:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The project file sequence changed during generation.",
        )

    generated_file = {
        "path": generated.path,
        "content": generated.content,
        "language": generated.language,
    }

    job.result = {
        **current_result,
        "planned": True,
        "generated": len(current_files) + 1 == len(plan),
        "files": [*current_files, generated_file],
        "next_file_index": len(current_files) + 1,
    }

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentJobFileGenerateResponse(
        job_id=job_id,
        project_id=project.id,
        file_index=file_index,
        file=generated_file,
    )


AUTONOMOUS_PROJECT_IDEAS = [
    {
        "title": "Smart Inventory Management System",
        "description": "Build a complete inventory management platform for small businesses. Include product catalogues, stock movements, low-stock alerts, supplier records, purchase orders, sales tracking, and an analytics dashboard.",
        "requirements": [
            "Responsive dashboard with inventory KPIs",
            "Product creation, editing, search, and categories",
            "Stock-in and stock-out tracking",
            "Low-stock alerts and reorder management",
            "Supplier and purchase-order management",
            "Sales history and inventory reports",
            "Input validation and clear error states",
        ],
    },
    {
        "title": "Personal Finance Management Platform",
        "description": "Build a personal finance application for tracking income, expenses, budgets, savings goals, and transactions. Include visual spending analytics, category breakdowns, and monthly financial summaries.",
        "requirements": [
            "Dashboard showing balances and financial summaries",
            "Income and expense transaction management",
            "Custom spending categories",
            "Monthly budgets and budget progress",
            "Savings goals with progress tracking",
            "Charts and date-filtered reports",
            "Responsive accessible interface",
        ],
    },
    {
        "title": "Team Task and Project Management App",
        "description": "Build a collaborative project management platform with workspaces, projects, task boards, assignments, deadlines, priorities, comments, and progress reporting.",
        "requirements": [
            "Workspace and project dashboards",
            "Create and assign tasks",
            "Kanban board with task status columns",
            "Priority labels and due dates",
            "Task comments and activity history",
            "Project progress analytics",
            "Responsive navigation and interface",
        ],
    },
    {
        "title": "Appointment Booking Platform",
        "description": "Build a service appointment booking platform for businesses. Customers should discover services, view availability, book appointments, and manage bookings while administrators manage schedules and services.",
        "requirements": [
            "Service catalogue and service details",
            "Availability and appointment scheduling",
            "Customer booking management",
            "Administrator calendar",
            "Booking status and cancellation handling",
            "Customer records",
            "Responsive customer-facing interface",
        ],
    },
    {
        "title": "Online Learning Management System",
        "description": "Build a learning management platform with courses, lessons, student enrolment, learning progress, quizzes, and instructor dashboards.",
        "requirements": [
            "Course catalogue and course details",
            "Course and lesson management",
            "Student enrolment",
            "Lesson completion tracking",
            "Quizzes and score summaries",
            "Instructor dashboard",
            "Responsive learning interface",
        ],
    },
    {
        "title": "Customer Support Ticketing System",
        "description": "Build a customer support platform where customers submit support requests and support agents manage tickets, priorities, assignments, responses, and resolution times.",
        "requirements": [
            "Customer ticket submission",
            "Ticket queues and filtering",
            "Priority and status management",
            "Agent assignment",
            "Conversation history",
            "Support performance dashboard",
            "Search and responsive interface",
        ],
    },
    {
        "title": "E-commerce Store Management Platform",
        "description": "Build a full-stack e-commerce platform with a product storefront, shopping cart, checkout workflow, customer accounts, order management, and an administration dashboard.",
        "requirements": [
            "Product catalogue and product details",
            "Search, categories, and filtering",
            "Shopping cart and checkout workflow",
            "Customer order history",
            "Admin product management",
            "Order status management",
            "Responsive storefront and admin dashboard",
        ],
    },
    {
        "title": "Restaurant Ordering and Management System",
        "description": "Build a restaurant management platform with a digital menu, customer ordering, order processing, table management, menu administration, and sales reporting.",
        "requirements": [
            "Digital menu with categories",
            "Shopping cart and order submission",
            "Kitchen order management",
            "Order status tracking",
            "Table and reservation management",
            "Menu administration",
            "Sales dashboard and reports",
        ],
    },
]



def _build_expanded_autonomous_ideas() -> list[dict[str, Any]]:
    """Create 128 additional business-specific project concepts."""

    domains = [
        "Healthcare Providers",
        "Agricultural Cooperatives",
        "Logistics Companies",
        "Construction Firms",
        "Property Management Companies",
        "Hospitality Businesses",
        "Educational Institutions",
        "Community Organizations",
        "Manufacturing Businesses",
        "Energy Providers",
        "Legal Practices",
        "Automotive Workshops",
        "Event Management Companies",
        "Public Transportation Operators",
        "Retail Businesses",
        "Research Laboratories",
    ]

    solutions = {
        "Appointment Scheduling": (
            "coordinate appointments, staff availability, bookings, "
            "reminders, cancellations, and service delivery"
        ),
        "Resource Allocation": (
            "allocate personnel, equipment, facilities, budgets, "
            "and limited operational resources"
        ),
        "Case Management": (
            "manage cases, assignments, supporting documents, "
            "progress tracking, and resolution workflows"
        ),
        "Asset Maintenance": (
            "track physical assets, inspections, maintenance schedules, "
            "repair history, and service costs"
        ),
        "Compliance Tracking": (
            "manage regulatory obligations, evidence, deadlines, "
            "approvals, and compliance reports"
        ),
        "Service Marketplace": (
            "connect customers and service providers through listings, "
            "discovery, requests, transactions, and reviews"
        ),
        "Operations Analytics": (
            "monitor operational performance, identify bottlenecks, "
            "analyze trends, and generate actionable reports"
        ),
        "Workflow Automation": (
            "coordinate recurring processes, approvals, notifications, "
            "task ownership, and audit history"
        ),
    }

    ideas = []

    for domain in domains:
        for solution, purpose in solutions.items():
            ideas.append({
                "title": f"{solution} for {domain}",
                "description": (
                    f"Build a full-stack platform for {domain.lower()} "
                    f"to {purpose}. Include a secure operational workspace, "
                    "searchable records, configurable workflows, dashboards, "
                    "reporting, and responsive interfaces."
                ),
                "requirements": [
                    "Secure authentication and role-based access",
                    f"Centralized records for {domain.lower()}",
                    f"Complete {solution.lower()} workflows",
                    "Search, filtering, sorting, and pagination",
                    "Input validation and meaningful error handling",
                    "Operational dashboards and useful reports",
                    "Activity history and auditable record changes",
                    "Responsive and accessible interface",
                    "Consistent API contracts and database models",
                ],
            })

    return ideas


AUTONOMOUS_PROJECT_IDEAS = [
    *AUTONOMOUS_PROJECT_IDEAS,
    *_build_expanded_autonomous_ideas(),
]


async def create_autonomous_project(
    db: AsyncSession,
    device: AuthenticatedDevice,
) -> dict[str, Any]:
    """Create one queued autonomous project for the authenticated owner."""

    try:
        # Serialize autonomous creation across all devices belonging
        # to this account, preventing duplicate queue creation.
        owner_devices = await db.scalars(
            select(AgentDevice)
            .where(AgentDevice.owner_id == device.owner_id)
            .with_for_update()
        )
        owner_devices.all()

        active_job = await db.scalar(
            select(ProjectJob.id)
            .where(
                ProjectJob.owner_id == device.owner_id,
                ProjectJob.status.in_(("queued", "claimed", "running")),
            )
            .limit(1)
        )

        if active_job is not None:
            await db.rollback()
            return {
                "created": False,
                "reason": "An existing project is already queued or running.",
            }

        recent_titles = await db.scalars(
            select(Project.title)
            .where(Project.owner_id == device.owner_id)
            .order_by(Project.created_at.desc())
            .limit(40)
        )

        normalized_recent = {
            " ".join(title.casefold().split())
            for title in recent_titles.all()
        }

        available_ideas = [
            item
            for item in AUTONOMOUS_PROJECT_IDEAS
            if " ".join(item["title"].casefold().split())
            not in normalized_recent
        ]

        if not available_ideas:
            available_ideas = AUTONOMOUS_PROJECT_IDEAS

        idea = secrets.choice(available_ideas)
        now = datetime.now(UTC)

        stack = (
            "React, TypeScript, Tailwind CSS, Python, FastAPI, "
            "PostgreSQL"
        )

        constraints = [
            "Build a functional full-stack application.",
            "Use clean, maintainable, production-oriented code.",
            "Keep all generated files inside the project directory.",
            "Include useful validation and error handling.",
            "Create a polished responsive user interface.",
            "Do not use placeholder pages for core functionality.",
            "Maximum generated files: 20.",
        ]

        brief = (
            f"# {idea['title']}\n\n"
            f"{idea['description']}\n\n"
            f"## Technology stack\n{stack}\n\n"
            "## Requirements\n"
            + "\n".join(f"- {item}" for item in idea["requirements"])
            + "\n\n## Constraints\n"
            + "\n".join(f"- {item}" for item in constraints)
            + "\n"
        )

        project = Project(
            owner_id=device.owner_id,
            title=idea["title"],
            description=idea["description"],
            stack=stack,
            status="queued",
            requirements=idea["requirements"],
            constraints=constraints,
            progress={
                "filesDone": 0,
                "totalFiles": 20,
                "percentage": 0,
                "message": "Autonomous project queued for implementation.",
                "updatedAt": now.isoformat(),
            },
            project_metadata={
                "source": "autonomous_agent",
                "createdByDevice": str(device.id),
                "maxFiles": 100,
                "aiPlanGenerated": False,
                "implementationGenerated": False,
            },
        )

        db.add(project)
        await db.flush()

        project_file = ProjectFile(
            project_id=project.id,
            path="PROJECT_BRIEF.md",
            content=brief,
            language="markdown",
            size=len(brief),
        )
        db.add(project_file)

        job = ProjectJob(
            project_id=project.id,
            owner_id=device.owner_id,
            status="queued",
            attempt_count=0,
            max_attempts=3,
            available_at=now,
            request_payload={
                "projectId": str(project.id),
                "title": project.title,
                "description": project.description,
                "stack": project.stack,
                "requirements": project.requirements,
                "constraints": project.constraints,
                "maxFiles": 100,
                "files": [
                    {
                        "path": "PROJECT_BRIEF.md",
                        "content": brief,
                        "language": "markdown",
                    }
                ],
            },
        )
        db.add(job)

        await db.commit()

        return {
            "created": True,
            "project_id": str(project.id),
            "job_id": str(job.id),
            "title": project.title,
        }

    except Exception:
        await db.rollback()
        raise


async def repair_claimed_job(
    db: AsyncSession,
    device: AuthenticatedDevice,
    job_id: UUID,
    payload,
):
    """Repair existing files for an owned, active job."""

    from apps.api.app.schemas.agent import AgentJobRepairResponse

    # Serialize repair attempts for this job.
    job = await db.scalar(
        select(ProjectJob).where(
            ProjectJob.id == job_id,
            ProjectJob.owner_id == device.owner_id,
        ).with_for_update()
    )

    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Agent job not found.",
        )

    project = await db.scalar(
        select(Project).where(
            Project.id == job.project_id,
            Project.owner_id == device.owner_id,
        )
    )

    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The project associated with this job was not found.",
        )

    if job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only an active claimed job can request repairs.",
        )

    existing = job.result if isinstance(job.result, dict) else {}
    original_files = existing.get("files")
    repair_attempts = existing.get("repair_attempts", 0)

    if not isinstance(repair_attempts, int) or repair_attempts < 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The job has an invalid repair-attempt record.",
        )

    if repair_attempts >= 2:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The maximum of two repair attempts has been reached.",
        )

    if payload.attempt != repair_attempts + 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Expected repair attempt {repair_attempts + 1}.",
        )

    if (
        existing.get("generated") is not True
        or not isinstance(original_files, list)
        or not original_files
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The job has no valid generated source files to repair.",
        )

    allowed_paths = {
        item.get("path")
        for item in original_files
        if isinstance(item, dict) and isinstance(item.get("path"), str)
    }

    submitted_files = [
        item.model_dump()
        for item in payload.files
    ]

    submitted_paths = [item["path"] for item in submitted_files]

    if (
        not submitted_paths
        or len(submitted_paths) != len(set(submitted_paths))
        or not set(submitted_paths).issubset(allowed_paths)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Repair may only target existing files in this project.",
        )

    generation_payload = dict(job.request_payload or {})
    title = (
        generation_payload.get("title")
        or getattr(project, "name", None)
        or getattr(project, "title", None)
        or "Project"
    )
    description = (
        generation_payload.get("description")
        or generation_payload.get("prompt")
        or generation_payload.get("instructions")
        or getattr(project, "description", None)
        or "Existing software project"
    )

    try:
        repaired = await repair_project_files(
            title=title,
            description=description,
            files=submitted_files,
            diagnostics=payload.diagnostics,
        )
    except GenerationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    # Re-check job ownership and state after the external AI call.
    current_job = await db.scalar(
        select(ProjectJob).where(
            ProjectJob.id == job_id,
            ProjectJob.owner_id == device.owner_id,
        )
    )

    if current_job is None or current_job.status not in {"claimed", "running"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The job changed state while repair was running.",
        )

    current_result = (
        current_job.result if isinstance(current_job.result, dict) else {}
    )
    current_original = current_result.get("files", [])

    current_allowed = {
        item.get("path")
        for item in current_original
        if isinstance(item, dict) and isinstance(item.get("path"), str)
    }

    if not set(item.path for item in repaired.files).issubset(current_allowed):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The project's allowed files changed during repair.",
        )

    latest_attempts = current_result.get("repair_attempts", 0)
    if latest_attempts != repair_attempts or payload.attempt != latest_attempts + 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The repair attempt was already consumed by another request.",
        )

    # Persist the corrected source and attempt count for future repair requests.
    merged_by_path = {
        item["path"]: dict(item)
        for item in current_original
        if isinstance(item, dict) and isinstance(item.get("path"), str)
    }

    for item in submitted_files:
        merged_by_path[item["path"]] = dict(item)

    for item in repaired.files:
        merged_by_path[item.path] = {
            "path": item.path,
            "content": item.content,
            "language": item.language,
        }

    updated_result = dict(current_result)
    updated_result["files"] = [
        merged_by_path[item["path"]]
        for item in current_original
        if isinstance(item, dict) and item.get("path") in merged_by_path
    ]
    updated_result["repair_attempts"] = payload.attempt
    updated_result["last_repair_summary"] = repaired.summary[:2000]

    current_job.result = updated_result
    await db.commit()

    return AgentJobRepairResponse(
        job_id=job_id,
        project_id=project.id,
        summary=repaired.summary,
        files=[
            {
                "path": item.path,
                "content": item.content,
                "language": item.language,
            }
            for item in repaired.files
        ],
        attempt=payload.attempt,
    )
