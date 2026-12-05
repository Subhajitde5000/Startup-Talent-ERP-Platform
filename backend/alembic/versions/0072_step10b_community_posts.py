"""Step 10b: community posts.

Revision ID: 0072_step10b_community_posts
Revises: 0071_step10a_community_spaces

One new table, ``community_posts``. ``accepted_comment_id`` and its foreign
key arrive with ``community_comments`` in 0073 (circular relation).
Deviations from schema.sql are documented on the model.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0072_step10b_community_posts"
down_revision: str | None = "0071_step10a_community_spaces"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_TYPES = "'discussion','question','showcase','announcement','poll','ama','looking_for','resource'"
_STATUS = "'draft','published','flagged','hidden','removed'"
_ROLES = "'startup','mentor','investor','jobseeker','employer'"


def upgrade() -> None:
    op.create_table(
        "community_posts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "space_id",
            sa.Uuid(),
            sa.ForeignKey("community_spaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("author_role", sa.String(16), nullable=False),
        sa.Column("is_anonymous", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("post_type", sa.String(16), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("tags", sa.JSON().with_variant(postgresql.JSONB(), "postgresql"), nullable=False),
        sa.Column("stage_badge", sa.String(32)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("helpful_votes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("comment_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("view_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("pinned_at", _DT),
        sa.Column("locked_at", _DT),
        sa.Column("removed_reason", sa.String(500)),
        sa.Column("edited_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT),
        sa.CheckConstraint(f"post_type IN ({_TYPES})", name="community_posts_type_valid"),
        sa.CheckConstraint(f"status IN ({_STATUS})", name="community_posts_status_valid"),
        sa.CheckConstraint(f"author_role IN ({_ROLES})", name="community_posts_author_role_valid"),
        sa.CheckConstraint(
            "length(trim(title)) BETWEEN 3 AND 300", name="community_posts_title_check"
        ),
        sa.CheckConstraint(
            "length(trim(content)) BETWEEN 1 AND 10000", name="community_posts_content_check"
        ),
        sa.CheckConstraint(
            "helpful_votes >= 0 AND comment_count >= 0 AND view_count >= 0",
            name="community_posts_counters_check",
        ),
    )
    op.create_index(
        "community_posts_feed_idx",
        "community_posts",
        ["space_id", sa.text("created_at DESC"), "id"],
        postgresql_where=sa.text("status = 'published' AND deleted_at IS NULL"),
        sqlite_where=sa.text("status = 'published' AND deleted_at IS NULL"),
    )
    op.create_index(
        "community_posts_author_idx",
        "community_posts",
        ["author_id", sa.text("created_at DESC")],
        postgresql_where=sa.text("deleted_at IS NULL"),
        sqlite_where=sa.text("deleted_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("community_posts_author_idx", table_name="community_posts")
    op.drop_index("community_posts_feed_idx", table_name="community_posts")
    op.drop_table("community_posts")
