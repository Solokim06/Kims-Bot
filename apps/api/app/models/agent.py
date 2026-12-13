import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    JSON,
    UniqueConstraint,
    String,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from apps.api.app.db.base import Base


JSON_VALUE = JSON().with_variant(JSONB(), "postgresql")


class AgentDevice(Base):
    """A computer explicitly approved to connect to a user's Kims Bot account."""

    __tablename__ = "agent_devices"

    __table_args__ = (
        CheckConstraint(
            "char_length(name) BETWEEN 1 AND 120",
            name="name_length",
        ),
        CheckConstraint(
            "char_length(platform) BETWEEN 1 AND 80",
            name="platform_length",
        ),
        UniqueConstraint(
            "owner_id",
            "installation_hash",
            name="owner_installation",
        ),
        Index(
            "ix_agent_devices_owner_created",
            "owner_id",
            "created_at",
        ),
        Index(
            "ix_agent_devices_owner_last_seen",
            "owner_id",
            "last_seen_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(
        String(120),
        nullable=False,
    )

    platform: Mapped[str] = mapped_column(
        String(80),
        nullable=False,
    )

    hostname: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )

    agent_version: Mapped[str | None] = mapped_column(
        String(40),
        nullable=True,
    )

    extension_installed: Mapped[bool] = mapped_column(
        nullable=False,
        default=False,
        server_default="false",
    )

    # A random installation identifier is hashed before it is stored.
    installation_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
    )

    # The raw device credential is only issued once after approval.
    credential_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        unique=True,
    )

    device_metadata: Mapped[dict[str, Any]] = mapped_column(
        "metadata",
        JSON_VALUE,
        nullable=False,
        default=dict,
        server_default="{}",
    )

    last_seen_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    revoked_at: Mapped[datetime | None] = mapped_column(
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

    pairing_sessions: Mapped[list["AgentPairingSession"]] = relationship(
        back_populates="device",
    )


class AgentPairingSession(Base):
    """A short-lived challenge awaiting explicit user approval."""

    __tablename__ = "agent_pairing_sessions"

    __table_args__ = (
        CheckConstraint(
            "status IN ('awaiting_agent', 'review', 'approved', "
            "'rejected', 'expired', 'cancelled')",
            name="valid_status",
        ),
        Index(
            "ix_agent_pairing_sessions_owner_status",
            "owner_id",
            "status",
        ),
        Index(
            "ix_agent_pairing_sessions_expiry",
            "status",
            "expires_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
    )

    # SHA-256 hash of a high-entropy, one-time pairing challenge.
    challenge_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        unique=True,
    )

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="awaiting_agent",
        server_default="awaiting_agent",
    )

    device_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("agent_devices.id", ondelete="SET NULL"),
        nullable=True,
    )

    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )

    approved_at: Mapped[datetime | None] = mapped_column(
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

    device: Mapped["AgentDevice | None"] = relationship(
        back_populates="pairing_sessions",
    )
