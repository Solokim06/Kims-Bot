"""create initial project tables with row-level security

Revision ID: 7b7f99db1f6f
Revises:
Create Date: 2026-11-10 08:33:26.320655
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "7b7f99db1f6f"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create project tables and enforce Supabase user ownership."""

    op.create_table(
        "projects",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("stack", sa.String(length=300), nullable=False),
        sa.Column(
            "status",
            sa.String(length=20),
            server_default="draft",
            nullable=False,
        ),
        sa.Column(
            "requirements",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            server_default="[]",
            nullable=False,
        ),
        sa.Column(
            "constraints",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            server_default="[]",
            nullable=False,
        ),
        sa.Column(
            "progress",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            nullable=True,
        ),
        sa.Column("folder", sa.String(length=1000), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "metadata",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            server_default="{}",
            nullable=False,
        ),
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
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('draft', 'planning', 'queued', 'generating', "
            "'coding', 'completed', 'failed', 'cancelled', 'cleaned')",
            name=op.f("ck_projects_valid_status"),
        ),
        sa.CheckConstraint(
            "char_length(description) BETWEEN 10 AND 20000",
            name=op.f("ck_projects_description_length"),
        ),
        sa.CheckConstraint(
            "char_length(stack) BETWEEN 1 AND 300",
            name=op.f("ck_projects_stack_length"),
        ),
        sa.CheckConstraint(
            "char_length(title) BETWEEN 2 AND 100",
            name=op.f("ck_projects_title_length"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_projects")),
    )

    op.create_index(
        "ix_projects_owner_created",
        "projects",
        ["owner_id", "created_at"],
    )
    op.create_index(
        op.f("ix_projects_owner_id"),
        "projects",
        ["owner_id"],
    )
    op.create_index(
        "ix_projects_owner_status",
        "projects",
        ["owner_id", "status"],
    )

    op.create_table(
        "project_files",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("path", sa.String(length=1000), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("language", sa.String(length=100), nullable=True),
        sa.Column("size", sa.Integer(), nullable=False),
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
            "char_length(content) <= 1000000",
            name=op.f("ck_project_files_content_length"),
        ),
        sa.CheckConstraint(
            "char_length(path) BETWEEN 1 AND 1000",
            name=op.f("ck_project_files_path_length"),
        ),
        sa.CheckConstraint(
            "size >= 0 AND size <= 1000000",
            name=op.f("ck_project_files_valid_size"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_project_files_project_id_projects"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_project_files")),
        sa.UniqueConstraint("project_id", "path", name="project_path"),
    )

    op.create_index(
        "ix_project_files_project",
        "project_files",
        ["project_id"],
    )

    op.create_table(
        "project_jobs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=20),
            server_default="queued",
            nullable=False,
        ),
        sa.Column(
            "attempt_count",
            sa.Integer(),
            server_default="0",
            nullable=False,
        ),
        sa.Column(
            "max_attempts",
            sa.Integer(),
            server_default="3",
            nullable=False,
        ),
        sa.Column(
            "request_payload",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            server_default="{}",
            nullable=False,
        ),
        sa.Column(
            "result",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            nullable=True,
        ),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "available_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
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
            "status IN ('queued', 'claimed', 'running', "
            "'succeeded', 'failed', 'cancelled')",
            name=op.f("ck_project_jobs_valid_status"),
        ),
        sa.CheckConstraint(
            "attempt_count >= 0",
            name=op.f("ck_project_jobs_valid_attempt_count"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_project_jobs_project_id_projects"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_project_jobs")),
    )

    op.create_index(
        "ix_project_jobs_available",
        "project_jobs",
        ["status", "available_at"],
    )
    op.create_index(
        "ix_project_jobs_owner_status",
        "project_jobs",
        ["owner_id", "status"],
    )
    op.create_index(
        "ix_project_jobs_project_created",
        "project_jobs",
        ["project_id", "created_at"],
    )

    # Enable Row Level Security on all user-owned tables.
    op.execute("ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.project_files ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.project_jobs ENABLE ROW LEVEL SECURITY")

    # Projects: users can access only their own projects.
    op.execute("""
        CREATE POLICY projects_select_own
        ON public.projects
        FOR SELECT TO authenticated
        USING (owner_id = (SELECT auth.uid()))
    """)

    op.execute("""
        CREATE POLICY projects_insert_own
        ON public.projects
        FOR INSERT TO authenticated
        WITH CHECK (owner_id = (SELECT auth.uid()))
    """)

    op.execute("""
        CREATE POLICY projects_update_own
        ON public.projects
        FOR UPDATE TO authenticated
        USING (owner_id = (SELECT auth.uid()))
        WITH CHECK (owner_id = (SELECT auth.uid()))
    """)

    op.execute("""
        CREATE POLICY projects_delete_own
        ON public.projects
        FOR DELETE TO authenticated
        USING (owner_id = (SELECT auth.uid()))
    """)

    # Files: access is granted only through ownership of the parent project.
    op.execute("""
        CREATE POLICY project_files_select_own
        ON public.project_files
        FOR SELECT TO authenticated
        USING (
            EXISTS (
                SELECT 1
                FROM public.projects AS p
                WHERE p.id = project_files.project_id
                  AND p.owner_id = (SELECT auth.uid())
            )
        )
    """)

    op.execute("""
        CREATE POLICY project_files_insert_own
        ON public.project_files
        FOR INSERT TO authenticated
        WITH CHECK (
            EXISTS (
                SELECT 1
                FROM public.projects AS p
                WHERE p.id = project_files.project_id
                  AND p.owner_id = (SELECT auth.uid())
            )
        )
    """)

    op.execute("""
        CREATE POLICY project_files_update_own
        ON public.project_files
        FOR UPDATE TO authenticated
        USING (
            EXISTS (
                SELECT 1
                FROM public.projects AS p
                WHERE p.id = project_files.project_id
                  AND p.owner_id = (SELECT auth.uid())
            )
        )
        WITH CHECK (
            EXISTS (
                SELECT 1
                FROM public.projects AS p
                WHERE p.id = project_files.project_id
                  AND p.owner_id = (SELECT auth.uid())
            )
        )
    """)

    op.execute("""
        CREATE POLICY project_files_delete_own
        ON public.project_files
        FOR DELETE TO authenticated
        USING (
            EXISTS (
                SELECT 1
                FROM public.projects AS p
                WHERE p.id = project_files.project_id
                  AND p.owner_id = (SELECT auth.uid())
            )
        )
    """)

    # Jobs: users can access only jobs assigned to their own user ID.
    op.execute("""
        CREATE POLICY project_jobs_select_own
        ON public.project_jobs
        FOR SELECT TO authenticated
        USING (owner_id = (SELECT auth.uid()))
    """)

    op.execute("""
        CREATE POLICY project_jobs_insert_own
        ON public.project_jobs
        FOR INSERT TO authenticated
        WITH CHECK (owner_id = (SELECT auth.uid()))
    """)

    op.execute("""
        CREATE POLICY project_jobs_update_own
        ON public.project_jobs
        FOR UPDATE TO authenticated
        USING (owner_id = (SELECT auth.uid()))
        WITH CHECK (owner_id = (SELECT auth.uid()))
    """)

    op.execute("""
        CREATE POLICY project_jobs_delete_own
        ON public.project_jobs
        FOR DELETE TO authenticated
        USING (owner_id = (SELECT auth.uid()))
    """)


def downgrade() -> None:
    """Remove project tables and their associated policies."""

    op.drop_table("project_jobs")
    op.drop_table("project_files")
    op.drop_table("projects")
