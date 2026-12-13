from uuid import UUID

from apps.api.app.services.agent_connection_service import (
    get_account_agent_status,
    record_device_heartbeat,
)

from apps.api.app.schemas.agent import (
    AgentHeartbeatRequest,
    AgentHeartbeatResponse,
    AgentStatusResponse,
)

from apps.api.app.core.agent_auth import (
    AuthenticatedDevice,
    get_authenticated_device,
)

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.app.core.auth import AuthenticatedUser, get_current_user
from apps.api.app.db.session import get_db
from apps.api.app.schemas.agent import (
    AgentPairingClaimRequest,
    AgentPairingClaimResponse,
    AgentPairingCompletionRequest,
    AgentPairingCompletionResponse,
    ApproveAgentPairingRequest,
    ApproveAgentPairingResponse,
    CancelAgentPairingResponse,
    GetAgentPairingSessionResponse,
    StartAgentPairingRequest,
    StartAgentPairingResponse,
)
from apps.api.app.services.agent_pairing_service import (
    approve_pairing,
    cancel_pairing,
    claim_pairing,
    complete_pairing,
    get_pairing_session,
    start_pairing,
)


router = APIRouter(
    prefix="/api/agent",
    tags=["Agent"],
)


@router.post(
    "/pairing-sessions",
    response_model=StartAgentPairingResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Start a temporary local-agent pairing session",
)
async def create_pairing_session(
    payload: StartAgentPairingRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> StartAgentPairingResponse:
    """Create a pairing session for the authenticated account."""

    session, challenge = await start_pairing(db, user, payload)

    return StartAgentPairingResponse(
        session=session,
        challenge=challenge,
    )


@router.get(
    "/pairing-sessions/{session_id}",
    response_model=GetAgentPairingSessionResponse,
    summary="Get pairing-session status",
)
async def read_pairing_session(
    session_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> GetAgentPairingSessionResponse:
    """Return pairing status without exposing the secret challenge."""

    session = await get_pairing_session(db, user, session_id)

    return GetAgentPairingSessionResponse(session=session)


@router.post(
    "/pairing-sessions/{session_id}/approve",
    response_model=ApproveAgentPairingResponse,
    summary="Approve a device for the authenticated account",
)
async def approve_pairing_session(
    session_id: UUID,
    payload: ApproveAgentPairingRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ApproveAgentPairingResponse:
    """Approve only the device discovered in this user's session."""

    session, approved = await approve_pairing(
        db,
        user,
        session_id,
        payload.device_id,
    )

    return ApproveAgentPairingResponse(
        session=session,
        approved=approved,
    )


@router.delete(
    "/pairing-sessions/{session_id}",
    response_model=CancelAgentPairingResponse,
    summary="Cancel a temporary pairing session",
)
async def delete_pairing_session(
    session_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CancelAgentPairingResponse:
    """Cancel an active pairing session owned by the current user."""

    cancelled = await cancel_pairing(db, user, session_id)

    return CancelAgentPairingResponse(cancelled=cancelled)


@router.post(
    "/pairing/claim",
    response_model=AgentPairingClaimResponse,
    summary="Submit a local agent for account-owner review",
)
async def claim_device_pairing(
    payload: AgentPairingClaimRequest,
    db: AsyncSession = Depends(get_db),
) -> AgentPairingClaimResponse:
    """Let the local agent claim a session using its temporary challenge."""

    session_id = await claim_pairing(db, payload)

    return AgentPairingClaimResponse(
        session_id=session_id,
        status="review",
        poll_interval_seconds=3,
    )


@router.post(
    "/pairing/complete",
    response_model=AgentPairingCompletionResponse,
    summary="Complete device registration after owner approval",
)
async def complete_device_pairing(
    payload: AgentPairingCompletionRequest,
    db: AsyncSession = Depends(get_db),
) -> AgentPairingCompletionResponse:
    """Issue the device credential once, after explicit owner approval."""

    return await complete_pairing(db, payload.challenge)


@router.post(
    "/heartbeat",
    response_model=AgentHeartbeatResponse,
    summary="Authenticate a local agent heartbeat",
)
async def agent_heartbeat(
    payload: AgentHeartbeatRequest,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentHeartbeatResponse:
    """Verify device registration and record its latest activity."""

    return await record_device_heartbeat(db, device, payload)


@router.get(
    "/status",
    response_model=AgentStatusResponse,
    summary="Get the authenticated account's local-agent status",
)
async def read_agent_status(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AgentStatusResponse:
    """Return device connection status based on cloud heartbeats."""

    return await get_account_agent_status(db, user)


# Device-authenticated project execution endpoints.
from apps.api.app.schemas.agent import (
    AgentJobActionResponse,
    AgentJobClaimResponse,
    AgentJobFailureRequest,
    AgentJobGenerateResponse,
    AgentJobPlanResponse,
    AgentJobFileGenerateRequest,
    AgentJobFileGenerateResponse,
    AgentJobRepairRequest,
    AgentJobRepairResponse,
    AgentJobProgressRequest,
    AgentJobResultRequest,
    AgentCodeCompletionRequest,
    AgentCodeCompletionResponse,
)
from apps.api.app.services.code_completion_service import (
    CodeCompletionError,
    generate_code_completion,
)
from apps.api.app.services.agent_job_service import (
    get_job_status,
    create_autonomous_project,
    claim_next_job,
    claim_specific_job,
    complete_job,
    fail_job,
    generate_claimed_job,
    plan_claimed_job,
    generate_claimed_job_file,
    repair_claimed_job,
    update_job_progress,
)


@router.post(
    "/jobs/autonomous",
    summary="Create an autonomous project when the owner's queue is empty",
)
async def create_autonomous_agent_job(
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
):
    """Create work only for the authenticated device owner's account."""

    return await create_autonomous_project(db, device)


@router.post(
    "/jobs/claim",
    response_model=AgentJobClaimResponse | None,
)
async def claim_agent_job(
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobClaimResponse | None:
    """Claim the next available job for this authenticated device."""

    return await claim_next_job(db, device)


@router.post(
    "/jobs/{job_id}/claim",
    response_model=AgentJobClaimResponse,
    summary="Claim one explicitly selected owned job",
)
async def claim_specific_agent_job(
    job_id: UUID,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobClaimResponse:
    """Claim only the requested queued job; never recover unrelated jobs."""

    return await claim_specific_job(db, device, job_id)


@router.get(
    "/jobs/{job_id}/status",
    summary="Read the status of an owned cloud project job",
)
async def read_agent_job_status(
    job_id: UUID,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
):
    return await get_job_status(db, device, job_id)


@router.post(
    "/jobs/{job_id}/progress",
    response_model=AgentJobActionResponse,
)
async def update_agent_job_progress(
    job_id: UUID,
    payload: AgentJobProgressRequest,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobActionResponse:
    return await update_job_progress(db, device, job_id, payload)


@router.post(
    "/jobs/{job_id}/complete",
    response_model=AgentJobActionResponse,
)
async def complete_agent_job(
    job_id: UUID,
    payload: AgentJobResultRequest,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobActionResponse:
    return await complete_job(db, device, job_id, payload)


@router.post(
    "/jobs/{job_id}/failed",
    response_model=AgentJobActionResponse,
)
async def fail_agent_job(
    job_id: UUID,
    payload: AgentJobFailureRequest,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobActionResponse:
    return await fail_job(db, device, job_id, payload)



@router.post(
    "/jobs/{job_id}/generate",
    response_model=AgentJobGenerateResponse,
    summary="Generate project files for an authenticated claimed job",
)
async def generate_agent_job(
    job_id: UUID,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobGenerateResponse:
    """Generate files using the server-side Groq credential."""

    return await generate_claimed_job(db, device, job_id)


@router.post(
    "/jobs/{job_id}/plan",
    response_model=AgentJobPlanResponse,
    summary="Create an ordered project file plan",
)
async def plan_agent_job(
    job_id: UUID,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobPlanResponse:
    """Create a project manifest without generating source files."""

    return await plan_claimed_job(db, device, job_id)


@router.post(
    "/jobs/{job_id}/files/{file_index}/generate",
    response_model=AgentJobFileGenerateResponse,
    summary="Generate the next individual project file",
)
async def generate_agent_job_file(
    job_id: UUID,
    file_index: int,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobFileGenerateResponse:
    """Generate and persist one manifest entry at a time."""

    return await generate_claimed_job_file(
        db,
        device,
        job_id,
        file_index,
    )


@router.post(
    "/jobs/{job_id}/repair",
    response_model=AgentJobRepairResponse,
    summary="Repair existing files using authenticated editor diagnostics",
)
async def repair_agent_job(
    job_id: UUID,
    payload: AgentJobRepairRequest,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
    db: AsyncSession = Depends(get_db),
) -> AgentJobRepairResponse:
    """Request bounded AI corrections for an active, owned project job."""

    return await repair_claimed_job(db, device, job_id, payload)

@router.post(
    "/completions",
    response_model=AgentCodeCompletionResponse,
    summary="Generate an AI code completion for a paired editor",
)
async def complete_editor_code(
    payload: AgentCodeCompletionRequest,
    device: AuthenticatedDevice = Depends(get_authenticated_device),
) -> AgentCodeCompletionResponse:
    """Generate bounded editor suggestions without accessing project jobs."""

    try:
        result = await generate_code_completion(
            language=payload.language,
            prefix=payload.prefix,
            suffix=payload.suffix,
            mode=payload.mode,
            trigger=payload.trigger,
        )
    except CodeCompletionError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    return AgentCodeCompletionResponse(**result)
