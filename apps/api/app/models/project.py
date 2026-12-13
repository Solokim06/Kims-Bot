import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from apps.api.app.db.base import Base


JSON_VALUE = JSON().with_variant(JSONB(), "postgresql")


class Project(Base):
    """A project owned by one authenticated Kims Bot user."""

    __tablename__ = "projects"

    __table_args__ = (
        CheckConstraint(
            "char_length(title) BETWEEN 2 AND 100",
            name="title_length",
        ),
        CheckConstraint(
            "char_length(description) BETWEEN 10 AND 20000",
            name="description_length",
        ),
        CheckConstraint(
            "char_length(stack) BETWEEN 1 AND 300",
            name="stack_length",
        ),
        CheckConstraint(
            "status IN ('draft', 'planning', 'queued', 'generating', "
            "'coding', 'completed', 'failed', 'cancelled', 'cleaned')",
            name="valid_status",
        ),
        Index("ix_projects_owner_created", "owner_id", "created_at"),
        Index("ix_projects_owner_status", "owner_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
        index=True,
    )

    title: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    description: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    summary: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    stack: Mapped[str] = mapped_column(
        String(300),
        nullable=False,
    )

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="draft",
        server_default="draft",
    )

    requirements: Mapped[list[str]] = mapped_column(
        JSON_VALUE,
        nullable=False,
        default=list,
        server_default="[]",
    )

    constraints: Mapped[list[str]] = mapped_column(
        JSON_VALUE,
        nullable=False,
        default=list,
        server_default="[]",
    )

    progress: Mapped[dict[str, Any] | None] = mapped_column(
        JSON_VALUE,
        nullable=True,
    )

    folder: Mapped[str | None] = mapped_column(
        String(1000),
        nullable=True,
    )

    error: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    project_metadata: Mapped[dict[str, Any]] = mapped_column(
        "metadata",
        JSON_VALUE,
        nullable=False,
        default=dict,
        server_default="{}",
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    files: Mapped[list["ProjectFile"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectFile.path",
    )

    jobs: Mapped[list["ProjectJob"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectJob.created_at",
    )


class ProjectFile(Base):
    """An individual generated file belonging to a project."""

    __tablename__ = "project_files"

    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "path",
            name="project_path",
        ),
        CheckConstraint(
            "char_length(path) BETWEEN 1 AND 1000",
            name="path_length",
        ),
        CheckConstraint(
            "char_length(content) <= 1000000",
            name="content_length",
        ),
        CheckConstraint(
            "size >= 0 AND size <= 1000000",
            name="valid_size",
        ),
        Index("ix_project_files_project", "project_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )

    path: Mapped[str] = mapped_column(
        String(1000),
        nullable=False,
    )

    content: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    language: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
    )

    size: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    project: Mapped["Project"] = relationship(
        back_populates="files",
    )


class ProjectJob(Base):
    """A durable request for the local agent to execute a project."""

    __tablename__ = "project_jobs"

    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'claimed', 'running', 'succeeded', "
            "'failed', 'cancelled')",
            name="valid_status",
        ),
        CheckConstraint(
            "attempt_count >= 0",
            name="valid_attempt_count",
        ),
        Index("ix_project_jobs_owner_status", "owner_id", "status"),
        Index("ix_project_jobs_project_created", "project_id", "created_at"),
        Index("ix_project_jobs_available", "status", "available_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
    )

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="queued",
        server_default="queued",
    )

    attempt_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )

    max_attempts: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=3,
        server_default="3",
    )

    request_payload: Mapped[dict[str, Any]] = mapped_column(
        JSON_VALUE,
        nullable=False,
        default=dict,
        server_default="{}",
    )

    result: Mapped[dict[str, Any] | None] = mapped_column(
        JSON_VALUE,
        nullable=True,
    )

    error: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    available_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    claimed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    project: Mapped["Project"] = relationship(
        back_populates="jobs",
    )
