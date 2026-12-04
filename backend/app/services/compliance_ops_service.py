"""Compliance operations (Step 15k): incidents, legal holds, trainings,
calendar and the overview counts.

- Read: analyst and above (``compliance.read``). Logging an incident:
  support and above (``compliance.incidents.report``). Every other write:
  manager and above (``compliance.manage``). No deletes.
- Every write takes a reason and records one ``audit_events`` row in the
  same transaction (shared ``compliance_service._write``); a write that
  changes nothing is 409 ``INVALID_STATE``.
- Times are stored in UTC. ``aware_at`` and ``regulator_notified_at``
  cannot be in the future; the notification time cannot precede
  ``aware_at``.
- Incidents: open -> investigating -> contained -> closed; contained may go
  back to investigating; closed is final. With ``notification_required``
  the server sets ``notification_clock_due`` = ``aware_at`` + 72 hours,
  and the incident cannot close until ``regulator_notified_at`` is set (409
  ``NOTIFICATION_MISSING``).
- Legal holds: placed active, never edited, released once. The held record
  must exist. Records only: nothing deletes data automatically yet, so a
  hold blocks nothing (plan K2).
- Calendar: ``overdue`` is computed (upcoming and past its due date);
  ``completed_at`` follows the status. The owner must be active support
  staff or above.
"""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, NOTIFICATION_MISSING, conflict, validation_error
from app.models.audit import AuditAction, AuditTargetType
from app.models.compliance import ComplianceVendor, DpiaAssessment, VendorStatus
from app.models.compliance_ops import (
    NOTIFICATION_WINDOW_HOURS,
    CalendarItemType,
    CalendarStatus,
    ComplianceCalendarItem,
    ComplianceIncident,
    ComplianceTraining,
    HoldRequester,
    HoldStatus,
    HoldTargetType,
    IncidentStatus,
    IncidentType,
    LegalHold,
    TrainingStatus,
)
from app.models.moderation import ModerationCase, SeverityLevel
from app.models.organization import Organization
from app.models.profile import DataRequest
from app.models.support import SupportTicket
from app.models.user import User
from app.schemas.admin import AdminReasonRequest
from app.schemas.compliance_ops import (
    CalendarCounts,
    CalendarItemCreate,
    CalendarItemRead,
    CalendarItemUpdate,
    CalendarPage,
    ClockState,
    ComplianceOverview,
    IncidentCounts,
    IncidentCreate,
    IncidentDetail,
    IncidentPage,
    IncidentRead,
    IncidentUpdate,
    LegalHoldCounts,
    LegalHoldCreate,
    LegalHoldDetail,
    LegalHoldPage,
    LegalHoldRead,
    OverviewCalendar,
    OverviewIncidents,
    OverviewRegisters,
    OverviewTrainings,
    TrainingCounts,
    TrainingCreate,
    TrainingPage,
    TrainingRead,
    TrainingUpdate,
)
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services.admin_staff_service import write_guard
from app.services.reference_numbers import new_reference

PERM_REPORT = "compliance.incidents.report"
DUE_SOON_HOURS = 24
TRAINING_TARGET_PCT = Decimal(90)
CALENDAR_WINDOW_DAYS = 30

_ALLOWED_MOVES: dict[str, set[str]] = {
    IncidentStatus.open: {
        IncidentStatus.investigating,
        IncidentStatus.contained,
        IncidentStatus.closed,
    },
    IncidentStatus.investigating: {IncidentStatus.contained, IncidentStatus.closed},
    IncidentStatus.contained: {IncidentStatus.investigating, IncidentStatus.closed},
    IncidentStatus.closed: set(),
}

_HOLD_TARGETS: dict[HoldTargetType, Any] = {
    HoldTargetType.user: User,
    HoldTargetType.organization: Organization,
    HoldTargetType.support_ticket: SupportTicket,
    HoldTargetType.moderation_case: ModerationCase,
    HoldTargetType.data_request: DataRequest,
}


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC)


def _not_future(value: datetime, now: datetime, field: str) -> None:
    if value > now:
        raise cs._field_error([field], "Cannot be in the future.")


def _query_error(field: str, message: str) -> Exception:
    return validation_error(
        message, details=[{"loc": ["query", field], "msg": message, "type": "value_error"}]
    )


# ------------------------------------------------------------------ incidents


