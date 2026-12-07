"""Step 10c: community comments.

Revision ID: 0073_step10c_community_comments
Revises: 0072_step10b_community_posts

``community_comments``: nested comments (depth enforced in the service),
server-set expert label and accepted-answer flag (one per post via a
partial unique index), soft delete. Also adds the deferred circular FK
``community_posts.accepted_comment_id -> community_comments.id`` from
schema.sql. ``author_role`` is added for the same reason as on posts
(approved deviation, documented on the model).
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0073_step10c_community_comments"
down_revision: str | None = "0072_step10b_community_posts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ROLES = "'startup','mentor','investor','jobseeker','employer','admin'"
_STATUSES = "'draft','published','flagged','hidden','removed'"


def upgrade() -> None:
    op.create_table(
        "community_comments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "parent_id",
            sa.Uuid(),
            sa.ForeignKey("community_comments.id", ondelete="CASCADE"),
        ),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("author_role", sa.String(16), nullable=False),
        sa.Column("is_anonymous", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("helpful_votes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_accepted", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("expert_label", sa.String(40)),
        sa.Column("is_expert", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("status", sa.String(16), nullable=False, server_default="published"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT),
        sa.CheckConstraint(f"author_role IN ({_ROLES})", name="community_comment_role_valid"),
        sa.CheckConstraint(f"status IN ({_STATUSES})", name="community_comment_status_valid"),
        sa.CheckConstraint("length(body) > 0", name="community_comment_body_length"),
        sa.CheckConstraint("helpful_votes >= 0", name="community_comment_helpful_votes"),
    )
    op.create_index(
        "community_comments_post_idx",
        "community_comments",
        ["post_id", "created_at"],
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "community_comments_parent_idx",
        "community_comments",
        ["parent_id"],
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "community_comments_one_accepted",
        "community_comments",
        ["post_id"],
        unique=True,
        postgresql_where=sa.text("is_accepted"),
    )
    op.create_foreign_key(
        "community_posts_accepted_comment_fk",
        "community_posts",
        "community_comments",
        ["accepted_comment_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("community_posts_accepted_comment_fk", "community_posts", type_="foreignkey")
    op.drop_table("community_comments")
