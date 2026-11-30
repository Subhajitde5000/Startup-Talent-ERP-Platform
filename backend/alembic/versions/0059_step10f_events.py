"""Step 10f: events and registrations.

Revision ID: 0059_step10f_events
Revises: 0058_step10e_community_amas

Two new tables, ``events`` and ``event_registrations`` (D16). Deviations
from schema.sql are documented on the model (``app/models/event.py``,
points 1-9): ``access`` without ``paid`` plus ``allowed_roles``, an
``invited`` registration status, ``status`` limited to scheduled /
cancelled (live / completed follow from the clock), ``ends_at`` NOT NULL,
``host_name``, ``registration_closes_at``, no ``deleted_at``, an
overbooking CHECK, ``updated_at`` on registrations and a waitlist index.
No rows are inserted. ``downgrade`` drops both tables.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0059_step10f_events"
down_revision: str | None = "0058_step10e_community_amas"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
EVENT_NAME_MAX = 200
EVENT_DESCRIPTION_MAX = 5000
EVENT_FOCUS_MAX = 200
EVENT_HOST_MAX = 200
EVENT_LOCATION_MAX = 300
EVENT_URL_MAX = 2000
EVENT_CAPACITY_MAX = 32767


def upgrade() -> None:
    op.create_table(
        "events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("host_org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="SET NULL")),
        sa.Column("host_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("host_name", sa.String(EVENT_HOST_MAX), nullable=False),
        sa.Column("name", sa.String(EVENT_NAME_MAX), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("format", sa.String(16), nullable=False, server_default="virtual"),
        sa.Column("focus", sa.String(EVENT_FOCUS_MAX)),
        sa.Column("access", sa.String(16), nullable=False, server_default="open"),
        sa.Column("allowed_roles", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        sa.Column("location", sa.String(EVENT_LOCATION_MAX)),
        sa.Column("meeting_url", sa.String(EVENT_URL_MAX)),
        sa.Column("starts_at", _DT, nullable=False),
        sa.Column("ends_at", _DT, nullable=False),
        sa.Column("registration_closes_at", _DT),
        sa.Column("capacity", sa.Integer()),
        sa.Column("attendee_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False, server_default="scheduled"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("format IN ('virtual','in_person','hybrid')", name="event_format_valid"),
        sa.CheckConstraint("access IN ('open','invite','members')", name="event_access_valid"),
        sa.CheckConstraint("status IN ('scheduled','cancelled')", name="event_status_valid"),
        sa.CheckConstraint("ends_at > starts_at", name="events_time_order"),
        sa.CheckConstraint(
            "registration_closes_at IS NULL OR registration_closes_at <= starts_at",
            name="events_registration_closes_check",
        ),
        sa.CheckConstraint(
            f"capacity IS NULL OR capacity BETWEEN 1 AND {EVENT_CAPACITY_MAX}",
            name="events_capacity_check",
        ),
        sa.CheckConstraint("attendee_count >= 0", name="events_attendee_count_check"),
        sa.CheckConstraint(
            "capacity IS NULL OR attendee_count <= capacity", name="events_not_overbooked"
        ),
        sa.CheckConstraint(
            f"length(trim(name)) BETWEEN 1 AND {EVENT_NAME_MAX}", name="events_name_check"
        ),
        sa.CheckConstraint(
            f"description IS NULL OR length(description) <= {EVENT_DESCRIPTION_MAX}",
            name="events_description_check",
        ),
    )
    op.create_index(
        "events_upcoming_idx",
        "events",
        ["starts_at", "id"],
        postgresql_where=sa.text("status = 'scheduled'"),
    )
    op.create_index("events_ends_idx", "events", ["ends_at"])
    op.create_index("events_host_org_idx", "events", ["host_org_id"])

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
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("registered_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("attended_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "status IN ('invited','registered','waitlisted','cancelled','attended','no_show')",
            name="event_registration_status_valid",
        ),
        sa.CheckConstraint(
            "attended_at IS NULL OR status = 'attended'",
            name="event_registration_attended_check",
        ),
    )
    op.create_index(
        "event_registrations_unique", "event_registrations", ["event_id", "user_id"], unique=True
    )
    op.create_index(
        "event_registrations_user_idx", "event_registrations", ["user_id", "registered_at"]
    )
    op.create_index(
        "event_registrations_event_status_idx",
        "event_registrations",
        ["event_id", "status", "registered_at", "id"],
    )


def downgrade() -> None:
    op.drop_index("event_registrations_event_status_idx", table_name="event_registrations")
    op.drop_index("event_registrations_user_idx", table_name="event_registrations")
    op.drop_index("event_registrations_unique", table_name="event_registrations")
    op.drop_table("event_registrations")
    op.drop_index("events_host_org_idx", table_name="events")
    op.drop_index("events_ends_idx", table_name="events")
    op.drop_index("events_upcoming_idx", table_name="events")
    op.drop_table("events")
