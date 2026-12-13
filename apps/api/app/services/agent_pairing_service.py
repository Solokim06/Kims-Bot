import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from apps.api.app.core.auth import AuthenticatedUser
from apps.api.app.models import AgentDevice, AgentPairingSession
from apps.api.app.schemas.agent import (
    AgentPairingClaimRequest,
    AgentPairingCompletionResponse,
    AgentPairingDeviceRead,
    AgentPairingSessionRead,
    StartAgentPairingRequest,
)


PAIRING_LIFETIME = timedelta(minutes=5)
MAX_ACTIVE_SESSIONS = 3


def _hash_secret(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _owner_uuid(user: AuthenticatedUser) -> uuid.UUID:
    try:
        return uuid.UUID(user.id)
    except (ValueError, TypeError, AttributeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="The authenticated user identifier is invalid.",
        ) from exc


def _session_message(pairing: AgentPairingSession) -> str | None:
    messages = {
        "awaiting_agent": "Waiting for the local Kims Bot agent to respond.",
        "review": "A device has connected. Review its details before approving.",
        "approved": "This device has been approved.",
        "rejected": "This device pairing request was rejected.",
        "expired": "This temporary pairing session has expired.",
        "cancelled": "This pairing session was cancelled.",
    }
    return messages.get(pairing.status)


def _serialize_session(
    pairing: AgentPairingSession,
) -> AgentPairingSessionRead:
    device = None

    if pairing.device is not None:
        device = AgentPairingDeviceRead(
            id=pairing.device.id,
            name=pairing.device.name,
            platform=pairing.device.platform,
            hostname=pairing.device.hostname,
            agent_version=pairing.device.agent_version,
            extension_installed=pairing.device.extension_installed,
            discovered_at=pairing.device.created_at,
        )

    return AgentPairingSessionRead(
        id=pairing.id,
        status=pairing.status,
        expires_at=pairing.expires_at,
        created_at=pairing.created_at,
        device=device,
        message=_session_message(pairing),
    )


async def _load_owned_session(
    db: AsyncSession,
    owner_id: uuid.UUID,
    session_id: uuid.UUID,
    *,
    lock: bool = False,
) -> AgentPairingSession:
    statement = (
        select(AgentPairingSession)
        .where(
            AgentPairingSession.id == session_id,
            AgentPairingSession.owner_id == owner_id,
        )
        .options(selectinload(AgentPairingSession.device))
    )

    if lock:
        statement = statement.with_for_update()

    result = await db.execute(statement)
    pairing = result.scalar_one_or_none()

    if pairing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Pairing session not found.",
        )

    return pairing


def _expire_if_needed(pairing: AgentPairingSession) -> bool:
    if (
        pairing.status in {"awaiting_agent", "review", "approved"}
        and pairing.completed_at is None
        and pairing.expires_at <= datetime.now(UTC)
    ):
        pairing.status = "expired"
        pairing.completed_at = datetime.now(UTC)
        return True

    return False


async def start_pairing(
    db: AsyncSession,
    user: AuthenticatedUser,
    request: StartAgentPairingRequest,
) -> tuple[AgentPairingSessionRead, str]:
    owner_id = _owner_uuid(user)
    now = datetime.now(UTC)

    # Expire old sessions before enforcing the active-session limit.
    active_result = await db.execute(
        select(AgentPairingSession)
        .where(
            AgentPairingSession.owner_id == owner_id,
            AgentPairingSession.status.in_(("awaiting_agent", "review")),
        )
        .with_for_update()
    )

    active_sessions = list(active_result.scalars().all())

    for pairing in active_sessions:
        _expire_if_needed(pairing)

    active_count = sum(
        pairing.status in {"awaiting_agent", "review"}
        for pairing in active_sessions
    )

    if active_count >= MAX_ACTIVE_SESSIONS:
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many active pairing sessions. Cancel an existing session and try again.",
        )

    challenge = secrets.token_urlsafe(48)

    pairing = AgentPairingSession(
        owner_id=owner_id,
        challenge_hash=_hash_secret(challenge),
        status="awaiting_agent",
        expires_at=now + PAIRING_LIFETIME,
    )

    try:
        db.add(pairing)
        await db.flush()
        await db.commit()
        await db.refresh(pairing)
    except Exception:
        await db.rollback()
        raise

    return _serialize_session(pairing), challenge


async def get_pairing_session(
    db: AsyncSession,
    user: AuthenticatedUser,
    session_id: uuid.UUID,
) -> AgentPairingSessionRead:
    owner_id = _owner_uuid(user)
    pairing = await _load_owned_session(db, owner_id, session_id)

    if _expire_if_needed(pairing):
        await db.commit()
        await db.refresh(pairing)

    return _serialize_session(pairing)


async def approve_pairing(
    db: AsyncSession,
    user: AuthenticatedUser,
    session_id: uuid.UUID,
    device_id: uuid.UUID,
) -> tuple[AgentPairingSessionRead, bool]:
    owner_id = _owner_uuid(user)

    pairing = await _load_owned_session(
        db,
        owner_id,
        session_id,
        lock=True,
    )

    if _expire_if_needed(pairing):
        await db.commit()
        await db.refresh(pairing)
        return _serialize_session(pairing), False

    if pairing.status != "review" or pairing.device_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The pairing session is not ready for device approval.",
        )

    if pairing.device_id != device_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The selected device does not belong to this pairing session.",
        )

    device = await db.scalar(
        select(AgentDevice).where(
            AgentDevice.id == device_id,
            AgentDevice.owner_id == owner_id,
            AgentDevice.revoked_at.is_(None),
        )
    )

    if device is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The selected device could not be found.",
        )

    pairing.status = "approved"
    pairing.approved_at = datetime.now(UTC)

    try:
        await db.commit()
        pairing = await _load_owned_session(db, owner_id, session_id)
    except Exception:
        await db.rollback()
        raise

    return _serialize_session(pairing), True


