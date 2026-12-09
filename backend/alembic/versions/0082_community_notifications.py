"""Community in-app notifications.

Revision ID: 0082_community_notifications
Revises: 0081_community_post_participants

Adds ``community_notifications`` for post replies, nested comment
replies, accepted answers, and joined discussion room messages.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0082_community_notifications"
down_revision: str | None = "0081_community_post_participants"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_KINDS = "'post_reply','comment_reply','accepted_answer','discussion_message'"


def upgrade() -> None:
    op.create_table(
        "community_notifications",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "actor_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "comment_id",
            sa.Uuid(),
            sa.ForeignKey("community_comments.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("body", sa.String(300), nullable=False),
        sa.Column("read_at", _DT, nullable=True),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"kind IN ({_KINDS})", name="community_notification_kind_valid"),
    )
    op.create_index(
        "community_notifications_user_idx",
        "community_notifications",
        ["user_id", "created_at", "id"],
    )
    op.create_index(
        "community_notifications_unread_idx",
        "community_notifications",
        ["user_id"],
        postgresql_where=sa.text("read_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("community_notifications_unread_idx", table_name="community_notifications")
    op.drop_index("community_notifications_user_idx", table_name="community_notifications")
    op.drop_table("community_notifications")
