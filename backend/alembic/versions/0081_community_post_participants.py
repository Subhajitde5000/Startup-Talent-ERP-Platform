"""Community discussion post participants.

Revision ID: 0081_community_post_participants
Revises: 0080_community_follows

Adds ``community_post_participants`` so members can join/leave a
discussion topic post as a lightweight topic room.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0081_community_post_participants"
down_revision: str | None = "0080_community_follows"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "community_post_participants",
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
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "community_post_participants_post_idx",
        "community_post_participants",
        ["post_id", "created_at", "user_id"],
    )
    op.create_index(
        "community_post_participants_user_idx",
        "community_post_participants",
        ["user_id", "created_at", "post_id"],
    )


def downgrade() -> None:
    op.drop_index("community_post_participants_user_idx", table_name="community_post_participants")
    op.drop_index("community_post_participants_post_idx", table_name="community_post_participants")
    op.drop_table("community_post_participants")
