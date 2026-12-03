"""Compliance operations (Step 15k; schema.sql section 15).

``compliance_incidents``
    Personal-data breaches and other compliance incidents, with the 72-hour
    regulator notification clock.

``legal_holds``
    Preservation holds on a user, organization, ticket, case or data
    request. Placed and released by managers; never edited in between.

``compliance_trainings``
    Policies and trainings staff must complete, with an admin-reported
    completion percentage and a renewal date.

``compliance_calendar``
    Dated compliance obligations (audits, filings, reviews) with an owner.

Read by analysts and above (``compliance.read``). Incidents may be logged
by support staff and above (``compliance.incidents.report``); every other
write is manager and above (``compliance.manage``). No deletes. Every write
is audited.

Deviations from schema.sql (approved in the 15k plan):

``compliance_incidents``
- Added ``reference`` (``CI-YYYY-xxxxxx``, unique): the page shows an id.
- ``incident_type`` limited to ``IncidentType`` (was free text).
- ``status`` uses the new ``IncidentStatus`` (open, investigating,
  contained, closed) instead of ``case_status``: the moderation workflow
  states do not fit and the page needs "contained".
- Added ``notification_required``; ``notification_clock_due`` is computed
  by the server (``aware_at`` + 72 hours when required, otherwise NULL).
- Added ``regulator_notified_at`` (when the regulator was told) and
  ``reported_by`` (server-set).
- ``summary`` capped at 2000 characters.

``legal_holds``
- Added ``reference`` (``HOLD-YYYY-xxxxxx``, unique).
- Added ``target_type`` / ``target_id``: what is held, checked to exist.
  ``scope`` stays as the human label.
- ``reason`` renamed ``hold_reason``: every admin write already takes an
  audit ``reason``, and one request body cannot carry both.
- ``requested_by`` limited to ``HoldRequester`` (was free text).
- Added ``released_by``. Status ``expired`` dropped: there is no expiry
  date, so nothing could set it.

``compliance_trainings``
- ``status`` limited to ``TrainingStatus`` (had no CHECK);
  ``completion_pct`` checked to 0-100.

``compliance_calendar``
- ``item_type`` limited to ``CalendarItemType`` (was free text).
- Stored status is upcoming / done / waived; ``overdue`` is computed on
  read (due date passed while upcoming) so no job has to keep it current.
- Added ``completed_at`` (server-set when done or waived).
"""

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.moderation import SeverityLevel

NOTIFICATION_WINDOW_HOURS = 72
SUMMARY_MAX = 2000


class IncidentType(enum.StrEnum):
    personal_data_breach = "personal_data_breach"
    security_incident = "security_incident"
    misuse_by_staff = "misuse_by_staff"
    vendor_incident = "vendor_incident"
    other = "other"


class IncidentStatus(enum.StrEnum):
    open = "open"
    investigating = "investigating"
    contained = "contained"
    closed = "closed"


class HoldStatus(enum.StrEnum):
    active = "active"
    released = "released"


class HoldTargetType(enum.StrEnum):
    user = "user"
    organization = "organization"
    support_ticket = "support_ticket"
    moderation_case = "moderation_case"
    data_request = "data_request"
    other = "other"


class HoldRequester(enum.StrEnum):
    legal = "legal"
    compliance = "compliance"
    regulator = "regulator"
    law_enforcement = "law_enforcement"
    court = "court"


class TrainingStatus(enum.StrEnum):
    active = "active"
    retired = "retired"


class CalendarItemType(enum.StrEnum):
    statutory_audit = "statutory_audit"
    regulatory_filing = "regulatory_filing"
    contractual = "contractual"
    technical_review = "technical_review"
    internal_review = "internal_review"
    other = "other"


class CalendarStatus(enum.StrEnum):
    upcoming = "upcoming"
    done = "done"
    waived = "waived"


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