_INCIDENT_FIELDS = (
    "incident_type",
    "severity",
    "aware_at",
    "status",
    "subject_count",
    "notification_required",
    "notification_clock_due",
    "regulator_notified_at",
    "summary",
    "closed_at",
)
_INCIDENT_EDITABLE = (
    "incident_type",
    "severity",
    "subject_count",
    "notification_required",
    "summary",
)


def _clock_due(aware_at: datetime, required: bool) -> datetime | None:
    return ms._aware(aware_at) + timedelta(hours=NOTIFICATION_WINDOW_HOURS) if required else None


def _clock_state(row: ComplianceIncident, now: datetime) -> ClockState:
    if row.status == IncidentStatus.closed:
        return "closed"
    if not row.notification_required or row.notification_clock_due is None:
        return "not_required"
    if row.regulator_notified_at is not None:
        return "notified"
    due = ms._aware(row.notification_clock_due)
    if due < now:
        return "overdue"
    if due <= now + timedelta(hours=DUE_SOON_HOURS):
        return "due_soon"
    return "running"


def _clock_conditions(now: datetime) -> dict[str, ColumnElement[bool]]:
    m = ComplianceIncident
    live = m.status != IncidentStatus.closed
    required = m.notification_required.is_(True)
    pending = and_(live, required, m.regulator_notified_at.is_(None))
    soon = now + timedelta(hours=DUE_SOON_HOURS)
    return {
        "closed": m.status == IncidentStatus.closed,
        "not_required": and_(live, m.notification_required.is_(False)),
        "notified": and_(live, required, m.regulator_notified_at.is_not(None)),
        "overdue": and_(pending, m.notification_clock_due < now),
        "due_soon": and_(
            pending, m.notification_clock_due >= now, m.notification_clock_due <= soon
        ),
        "running": and_(pending, m.notification_clock_due > soon),
    }


