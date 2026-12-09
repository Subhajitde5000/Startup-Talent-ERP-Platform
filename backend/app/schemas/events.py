"""Event schemas (Step 10j/10k): strict inputs, access-aware reads.

Server-owned fields (``status``, ``attendee_count``, ``host_user_id``,
``registered_at``, ``attended_at``, timestamps) never appear in an input
schema; every input forbids extra keys, so sending one is a 422.

``meeting_url`` appears in a read ONLY for the host and actively
registered users (plan rule); every other caller gets ``None`` even when
the column is set.
"""

import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.events import EventAccess, EventFormat
from app.schemas.common import clean_text
from app.schemas.community import AuthorRead

NAME_MIN = 3
NAME_MAX = 200
DESCRIPTION_MAX = 5000
FOCUS_MAX = 120
LOCATION_MAX = 200
MEETING_URL_MAX = 500
CAPACITY_MAX = 32_767  # smallint

_HTTP_RE = re.compile(r"^https?://", re.IGNORECASE)


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _check_name(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) < NAME_MIN:
        raise ValueError(f"must be at least {NAME_MIN} characters")
    return cleaned


def _check_meeting_url(value: str | None) -> str | None:
    cleaned = clean_text(value, MEETING_URL_MAX)
    if cleaned is not None and not _HTTP_RE.match(cleaned):
        raise ValueError("must be an http(s) URL")
    return cleaned


class EventCreate(_Strict):
    """Verified mentors/investors only; the event is created as a draft.

    ``host_org_id`` is optional and must be an organization the caller is
    an active owner/admin member of; ``access='members'`` requires it.
    """

    name: str = Field(min_length=NAME_MIN, max_length=NAME_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    format: EventFormat = EventFormat.virtual
    focus: str | None = Field(default=None, max_length=FOCUS_MAX)
    access: EventAccess = EventAccess.open
    location: str | None = Field(default=None, max_length=LOCATION_MAX)
    meeting_url: str | None = Field(default=None, max_length=MEETING_URL_MAX)
    starts_at: datetime
    ends_at: datetime | None = None
    capacity: int | None = Field(default=None, ge=1, le=CAPACITY_MAX)
    host_org_id: uuid.UUID | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return _check_name(v)

    @field_validator("description")
    @classmethod
    def _description(cls, v: str | None) -> str | None:
        return clean_text(v, DESCRIPTION_MAX)

    @field_validator("focus")
    @classmethod
    def _focus(cls, v: str | None) -> str | None:
        return clean_text(v, FOCUS_MAX)

    @field_validator("location")
    @classmethod
    def _location(cls, v: str | None) -> str | None:
        return clean_text(v, LOCATION_MAX)

    @field_validator("meeting_url")
    @classmethod
    def _meeting_url(cls, v: str | None) -> str | None:
        return _check_meeting_url(v)

    @model_validator(mode="after")
    def _rules(self) -> "EventCreate":
        if self.ends_at is not None and self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        if self.access == EventAccess.members and self.host_org_id is None:
            raise ValueError("a members-only event needs host_org_id")
        return self


class EventUpdate(_Strict):
    """Host only, while the event is a draft or scheduled. ``access`` and
    ``host_org_id`` are changeable only while it is a draft (the service
    enforces that); capacity can never drop below the seats already
    taken."""

    name: str | None = Field(default=None, min_length=NAME_MIN, max_length=NAME_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    format: EventFormat | None = None
    focus: str | None = Field(default=None, max_length=FOCUS_MAX)
    access: EventAccess | None = None
    location: str | None = Field(default=None, max_length=LOCATION_MAX)
    meeting_url: str | None = Field(default=None, max_length=MEETING_URL_MAX)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    capacity: int | None = Field(default=None, ge=1, le=CAPACITY_MAX)
    host_org_id: uuid.UUID | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: str | None) -> str | None:
        return None if v is None else _check_name(v)

    @field_validator("description")
    @classmethod
    def _description(cls, v: str | None) -> str | None:
        return clean_text(v, DESCRIPTION_MAX)

    @field_validator("focus")
    @classmethod
    def _focus(cls, v: str | None) -> str | None:
        return clean_text(v, FOCUS_MAX)

    @field_validator("location")
    @classmethod
    def _location(cls, v: str | None) -> str | None:
        return clean_text(v, LOCATION_MAX)

    @field_validator("meeting_url")
    @classmethod
    def _meeting_url(cls, v: str | None) -> str | None:
        return _check_meeting_url(v)


class AttendanceSet(_Strict):
    """Host marks who showed up, after the event has started."""

    status: Literal["attended", "no_show"]


class EventHostOrgRead(BaseModel):
    id: uuid.UUID
    name: str
    slug: str


class EventRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    format: EventFormat
    focus: str | None
    access: EventAccess
    location: str | None
    # None unless the caller is the host or actively registered.
    meeting_url: str | None
    starts_at: datetime
    ends_at: datetime | None
    capacity: int | None
    attendee_count: int
    status: str
    host: AuthorRead | None
    host_org: EventHostOrgRead | None
    is_host: bool
    # The caller's registration status, if any (registered/waitlisted/
    # attended/cancelled/no_show).
    my_registration: str | None
    # Paid events are not bookable until Step 14; invite-only events have
    # no invite mechanism yet. The frontend disables the button on False.
    bookable: bool
    created_at: datetime


class EventPage(BaseModel):
    items: list[EventRead]
    next_cursor: str | None
    has_more: bool


class RegistrationRead(BaseModel):
    """One attendee row, for the host's registration list."""

    id: uuid.UUID
    status: str
    registered_at: datetime
    attended_at: datetime | None
    user: AuthorRead | None


class RegistrationPage(BaseModel):
    items: list[RegistrationRead]
    next_cursor: str | None
    has_more: bool


class MyRegistrationRead(BaseModel):
    """One of the caller's registrations, with its event summary."""

    id: uuid.UUID
    status: str
    registered_at: datetime
    attended_at: datetime | None
    event: EventRead


class MyRegistrationPage(BaseModel):
    items: list[MyRegistrationRead]
    next_cursor: str | None
    has_more: bool
