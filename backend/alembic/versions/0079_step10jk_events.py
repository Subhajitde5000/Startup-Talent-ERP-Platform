"""Step 10j/10k: events and registrations.

Revision ID: 0079_step10jk_events
Revises: 0078_step10i_amas

schema.sql section 12 ``events`` and ``event_registrations``, with the
approved 10j/10k plan deviations:

- ``events.status`` gains an additive ``draft`` value (create -> publish
  flow).
- The ``sync_event_attendees()`` trigger is not ported: ``attendee_count``
  moves in the same service transaction, under a row lock on the event
  (repo convention), and counts ``registered`` AND ``attended`` rows.
- ``event_registrations.updated_at`` added (status transitions).
- ``events_host_user_idx`` and the partial waitlist index added for the
  host list and the promotion order; the upcoming index gains the ``id``
  tiebreaker the keyset cursor needs.
- No price columns: paid events are not bookable until Step 14.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0079_step10jk_events"
down_revision: str | None = "0078_step10i_amas"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "host_org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "host_user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("format", sa.String(16), nullable=False, server_default="virtual"),
        sa.Column("focus", sa.String(120), nullable=True),
        sa.Column("access", sa.String(16), nullable=False, server_default="open"),
        sa.Column("location", sa.String(200), nullable=True),
        sa.Column("meeting_url", sa.String(500), nullable=True),
        sa.Column("starts_at", _DT, nullable=False),
        sa.Column("ends_at", _DT, nullable=True),
        sa.Column("capacity", sa.SmallInteger(), nullable=True),
        sa.Column("attendee_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False, server_default="draft"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT, nullable=True),
        sa.CheckConstraint("format IN ('virtual','in_person','hybrid')", name="event_format_valid"),
        sa.CheckConstraint(
            "access IN ('open','invite','paid','members')", name="event_access_valid"
        ),
        sa.CheckConstraint(
            "status IN ('draft','scheduled','live','completed','cancelled')",
            name="event_status_valid",
        ),
        sa.CheckConstraint("length(name) BETWEEN 3 AND 200", name="event_name_length"),
        sa.CheckConstraint("capacity IS NULL OR capacity > 0", name="event_capacity_positive"),
        sa.CheckConstraint("attendee_count >= 0", name="event_attendee_count"),
        sa.CheckConstraint("ends_at IS NULL OR ends_at > starts_at", name="events_time_order"),
    )
    op.create_index(
        "events_upcoming_idx",
        "events",
        ["starts_at", "id"],
        postgresql_where=sa.text("status = 'scheduled' AND deleted_at IS NULL"),
        sqlite_where=sa.text("status = 'scheduled' AND deleted_at IS NULL"),
    )
    op.create_index("events_host_org_idx", "events", ["host_org_id"])
    op.create_index("events_host_user_idx", "events", ["host_user_id", "starts_at", "id"])

    op.create_table(
        "event_registrations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "event_id",
            sa.Uuid(),
            sa.ForeignKey("events.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("status", sa.String(16), nullable=False, server_default="registered"),
        sa.Column("registered_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("attended_at", _DT, nullable=True),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "status IN ('registered','waitlisted','attended','cancelled','no_show')",
            name="event_registration_status_valid",
        ),
    )
    op.create_index(
        "event_registrations_unique",
        "event_registrations",
        ["event_id", "user_id"],
        unique=True,
    )
    op.create_index(
        "event_registrations_user_idx",
        "event_registrations",
        ["user_id", sa.text("registered_at DESC")],
    )
    op.create_index(
        "event_registrations_waitlist_idx",
        "event_registrations",
        ["event_id", "registered_at", "id"],
        postgresql_where=sa.text("status = 'waitlisted'"),
        sqlite_where=sa.text("status = 'waitlisted'"),
    )


def downgrade() -> None:
    op.drop_index("event_registrations_waitlist_idx", table_name="event_registrations")
    op.drop_index("event_registrations_user_idx", table_name="event_registrations")
    op.drop_index("event_registrations_unique", table_name="event_registrations")
    op.drop_table("event_registrations")
    op.drop_index("events_host_user_idx", table_name="events")
    op.drop_index("events_host_org_idx", table_name="events")
    op.drop_index("events_upcoming_idx", table_name="events")
    op.drop_table("events")