async def _incident_items(db: AsyncSession, rows: list[ComplianceIncident]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.reported_by for r in rows})
    now = cs._now()
    return [
        {
            "id": r.id,
            "reference": r.reference,
            "incident_type": r.incident_type,
            "severity": r.severity,
            "aware_at": ms._aware(r.aware_at),
            "status": r.status,
            "subject_count": r.subject_count,
            "notification_required": r.notification_required,
            "notification_clock_due": ms._opt_aware(r.notification_clock_due),
            "regulator_notified_at": ms._opt_aware(r.regulator_notified_at),
            "clock_state": _clock_state(r, now),
            "summary": r.summary,
            "reported_by": people.get(r.reported_by) if r.reported_by else None,
            "closed_at": ms._opt_aware(r.closed_at),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def _count(db: AsyncSession, model: Any, cond: ColumnElement[bool]) -> int:
    return int(await db.scalar(select(func.count()).select_from(model).where(cond)) or 0)


async def list_incidents(
    db: AsyncSession,
    *,
    status: IncidentStatus | None,
    severity: SeverityLevel | None,
    incident_type: IncidentType | None,
    clock_state: ClockState | None,
    q: str | None,
    limit: int,
    offset: int,
) -> IncidentPage:
    m = ComplianceIncident
    clocks = _clock_conditions(cs._now())
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if severity is not None:
        conds.append(m.severity == severity)
    if incident_type is not None:
        conds.append(m.incident_type == incident_type)
    if clock_state is not None:
        conds.append(clocks[clock_state])
    match = cs._search(q, m.reference, m.summary)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.aware_at.desc()], limit, offset)
    by_status = await cs._status_counts(db, m)
    return IncidentPage(
        items=[IncidentRead(**i) for i in await _incident_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=IncidentCounts(
            **{s.value: by_status.get(s.value, 0) for s in IncidentStatus},
            clock_overdue=await _count(db, m, clocks["overdue"]),
            clock_due_soon=await _count(db, m, clocks["due_soon"]),
        ),
    )


async def get_incident(db: AsyncSession, incident_id: uuid.UUID) -> IncidentDetail:
    row = await cs._get(db, ComplianceIncident, incident_id, "Incident")
    item = (await _incident_items(db, [row]))[0]
    return IncidentDetail(
        **item, history=await ms.target_history(db, AuditTargetType.compliance_incident, row.id)
    )


async def create_incident(
    db: AsyncSession, ctx: AdminContext, payload: IncidentCreate
) -> IncidentDetail:
    await write_guard(ctx)
    now = cs._now()
    aware_at = _utc(payload.aware_at)
    _not_future(aware_at, now, "aware_at")
    row = ComplianceIncident(
        id=uuid.uuid4(),
        reference=await new_reference(db, ComplianceIncident.reference, "CI", now),
        incident_type=payload.incident_type,
        severity=payload.severity,
        aware_at=aware_at,
        status=IncidentStatus.open,
        subject_count=payload.subject_count,
        notification_required=payload.notification_required,
        notification_clock_due=_clock_due(aware_at, payload.notification_required),
        summary=payload.summary,
        reported_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.compliance_incident_reported,
        AuditTargetType.compliance_incident,
        row,
        reason=payload.reason,
        before=None,
        after={
            **cs._state(row, _INCIDENT_FIELDS),
            "reference": row.reference,
            "reported_by": ctx.user.id,
        },
        permission=PERM_REPORT,
    )
    return await get_incident(db, row.id)


async def update_incident(
    db: AsyncSession, ctx: AdminContext, incident_id: uuid.UUID, payload: IncidentUpdate
) -> IncidentDetail:
    await write_guard(ctx)
    row = await cs._locked(db, ComplianceIncident, incident_id, "Incident")
    if row.status == IncidentStatus.closed:
        raise conflict("A closed incident cannot be changed.", INVALID_STATE)
    given = payload.model_fields_set - {"reason"}
    before = cs._state(row, _INCIDENT_FIELDS)
    now = cs._now()
    target = payload.status if payload.status is not None else row.status
    if target != row.status and target not in _ALLOWED_MOVES[row.status]:
        raise conflict(f"An incident cannot move from {row.status} to {target}.", INVALID_STATE)

    for name in given & set(_INCIDENT_EDITABLE):
        setattr(row, name, getattr(payload, name))
    if "aware_at" in given and payload.aware_at is not None:
        row.aware_at = _utc(payload.aware_at)
        _not_future(row.aware_at, now, "aware_at")
    if "regulator_notified_at" in given:
        notified_in = payload.regulator_notified_at
        row.regulator_notified_at = _utc(notified_in) if notified_in is not None else None

    notified = ms._opt_aware(row.regulator_notified_at)
    if notified is not None:
        if not row.notification_required and "regulator_notified_at" in given:
            raise cs._field_error(
                ["regulator_notified_at"],
                "Only incidents that need regulator notification record a notification time.",
            )
        if not row.notification_required:
            raise cs._field_error(
                ["notification_required"],
                "Clear regulator_notified_at before marking notification not required.",
            )
        _not_future(notified, now, "regulator_notified_at")
        if notified < ms._aware(row.aware_at):
            raise cs._field_error(
                ["regulator_notified_at"], "Cannot be before the incident was known (aware_at)."
            )
    row.notification_clock_due = _clock_due(row.aware_at, row.notification_required)

    action = AuditAction.compliance_incident_updated
    if target != row.status and target == IncidentStatus.closed:
        if row.notification_required and notified is None:
            raise conflict(
                "Record when the regulator was notified before closing this incident.",
                NOTIFICATION_MISSING,
            )
        row.closed_at = now
        action = AuditAction.compliance_incident_closed
    row.status = target
    await cs._write(
        db,
        ctx,
        action,
        AuditTargetType.compliance_incident,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _INCIDENT_FIELDS),
    )
    return await get_incident(db, row.id)


# ------------------------------------------------------------------ legal holds


_HOLD_FIELDS = (
    "scope",
    "target_type",
    "target_id",
    "hold_reason",
    "requested_by",
    "status",
    "placed_by",
    "placed_at",
    "released_by",
    "released_at",
)


