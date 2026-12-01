"""Step 10f schemas: events and registrations.

Server-owned fields (``attendee_count``, ``status``, registration states
other than the caller's own action) are never accepted from clients;
``extra="forbid"`` turns attempts into 422s.
"""

import enum
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator

from app.models.event import (
    EVENT_CAPACITY_MAX,
    EVENT_DESCRIPTION_MAX,
    EVENT_FOCUS_MAX,
    EVENT_HOST_MAX,
    EVENT_LOCATION_MAX,
    EVENT_NAME_MAX,
    EVENT_URL_MAX,
    EventAccess,
    EventFormat,
    RegistrationStatus,
)
from app.models.user import UserRole
from app.schemas.common import clean_text
from app.schemas.community import CommunityAuthor


def _required(v: str | None, max_len: int) -> str | None:
    if v is None:
        return None
    cleaned = clean_text(v, max_len)
    if cleaned is None:
        raise ValueError("must not be blank")
    return cleaned


class _EventFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, max_length=EVENT_NAME_MAX)
    description: str | None = Field(default=None, max_length=EVENT_DESCRIPTION_MAX)
    host_name: str | None = Field(default=None, max_length=EVENT_HOST_MAX)
    host_org_id: uuid.UUID | None = None
    host_user_id: uuid.UUID | None = None
    format: EventFormat | None = None
    focus: str | None = Field(default=None, max_length=EVENT_FOCUS_MAX)
    access: EventAccess | None = None
    allowed_roles: list[UserRole] | None = Field(
        default=None, description="Required for ``members`` events; empty otherwise."
    )
    location: str | None = Field(default=None, max_length=EVENT_LOCATION_MAX)
    meeting_url: HttpUrl | None = Field(
        default=None, description="Shown only to registered attendees and admins."
    )
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    registration_closes_at: datetime | None = None
    capacity: int | None = Field(
        default=None, ge=1, le=EVENT_CAPACITY_MAX, description="Null = unlimited."
    )

    @field_validator("name", "host_name")
    @classmethod
    def _names(cls, v: str | None) -> str | None:
        return _required(v, EVENT_NAME_MAX)

    @field_validator("description")
    @classmethod
    def _description(cls, v: str | None) -> str | None:
        return clean_text(v, EVENT_DESCRIPTION_MAX)

    @field_validator("focus")
    @classmethod
    def _focus(cls, v: str | None) -> str | None:
        return clean_text(v, EVENT_FOCUS_MAX)

    @field_validator("location")
    @classmethod
    def _location(cls, v: str | None) -> str | None:
        return clean_text(v, EVENT_LOCATION_MAX)

    @field_validator("meeting_url")
    @classmethod
    def _url(cls, v: HttpUrl | None) -> HttpUrl | None:
        if v is not None and len(str(v)) > EVENT_URL_MAX:
            raise ValueError(f"must be at most {EVENT_URL_MAX} characters")
        if v is not None and v.scheme != "https":
            raise ValueError("must be an https link")
        return v

    @field_validator("allowed_roles")
    @classmethod
    def _roles(cls, v: list[UserRole] | None) -> list[UserRole] | None:
        if v is not None and len(set(v)) != len(v):
            raise ValueError("must not contain duplicates")
        return v

    @field_validator("starts_at", "ends_at", "registration_closes_at")
    @classmethod
    def _aware(cls, v: datetime | None) -> datetime | None:
        if v is not None and v.tzinfo is None:
            raise ValueError("must include a timezone offset")
        return v


class EventCreate(_EventFields):
    """Platform admin only. ``format`` defaults to virtual, ``access`` to open."""

    name: str = Field(max_length=EVENT_NAME_MAX)
    host_name: str = Field(max_length=EVENT_HOST_MAX)
    starts_at: datetime
    ends_at: datetime


class EventUpdate(_EventFields):
    """Partial update; optional fields accept null to clear (``capacity``
    null = unlimited, which also promotes the whole waitlist)."""


class EventPhase(enum.StrEnum):
    upcoming = "upcoming"
    live = "live"
    ended = "ended"
    cancelled = "cancelled"


class EventViewerRegistration(BaseModel):
    status: RegistrationStatus
    waitlist_position: int | None = Field(description="1-based; only while waitlisted.")
    registered_at: datetime


class EventRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    host_name: str
    host_org_id: uuid.UUID | None
    host: CommunityAuthor | None = Field(description="The linked host user, if any.")
    format: EventFormat
    focus: str | None
    access: EventAccess
    allowed_roles: list[UserRole]
    location: str | None
    meeting_url: str | None = Field(
        description="Only for registered attendees and admins; null for everyone else."
    )
    starts_at: datetime
    ends_at: datetime
    registration_closes_at: datetime | None
    capacity: int | None
    attendee_count: int
    seats_left: int | None = Field(description="Null when the event has no capacity limit.")
    waitlist_count: int
    phase: EventPhase
    registration_open: bool = Field(description="Before the deadline, not cancelled.")
    viewer_registration: EventViewerRegistration | None
    can_register: bool = Field(
        description="The caller may register (or accept an invitation) right now."
    )
    created_at: datetime
    updated_at: datetime


class EventWhen(enum.StrEnum):
    upcoming = "upcoming"  # not ended and not cancelled, soonest first
    past = "past"  # ended and not cancelled, most recent first
    mine = "mine"  # caller registered or waitlisted, not ended (cancelled included)
    invitations = "invitations"  # caller invited, not ended, not cancelled


class EventPage(BaseModel):
    items: list[EventRead]
    next_cursor: str | None


class EventRegistrationRead(BaseModel):
    """Admin view of one registration."""

    id: uuid.UUID
    user: CommunityAuthor | None = Field(description="Null once the account is gone.")
    status: RegistrationStatus
    waitlist_position: int | None
    registered_at: datetime
    attended_at: datetime | None


class EventRegistrationPage(BaseModel):
    items: list[EventRegistrationRead]
    total: int
    limit: int
    offset: int


class AttendanceStatus(enum.StrEnum):
    attended = "attended"
    no_show = "no_show"


class EventAttendanceUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: AttendanceStatus
