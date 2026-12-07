"""Step 10d: community reactions, bookmarks and post views.

Revision ID: 0074_step10d_community_reactions
Revises: 0073_step10c_community_comments

Two new tables: ``community_reactions`` (helpful votes and bookmarks) and
``community_post_views`` (an append-only log, one counted view per viewer,
post and day). Deviations from schema.sql are documented on the models.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0074_step10d_community_reactions"
down_revision: str | None = "0073_step10c_community_comments"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def _partial(column: str) -> dict[str, sa.TextClause]:
    where = sa.text(f"{column} IS NOT NULL")
    return {"postgresql_where": where, "sqlite_where": where}


def upgrade() -> None:
    op.create_table(
        "community_reactions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("post_id", sa.Uuid(), sa.ForeignKey("community_posts.id", ondelete="CASCADE")),
        sa.Column(
            "comment_id", sa.Uuid(), sa.ForeignKey("community_comments.id", ondelete="CASCADE")
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "(post_id IS NULL) <> (comment_id IS NULL)", name="reaction_target_exactly_one"
        ),
        sa.CheckConstraint("kind IN ('helpful','bookmark')", name="community_reactions_kind_valid"),
        sa.CheckConstraint(
            "kind = 'helpful' OR post_id IS NOT NULL", name="community_reactions_bookmark_post"
        ),
    )
    op.create_index(
        "community_reactions_post_unique",
        "community_reactions",
        ["user_id", "kind", "post_id"],
        unique=True,
        **_partial("post_id"),
    )
    op.create_index(
        "community_reactions_comment_unique",
        "community_reactions",
        ["user_id", "kind", "comment_id"],
        unique=True,
        **_partial("comment_id"),
    )
    op.create_index(
        "community_reactions_user_list_idx",
        "community_reactions",
        ["user_id", "kind", sa.text("created_at DESC")],
    )
    op.create_index(
        "community_reactions_post_idx", "community_reactions", ["post_id"], **_partial("post_id")
    )
    op.create_index(
        "community_reactions_comment_idx",
        "community_reactions",
        ["comment_id"],
        **_partial("comment_id"),
    )

    op.create_table(
        "community_post_views",
        sa.Column(
            "id",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            sa.Identity(always=True),
            primary_key=True,
        ),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "viewer_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("view_date", sa.Date(), nullable=False),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "community_post_views_daily_key",
        "community_post_views",
        ["post_id", "viewer_id", "view_date"],
        unique=True,
    )
    op.create_index("community_post_views_viewer_idx", "community_post_views", ["viewer_id"])


def downgrade() -> None:
    op.drop_index("community_post_views_viewer_idx", table_name="community_post_views")
    op.drop_index("community_post_views_daily_key", table_name="community_post_views")
    op.drop_table("community_post_views")
    for name in (
        "community_reactions_comment_idx",
        "community_reactions_post_idx",
        "community_reactions_user_list_idx",
        "community_reactions_comment_unique",
        "community_reactions_post_unique",
    ):
        op.drop_index(name, table_name="community_reactions")
    op.drop_table("community_reactions")