async def _hold_items(db: AsyncSession, rows: list[LegalHold]) -> list[dict[str, Any]]:
    people = await ms._people(db, {p for r in rows for p in (r.placed_by, r.released_by)})
    return [
        {
            "id": r.id,
            "reference": r.reference,
            "scope": r.scope,
            "target_type": r.target_type,
            "target_id": r.target_id,
            "hold_reason": r.hold_reason,
            "requested_by": r.requested_by,
            "status": r.status,
            "placed_by": people.get(r.placed_by) if r.placed_by else None,
            "placed_at": ms._aware(r.placed_at),
            "released_by": people.get(r.released_by) if r.released_by else None,
            "released_at": ms._opt_aware(r.released_at),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def list_holds(
    db: AsyncSession,
    *,
    status: HoldStatus | None,
    target_type: HoldTargetType | None,
    target_id: uuid.UUID | None,
    requested_by: HoldRequester | None,
    q: str | None,
    limit: int,
    offset: int,
) -> LegalHoldPage:
    m = LegalHold
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if target_type is not None:
        conds.append(m.target_type == target_type)
    if target_id is not None:
        conds.append(m.target_id == target_id)
    if requested_by is not None:
        conds.append(m.requested_by == requested_by)
    match = cs._search(q, m.reference, m.scope, m.hold_reason)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.placed_at.desc()], limit, offset)
    by_status = await cs._status_counts(db, m)
    return LegalHoldPage(
        items=[LegalHoldRead(**i) for i in await _hold_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=LegalHoldCounts(**{s.value: by_status.get(s.value, 0) for s in HoldStatus}),
    )


async def get_hold(db: AsyncSession, hold_id: uuid.UUID) -> LegalHoldDetail:
    row = await cs._get(db, LegalHold, hold_id, "Legal hold")
    item = (await _hold_items(db, [row]))[0]
    return LegalHoldDetail(
        **item, history=await ms.target_history(db, AuditTargetType.legal_hold, row.id)
    )


async def place_hold(
    db: AsyncSession, ctx: AdminContext, payload: LegalHoldCreate
) -> LegalHoldDetail:
    await write_guard(ctx)
    if payload.target_id is not None:
        model = _HOLD_TARGETS[payload.target_type]
        if await db.get(model, payload.target_id) is None:
            raise cs._field_error(
                ["target_id"], f"No {payload.target_type.value.replace('_', ' ')} with this id."
            )
    now = cs._now()
    row = LegalHold(
        id=uuid.uuid4(),
        reference=await new_reference(db, LegalHold.reference, "HOLD", now),
        scope=payload.scope,
        target_type=payload.target_type,
        target_id=payload.target_id,
        hold_reason=payload.hold_reason,
        requested_by=payload.requested_by,
        placed_by=ctx.user.id,
        status=HoldStatus.active,
        placed_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.legal_hold_placed,
        AuditTargetType.legal_hold,
        row,
        reason=payload.reason,
        before=None,
        after={**cs._state(row, _HOLD_FIELDS), "reference": row.reference},
    )
    return await get_hold(db, row.id)


async def release_hold(
    db: AsyncSession, ctx: AdminContext, hold_id: uuid.UUID, payload: AdminReasonRequest
) -> LegalHoldDetail:
    await write_guard(ctx)
    row = await cs._locked(db, LegalHold, hold_id, "Legal hold")
    if row.status != HoldStatus.active:
        raise conflict("This legal hold is already released.", INVALID_STATE)
    before = cs._state(row, _HOLD_FIELDS)
    row.status = HoldStatus.released
    row.released_by = ctx.user.id
    row.released_at = cs._now()
    await cs._write(
        db,
        ctx,
        AuditAction.legal_hold_released,
        AuditTargetType.legal_hold,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _HOLD_FIELDS),
    )
    return await get_hold(db, row.id)


# ------------------------------------------------------------------ trainings


_TRAINING_FIELDS = ("title", "scope", "completion_pct", "status", "renew_on")


def _training(row: ComplianceTraining, today: date) -> TrainingRead:
    return TrainingRead(
        **{f: getattr(row, f) for f in _TRAINING_FIELDS},
        id=row.id,
        renewal_overdue=row.status == TrainingStatus.active
        and row.renew_on is not None
        and row.renew_on < today,
        created_at=ms._aware(row.created_at),
        updated_at=ms._aware(row.updated_at),
    )


def _training_conditions(today: date) -> dict[str, ColumnElement[bool]]:
    m = ComplianceTraining
    active = m.status == TrainingStatus.active
    return {
        "below_target": and_(active, m.completion_pct < TRAINING_TARGET_PCT),
        "renewal_overdue": and_(active, m.renew_on < today),
    }


async def list_trainings(
    db: AsyncSession,
    *,
    status: TrainingStatus | None,
    renewal_overdue: bool,
    below_target: bool,
    q: str | None,
    limit: int,
    offset: int,
) -> TrainingPage:
    m = ComplianceTraining
    today = cs._today()
    extra = _training_conditions(today)
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if renewal_overdue:
        conds.append(extra["renewal_overdue"])
    if below_target:
        conds.append(extra["below_target"])
    match = cs._search(q, m.title, m.scope)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [func.lower(m.title)], limit, offset)
    by_status = await cs._status_counts(db, m)
    return TrainingPage(
        items=[_training(r, today) for r in rows],
        total=total,
        limit=limit,
        offset=offset,
        counts=TrainingCounts(
            **{s.value: by_status.get(s.value, 0) for s in TrainingStatus},
            below_target=await _count(db, m, extra["below_target"]),
            renewal_overdue=await _count(db, m, extra["renewal_overdue"]),
        ),
    )


