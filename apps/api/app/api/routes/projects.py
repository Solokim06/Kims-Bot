from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.app.core.auth import AuthenticatedUser, get_current_user
from apps.api.app.db.session import get_db
from apps.api.app.schemas.project import (
    ProjectCleanupResponse,
    ProjectDeleteResponse,
    ProjectPlanRequest,
    ProjectPlanResponse,
    ProjectQueueResponse,
    ProjectRead,
    ProjectSummaryRead,
)
from apps.api.app.services.project_service import (
    cancel_project,
    cleanup_project,
    create_project,
    delete_project,
    enqueue_project,
    get_project,
    list_projects,
)


router = APIRouter(
    prefix="/api/projects",
    tags=["Projects"],
)


@router.post(
    "/plan",
    response_model=ProjectPlanResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a project specification",
)
async def create_project_plan(
    payload: ProjectPlanRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ProjectPlanResponse:
    """Save a project brief for subsequent AI planning and generation."""

    project, warnings, estimated_files = await create_project(
        session,
        user,
        payload,
    )

    return ProjectPlanResponse(
        project=project,
        warnings=warnings,
        estimated_files=estimated_files,
    )


@router.get(
    "",
    response_model=list[ProjectSummaryRead],
    summary="List lightweight summaries of the authenticated user's projects",
)
async def get_projects(
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> list[ProjectSummaryRead]:
    """Return lightweight summaries belonging to the authenticated user."""

    return await list_projects(session, user)


@router.get(
    "/{project_id}",
    response_model=ProjectRead,
    summary="Retrieve a project",
)
async def get_project_by_id(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ProjectRead:
    """Retrieve a project after checking its ownership."""

    return await get_project(session, user, project_id)


@router.delete(
    "/{project_id}",
    response_model=ProjectDeleteResponse,
    summary="Delete a project",
)
async def delete_project_by_id(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ProjectDeleteResponse:
    """Delete an owned project when it has no active agent job."""

    deleted = await delete_project(
        session,
        user,
        project_id,
    )

    return ProjectDeleteResponse(deleted=deleted)


@router.post(
    "/{project_id}/enqueue",
    response_model=ProjectQueueResponse,
    summary="Queue a project for the local agent",
)
async def enqueue_project_by_id(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ProjectQueueResponse:
    """Create a durable job and queue the project."""

    queued, message, job_id = await enqueue_project(
        session,
        user,
        project_id,
    )

    return ProjectQueueResponse(
        queued=queued,
        message=message,
        job_id=job_id,
    )


@router.post(
    "/{project_id}/cleanup",
    response_model=ProjectCleanupResponse,
    summary="Request project cleanup",
)
async def cleanup_project_by_id(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
) -> ProjectCleanupResponse:
    """Check cleanup eligibility without deleting unverified local files."""

    cleaned, message = await cleanup_project(
        session,
        user,
        project_id,
    )

    return ProjectCleanupResponse(
        cleaned=cleaned,
        message=message,
    )

@router.post("/{project_id}/cancel")
async def cancel_project_endpoint(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db),
):
    """Cancel an active project job without deleting generated files."""

    cancelled, message = await cancel_project(
        session,
        user,
        project_id,
    )
    return {
        "cancelled": cancelled,
        "message": message,
    }


