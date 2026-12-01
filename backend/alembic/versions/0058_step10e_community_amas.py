"""Step 10e: community AMAs and RSVPs.

Revision ID: 0058_step10e_community_amas
Revises: 0057_step10d_community_reports

Two new tables, ``community_amas`` and ``community_rsvps`` (D15).
Deviations from schema.sql are documented on the model
(``app/models/community.py``, points 19-21): ``host_title`` and
``cancelled_at`` columns, ``ends_at`` NOT NULL, CHECKs on the window, title,
topic and counter, an ``(starts_at, id)`` keyset index plus an ``ends_at``
index, and an index on ``community_rsvps.user_id``.
No rows are inserted. ``downgrade`` drops both tables.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0058_step10e_community_amas"
down_revision: str | None = "0057_step10d_community_reports"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
AMA_TITLE_MAX = 200
AMA_TOPIC_MAX = 1000
HOST_TITLE_MAX = 120


def upgrade() -> None:
    op.create_table(
        "community_amas",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("title", sa.String(AMA_TITLE_MAX), nullable=False),
        sa.Column("host_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("host_title", sa.String(HOST_TITLE_MAX)),
        sa.Column("topic", sa.Text()),
        sa.Column("starts_at", _DT, nullable=False),
        sa.Column("ends_at", _DT, nullable=False),
        sa.Column("attendee_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cancelled_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("ends_at > starts_at", name="community_amas_window_check"),
        sa.CheckConstraint("attendee_count >= 0", name="community_amas_attendee_count_check"),
        sa.CheckConstraint(
            f"length(trim(title)) BETWEEN 1 AND {AMA_TITLE_MAX}",
            name="community_amas_title_check",
        ),
        sa.CheckConstraint(
            f"topic IS NULL OR length(topic) <= {AMA_TOPIC_MAX}",
            name="community_amas_topic_check",
        ),
    )
    op.create_index("community_amas_upcoming_idx", "community_amas", ["starts_at", "id"])
    op.create_index("community_amas_ends_idx", "community_amas", ["ends_at"])

    op.create_table(
        "community_rsvps",
        sa.Column(
            "ama_id",
            sa.Uuid(),
            sa.ForeignKey("community_amas.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
    )
    op.create_index("community_rsvps_user_idx", "community_rsvps", ["user_id"])


def downgrade() -> None:
    op.drop_index("community_rsvps_user_idx", table_name="community_rsvps")
    op.drop_table("community_rsvps")
    op.drop_index("community_amas_ends_idx", table_name="community_amas")
    op.drop_index("community_amas_upcoming_idx", table_name="community_amas")
    op.drop_table("community_amas")