async def create_training(
    db: AsyncSession, ctx: AdminContext, payload: TrainingCreate
) -> TrainingRead:
    await write_guard(ctx)
    now = cs._now()
    row = ComplianceTraining(
        id=uuid.uuid4(),
        **payload.model_dump(include=set(_TRAINING_FIELDS)),
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.compliance_training_created,
        AuditTargetType.compliance_training,
        row,
        reason=payload.reason,
        before=None,
        after=cs._state(row, _TRAINING_FIELDS),
    )
    return _training(await cs._get(db, ComplianceTraining, row.id, "Training"), cs._today())


async def update_training(
    db: AsyncSession, ctx: AdminContext, training_id: uuid.UUID, payload: TrainingUpdate
) -> TrainingRead:
    await write_guard(ctx)
    row = await cs._locked(db, ComplianceTraining, training_id, "Training")
    before = cs._state(row, _TRAINING_FIELDS)
    for name in payload.model_fields_set & set(_TRAINING_FIELDS):
        setattr(row, name, getattr(payload, name))
    await cs._write(
        db,
        ctx,
        AuditAction.compliance_training_updated,
        AuditTargetType.compliance_training,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _TRAINING_FIELDS),
    )
    return _training(await cs._get(db, ComplianceTraining, row.id, "Training"), cs._today())


# ------------------------------------------------------------------ calendar


_CALENDAR_FIELDS = ("due_date", "title", "item_type", "owner_id", "status", "completed_at")
_CALENDAR_EDITABLE = {"due_date", "title", "item_type", "owner_id"}


def _calendar_conditions(today: date) -> dict[str, ColumnElement[bool]]:
    m = ComplianceCalendarItem
    upcoming = m.status == CalendarStatus.upcoming
    return {
        "overdue": and_(upcoming, m.due_date < today),
        "due_next_30_days": and_(
            upcoming,
            m.due_date >= today,
            m.due_date <= today + timedelta(days=CALENDAR_WINDOW_DAYS),
        ),
    }


async def _calendar_items(
    db: AsyncSession, rows: list[ComplianceCalendarItem]
) -> list[CalendarItemRead]:
    people = await ms._people(db, {r.owner_id for r in rows})
    today = cs._today()
    return [
        CalendarItemRead(
            id=r.id,
            due_date=r.due_date,
            title=r.title,
            item_type=CalendarItemType(r.item_type),
            owner=people.get(r.owner_id) if r.owner_id else None,
            status=CalendarStatus(r.status),
            overdue=r.status == CalendarStatus.upcoming and r.due_date < today,
            completed_at=ms._opt_aware(r.completed_at),
            created_at=ms._aware(r.created_at),
            updated_at=ms._aware(r.updated_at),
        )
        for r in rows
    ]


async def list_calendar(
    db: AsyncSession,
    *,
    status: CalendarStatus | None,
    item_type: CalendarItemType | None,
    owner_id: uuid.UUID | None,
    overdue: bool,
    due_from: date | None,
    due_to: date | None,
    q: str | None,
    limit: int,
    offset: int,
) -> CalendarPage:
    if due_from is not None and due_to is not None and due_to < due_from:
        raise _query_error("due_to", "due_to cannot be before due_from.")
    m = ComplianceCalendarItem
    extra = _calendar_conditions(cs._today())
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if item_type is not None:
        conds.append(m.item_type == item_type)
    if owner_id is not None:
        conds.append(m.owner_id == owner_id)
    if overdue:
        conds.append(extra["overdue"])
    if due_from is not None:
        conds.append(m.due_date >= due_from)
    if due_to is not None:
        conds.append(m.due_date <= due_to)
    match = cs._search(q, m.title)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.due_date], limit, offset)
    by_status = await cs._status_counts(db, m)
    return CalendarPage(
        items=await _calendar_items(db, rows),
        total=total,
        limit=limit,
        offset=offset,
        counts=CalendarCounts(
            **{s.value: by_status.get(s.value, 0) for s in CalendarStatus},
            overdue=await _count(db, m, extra["overdue"]),
            due_next_30_days=await _count(db, m, extra["due_next_30_days"]),
        ),
    )


