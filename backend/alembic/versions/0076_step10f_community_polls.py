"""Step 10f: community polls.

Revision ID: 0076_step10f_community_polls
Revises: 0075_step10e_feed_indexes

GAP in schema.sql (approved in the 10f plan, D9):

- ``community_posts.poll_closes_at`` + CHECK: set exactly for ``poll``
  posts. No poll posts exist yet (the API refused them until now), so
  every existing row passes.
- ``community_poll_options``: 2-6 options per poll (position 0-5, label
  1-120 characters), ``vote_count`` kept by the service.
- ``community_poll_votes``: one vote per user and poll (unique
  ``(post_id, user_id)``); the composite foreign key ``(option_id,
  post_id)`` stops a vote from pointing at another poll's option.

The DDL is written out here so this revision stays frozen if the models
change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0076_step10f_community_polls"
down_revision: str | None = "0075_step10e_feed_indexes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.add_column("community_posts", sa.Column("poll_closes_at", _DT))
    op.create_check_constraint(
        "community_posts_poll_close_check",
        "community_posts",
        "(post_type = 'poll') = (poll_closes_at IS NOT NULL)",
    )

    op.create_table(
        "community_poll_options",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.Column("label", sa.String(120), nullable=False),
        sa.Column("vote_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "position >= 0 AND position < 6", name="community_poll_options_position_check"
        ),
        sa.CheckConstraint(
            "length(trim(label)) BETWEEN 1 AND 120", name="community_poll_options_label_check"
        ),
        sa.CheckConstraint("vote_count >= 0", name="community_poll_options_votes_check"),
        sa.UniqueConstraint("post_id", "position", name="community_poll_options_position_key"),
        sa.UniqueConstraint("id", "post_id", name="community_poll_options_id_post_key"),
    )

    op.create_table(
        "community_poll_votes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("option_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(
            ["option_id", "post_id"],
            ["community_poll_options.id", "community_poll_options.post_id"],
            ondelete="CASCADE",
            name="community_poll_votes_option_fk",
        ),
    )
    op.create_index(
        "community_poll_votes_user_key",
        "community_poll_votes",
        ["post_id", "user_id"],
        unique=True,
    )
    op.create_index(
        "community_poll_votes_option_idx", "community_poll_votes", ["option_id", "post_id"]
    )
    op.create_index("community_poll_votes_user_idx", "community_poll_votes", ["user_id"])


def downgrade() -> None:
    # Poll posts cannot exist without the column's rule; refuse rather than
    # leave posts the 10a-10d API would not understand.
    conn = op.get_bind()
    if conn.execute(sa.text("SELECT 1 FROM community_posts WHERE post_type = 'poll'")).first():
        raise RuntimeError("Poll posts exist; delete them before downgrading 10f.")
    op.drop_index("community_poll_votes_user_idx", table_name="community_poll_votes")
    op.drop_index("community_poll_votes_option_idx", table_name="community_poll_votes")
    op.drop_index("community_poll_votes_user_key", table_name="community_poll_votes")
    op.drop_table("community_poll_votes")
    op.drop_table("community_poll_options")
    op.drop_constraint("community_posts_poll_close_check", "community_posts", type_="check")
    op.drop_column("community_posts", "poll_closes_at")
