"""Drop community_follows table.

Revision ID: 0083_drop_community_follows
Revises: 0082_community_notifications

Removes the member-to-member follow graph (``community_follows``);
the community module uses spaces and discussion topic rooms instead.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0083_drop_community_follows"
down_revision: str | None = "0082_community_notifications"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.drop_index("community_follows_follower_idx", table_name="community_follows")
    op.drop_index("community_follows_followee_idx", table_name="community_follows")
    op.drop_table("community_follows")


def downgrade() -> None:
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
