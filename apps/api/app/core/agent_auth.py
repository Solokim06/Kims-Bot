"""Authentication for registered Kims Bot desktop agents."""

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.app.db.session import get_db
from apps.api.app.models import AgentDevice


device_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True, slots=True)
class AuthenticatedDevice:
    """A registered device authenticated with its private credential."""

    id: uuid.UUID
    owner_id: uuid.UUID
    name: str
    platform: str
    agent_version: str | None
    extension_installed: bool


def hash_device_credential(credential: str) -> str:
    """Hash a device credential before database lookup."""

    return hashlib.sha256(credential.encode("utf-8")).hexdigest()


async def get_authenticated_device(
    credentials: HTTPAuthorizationCredentials | None = Depends(
        device_bearer,
    ),
    db: AsyncSession = Depends(get_db),
) -> AuthenticatedDevice:
    """Authenticate a device without accepting browser user tokens."""

    if (
        credentials is None
        or credentials.scheme.lower() != "bearer"
        or not credentials.credentials
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Device authentication is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    raw_credential = credentials.credentials

    if len(raw_credential) < 32 or len(raw_credential) > 256:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid device credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    supplied_hash = hash_device_credential(raw_credential)

    device = await db.scalar(
        select(AgentDevice).where(
            AgentDevice.credential_hash == supplied_hash,
        )
    )

    if (
        device is None
        or device.revoked_at is not None
        or not secrets.compare_digest(
            device.credential_hash,
            supplied_hash,
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="The device credential is invalid or revoked.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Do not retain the raw credential beyond this authentication step.
    raw_credential = ""

    return AuthenticatedDevice(
        id=device.id,
        owner_id=device.owner_id,
        name=device.name,
        platform=device.platform,
        agent_version=device.agent_version,
        extension_installed=device.extension_installed,
    )