def _admin_fk() -> Mapped[uuid.UUID | None]:
    return mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class ComplianceIncident(Base):
    __tablename__ = "compliance_incidents"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reference: Mapped[str] = mapped_column(String(20), nullable=False)
    incident_type: Mapped[str] = mapped_column(String(32), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SeverityLevel.medium)
    aware_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=IncidentStatus.open)
    subject_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    notification_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notification_clock_due: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    regulator_notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    summary: Mapped[str | None] = mapped_column(String(SUMMARY_MAX))
    reported_by: Mapped[uuid.UUID | None] = _admin_fk()
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            f"incident_type IN ({_in(IncidentType)})", name="compliance_incident_type_valid"
        ),
        CheckConstraint(
            f"severity IN ({_in(SeverityLevel)})", name="compliance_incident_severity_valid"
        ),
        CheckConstraint(
            f"status IN ({_in(IncidentStatus)})", name="compliance_incident_status_valid"
        ),
        CheckConstraint("subject_count >= 0", name="compliance_incident_subjects_valid"),
        CheckConstraint(
            "(notification_required AND notification_clock_due IS NOT NULL)"
            " OR (NOT notification_required AND notification_clock_due IS NULL"
            " AND regulator_notified_at IS NULL)",
            name="compliance_incident_clock_valid",
        ),
        CheckConstraint(
            "(status = 'closed') = (closed_at IS NOT NULL)",
            name="compliance_incident_closed_at_valid",
        ),
        CheckConstraint(
            "status <> 'closed' OR NOT notification_required OR regulator_notified_at IS NOT NULL",
            name="compliance_incident_notified_before_close",
        ),
        Index("compliance_incidents_reference_key", "reference", unique=True),
        Index(
            "compliance_incidents_open_idx",
            "status",
            postgresql_where=text("status <> 'closed'"),
            sqlite_where=text("status <> 'closed'"),
        ),
    )


class LegalHold(Base):
    __tablename__ = "legal_holds"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reference: Mapped[str] = mapped_column(String(20), nullable=False)
    scope: Mapped[str] = mapped_column(String(200), nullable=False)
    target_type: Mapped[str] = mapped_column(String(24), nullable=False)
    target_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    hold_reason: Mapped[str] = mapped_column(String(1000), nullable=False)
    requested_by: Mapped[str] = mapped_column(String(24), nullable=False)
    placed_by: Mapped[uuid.UUID | None] = _admin_fk()
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=HoldStatus.active)
    placed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    released_by: Mapped[uuid.UUID | None] = _admin_fk()
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(HoldStatus)})", name="legal_hold_status_valid"),
        CheckConstraint(
            f"target_type IN ({_in(HoldTargetType)})", name="legal_hold_target_type_valid"
        ),
        CheckConstraint(
            f"requested_by IN ({_in(HoldRequester)})", name="legal_hold_requested_by_valid"
        ),
        CheckConstraint(
            "(target_type = 'other') = (target_id IS NULL)", name="legal_hold_target_valid"
        ),
        CheckConstraint(
            "(status = 'released') = (released_at IS NOT NULL)",
            name="legal_hold_released_at_valid",
        ),
        Index("legal_holds_reference_key", "reference", unique=True),
        Index(
            "legal_holds_active_idx",
            "status",
            postgresql_where=text("status = 'active'"),
            sqlite_where=text("status = 'active'"),
        ),
    )


class ComplianceTraining(Base):
    __tablename__ = "compliance_trainings"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    scope: Mapped[str | None] = mapped_column(String(120))
    completion_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=TrainingStatus.active)
    renew_on: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            f"status IN ({_in(TrainingStatus)})", name="compliance_training_status_valid"
        ),
        CheckConstraint(
            "completion_pct IS NULL OR (completion_pct >= 0 AND completion_pct <= 100)",
            name="compliance_training_completion_valid",
        ),
    )


class ComplianceCalendarItem(Base):
    __tablename__ = "compliance_calendar"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    item_type: Mapped[str] = mapped_column(String(24), nullable=False)
    owner_id: Mapped[uuid.UUID | None] = _admin_fk()
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=CalendarStatus.upcoming)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            f"status IN ({_in(CalendarStatus)})", name="compliance_calendar_status_valid"
        ),
        CheckConstraint(
            f"item_type IN ({_in(CalendarItemType)})", name="compliance_calendar_type_valid"
        ),
        CheckConstraint(
            "(status = 'upcoming') = (completed_at IS NULL)",
            name="compliance_calendar_completed_at_valid",
        ),
        Index(
            "compliance_calendar_due_idx",
            "due_date",
            postgresql_where=text("status = 'upcoming'"),
            sqlite_where=text("status = 'upcoming'"),
        ),
    )
