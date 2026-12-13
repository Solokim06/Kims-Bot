import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from apps.api.app.core.auth import AuthenticatedUser
from apps.api.app.models import Project, ProjectFile, ProjectJob
from apps.api.app.schemas.project import (
    ProjectFileRead,
    ProjectPlanRequest,
    ProjectProgressRead,
    ProjectRead,
    ProjectSummaryRead,
)


ACTIVE_JOB_STATUSES = ("queued", "claimed", "running")

QUEUEABLE_PROJECT_STATUSES = (
    "draft",
    "failed",
    "cancelled",
)


def get_owner_uuid(user: AuthenticatedUser) -> uuid.UUID:
    """Convert the verified Supabase subject into a database UUID."""

    try:
        return uuid.UUID(user.id)
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="The authenticated user identifier is invalid.",
        ) from exc


def serialize_project(project: Project) -> ProjectRead:
    """Convert a SQLAlchemy project and its files into the frontend contract."""

    files = [
        ProjectFileRead(
            path=file.path,
            content=file.content,
            language=file.language,
            size=file.size,
        )
        for file in project.files
    ]

    progress = (
        ProjectProgressRead.model_validate(project.progress)
        if project.progress is not None
        else None
    )

    return ProjectRead(
        id=project.id,
        owner_id=project.owner_id,
        title=project.title,
        description=project.description,
        summary=project.summary,
        stack=project.stack,
        status=project.status,
        files=files,
        created_at=project.created_at,
        updated_at=project.updated_at,
        completed_at=project.completed_at,
        folder=project.folder,
        progress=progress,
        error=project.error,
        metadata=project.project_metadata or {},
    )


def serialize_project_summary(
    project: Project,
    file_count: int,
) -> ProjectSummaryRead:
    """Serialize project metadata without generated file contents."""

    progress = (
        ProjectProgressRead.model_validate(project.progress)
        if project.progress is not None
        else None
    )

    return ProjectSummaryRead(
        id=project.id,
        owner_id=project.owner_id,
        title=project.title,
        description=project.description,
        summary=project.summary,
        stack=project.stack,
        status=project.status,
        file_count=file_count,
        created_at=project.created_at,
        updated_at=project.updated_at,
        completed_at=project.completed_at,
        folder=project.folder,
        progress=progress,
        error=project.error,
        metadata=project.project_metadata or {},
    )


async def load_owned_project(
    session: AsyncSession,
    owner_id: uuid.UUID,
    project_id: uuid.UUID,
    *,
    lock: bool = False,
) -> Project:
    """Load a project only when it belongs to the supplied user."""

    statement = (
        select(Project)
        .where(
            Project.id == project_id,
            Project.owner_id == owner_id,
        )
        .options(selectinload(Project.files))
    )

    if lock:
        statement = statement.with_for_update()

    result = await session.execute(statement)
    project = result.scalar_one_or_none()

    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )

    return project


def build_project_brief(request: ProjectPlanRequest) -> str:
    """Create a transparent, user-derived project specification document."""

    requirements = "\n".join(
        f"- {item}" for item in request.requirements
    ) or "- No additional requirements supplied."

    constraints = "\n".join(
        f"- {item}" for item in request.constraints
    ) or "- No additional constraints supplied."

    return f"""# {request.title}

## Project specification

{request.description}

## Technology stack

{request.stack}

## Requirements

{requirements}

## Constraints

{constraints}

## Implementation guidance

This document contains the project specification supplied by the user.

It is not AI-generated implementation code. The local agent and configured
AI planning service should use this specification when preparing the
implementation plan and generating project files.

## Generation limits

- Maximum requested files: {request.max_files}
- File paths must remain inside the project directory.
- Never overwrite files outside the project directory.
"""


