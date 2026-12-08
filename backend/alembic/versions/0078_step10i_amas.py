"""Step 10i: AMAs and RSVPs.

Revision ID: 0078_step10i_amas
Revises: 0077_step10h_audit_web_actors

schema.sql section 11 ``community_amas`` and ``community_rsvps``, with the
approved 10i plan deviations:

- ``community_amas.status`` (scheduled/cancelled/completed): the schema
  had no way to cancel an AMA short of deleting it and its RSVPs.
- The upcoming index gains the ``id`` tiebreaker the keyset cursor needs.
- ``attendee_count`` moves in the same service transaction as the RSVP
  row (repo convention; no trigger).
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0078_step10i_amas"
down_revision: str | None = "0077_step10h_audit_web_actors"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "community_amas",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column(
            "host_user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("topic", sa.String(2000), nullable=True),
        sa.Column("starts_at", _DT, nullable=False),
        sa.Column("ends_at", _DT, nullable=True),
        sa.Column("attendee_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False, server_default="scheduled"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "status IN ('scheduled','cancelled','completed')",
            name="community_ama_status_valid",
        ),
        sa.CheckConstraint("length(title) BETWEEN 3 AND 200", name="community_ama_title_length"),
        sa.CheckConstraint("attendee_count >= 0", name="community_ama_attendee_count"),
        sa.CheckConstraint(
            "ends_at IS NULL OR ends_at > starts_at", name="community_ama_time_order"
        ),
    )
    op.create_index("community_amas_upcoming_idx", "community_amas", ["starts_at", "id"])

    op.create_table(
        "community_rsvps",
        sa.Column(
            "ama_id",
            sa.Uuid(),
            sa.ForeignKey("community_amas.id", ondelete="CASCADE"),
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
    op.create_index("community_rsvps_user_idx", "community_rsvps", ["user_id"])


def downgrade() -> None:
    op.drop_index("community_rsvps_user_idx", table_name="community_rsvps")
    op.drop_table("community_rsvps")
    op.drop_index("community_amas_upcoming_idx", table_name="community_amas")
    op.drop_table("community_amas")
