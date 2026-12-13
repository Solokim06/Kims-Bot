"""create user notifications with row-level security

Revision ID: 20261113_notifications
Revises: 4c8e2f91a6bd
Create Date: 2026-11-13
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "20261113_notifications"
down_revision: Union[str, Sequence[str], None] = "4c8e2f91a6bd"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create notifications and restrict browser access to the owning user."""

    op.create_table(
        "notifications",
        sa.Column(
            "id",
            sa.Uuid(),
            nullable=False,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=180), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column(
            "is_read",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("action_url", sa.Text(), nullable=True),
        sa.Column(
            "metadata",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("event_key", sa.String(length=180), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "type IN ('info', 'success', 'warning', 'error', "
            "'project', 'agent', 'security', 'system')",
            name="ck_notifications_valid_type",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_notifications"),
        sa.UniqueConstraint(
            "event_key",
            name="uq_notifications_event_key",
        ),
    )

    op.create_index(
        "ix_notifications_user_created",
        "notifications",
        ["user_id", "created_at"],
    )
    op.create_index(
        "ix_notifications_user_read_created",
        "notifications",
        ["user_id", "is_read", "created_at"],
    )

    op.execute("ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY")

    op.execute("""
        CREATE POLICY notifications_select_own
        ON public.notifications
        FOR SELECT TO authenticated
        USING (auth.uid() = user_id)
    """)

    op.execute("""
        CREATE POLICY notifications_update_own
        ON public.notifications
        FOR UPDATE TO authenticated
        USING (auth.uid() = user_id)
        WITH CHECK (auth.uid() = user_id)
    """)

    op.execute("""
        CREATE POLICY notifications_delete_own
        ON public.notifications
        FOR DELETE TO authenticated
        USING (auth.uid() = user_id)
    """)

    # Browser clients can read and manage their own notifications, but
    # cannot create or forge notifications. The trusted API writes events.
    op.execute("""
        GRANT SELECT, UPDATE, DELETE
        ON public.notifications TO authenticated
    """)

    op.execute("NOTIFY pgrst, 'reload schema'")


def downgrade() -> None:
    """Remove notification policies, indexes, and table."""

    op.execute(
        "DROP POLICY IF EXISTS notifications_select_own "
        "ON public.notifications"
    )
    op.execute(
        "DROP POLICY IF EXISTS notifications_update_own "
        "ON public.notifications"
    )
    op.execute(
        "DROP POLICY IF EXISTS notifications_delete_own "
        "ON public.notifications"
    )
    op.drop_index(
        "ix_notifications_user_read_created",
        table_name="notifications",
    )
    op.drop_index(
        "ix_notifications_user_created",
        table_name="notifications",
    )
    op.drop_table("notifications")