async def create_project(
    session: AsyncSession,
    user: AuthenticatedUser,
    request: ProjectPlanRequest,
) -> tuple[ProjectRead, list[str], int]:
    """Persist a new project and its initial specification document."""

    owner_id = get_owner_uuid(user)

    brief = build_project_brief(request)

    project = Project(
        owner_id=owner_id,
        title=request.title,
        description=request.description,
        stack=request.stack,
        status="draft",
        requirements=request.requirements,
        constraints=request.constraints,
        progress={
            "filesDone": 0,
            "totalFiles": 1,
            "percentage": 0,
            "message": "Project specification saved. Awaiting implementation planning.",
            "updatedAt": datetime.now(UTC).isoformat(),
        },
        project_metadata={
            "source": "user_specification",
            "maxFiles": request.max_files,
            "aiPlanGenerated": False,
            "implementationGenerated": False,
        },
    )

    project.files.append(
        ProjectFile(
            path="PROJECT_BRIEF.md",
            content=brief,
            language="markdown",
            size=len(brief),
        )
    )

    try:
        session.add(project)
        await session.flush()
        await session.commit()

        saved_project = await load_owned_project(
            session,
            owner_id,
            project.id,
        )

    except Exception:
        await session.rollback()
        raise

    warnings = [
        "Your project specification has been saved.",
        "AI implementation planning has not run yet. Configure the Gemini API before requesting AI-generated implementation files.",
    ]

    return serialize_project(saved_project), warnings, 1


async def list_projects(
    session: AsyncSession,
    user: AuthenticatedUser,
) -> list[ProjectSummaryRead]:
    """Return lightweight project summaries for the authenticated user."""

    owner_id = get_owner_uuid(user)

    file_count_query = (
        select(func.count(ProjectFile.id))
        .where(ProjectFile.project_id == Project.id)
        .correlate(Project)
        .scalar_subquery()
    )

    statement = (
        select(Project, file_count_query.label("file_count"))
        .where(Project.owner_id == owner_id)
        .order_by(Project.created_at.desc())
    )

    result = await session.execute(statement)

    return [
        serialize_project_summary(project, int(file_count or 0))
        for project, file_count in result.all()
    ]


async def get_project(
    session: AsyncSession,
    user: AuthenticatedUser,
    project_id: uuid.UUID,
) -> ProjectRead:
    """Retrieve one project after verifying ownership."""

    owner_id = get_owner_uuid(user)

    project = await load_owned_project(
        session,
        owner_id,
        project_id,
    )

    return serialize_project(project)


async def delete_project(
    session: AsyncSession,
    user: AuthenticatedUser,
    project_id: uuid.UUID,
) -> bool:
    """Delete an owned project and its cascading database records."""

    owner_id = get_owner_uuid(user)

    project = await load_owned_project(
        session,
        owner_id,
        project_id,
        lock=True,
    )

    try:
        active_job_statement = select(ProjectJob.id).where(
            ProjectJob.project_id == project.id,
            ProjectJob.owner_id == owner_id,
            ProjectJob.status.in_(ACTIVE_JOB_STATUSES),
        )

        active_job = await session.scalar(active_job_statement)

        if active_job is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "This project has an active agent job. "
                    "Cancel or finish the job before deleting the project."
                ),
            )

        await session.delete(project)
        await session.commit()

        return True

    except Exception:
        await session.rollback()
        raise


