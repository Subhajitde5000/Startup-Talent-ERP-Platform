"""Step 10f: community polls (GAP tables, approved in the 10e-10h plan).

Revision ID: 0076_step10f_community_polls
Revises: 0075_step10e_community_feed

- ``community_posts.poll_closes_at``: set exactly when the post is a poll.
- ``community_poll_options``: two to six choices per poll, never edited.
- ``community_poll_votes``: one final vote per user and poll (composite
  primary key); the composite foreign key ``(option_id, post_id)`` makes the
  database refuse an option that belongs to another poll.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0076_step10f_community_polls"
down_revision: str | None = "0075_step10e_community_feed"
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
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "position >= 0 AND position < 6", name="community_poll_options_position_check"
        ),
        sa.CheckConstraint(
            "length(trim(label)) BETWEEN 1 AND 120", name="community_poll_options_label_check"
        ),
        sa.CheckConstraint("vote_count >= 0", name="community_poll_options_votes_check"),
    )
    op.create_index(
        "community_poll_options_position_key",
        "community_poll_options",
        ["post_id", "position"],
        unique=True,
    )
    op.create_index(
        "community_poll_options_post_key", "community_poll_options", ["id", "post_id"], unique=True
    )

    op.create_table(
        "community_poll_votes",
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("option_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(
            ["option_id", "post_id"],
            ["community_poll_options.id", "community_poll_options.post_id"],
            ondelete="CASCADE",
            name="community_poll_votes_option_fk",
        ),
    )
    op.create_index("community_poll_votes_option_idx", "community_poll_votes", ["option_id"])
    op.create_index("community_poll_votes_user_idx", "community_poll_votes", ["user_id"])


def downgrade() -> None:
    op.drop_index("community_poll_votes_user_idx", table_name="community_poll_votes")
    op.drop_index("community_poll_votes_option_idx", table_name="community_poll_votes")
    op.drop_table("community_poll_votes")
    op.drop_index("community_poll_options_post_key", table_name="community_poll_options")
    op.drop_index("community_poll_options_position_key", table_name="community_poll_options")
    op.drop_table("community_poll_options")
    op.drop_constraint("community_posts_poll_close_check", "community_posts", type_="check")
    op.drop_column("community_posts", "poll_closes_at")
