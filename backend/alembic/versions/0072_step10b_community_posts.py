"""Step 10b: community posts.

Revision ID: 0072_step10b_community_posts
Revises: 0071_step10a_community_spaces

``community_posts``: plain-text posts with soft delete, server-owned
status and counters, pin/lock timestamps, and the anonymous flag. Approved
deviations from schema.sql (documented on the model):

- ``author_role`` added (a multi-role user posts as their active role);
- ``author_id`` stays nullable (user deletion) but is always written, also
  for anonymous posts (``is_anonymous`` hides it from responses instead);
- ``post_type`` gains additive ``looking_for`` and ``resource``;
- ``tags`` is JSON; enums are text + CHECK;
- ``accepted_comment_id`` exists from the start, its FK arrives with the
  ``community_comments`` table in 0073 (schema.sql's circular relation);
- the tags/full-text GIN indexes are deferred to 10e/13e with the queries
  that need them.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0072_step10b_community_posts"
down_revision: str | None = "0071_step10a_community_spaces"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ROLES = "'startup','mentor','investor','jobseeker','employer','admin'"
_TYPES = "'discussion','question','showcase','announcement','poll','ama','looking_for','resource'"
_STATUSES = "'draft','published','flagged','hidden','removed'"
_VISIBLE = "'published','flagged'"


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
        sa.Column("is_anonymous", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("post_type", sa.String(16), nullable=False, server_default="discussion"),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("stage_badge", sa.String(40)),
        sa.Column("status", sa.String(16), nullable=False, server_default="published"),
        sa.Column("helpful_votes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("comment_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("accepted_comment_id", sa.Uuid()),
        sa.Column("pinned_at", _DT),
        sa.Column("locked_at", _DT),
        sa.Column("removed_reason", sa.Text()),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT),
        sa.CheckConstraint(f"author_role IN ({_ROLES})", name="community_post_role_valid"),
        sa.CheckConstraint(f"post_type IN ({_TYPES})", name="community_post_type_valid"),
        sa.CheckConstraint(f"status IN ({_STATUSES})", name="community_post_status_valid"),
        sa.CheckConstraint("length(title) BETWEEN 3 AND 300", name="community_post_title_length"),
        sa.CheckConstraint("helpful_votes >= 0", name="community_post_helpful_votes"),
        sa.CheckConstraint("comment_count >= 0", name="community_post_comment_count"),
    )
    op.create_index(
        "community_posts_feed_idx",
        "community_posts",
        ["space_id", sa.text("created_at DESC"), "id"],
        postgresql_where=sa.text(f"status IN ({_VISIBLE}) AND deleted_at IS NULL"),
    )
    op.create_index(
        "community_posts_author_idx",
        "community_posts",
        ["author_id", sa.text("created_at DESC")],
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "community_posts_trending_idx",
        "community_posts",
        ["space_id", sa.text("helpful_votes DESC")],
        postgresql_where=sa.text(f"status IN ({_VISIBLE}) AND deleted_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_table("community_posts")
