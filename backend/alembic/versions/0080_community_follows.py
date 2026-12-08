"""Community profile follows.

Revision ID: 0080_community_follows
Revises: 0079_step10jk_events

``community_follows``: one row per (follower, followee) pair — the
composite primary key makes the edge idempotent and duplicate-proof.
Counts are computed with ``COUNT`` over the two covering indexes;
nothing is denormalized. Self-follows are blocked by a CHECK as well
as in the service.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0080_community_follows"
down_revision: str | None = "0079_step10jk_events"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "community_follows",
        sa.Column(
            "follower_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "followee_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("follower_id <> followee_id", name="community_follow_not_self"),
    )
    op.create_index(
        "community_follows_followee_idx",
        "community_follows",
        ["followee_id", "created_at", "follower_id"],
    )
    op.create_index(
        "community_follows_follower_idx",
        "community_follows",
        ["follower_id", "created_at", "followee_id"],
    )


def downgrade() -> None:
    op.drop_index("community_follows_follower_idx", table_name="community_follows")
    op.drop_index("community_follows_followee_idx", table_name="community_follows")
    op.drop_table("community_follows")
