from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field, field_validator

from apps.api.app.schemas.project import ApiSchema


AgentPairingStatus = Literal[
    "awaiting_agent",
    "review",
    "approved",
    "rejected",
    "expired",
    "cancelled",
]


class AgentPairingDeviceRead(ApiSchema):
    id: UUID
    name: str
    platform: str
    hostname: str | None = None
    agent_version: str | None = None
    extension_installed: bool = False
    discovered_at: datetime


class AgentPairingSessionRead(ApiSchema):
    id: UUID
    status: AgentPairingStatus
    expires_at: datetime
    created_at: datetime
    device: AgentPairingDeviceRead | None = None
    message: str | None = None


class StartAgentPairingRequest(ApiSchema):
    device_name: str | None = Field(default=None, max_length=120)

    @field_validator("device_name")
    @classmethod
    def normalize_device_name(cls, value: str | None) -> str | None:
        if value is None:
            return None

        normalized = value.strip()
        return normalized or None


class StartAgentPairingResponse(ApiSchema):
    session: AgentPairingSessionRead

    # Returned only once to the authenticated browser so it can hand
    # the challenge to the local agent over the loopback connection.
    challenge: str


class GetAgentPairingSessionResponse(ApiSchema):
    session: AgentPairingSessionRead


class ApproveAgentPairingRequest(ApiSchema):
    device_id: UUID


class ApproveAgentPairingResponse(ApiSchema):
    session: AgentPairingSessionRead
    approved: bool


class CancelAgentPairingResponse(ApiSchema):
    cancelled: bool


class AgentPairingClaimRequest(ApiSchema):
    challenge: str = Field(min_length=32, max_length=256)
    installation_id: str = Field(min_length=16, max_length=200)
    name: str = Field(min_length=1, max_length=120)
    platform: str = Field(min_length=1, max_length=80)
    hostname: str | None = Field(default=None, max_length=255)
    agent_version: str | None = Field(default=None, max_length=40)
    extension_installed: bool = False
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("challenge", "installation_id", "name", "platform")
    @classmethod
    def reject_blank_values(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("This field cannot be blank.")
        return normalized

    @field_validator("metadata")
    @classmethod
    def limit_metadata(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(value) > 20:
            raise ValueError("Device metadata contains too many fields.")

        # Do not accept arbitrary nested structures or large payloads.
        for key, item in value.items():
            if not isinstance(key, str) or len(key) > 60:
                raise ValueError("Device metadata contains an invalid key.")
            if not isinstance(item, (str, int, float, bool, type(None))):
                raise ValueError("Device metadata values must be scalar.")
            if isinstance(item, str) and len(item) > 500:
                raise ValueError("A device metadata value is too long.")

        return value


class AgentPairingClaimResponse(ApiSchema):
    session_id: UUID
    status: Literal["review"]
    poll_interval_seconds: int = 3


class AgentPairingCompletionRequest(ApiSchema):
    challenge: str = Field(min_length=32, max_length=256)


class AgentPairingCompletionResponse(ApiSchema):
    approved: bool
    status: AgentPairingStatus
    credential: str | None = None
    device_id: UUID | None = None
    message: str


class AgentHeartbeatRequest(ApiSchema):
    agent_version: str | None = Field(default=None, max_length=40)
    extension_installed: bool | None = None


class AgentHeartbeatResponse(ApiSchema):
    authenticated: bool
    device_id: UUID
    last_seen_at: datetime


class AgentStatusResponse(ApiSchema):
    online: bool
    paired: bool
    extension_installed: bool
    queued: int = 0
    active: list[dict[str, Any]] = Field(default_factory=list)
    root: str | None = None
    last_checked_at: datetime


class AgentJobClaimResponse(ApiSchema):
    job_id: UUID
    project_id: UUID
    status: Literal["claimed"]
    payload: dict[str, Any]
    attempt_count: int


class AgentJobProgressRequest(ApiSchema):
    status: Literal["running", "coding"] = "running"
    progress: dict[str, Any] = Field(default_factory=dict)


class AgentJobResultRequest(ApiSchema):
    result: dict[str, Any] = Field(default_factory=dict)


class AgentJobFailureRequest(ApiSchema):
    error: str = Field(min_length=1, max_length=10_000)


class AgentJobActionResponse(ApiSchema):
    updated: bool
    status: str



class AgentGeneratedFile(ApiSchema):
    path: str = Field(min_length=1, max_length=240)
    content: str
    language: str | None = Field(default=None, max_length=40)


class AgentJobGenerateResponse(ApiSchema):
    job_id: UUID
    project_id: UUID
    summary: str
    files: list[AgentGeneratedFile]


class AgentPlannedFile(ApiSchema):
    path: str = Field(min_length=1, max_length=240)
    language: str | None = Field(default=None, max_length=40)
    purpose: str = Field(min_length=1, max_length=2_000)


class AgentJobPlanResponse(ApiSchema):
    job_id: UUID
    project_id: UUID
    summary: str
    files: list[AgentPlannedFile] = Field(min_length=1)
    generated_files: list[AgentGeneratedFile] = Field(default_factory=list)
    next_file_index: int = Field(default=0, ge=0)


class AgentJobFileGenerateRequest(ApiSchema):
    file_index: int = Field(ge=0)


class AgentJobFileGenerateResponse(ApiSchema):
    job_id: UUID
    project_id: UUID
    file_index: int = Field(ge=0)
    file: AgentGeneratedFile


class AgentJobRepairRequest(ApiSchema):
    """Bounded diagnostic-driven repair request from a paired device."""

    attempt: int = Field(ge=1, le=2)
    diagnostics: list[dict[str, Any]] = Field(min_length=1, max_length=100)
    files: list[AgentGeneratedFile] = Field(min_length=1)


class AgentJobRepairResponse(AgentJobGenerateResponse):
    """Validated source-file corrections proposed by the AI engine."""

    attempt: int = Field(ge=1, le=2)


class AgentCodeCompletionRequest(ApiSchema):
    """Bounded editor context sent by the paired VS Code extension."""

    language: str = Field(min_length=1, max_length=80)
    prefix: str = Field(min_length=1, max_length=12_000)
    suffix: str = Field(default="", max_length=2_000)
    mode: Literal["inline", "list"] = "inline"
    trigger: str = Field(default="", max_length=80)


class AgentCodeCompletionSuggestion(ApiSchema):
    label: str = Field(min_length=1, max_length=120)
    insert_text: str = Field(min_length=1, max_length=2_000)
    detail: str = Field(default="", max_length=240)


class AgentCodeCompletionResponse(ApiSchema):
    text: str = Field(default="", max_length=2_000)
    suggestions: list[AgentCodeCompletionSuggestion] = Field(
        default_factory=list,
        max_length=5,
    )
