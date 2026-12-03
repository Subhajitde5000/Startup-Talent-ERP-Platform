"""Step 15q: admin dashboard, analytics and notifications.

Revision ID: 0070_step15q_notifications_read
Revises: 0069_step15p_content_templates

15q is read-only apart from one thing: the "Mark all read" time of each
admin's /admin/notifications feed, kept on ``admin_preferences`` (15l).
Admin notifications are worked out on read from the queues, so there is no
notifications table (that is Step 12's user-facing ``notifications``), no
reporting view and no change to ``activity_events`` (Step 3d). No rows are
inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0070_step15q_notifications_read"
down_revision: str | None = "0069_step15p_content_templates"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "admin_preferences",
        sa.Column("notifications_read_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("admin_preferences", "notifications_read_at")