async def _calendar_item(db: AsyncSession, item_id: uuid.UUID) -> CalendarItemRead:
    row = await cs._get(db, ComplianceCalendarItem, item_id, "Calendar item")
    return (await _calendar_items(db, [row]))[0]


async def create_calendar_item(
    db: AsyncSession, ctx: AdminContext, payload: CalendarItemCreate
) -> CalendarItemRead:
    await write_guard(ctx)
    if payload.owner_id is not None:
        await ms.check_assignee(db, payload.owner_id, "Calendar items", field="owner_id")
    now = cs._now()
    row = ComplianceCalendarItem(
        id=uuid.uuid4(),
        due_date=payload.due_date,
        title=payload.title,
        item_type=payload.item_type,
        owner_id=payload.owner_id,
        status=CalendarStatus.upcoming,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.compliance_calendar_created,
        AuditTargetType.compliance_calendar_item,
        row,
        reason=payload.reason,
        before=None,
        after=cs._state(row, _CALENDAR_FIELDS),
    )
    return await _calendar_item(db, row.id)


async def update_calendar_item(
    db: AsyncSession, ctx: AdminContext, item_id: uuid.UUID, payload: CalendarItemUpdate
) -> CalendarItemRead:
    await write_guard(ctx)
    given = payload.model_fields_set - {"reason"}
    if "owner_id" in given and payload.owner_id is not None:
        await ms.check_assignee(db, payload.owner_id, "Calendar items", field="owner_id")
    row = await cs._locked(db, ComplianceCalendarItem, item_id, "Calendar item")
    before = cs._state(row, _CALENDAR_FIELDS)
    for name in given & _CALENDAR_EDITABLE:
        setattr(row, name, getattr(payload, name))
    if payload.status is not None and payload.status != row.status:
        row.status = payload.status
        row.completed_at = None if payload.status == CalendarStatus.upcoming else cs._now()
    await cs._write(
        db,
        ctx,
        AuditAction.compliance_calendar_updated,
        AuditTargetType.compliance_calendar_item,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _CALENDAR_FIELDS),
    )
    return await _calendar_item(db, row.id)


# ------------------------------------------------------------------ overview


async def overview(db: AsyncSession) -> ComplianceOverview:
    now = cs._now()
    today = now.date()
    inc = ComplianceIncident
    clocks = _clock_conditions(now)
    live = inc.status != IncidentStatus.closed
    severity_rows = await db.execute(
        select(inc.severity, func.count()).where(live).group_by(inc.severity)
    )
    by_severity = {str(sev): int(n) for sev, n in severity_rows.all()}
    calendar = _calendar_conditions(today)
    trainings = _training_conditions(today)
    vendor = ComplianceVendor
    vendor_live = vendor.status != VendorStatus.terminated
    warn = today + timedelta(days=cs.TERMS_WARNING_DAYS)
    dpia = DpiaAssessment
    return ComplianceOverview(
        incidents=OverviewIncidents(
            open=sum(by_severity.values()),
            open_by_severity={s: by_severity.get(s.value, 0) for s in SeverityLevel},
            clock_overdue=await _count(db, inc, clocks["overdue"]),
            clock_due_soon=await _count(db, inc, clocks["due_soon"]),
        ),
        legal_holds_active=await _count(db, LegalHold, LegalHold.status == HoldStatus.active),
        calendar=OverviewCalendar(
            overdue=await _count(db, ComplianceCalendarItem, calendar["overdue"]),
            due_next_30_days=await _count(db, ComplianceCalendarItem, calendar["due_next_30_days"]),
        ),
        trainings=OverviewTrainings(
            below_target=await _count(db, ComplianceTraining, trainings["below_target"]),
            renewal_overdue=await _count(db, ComplianceTraining, trainings["renewal_overdue"]),
        ),
        registers=OverviewRegisters(
            dpia_review_overdue=await _count(
                db, dpia, and_(dpia.status.in_(cs._DECIDED), dpia.next_review_on < today)
            ),
            vendor_terms_expiring=await _count(
                db,
                vendor,
                and_(
                    vendor_live, vendor.terms_expires_on >= today, vendor.terms_expires_on <= warn
                ),
            ),
            vendor_terms_expired=await _count(
                db, vendor, and_(vendor_live, vendor.terms_expires_on < today)
            ),
        ),
        generated_at=now,
    )
