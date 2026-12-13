"""Authenticated local-agent heartbeat and account status services."""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.app.core.agent_auth import AuthenticatedDevice
from apps.api.app.core.auth import AuthenticatedUser
from apps.api.app.models import AgentDevice, Project, ProjectJob
from apps.api.app.schemas.agent import (
    AgentHeartbeatRequest,
    AgentHeartbeatResponse,
    AgentStatusResponse,
)


ONLINE_WINDOW = timedelta(seconds=90)
ACTIVE_JOB_STATUSES = ("claimed", "running")


def _owner_uuid(user: AuthenticatedUser) -> uuid.UUID:
    try:
        return uuid.UUID(user.id)
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="The authenticated user identifier is invalid.",
        ) from exc


async def record_device_heartbeat(
    db: AsyncSession,
    authenticated_device: AuthenticatedDevice,
    payload: AgentHeartbeatRequest,
) -> AgentHeartbeatResponse:
    """Record activity for a currently registered, non-revoked device."""

    device = await db.scalar(
        select(AgentDevice)
        .where(
            AgentDevice.id == authenticated_device.id,
            AgentDevice.owner_id == authenticated_device.owner_id,
            AgentDevice.revoked_at.is_(None),
        )
        .with_for_update()
    )

    if device is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device has been revoked or is no longer registered.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    now = datetime.now(UTC)
    device.last_seen_at = now

    if payload.agent_version is not None:
        device.agent_version = payload.agent_version

    if payload.extension_installed is not None:
        device.extension_installed = payload.extension_installed

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentHeartbeatResponse(
        authenticated=True,
        device_id=device.id,
        last_seen_at=now,
    )


async def get_account_agent_status(
    db: AsyncSession,
    user: AuthenticatedUser,
) -> AgentStatusResponse:
    """Return cloud-verified agent and project queue status."""

    owner_id = _owner_uuid(user)
    now = datetime.now(UTC)

    devices_result = await db.scalars(
        select(AgentDevice)
        .where(
            AgentDevice.owner_id == owner_id,
            AgentDevice.revoked_at.is_(None),
        )
        .order_by(AgentDevice.last_seen_at.desc().nullslast())
    )

    devices = list(devices_result)

    online = any(
        device.last_seen_at is not None
        and device.last_seen_at >= now - ONLINE_WINDOW
        for device in devices
    )

    queued_result = await db.scalar(
        select(func.count(ProjectJob.id)).where(
            ProjectJob.owner_id == owner_id,
            ProjectJob.status == "queued",
        )
    )

    active_result = await db.execute(
        select(ProjectJob, Project)
        .join(Project, Project.id == ProjectJob.project_id)
        .where(
            ProjectJob.owner_id == owner_id,
            ProjectJob.status.in_(ACTIVE_JOB_STATUSES),
        )
        .order_by(ProjectJob.created_at.desc())
        .limit(50)
    )

    active = []

    for job, project in active_result.all():
        active.append(
            {
                "id": str(project.id),
                "title": project.title,
                "status": project.status,
                "progress": project.progress,
                "folder": project.folder,
                "result": job.result,
            }
        )

    return AgentStatusResponse(
        online=online,
        paired=bool(devices),
        extension_installed=any(
            device.extension_installed for device in devices
        ),
        queued=int(queued_result or 0),
        active=active,
        root=None,
        last_checked_at=now,
    )
