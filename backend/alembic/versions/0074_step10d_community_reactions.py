"""Step 10d: community reactions, bookmarks and views.

Revision ID: 0074_step10d_community_reactions
Revises: 0073_step10c_community_comments

``community_reactions``: one row per user, kind and target (bookmark is a
reaction kind, as in schema.sql). The ``COALESCE(post_id, comment_id)``
expression unique index from schema.sql became two partial unique indexes
(same guarantee, portable — approved deviation).

``community_post_views``: append-only view log with a bigint identity key
(the high-volume-log exception to UUID PKs). ``viewed_at`` was dropped as
a duplicate of ``created_at``; a ``(post_id, viewer_id, created_at)``
index supports the 30-minute dedup lookup.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0074_step10d_community_reactions"
down_revision: str | None = "0073_step10c_community_comments"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_KINDS = "'helpful','bookmark','insightful','celebrate'"


def upgrade() -> None:
    op.create_table(
        "community_reactions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("post_id", sa.Uuid(), sa.ForeignKey("community_posts.id", ondelete="CASCADE")),
        sa.Column(
            "comment_id", sa.Uuid(), sa.ForeignKey("community_comments.id", ondelete="CASCADE")
        ),
        sa.Column("kind", sa.String(16), nullable=False, server_default="helpful"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"kind IN ({_KINDS})", name="community_reaction_kind_valid"),
        sa.CheckConstraint(
            "(post_id IS NULL) <> (comment_id IS NULL)", name="reaction_target_exactly_one"
        ),
    )
    op.create_index(
        "community_reactions_post_key",
        "community_reactions",
        ["user_id", "kind", "post_id"],
        unique=True,
        postgresql_where=sa.text("post_id IS NOT NULL"),
    )
    op.create_index(
        "community_reactions_comment_key",
        "community_reactions",
        ["user_id", "kind", "comment_id"],
        unique=True,
        postgresql_where=sa.text("comment_id IS NOT NULL"),
    )
    op.create_index("community_reactions_post_idx", "community_reactions", ["post_id", "kind"])
    op.create_index(
        "community_reactions_user_idx",
        "community_reactions",
        ["user_id", "kind", "created_at"],
    )

    op.create_table(
        "community_post_views",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("viewer_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "community_post_views_idx",
        "community_post_views",
        ["post_id", sa.text("created_at DESC")],
    )
    op.create_index(
        "community_post_views_viewer_idx",
        "community_post_views",
        ["post_id", "viewer_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_table("community_post_views")
    op.drop_table("community_reactions")
