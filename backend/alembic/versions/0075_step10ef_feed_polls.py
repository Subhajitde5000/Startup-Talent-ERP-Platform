"""Step 10e/10f: feed tag index and poll tables.

Revision ID: 0075_step10ef_feed_polls
Revises: 0074_step10d_community_reactions

10e: the GIN index on ``community_posts.tags`` that 10b deferred
(schema.sql L1558). The column becomes ``jsonb`` on PostgreSQL first
(schema.sql declares jsonb; 10b created it as json via ``sa.JSON``),
because plain GIN needs jsonb. SQLite skips both — JSON is text there.

10f (approved plan D1): ``community_poll_options`` and
``community_poll_votes``. One vote per user per poll is the primary key
``(post_id, user_id)``; ``vote_count`` is a counter moved in the same
transaction as the vote. The poll close time is an additive nullable
``poll_closes_at`` on ``community_posts`` (the poll question is the post).
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0075_step10ef_feed_polls"
down_revision: str | None = "0074_step10d_community_reactions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    bind = op.get_bind()

    # ---- 10f: poll close time on the post (additive, nullable).
    op.add_column("community_posts", sa.Column("poll_closes_at", _DT, nullable=True))

    # ---- 10f: options.
    op.create_table(
        "community_poll_options",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("label", sa.String(140), nullable=False),
        sa.Column("display_order", sa.SmallInteger(), nullable=False, server_default="0"),
        sa.Column("vote_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("length(label) >= 1", name="poll_option_label_length"),
        sa.CheckConstraint("vote_count >= 0", name="poll_option_vote_count"),
    )
    op.create_index(
        "community_poll_options_post_key",
        "community_poll_options",
        ["post_id", "display_order"],
        unique=True,
    )

    # ---- 10f: votes (PK = one vote per user per poll, final).
    op.create_table(
        "community_poll_votes",
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "option_id",
            sa.Uuid(),
            sa.ForeignKey("community_poll_options.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "community_poll_votes_option_idx", "community_poll_votes", ["option_id"]
    )

    # ---- 10e: tags jsonb + GIN (PostgreSQL only; schema.sql parity).
    if bind.dialect.name == "postgresql":
        op.execute(
            "ALTER TABLE community_posts ALTER COLUMN tags TYPE jsonb USING tags::jsonb"
        )
        op.execute("ALTER TABLE community_posts ALTER COLUMN tags SET DEFAULT '[]'::jsonb")
        op.execute("CREATE INDEX community_posts_tags_idx ON community_posts USING gin (tags)")


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("DROP INDEX community_posts_tags_idx")
        op.execute("ALTER TABLE community_posts ALTER COLUMN tags DROP DEFAULT")
        op.execute(
            "ALTER TABLE community_posts ALTER COLUMN tags TYPE json USING tags::json"
        )
        op.execute("ALTER TABLE community_posts ALTER COLUMN tags SET DEFAULT '[]'")
    op.drop_index("community_poll_votes_option_idx", table_name="community_poll_votes")
    op.drop_table("community_poll_votes")
    op.drop_index("community_poll_options_post_key", table_name="community_poll_options")
    op.drop_table("community_poll_options")
    op.drop_column("community_posts", "poll_closes_at")
