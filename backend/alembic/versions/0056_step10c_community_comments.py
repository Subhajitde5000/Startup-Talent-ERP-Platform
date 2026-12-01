"""Step 10c: community comments, reactions, and the accepted-answer link.

Revision ID: 0056_step10c_community_comments
Revises: 0055_step10b_community_posts

Two new tables, ``community_comments`` and ``community_reactions``, plus the
foreign key from ``community_posts.accepted_comment_id`` that 10b deferred
(schema.sql adds it with an ALTER for the same circular reason).
``downgrade`` drops the foreign key and both tables.

Deviations from schema.sql are approved in the Step 10 plan (D11, D12) and
documented on the model (``app/models/community.py``, points 13-15): no
``community_comments.is_accepted`` (the post's ``accepted_comment_id`` is
the single source of truth), ``edited_at`` on comments, reaction kinds
``helpful`` / ``bookmark`` with bookmarks on posts only, two partial unique
indexes instead of a ``COALESCE`` expression index, and ``updated_at`` on
reactions.

No rows are inserted. Before the foreign key is created, any
``accepted_comment_id`` is cleared: no comment existed before this revision,
so every such value would be dangling (no API in 10b could set one).
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0056_step10c_community_comments"
down_revision: str | None = "0055_step10b_community_posts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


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
            "parent_id", sa.Uuid(), sa.ForeignKey("community_comments.id", ondelete="CASCADE")
        ),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("is_anonymous", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("helpful_votes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_expert", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("expert_label", sa.String(120)),
        sa.Column("status", sa.String(16), nullable=False, server_default="published"),
        sa.Column("edited_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT),
        sa.CheckConstraint(
            "length(trim(body)) BETWEEN 1 AND 10000", name="community_comments_body_check"
        ),
        sa.CheckConstraint(
            "status IN ('published','hidden','removed')", name="community_comments_status_valid"
        ),
        sa.CheckConstraint("helpful_votes >= 0", name="community_comments_helpful_votes_check"),
        sa.CheckConstraint(
            "parent_id IS NULL OR parent_id <> id", name="community_comments_parent_check"
        ),
    )
    # A thread page: top-level comments of a post in order (keyset).
    op.create_index(
        "community_comments_post_idx",
        "community_comments",
        ["post_id", "parent_id", "created_at", "id"],
    )
    # Replies of the comments on one page.
    op.create_index(
        "community_comments_parent_idx",
        "community_comments",
        ["parent_id", "created_at"],
        postgresql_where=sa.text("parent_id IS NOT NULL"),
        sqlite_where=sa.text("parent_id IS NOT NULL"),
    )

    op.execute(
        "UPDATE community_posts SET accepted_comment_id = NULL "
        "WHERE accepted_comment_id IS NOT NULL"
    )
    op.create_foreign_key(
        "community_posts_accepted_comment_fk",
        "community_posts",
        "community_comments",
        ["accepted_comment_id"],
        ["id"],
        ondelete="SET NULL",
    )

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
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "(post_id IS NULL) <> (comment_id IS NULL)", name="reaction_target_exactly_one"
        ),
        sa.CheckConstraint("kind IN ('helpful','bookmark')", name="community_reactions_kind_valid"),
        sa.CheckConstraint(
            "kind = 'helpful' OR comment_id IS NULL",
            name="community_reactions_bookmark_post_only",
        ),
    )
    op.create_index(
        "community_reactions_post_unique",
        "community_reactions",
        ["post_id", "user_id", "kind"],
        unique=True,
        postgresql_where=sa.text("post_id IS NOT NULL"),
        sqlite_where=sa.text("post_id IS NOT NULL"),
    )
    op.create_index(
        "community_reactions_comment_unique",
        "community_reactions",
        ["comment_id", "user_id", "kind"],
        unique=True,
        postgresql_where=sa.text("comment_id IS NOT NULL"),
        sqlite_where=sa.text("comment_id IS NOT NULL"),
    )
    # "My bookmarks" newest first (keyset on (created_at, id)).
    op.create_index(
        "community_reactions_user_idx",
        "community_reactions",
        ["user_id", "kind", "created_at", "id"],
    )


def downgrade() -> None:
    op.drop_index("community_reactions_user_idx", table_name="community_reactions")
    op.drop_index("community_reactions_comment_unique", table_name="community_reactions")
    op.drop_index("community_reactions_post_unique", table_name="community_reactions")
    op.drop_table("community_reactions")
    op.drop_constraint("community_posts_accepted_comment_fk", "community_posts", type_="foreignkey")
    op.drop_index("community_comments_parent_idx", table_name="community_comments")
    op.drop_index("community_comments_post_idx", table_name="community_comments")
    op.drop_table("community_comments")
