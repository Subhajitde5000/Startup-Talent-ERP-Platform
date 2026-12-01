"""Event models (Step 10f; schema.sql section 12 "EVENTS").

Platform admins run events (the frontend has no event composer for
mentors or investors; ``/admin/events`` is the management page). People
register, are waitlisted when the event is full, and are promoted
automatically when a seat frees up (D16).

Deviations from schema.sql, approved in the Step 10 plan (D16) or noted in
the 10f report:

1. ``access`` is ``open`` / ``invite`` / ``members``. ``paid`` is rejected
   (no payments in this step). The frontend's "Priority access" is
   ``members``: registration is limited to ``allowed_roles`` (a JSON list,
   the repo convention for list columns; required for ``members``, empty
   otherwise). ``invite`` events take registrations only from invited users.
2. Registration statuses gain ``invited`` (D16): an admin invitation is a
   registration row that the user accepts (becomes ``registered`` or
   ``waitlisted``) or declines (``cancelled``).
3. ``status`` stores only ``scheduled`` / ``cancelled``. "Live" and
   "completed" follow from the clock (``starts_at`` / ``ends_at``), so no
   job has to flip them; reads expose a derived ``phase``.
4. ``ends_at`` is NOT NULL (lists split upcoming / past on it and calendar
   links need an end), as for AMAs (10e).
5. ``host_name`` is the display line ("Forma + Fintech Founders Network");
   ``host_org_id`` / ``host_user_id`` stay optional links.
6. ``registration_closes_at`` (the "Registration deadline" in the UI); when
   null, registration closes at ``starts_at``.
7. ``attendee_count`` = rows in ``registered`` / ``attended`` (seats taken),
   recomputed under the event row lock in the same transaction as every
   change; never client-writable.
8. No ``deleted_at``: an admin cancels instead (the row stays readable for
   the people who registered). ``meeting_url`` is shown only to registered
   attendees and admins.
9. Registrations gain ``updated_at``; the waitlist is ordered by
   ``(registered_at, id)``, which is reset when someone registers again.
"""

import enum
import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

EVENT_NAME_MAX = 200
EVENT_DESCRIPTION_MAX = 5000
EVENT_FOCUS_MAX = 200
EVENT_HOST_MAX = 200
EVENT_LOCATION_MAX = 300
EVENT_URL_MAX = 2000
EVENT_CAPACITY_MAX = 32767  # SMALLINT in schema.sql; kept as the API bound


class EventFormat(enum.StrEnum):
    virtual = "virtual"
    in_person = "in_person"
    hybrid = "hybrid"


class EventAccess(enum.StrEnum):
    open = "open"
    invite = "invite"
    members = "members"  # the frontend's "Priority access" (D16)


class EventStatus(enum.StrEnum):
    scheduled = "scheduled"
    cancelled = "cancelled"


class RegistrationStatus(enum.StrEnum):
    invited = "invited"
    registered = "registered"
    waitlisted = "waitlisted"
    cancelled = "cancelled"
    attended = "attended"
    no_show = "no_show"


# Statuses that hold a seat.
SEATED = (RegistrationStatus.registered.value, RegistrationStatus.attended.value)


class Event(Base):
    __tablename__ = "events"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    host_org_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True
    )
    host_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    host_name: Mapped[str] = mapped_column(String(EVENT_HOST_MAX), nullable=False)
    name: Mapped[str] = mapped_column(String(EVENT_NAME_MAX), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    format: Mapped[EventFormat] = mapped_column(
        String(16), nullable=False, default=EventFormat.virtual, server_default="virtual"
    )
    focus: Mapped[str | None] = mapped_column(String(EVENT_FOCUS_MAX), nullable=True)
    access: Mapped[EventAccess] = mapped_column(
        String(16), nullable=False, default=EventAccess.open, server_default="open"
    )
    allowed_roles: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    location: Mapped[str | None] = mapped_column(String(EVENT_LOCATION_MAX), nullable=True)
    meeting_url: Mapped[str | None] = mapped_column(String(EVENT_URL_MAX), nullable=True)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    registration_closes_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    capacity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    attendee_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    status: Mapped[EventStatus] = mapped_column(
        String(16), nullable=False, default=EventStatus.scheduled, server_default="scheduled"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint("format IN ('virtual','in_person','hybrid')", name="event_format_valid"),
        CheckConstraint("access IN ('open','invite','members')", name="event_access_valid"),
        CheckConstraint("status IN ('scheduled','cancelled')", name="event_status_valid"),
        CheckConstraint("ends_at > starts_at", name="events_time_order"),
        CheckConstraint(
            "registration_closes_at IS NULL OR registration_closes_at <= starts_at",
            name="events_registration_closes_check",
        ),
        CheckConstraint(
            f"capacity IS NULL OR capacity BETWEEN 1 AND {EVENT_CAPACITY_MAX}",
            name="events_capacity_check",
        ),
        CheckConstraint("attendee_count >= 0", name="events_attendee_count_check"),
        CheckConstraint(
            "capacity IS NULL OR attendee_count <= capacity", name="events_not_overbooked"
        ),
        CheckConstraint(
            f"length(trim(name)) BETWEEN 1 AND {EVENT_NAME_MAX}", name="events_name_check"
        ),
        CheckConstraint(
            f"description IS NULL OR length(description) <= {EVENT_DESCRIPTION_MAX}",
            name="events_description_check",
        ),
        # Upcoming list: keyset on (starts_at, id) for live, scheduled events.
        Index(
            "events_upcoming_idx",
            "starts_at",
            "id",
            postgresql_where=text("status = 'scheduled'"),
            sqlite_where=text("status = 'scheduled'"),
        ),
        Index("events_ends_idx", "ends_at"),
        Index("events_host_org_idx", "host_org_id"),
    )


class EventRegistration(Base):
    __tablename__ = "event_registrations"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    event_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[RegistrationStatus] = mapped_column(
        String(16), nullable=False, default=RegistrationStatus.registered
    )
    # Python default too: the waitlist is ordered by (registered_at, id).
    registered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
    )
    attended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "status IN ('invited','registered','waitlisted','cancelled','attended','no_show')",
            name="event_registration_status_valid",
        ),
        CheckConstraint(
            "attended_at IS NULL OR status = 'attended'",
            name="event_registration_attended_check",
        ),
        Index("event_registrations_unique", "event_id", "user_id", unique=True),
        Index("event_registrations_user_idx", "user_id", "registered_at"),
        # Waitlist promotion: the oldest waitlisted row of an event.
        Index("event_registrations_event_status_idx", "event_id", "status", "registered_at", "id"),
    )
