"""Compliance operations (Step 15k): strict inputs and views.

Server-owned fields (ids, references, ``reported_by``, ``placed_by``,
``released_by``, ``notification_clock_due``, ``closed_at``,
``placed_at``, ``released_at``, ``completed_at``, timestamps and the
computed ``clock_state`` / ``overdue`` / ``renewal_overdue``) never appear
in an input; every input forbids extra keys and needs a reason (3-500
characters).
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, field_validator, model_validator

from app.models.compliance_ops import (
    SUMMARY_MAX,
    CalendarItemType,
    CalendarStatus,
    HoldRequester,
    HoldStatus,
    HoldTargetType,
    IncidentStatus,
    IncidentType,
    TrainingStatus,
)
from app.models.moderation import SeverityLevel
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.compliance import NAME_MAX, _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

SCOPE_MAX = 200
TRAINING_SCOPE_MAX = 120
HOLD_REASON_MAX = 1000
SUBJECTS_MAX = 1_000_000_000

ClockState = Literal["not_required", "running", "due_soon", "overdue", "notified", "closed"]


# ------------------------------------------------------------ incidents


class _IncidentFields(AdminReasonRequest):
    @field_validator("summary", check_fields=False)
    @classmethod
    def _summary(cls, value: str | None) -> str | None:
        return clean_text(value, SUMMARY_MAX)


class IncidentCreate(_IncidentFields):
    """Logged as ``open`` with you as the reporter. With
    ``notification_required`` the regulator clock runs from ``aware_at``."""

    incident_type: IncidentType
    severity: SeverityLevel = SeverityLevel.medium
    aware_at: AwareDatetime
    subject_count: int = Field(default=0, ge=0, le=SUBJECTS_MAX)
    notification_required: bool = False
    summary: str | None = Field(default=None, max_length=SUMMARY_MAX)


class IncidentUpdate(_IncidentFields, _Update):
    """Edit, move through open -> investigating -> contained -> closed
    (contained may go back to investigating; closed is final), or record when
    the regulator was notified. A notifiable incident cannot close before
    ``regulator_notified_at`` is set (409 ``NOTIFICATION_MISSING``)."""

    NOT_NULL = (
        "incident_type",
        "severity",
        "aware_at",
        "subject_count",
        "notification_required",
        "status",
    )

    incident_type: IncidentType | None = None
    severity: SeverityLevel | None = None
    aware_at: AwareDatetime | None = None
    subject_count: int | None = Field(default=None, ge=0, le=SUBJECTS_MAX)
    notification_required: bool | None = None
    regulator_notified_at: AwareDatetime | None = None
    summary: str | None = Field(default=None, max_length=SUMMARY_MAX)
    status: IncidentStatus | None = None


class IncidentRead(BaseModel):
    id: UUID
    reference: str
    incident_type: IncidentType
    severity: SeverityLevel
    aware_at: datetime
    status: IncidentStatus
    subject_count: int
    notification_required: bool
    notification_clock_due: datetime | None = Field(
        description="aware_at + 72 hours when notification is required."
    )
    regulator_notified_at: datetime | None
    clock_state: ClockState = Field(
        description=(
            "not_required, running, due_soon (under 24 hours left), overdue, notified, closed."
        )
    )
    summary: str | None
    reported_by: ModerationPersonRef | None
    closed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class IncidentDetail(IncidentRead):
    history: list[AdminCaseHistoryItem]


class IncidentCounts(BaseModel):
    open: int
    investigating: int
    contained: int
    closed: int
    clock_overdue: int
    clock_due_soon: int


class IncidentPage(BaseModel):
    items: list[IncidentRead]
    total: int
    limit: int
    offset: int
    counts: IncidentCounts


# ------------------------------------------------------------ legal holds


class LegalHoldCreate(AdminReasonRequest):
    """Placed as ``active`` by you. A hold cannot be edited afterwards, only
    released. ``target_id`` must exist for its ``target_type``; it must be
    left out for ``other``."""

    scope: str = Field(max_length=SCOPE_MAX, description="Human label, e.g. 'Account of A. Rao'.")
    target_type: HoldTargetType
    target_id: UUID | None = None
    hold_reason: str = Field(max_length=HOLD_REASON_MAX)
    requested_by: HoldRequester

    @field_validator("scope")
    @classmethod
    def _scope(cls, value: str) -> str:
        return _required(value, SCOPE_MAX)

    @field_validator("hold_reason")
    @classmethod
    def _hold_reason(cls, value: str) -> str:
        cleaned = clean_text(value, HOLD_REASON_MAX)
        if cleaned is None or len(cleaned) < 3:
            raise ValueError("must be at least 3 characters")
        return cleaned

    @model_validator(mode="after")
    def _target(self) -> "LegalHoldCreate":
        if self.target_type == HoldTargetType.other and self.target_id is not None:
            raise ValueError("target_id must be left out when target_type is other.")
        if self.target_type != HoldTargetType.other and self.target_id is None:
            raise ValueError("target_id is required for this target_type.")
        return self


class LegalHoldRead(BaseModel):
    id: UUID
    reference: str
    scope: str
    target_type: HoldTargetType
    target_id: UUID | None
    hold_reason: str
    requested_by: HoldRequester
    status: HoldStatus
    placed_by: ModerationPersonRef | None
    placed_at: datetime
    released_by: ModerationPersonRef | None
    released_at: datetime | None
    created_at: datetime
    updated_at: datetime


class LegalHoldDetail(LegalHoldRead):
    history: list[AdminCaseHistoryItem]


class LegalHoldCounts(BaseModel):
    active: int
    released: int


class LegalHoldPage(BaseModel):
    items: list[LegalHoldRead]
    total: int
    limit: int
    offset: int
    counts: LegalHoldCounts


# ------------------------------------------------------------ trainings


class _TrainingFields(AdminReasonRequest):
    @field_validator("title", check_fields=False)
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("scope", check_fields=False)
    @classmethod
    def _scope(cls, value: str | None) -> str | None:
        return clean_text(value, TRAINING_SCOPE_MAX)


class TrainingCreate(_TrainingFields):
    title: str = Field(max_length=NAME_MAX)
    scope: str | None = Field(default=None, max_length=TRAINING_SCOPE_MAX)
    completion_pct: Decimal | None = Field(
        default=None, ge=0, le=100, max_digits=5, decimal_places=2
    )
    status: TrainingStatus = TrainingStatus.active
    renew_on: date | None = None


class TrainingUpdate(_TrainingFields, _Update):
    NOT_NULL = ("title", "status")

    title: str | None = Field(default=None, max_length=NAME_MAX)
    scope: str | None = Field(default=None, max_length=TRAINING_SCOPE_MAX)
    completion_pct: Decimal | None = Field(
        default=None, ge=0, le=100, max_digits=5, decimal_places=2
    )
    status: TrainingStatus | None = None
    renew_on: date | None = None


class TrainingRead(BaseModel):
    id: UUID
    title: str
    scope: str | None
    completion_pct: Decimal | None = Field(
        description="Reported by an admin; per-person completion is not tracked."
    )
    status: TrainingStatus
    renew_on: date | None
    renewal_overdue: bool = Field(description="Active and renew_on is in the past.")
    created_at: datetime
    updated_at: datetime


class TrainingCounts(BaseModel):
    active: int
    retired: int
    below_target: int = Field(description="Active with a completion below the 90% target.")
    renewal_overdue: int


class TrainingPage(BaseModel):
    items: list[TrainingRead]
    total: int
    limit: int
    offset: int
    counts: TrainingCounts


# ------------------------------------------------------------ calendar


class _CalendarFields(AdminReasonRequest):
    @field_validator("title", check_fields=False)
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None


class CalendarItemCreate(_CalendarFields):
    """Created as ``upcoming``. The owner must be active support staff or above."""

    due_date: date
    title: str = Field(max_length=NAME_MAX)
    item_type: CalendarItemType
    owner_id: UUID | None = None


class CalendarItemUpdate(_CalendarFields, _Update):
    """Edit, mark ``done`` or ``waived``, or reopen (``upcoming``)."""

    NOT_NULL = ("due_date", "title", "item_type", "status")

    due_date: date | None = None
    title: str | None = Field(default=None, max_length=NAME_MAX)
    item_type: CalendarItemType | None = None
    owner_id: UUID | None = None
    status: CalendarStatus | None = None


class CalendarItemRead(BaseModel):
    id: UUID
    due_date: date
    title: str
    item_type: CalendarItemType
    owner: ModerationPersonRef | None
    status: CalendarStatus
    overdue: bool = Field(description="Upcoming and the due date has passed.")
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class CalendarCounts(BaseModel):
    upcoming: int
    done: int
    waived: int
    overdue: int
    due_next_30_days: int


class CalendarPage(BaseModel):
    items: list[CalendarItemRead]
    total: int
    limit: int
    offset: int
    counts: CalendarCounts


# ------------------------------------------------------------ overview


class OverviewIncidents(BaseModel):
    open: int = Field(description="Not closed.")
    open_by_severity: dict[SeverityLevel, int]
    clock_overdue: int
    clock_due_soon: int


class OverviewCalendar(BaseModel):
    overdue: int
    due_next_30_days: int


class OverviewTrainings(BaseModel):
    below_target: int
    renewal_overdue: int


class OverviewRegisters(BaseModel):
    """From the Step 15j registers."""

    dpia_review_overdue: int
    vendor_terms_expiring: int
    vendor_terms_expired: int


class ComplianceOverview(BaseModel):
    incidents: OverviewIncidents
    legal_holds_active: int
    calendar: OverviewCalendar
    trainings: OverviewTrainings
    registers: OverviewRegisters
    generated_at: datetime
