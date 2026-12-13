"""create approved agent devices and temporary pairing sessions

Revision ID: 4c8e2f91a6bd
Revises: 7b7f99db1f6f
Create Date: 2026-11-10
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "4c8e2f91a6bd"
down_revision: Union[str, Sequence[str], None] = "7b7f99db1f6f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create device registration and short-lived pairing storage."""

    op.create_table(
        "agent_devices",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("platform", sa.String(length=80), nullable=False),
        sa.Column("hostname", sa.String(length=255), nullable=True),
        sa.Column("agent_version", sa.String(length=40), nullable=True),
        sa.Column(
            "extension_installed",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("installation_hash", sa.String(length=64), nullable=False),
        sa.Column("credential_hash", sa.String(length=64), nullable=False),
        sa.Column(
            "metadata",
            sa.JSON(),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 120",
            name=op.f("ck_agent_devices_name_length"),
        ),
        sa.CheckConstraint(
            "char_length(platform) BETWEEN 1 AND 80",
            name=op.f("ck_agent_devices_platform_length"),
        ),
        sa.PrimaryKeyConstraint(
            "id",
            name=op.f("pk_agent_devices"),
        ),
        sa.UniqueConstraint(
            "credential_hash",
            name=op.f("uq_agent_devices_credential_hash"),
        ),
        sa.UniqueConstraint(
            "owner_id",
            "installation_hash",
            name="uq_agent_devices_owner_installation",
        ),
    )

    op.create_index(
        "ix_agent_devices_owner_created",
        "agent_devices",
        ["owner_id", "created_at"],
    )
    op.create_index(
        "ix_agent_devices_owner_last_seen",
        "agent_devices",
        ["owner_id", "last_seen_at"],
    )

    op.create_table(
        "agent_pairing_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("challenge_hash", sa.String(length=64), nullable=False),
        sa.Column(
            "status",
            sa.String(length=20),
            server_default="awaiting_agent",
            nullable=False,
        ),
        sa.Column("device_id", sa.Uuid(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('awaiting_agent', 'review', 'approved', "
            "'rejected', 'expired', 'cancelled')",
            name=op.f("ck_agent_pairing_sessions_valid_status"),
        ),
        sa.ForeignKeyConstraint(
            ["device_id"],
            ["agent_devices.id"],
            name=op.f("fk_agent_pairing_sessions_device_id_agent_devices"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint(
            "id",
            name=op.f("pk_agent_pairing_sessions"),
        ),
        sa.UniqueConstraint(
            "challenge_hash",
            name=op.f("uq_agent_pairing_sessions_challenge_hash"),
        ),
    )

    op.create_index(
        "ix_agent_pairing_sessions_owner_status",
        "agent_pairing_sessions",
        ["owner_id", "status"],
    )
    op.create_index(
        "ix_agent_pairing_sessions_expiry",
        "agent_pairing_sessions",
        ["status", "expires_at"],
    )

    # Supabase Data API access is restricted to the authenticated owner.
    # The FastAPI service uses a privileged database connection and must
    # independently enforce owner_id filters in every database operation.
    for table in ("agent_devices", "agent_pairing_sessions"):
        op.execute(
            sa.text(f'ALTER TABLE public."{table}" ENABLE ROW LEVEL SECURITY')
        )

        op.execute(
            sa.text(
                f"""
                CREATE POLICY "{table}_select_own"
                ON public."{table}"
                FOR SELECT
                TO authenticated
                USING (owner_id = (SELECT auth.uid()))
                """
            )
        )

        op.execute(
            sa.text(
                f"""
                CREATE POLICY "{table}_insert_own"
                ON public."{table}"
                FOR INSERT
                TO authenticated
                WITH CHECK (owner_id = (SELECT auth.uid()))
                """
            )
        )

        op.execute(
            sa.text(
                f"""
                CREATE POLICY "{table}_update_own"
                ON public."{table}"
                FOR UPDATE
                TO authenticated
                USING (owner_id = (SELECT auth.uid()))
                WITH CHECK (owner_id = (SELECT auth.uid()))
                """
            )
        )

        op.execute(
            sa.text(
                f"""
                CREATE POLICY "{table}_delete_own"
                ON public."{table}"
                FOR DELETE
                TO authenticated
                USING (owner_id = (SELECT auth.uid()))
                """
            )
        )


def downgrade() -> None:
    """Remove agent pairing and device tables."""

    op.drop_table("agent_pairing_sessions")
    op.drop_table("agent_devices")