async def enqueue_project(
    session: AsyncSession,
    user: AuthenticatedUser,
    project_id: uuid.UUID,
) -> tuple[bool, str]:
    """Atomically create a durable agent job and queue its project."""

    owner_id = get_owner_uuid(user)

    project = await load_owned_project(
        session,
        owner_id,
        project_id,
        lock=True,
    )

    try:
        if project.status not in QUEUEABLE_PROJECT_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"A project with status '{project.status}' "
                    "cannot be queued."
                ),
            )

        active_job_statement = select(ProjectJob.id).where(
            ProjectJob.project_id == project.id,
            ProjectJob.owner_id == owner_id,
            ProjectJob.status.in_(ACTIVE_JOB_STATUSES),
        )

        active_job = await session.scalar(active_job_statement)

        if active_job is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This project already has an active agent job.",
            )

        now = datetime.now(UTC)

        # Resume from the latest failed/cancelled attempt when its
        # persisted manifest and generated-file prefix are consistent.
        resume_result = None

        previous_job = await session.scalar(
            select(ProjectJob)
            .where(
                ProjectJob.project_id == project.id,
                ProjectJob.owner_id == owner_id,
                ProjectJob.status.in_(("failed", "cancelled")),
            )
            .order_by(ProjectJob.created_at.desc())
            .limit(1)
            .with_for_update()
        )

        previous_result = (
            previous_job.result
            if previous_job is not None
            and isinstance(previous_job.result, dict)
            else {}
        )

        previous_plan = previous_result.get("plan")
        previous_files = previous_result.get("files", [])
        previous_summary = previous_result.get("summary")

        if (
            previous_result.get("planned") is True
            and isinstance(previous_summary, str)
            and isinstance(previous_plan, list)
            and previous_plan
            and isinstance(previous_files, list)
            and len(previous_files) <= len(previous_plan)
        ):
            valid_plan = all(
                isinstance(item, dict)
                and isinstance(item.get("path"), str)
                and item.get("path")
                and isinstance(item.get("purpose"), str)
                and item.get("purpose")
                for item in previous_plan
            )

            valid_files = all(
                isinstance(item, dict)
                and isinstance(item.get("path"), str)
                and isinstance(item.get("content"), str)
                and item.get("path") == previous_plan[index].get("path")
                for index, item in enumerate(previous_files)
            )

            unique_paths = (
                len({item["path"] for item in previous_plan})
                == len(previous_plan)
            )

            if valid_plan and valid_files and unique_paths:
                resume_result = {
                    "planned": True,
                    "generated": len(previous_files) == len(previous_plan),
                    "summary": previous_summary,
                    "plan": [dict(item) for item in previous_plan],
                    "files": [dict(item) for item in previous_files],
                    "next_file_index": len(previous_files),
                }

        job = ProjectJob(
            project_id=project.id,
            owner_id=owner_id,
            status="queued",
            attempt_count=0,
            max_attempts=3,
            available_at=now,
            result=resume_result,
            request_payload={
                "projectId": str(project.id),
                "title": project.title,
                "description": project.description,
                "stack": project.stack,
                "requirements": project.requirements,
                "constraints": project.constraints,
                "maxFiles": (
                    project.project_metadata or {}
                ).get("maxFiles", 100),
                "files": [
                    {
                        "path": file.path,
                        "content": file.content,
                        "language": file.language,
                    }
                    for file in project.files
                ],
            },
        )

        project.status = "queued"
        project.error = None

        session.add(job)

        await session.flush()
        await session.commit()

        return (
            True,
            "Project successfully added to the agent queue.",
            job.id,
        )

    except Exception:
        await session.rollback()
        raise




async def cancel_project(
    session: AsyncSession,
    user: AuthenticatedUser,
    project_id: uuid.UUID,
) -> tuple[bool, str]:
    """Cancel the latest active job for an owned project."""

    owner_id = get_owner_uuid(user)
    # Read the project without locking it first. Agent job operations
    # lock the job before the project, so cancellation must use that
    # same order to prevent PostgreSQL deadlocks.
    project = await load_owned_project(
        session,
        owner_id,
        project_id,
        lock=False,
    )

    try:
        job = await session.scalar(
            select(ProjectJob)
            .where(
                ProjectJob.project_id == project.id,
                ProjectJob.owner_id == owner_id,
                ProjectJob.status.in_((*ACTIVE_JOB_STATUSES, "succeeded")),
            )
            .order_by(ProjectJob.created_at.desc())
            .limit(1)
            .with_for_update()
        )

        if job is None:
            if project.status == "cancelled":
                return True, "This project is already cancelled."

            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This project has no active job to cancel.",
            )

        # Lock the project only after acquiring the job lock.
        project = await load_owned_project(
            session,
            owner_id,
            project_id,
            lock=True,
        )

        job.status = "cancelled"
        project.status = "cancelled"
        project.error = "Cancelled by the project owner."

        await session.commit()
        return True, "Project job cancelled. Generated files were preserved."

    except Exception:
        await session.rollback()
        raise

async def cleanup_project(
    session: AsyncSession,
    user: AuthenticatedUser,
    project_id: uuid.UUID,
) -> tuple[bool, str]:
    """Report cleanup availability without falsely claiming local deletion."""

    owner_id = get_owner_uuid(user)

    project = await load_owned_project(
        session,
        owner_id,
        project_id,
        lock=True,
    )

    if project.status in {"queued", "generating", "coding"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "An active project cannot be cleaned up. "
                "Finish or cancel its agent job first."
            ),
        )

    if not project.folder:
        return (
            False,
            "No generated local project folder is registered for cleanup.",
        )

    return (
        False,
        "Local agent cleanup is not connected yet. No project files were deleted.",
    )
