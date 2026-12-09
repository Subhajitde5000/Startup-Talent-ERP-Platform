"""Events and registrations (Step 10j/10k; schema.sql section 12 "EVENTS").

Hosts (verified mentors and investors) create events as drafts, publish,
edit and cancel them. Members register; capacity is enforced under a row
lock on the event (never trusted from a client), extra registrants are
waitlisted and promoted automatically when a seat frees up.

Deviations from schema.sql (approved in the 10j/10k plan):

- ``status`` gains an additive ``draft`` value: the plan requires a
  create -> publish flow and schema.sql only had scheduled/live/
  completed/cancelled.
- The ``sync_event_attendees()`` trigger is NOT ported: counters move in
  the same service transaction as the registration row (the repo-wide
  convention since 10a), with a concurrency test instead.
- ``attendee_count`` counts ``registered`` AND ``attended`` rows (the
  schema trigger counted only ``registered``, so marking attendance
  during a live event would have freed seats that are physically taken).
- ``event_registrations`` gains ``updated_at`` (status transitions:
  waitlist promotion, cancel, attended, no-show).
- Added ``events_host_user_idx`` for the host's "my events" list.
- No price columns yet: ``access='paid'`` events are not bookable until
  Step 14 brings billing (and the money columns, NUMERIC + currency).
"""

import enum
import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class EventFormat(enum.StrEnum):
    virtual = "virtual"
    in_person = "in_person"
    hybrid = "hybrid"


class EventAccess(enum.StrEnum):
    open = "open"
    invite = "invite"
    paid = "paid"
    members = "members"


class EventStatus(enum.StrEnum):
    """schema.sql ``event_status_valid`` + additive ``draft``."""

    draft = "draft"
    scheduled = "scheduled"
    live = "live"
    completed = "completed"
    cancelled = "cancelled"


class RegistrationStatus(enum.StrEnum):
    registered = "registered"
    waitlisted = "waitlisted"
    attended = "attended"
    cancelled = "cancelled"
    no_show = "no_show"


# Rows that hold a seat (the attendee counter and the capacity check).
SEAT_STATUSES: tuple[RegistrationStatus, ...] = (
    RegistrationStatus.registered,
    RegistrationStatus.attended,
)


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


class Event(Base):
    __tablename__ = "events"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # Optional organization the event is hosted under; the creator must be
    # an active owner/admin member of it (checked in the service).
    host_org_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="SET NULL")
    )
    # Always written at creation; nullable only for deleted users.
    host_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    format: Mapped[str] = mapped_column(String(16), nullable=False, default=EventFormat.virtual)
    focus: Mapped[str | None] = mapped_column(String(120))
    access: Mapped[str] = mapped_column(String(16), nullable=False, default=EventAccess.open)
    location: Mapped[str | None] = mapped_column(String(200))
    # Shown only to the host and actively registered users (plan).
    meeting_url: Mapped[str | None] = mapped_column(String(500))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    capacity: Mapped[int | None] = mapped_column(SmallInteger)
    attendee_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=EventStatus.draft)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
        onupdate=_utcnow,
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"format IN ({_in(EventFormat)})", name="event_format_valid"),
        CheckConstraint(f"access IN ({_in(EventAccess)})", name="event_access_valid"),
        CheckConstraint(f"status IN ({_in(EventStatus)})", name="event_status_valid"),
        CheckConstraint("length(name) BETWEEN 3 AND 200", name="event_name_length"),
        CheckConstraint("capacity IS NULL OR capacity > 0", name="event_capacity_positive"),
        CheckConstraint("attendee_count >= 0", name="event_attendee_count"),
        CheckConstraint("ends_at IS NULL OR ends_at > starts_at", name="events_time_order"),
        # schema.sql events_upcoming_idx, with the id tiebreaker the keyset
        # cursor needs.
        Index(
            "events_upcoming_idx",
            "starts_at",
            "id",
            sqlite_where=text("status = 'scheduled' AND deleted_at IS NULL"),
            postgresql_where=text("status = 'scheduled' AND deleted_at IS NULL"),
        ),
        Index("events_host_org_idx", "host_org_id"),
        Index("events_host_user_idx", "host_user_id", "starts_at", "id"),
    )


class EventRegistration(Base):
    __tablename__ = "event_registrations"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    event_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("events.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=RegistrationStatus.registered
    )
    # When the member registered (or re-registered after a cancel); the
    # waitlist is promoted in this order.
    registered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    attended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
        onupdate=_utcnow,
    )

    __table_args__ = (
        CheckConstraint(
            f"status IN ({_in(RegistrationStatus)})", name="event_registration_status_valid"
        ),
        Index("event_registrations_unique", "event_id", "user_id", unique=True),
        Index("event_registrations_user_idx", "user_id", text("registered_at DESC")),
        # Waitlist promotion order: earliest registered first.
        Index(
            "event_registrations_waitlist_idx",
            "event_id",
            "registered_at",
            "id",
            sqlite_where=text("status = 'waitlisted'"),
            postgresql_where=text("status = 'waitlisted'"),
        ),
    )