async def cancel_pairing(
    db: AsyncSession,
    user: AuthenticatedUser,
    session_id: uuid.UUID,
) -> bool:
    owner_id = _owner_uuid(user)

    pairing = await _load_owned_session(
        db,
        owner_id,
        session_id,
        lock=True,
    )

    if _expire_if_needed(pairing):
        await db.commit()
        return False

    if pairing.status not in {"awaiting_agent", "review"}:
        return False

    pairing.status = "cancelled"
    pairing.completed_at = datetime.now(UTC)

    await db.commit()
    return True


async def claim_pairing(
    db: AsyncSession,
    request: AgentPairingClaimRequest,
) -> uuid.UUID:
    """Register or safely resume an uncompleted device pairing."""

    pairing = await db.scalar(
        select(AgentPairingSession)
        .where(
            AgentPairingSession.challenge_hash
            == _hash_secret(request.challenge),
        )
        .with_for_update()
    )

    if pairing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The pairing challenge is invalid or no longer available.",
        )

    if _expire_if_needed(pairing):
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="The pairing challenge has expired. Start a new pairing session.",
        )

    if pairing.status != "awaiting_agent":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This pairing challenge has already been used or completed.",
        )

    installation_hash = _hash_secret(request.installation_id)

    try:
        # Lock an existing installation before deciding whether it can
        # safely resume an interrupted registration.
        existing_device = await db.scalar(
            select(AgentDevice)
            .where(
                AgentDevice.owner_id == pairing.owner_id,
                AgentDevice.installation_hash == installation_hash,
            )
            .with_for_update()
        )

        if existing_device is not None:
            # A revoked device must never be silently reactivated.
            # A non-revoked device may, however, enter an owner-initiated
            # credential recovery pairing. Its previous credential is
            # invalidated immediately by replacing its hash below.
            if existing_device.revoked_at is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This device has been revoked and cannot be reactivated through pairing.",
                )

            # An installation can only resume when its previous pairing
            # attempts are all terminal. In particular, an approved
            # session must not be bypassed.
            active_pairing_id = await db.scalar(
                select(AgentPairingSession.id)
                .where(
                    AgentPairingSession.device_id == existing_device.id,
                    AgentPairingSession.status.in_(
                        ("awaiting_agent", "review", "approved")
                    ),
                    AgentPairingSession.completed_at.is_(None),
                )
                .with_for_update()
            )

            if active_pairing_id is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This installation already has an active pairing request.",
                )

            # Reuse the original placeholder device record. No credential
            # is issued here; that still happens only after owner approval.
            existing_device.name = request.name
            existing_device.platform = request.platform
            existing_device.hostname = request.hostname
            existing_device.agent_version = request.agent_version
            existing_device.extension_installed = request.extension_installed
            existing_device.device_metadata = request.metadata

            # Keep the current credential valid while the owner reviews
            # this recovery request. complete_pairing() rotates it only
            # after approval and immediately before returning the new one.

            device = existing_device

        else:
            # A new installation receives a random placeholder credential
            # hash until the account owner explicitly approves the device.
            placeholder_hash = _hash_secret(secrets.token_urlsafe(48))

            device = AgentDevice(
                owner_id=pairing.owner_id,
                name=request.name,
                platform=request.platform,
                hostname=request.hostname,
                agent_version=request.agent_version,
                extension_installed=request.extension_installed,
                installation_hash=installation_hash,
                credential_hash=placeholder_hash,
                device_metadata=request.metadata,
            )

            db.add(device)
            await db.flush()

        pairing.device_id = device.id
        pairing.status = "review"

        await db.commit()

    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The installation or pairing request conflicts with an existing record.",
        ) from exc
    except Exception:
        await db.rollback()
        raise

    return pairing.id


async def complete_pairing(
    db: AsyncSession,
    challenge: str,
) -> AgentPairingCompletionResponse:
    """Allow the original claimant to retrieve its credential after approval."""

    pairing = await db.scalar(
        select(AgentPairingSession)
        .where(
            AgentPairingSession.challenge_hash == _hash_secret(challenge),
        )
        .with_for_update()
    )

    if pairing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The pairing challenge is invalid or no longer available.",
        )

    if _expire_if_needed(pairing):
        await db.commit()
        return AgentPairingCompletionResponse(
            approved=False,
            status="expired",
            message="The pairing session has expired.",
        )

    if pairing.status != "approved":
        return AgentPairingCompletionResponse(
            approved=False,
            status=pairing.status,
            message="The device is waiting for account-owner approval.",
        )

    if pairing.completed_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The device credential has already been issued.",
        )

    if pairing.device_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The approved pairing session has no registered device.",
        )

    device = await db.scalar(
        select(AgentDevice)
        .where(
            AgentDevice.id == pairing.device_id,
            AgentDevice.owner_id == pairing.owner_id,
            AgentDevice.revoked_at.is_(None),
        )
        .with_for_update()
    )

    if device is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The registered device is no longer available.",
        )

    credential = secrets.token_urlsafe(48)
    device.credential_hash = _hash_secret(credential)
    pairing.completed_at = datetime.now(UTC)

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return AgentPairingCompletionResponse(
        approved=True,
        status="approved",
        credential=credential,
        device_id=device.id,
        message="Device registration completed. Store this credential securely.",
    )
