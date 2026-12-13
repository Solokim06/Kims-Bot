from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
)


ProjectStatus = Literal[
    "draft",
    "planning",
    "queued",
    "generating",
    "coding",
    "completed",
    "failed",
    "cancelled",
    "cleaned",
]


def to_camel(value: str) -> str:
    """Convert Python snake_case field names to frontend camelCase."""

    first, *rest = value.split("_")
    return first + "".join(part.capitalize() for part in rest)


class ApiSchema(BaseModel):
    """Shared API schema configuration."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class ProjectFileInput(ApiSchema):
    path: str = Field(min_length=1, max_length=1000)
    content: str = Field(max_length=1_000_000)
    language: str | None = Field(default=None, max_length=100)

    @field_validator("path")
    @classmethod
    def validate_path(cls, value: str) -> str:
        normalized = value.strip().replace("\\", "/")

        if not normalized:
            raise ValueError("Project file paths cannot be empty.")

        if normalized.startswith("/") or normalized.startswith("~"):
            raise ValueError("Absolute file paths are not allowed.")

        if len(normalized) >= 2 and normalized[1] == ":":
            raise ValueError("Drive-based file paths are not allowed.")

        segments = normalized.split("/")

        if any(segment in {"", ".", ".."} for segment in segments):
            raise ValueError("Project file path contains an unsafe segment.")

        if "\0" in normalized:
            raise ValueError("Project file path contains an invalid character.")

        return normalized


class ProjectFileRead(ApiSchema):
    path: str
    content: str
    language: str | None = None
    size: int = Field(ge=0, le=1_000_000)


class ProjectProgressRead(ApiSchema):
    stage: str | None = Field(default=None, max_length=80)
    file: str | None = None
    line: int | str | None = None
    total_lines: int | None = Field(default=None, ge=0)
    files_done: int = Field(default=0, ge=0)
    total_files: int = Field(default=0, ge=0)
    percentage: float = Field(default=0, ge=0, le=100)
    message: str | None = None
    updated_at: datetime | None = None


class ProjectPlanRequest(ApiSchema):
    title: str = Field(min_length=2, max_length=100)
    description: str = Field(min_length=10, max_length=20_000)
    stack: str = Field(min_length=1, max_length=300)
    requirements: list[str] = Field(default_factory=list, max_length=50)
    constraints: list[str] = Field(default_factory=list, max_length=50)
    max_files: int = Field(default=100, ge=1)

    @field_validator("title", "description", "stack")
    @classmethod
    def trim_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("requirements", "constraints")
    @classmethod
    def validate_text_entries(cls, values: list[str]) -> list[str]:
        normalized = []

        for value in values:
            if not isinstance(value, str):
                raise ValueError("Every entry must be text.")

            item = value.strip()

            if len(item) > 2_000:
                raise ValueError("Individual entries cannot exceed 2,000 characters.")

            if item:
                normalized.append(item)

        return normalized


class ProjectRead(ApiSchema):
    id: UUID
    owner_id: UUID
    title: str
    description: str
    summary: str | None = None
    stack: str
    status: ProjectStatus
    files: list[ProjectFileRead] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime | None = None
    completed_at: datetime | None = None
    folder: str | None = None
    progress: ProjectProgressRead | None = None
    error: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class ProjectSummaryRead(ApiSchema):
    id: UUID
    owner_id: UUID
    title: str
    description: str
    summary: str | None = None
    stack: str
    status: ProjectStatus
    file_count: int = Field(ge=0)
    created_at: datetime
    updated_at: datetime | None = None
    completed_at: datetime | None = None
    folder: str | None = None
    progress: ProjectProgressRead | None = None
    error: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class ProjectPlanResponse(ApiSchema):
    project: ProjectRead
    warnings: list[str] = Field(default_factory=list)
    estimated_files: int = Field(default=0, ge=0)


class ProjectListResponse(ApiSchema):
    projects: list[ProjectSummaryRead]
    total: int = Field(ge=0)


class ProjectDeleteResponse(ApiSchema):
    deleted: bool


class ProjectQueueResponse(ApiSchema):
    queued: bool
    message: str
    job_id: UUID | None = None


class ProjectCleanupResponse(ApiSchema):
    cleaned: bool
    message: str
