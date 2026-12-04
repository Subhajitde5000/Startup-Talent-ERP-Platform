"""Support tickets (Step 15h): requester and staff views, strict inputs.

Server-owned fields (``ticket_number``, ``requester_*``, ``channel``,
``status`` for the requester, ``priority`` for the requester,
``assigned_to``, ``sla_target_at``, ``first_response_at``, ``resolved_at``,
``is_internal`` for the requester, ``author_id`` / ``from_staff``) never
appear in a requester input; every input forbids extra keys.

The requester's views never contain internal notes or staff names: a staff
reply shows as ``from_staff: true`` with no author.
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.support import TicketPriority, TicketSlaState, TicketStatus
from app.models.user import UserRole
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

SUBJECT_MAX = 200
MESSAGE_MAX = 5000
PREVIEW_MAX = 200

# Statuses staff can set (``new`` is the server's "no staff reply yet").
StaffTicketStatus = Literal[
    TicketStatus.open,
    TicketStatus.pending,
    TicketStatus.on_hold,
    TicketStatus.escalated,
    TicketStatus.resolved,
    TicketStatus.closed,
]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _message(value: str) -> str:
    cleaned = clean_text(value, MESSAGE_MAX)
    if cleaned is None:
        raise ValueError("must not be blank")
    return cleaned


# --------------------------------------------------------------- requester inputs


class TicketCreate(_Strict):
    """Raise a ticket. ``organization_id`` (optional) must be an
    organization you are an active member of; ``category_id`` an active
    category. Priority starts at ``normal``; staff triage it."""

    subject: str = Field(min_length=3, max_length=SUBJECT_MAX)
    body: str = Field(min_length=1, max_length=MESSAGE_MAX)
    category_id: UUID | None = None
    organization_id: UUID | None = None

    @field_validator("subject")
    @classmethod
    def _subject(cls, value: str) -> str:
        cleaned = clean_text(value, SUBJECT_MAX)
        if cleaned is None or len(cleaned) < 3:
            raise ValueError("must be at least 3 characters")
        return cleaned

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _message(value)


class TicketReply(_Strict):
    body: str = Field(min_length=1, max_length=MESSAGE_MAX)

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _message(value)


# --------------------------------------------------------------- staff inputs


class StaffTicketMessage(_Strict):
    """A reply to the requester, or an internal note (``internal: true``)
    that only staff ever see. Audited without a reason: the message is the
    record (the audit row keeps its id and length, not its text)."""

    body: str = Field(min_length=1, max_length=MESSAGE_MAX)
    internal: bool = False

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _message(value)


class TicketUpdate(AdminReasonRequest):
    """Change one or more fields. ``assignee_id: null`` releases the ticket;
    support staff may only take or release it themselves. ``closed`` is
    final. ``category_id: null`` clears the category."""

    status: StaffTicketStatus | None = None
    priority: TicketPriority | None = None
    category_id: UUID | None = None
    assignee_id: UUID | None = None

    @model_validator(mode="after")
    def _something(self) -> "TicketUpdate":
        if not self.model_fields_set - {"reason"}:
            raise ValueError("Give at least one field to change.")
        for name in ("status", "priority"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


# --------------------------------------------------------------- shared views


class TicketCategoryRef(BaseModel):
    id: UUID
    key: str
    label: str


class TicketCategoryList(BaseModel):
    items: list[TicketCategoryRef]


# --------------------------------------------------------------- requester views


class MyTicketMessage(BaseModel):
    """``from_staff`` replies carry no author (staff identities stay private)."""

    id: UUID
    from_staff: bool
    body: str
    created_at: datetime


class MyTicketListItem(BaseModel):
    id: UUID
    ticket_number: str
    subject: str
    category: TicketCategoryRef | None
    status: TicketStatus
    created_at: datetime
    updated_at: datetime


class MyTicketPage(BaseModel):
    items: list[MyTicketListItem]
    total: int
    limit: int
    offset: int


class MyTicketDetail(MyTicketListItem):
    organization_id: UUID | None
    messages: list[MyTicketMessage]


# --------------------------------------------------------------- staff views


class TicketRequester(BaseModel):
    """``id`` / names are null when the account is gone."""

    id: UUID | None
    display_name: str | None
    email: str | None
    role: UserRole | None
    verified: bool
    organization_id: UUID | None
    organization_name: str | None


class TicketSla(BaseModel):
    state: TicketSlaState | None
    target_at: datetime | None


class AdminTicketListItem(BaseModel):
    id: UUID
    ticket_number: str
    channel: str
    subject: str
    requester: TicketRequester
    category: TicketCategoryRef | None
    priority: TicketPriority
    status: TicketStatus
    sla: TicketSla
    assigned_to: ModerationPersonRef | None
    first_message: str | None = Field(description=f"First requester message, <= {PREVIEW_MAX}.")
    first_response_at: datetime | None
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AdminTicketCounts(BaseModel):
    """Queue-wide totals (not affected by the list filters). ``open`` is
    every unresolved ticket; ``avg_first_response_hours_30d`` covers tickets
    created in the last 30 days that got a first reply (null when none)."""

    open: int
    new: int
    pending: int
    on_hold: int
    escalated: int
    unassigned: int
    mine: int
    sla_breached: int
    resolved_last_7_days: int
    avg_first_response_hours_30d: float | None


class AdminTicketPage(BaseModel):
    items: list[AdminTicketListItem]
    total: int
    limit: int
    offset: int
    counts: AdminTicketCounts


class AdminTicketMessage(BaseModel):
    id: UUID
    from_staff: bool
    internal: bool
    author: ModerationPersonRef | None
    body: str
    created_at: datetime


class AdminTicketDetail(AdminTicketListItem):
    messages: list[AdminTicketMessage]
    history: list[AdminCaseHistoryItem]
