"""System status (Step 15m): services, incidents, alerts and the summary.

- Read: analyst and above (``system.read``). Incidents, alerts and service
  health: support and above (``system.operate``). Creating a service and
  changing its name, tier or owner: manager and above (``system.manage``).
  No deletes.
- Every write takes a reason and records one ``audit_events`` row
  (category ``system``) in the same transaction (shared
  ``compliance_service._write``); a write that changes nothing is 409
  ``INVALID_STATE``.
- Services: ``service_key`` unique (409 ``KEY_TAKEN``) and fixed.
  ``checked_at`` becomes now whenever health is recorded.
- Incidents (``INC-YYYY-xxxxxx``): any move between open, investigating,
  identified and monitoring; ``resolved`` is final and sets
  ``resolved_at``. ``started_at`` cannot be in the future.
- Alerts: firing -> acknowledged -> resolved, or firing -> resolved;
  resolved is final. The server records who acknowledged / resolved and
  when. The service and a linked incident must exist (422).
- Summary: ``overall_status`` is the worst status among tier-1 services.
- Records kept by staff (plan M2): no monitoring system feeds them yet.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, conflict
from app.models.audit import AuditAction, AuditTargetType
from app.models.platform_config import PlatformTeam
from app.models.system_status import (
    AlertState,
    ServiceStatus,
    SystemAlert,
    SystemIncident,
    SystemIncidentState,
    SystemService,
    SystemSeverity,
)
from app.schemas.system_status import (
    IncidentRef,
    ServiceCounts,
    ServiceCreate,
    ServiceDetail,
    ServiceHealthUpdate,
    ServicePage,
    ServiceRead,
    ServiceRef,
    ServiceUpdate,
    SystemAlertCounts,
    SystemAlertCreate,
    SystemAlertDetail,
    SystemAlertPage,
    SystemAlertRead,
    SystemAlertUpdate,
    SystemIncidentCounts,
    SystemIncidentCreate,
    SystemIncidentDetail,
    SystemIncidentPage,
    SystemIncidentRead,
    SystemIncidentUpdate,
    SystemSummary,
)
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services import platform_config_service as pcs
from app.services.admin_staff_service import write_guard
from app.services.reference_numbers import new_reference

PERM_OPERATE = "system.operate"
PERM_MANAGE = "system.manage"

_STATUS_RANK = {s.value: i for i, s in enumerate(ServiceStatus)}
_ALERT_MOVES: dict[str, set[str]] = {
    AlertState.firing: {AlertState.acknowledged, AlertState.resolved},
    AlertState.acknowledged: {AlertState.resolved},
    AlertState.resolved: set(),
}


def _not_future(value: datetime, now: datetime, field: str) -> datetime:
    value = ms._aware(value)
    if value > now:
        raise cs._field_error([field], "Cannot be in the future.")
    return value


async def _count(db: AsyncSession, model: Any, cond: ColumnElement[bool]) -> int:
    return int(await db.scalar(select(func.count()).select_from(model).where(cond)) or 0)


async def _grouped(
    db: AsyncSession, column: Any, ids: list[uuid.UUID], *conds: ColumnElement[bool]
) -> dict[uuid.UUID, int]:
    if not ids:
        return {}
    rows = await db.execute(
        select(column, func.count()).where(column.in_(ids), *conds).group_by(column)
    )
    return {key: int(n) for key, n in rows.all()}


async def _by(db: AsyncSession, column: Any, *conds: ColumnElement[bool]) -> dict[str, int]:
    rows = await db.execute(select(column, func.count()).where(*conds).group_by(column))
    return {str(key): int(n) for key, n in rows.all()}


# ------------------------------------------------------------------ services


_SERVICE_FIELDS = ("name", "tier", "owner")
_HEALTH_FIELDS = ("status", "slo_attainment", "p95_ms", "error_rate_pct")


async def _service_items(db: AsyncSession, rows: list[SystemService]) -> list[dict[str, Any]]:
    open_alerts = await _grouped(
        db, SystemAlert.service_id, [r.id for r in rows], SystemAlert.state != AlertState.resolved
    )
    return [
        {
            **{f: getattr(r, f) for f in (*_SERVICE_FIELDS, *_HEALTH_FIELDS)},
            "id": r.id,
            "service_key": r.service_key,
            "checked_at": ms._aware(r.checked_at),
            "open_alerts": open_alerts.get(r.id, 0),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def _service_counts(db: AsyncSession) -> ServiceCounts:
    by_status = await cs._status_counts(db, SystemService)
    return ServiceCounts(**{s.value: by_status.get(s.value, 0) for s in ServiceStatus})


async def list_services(
    db: AsyncSession,
    *,
    status: ServiceStatus | None,
    tier: int | None,
    owner: PlatformTeam | None,
    q: str | None,
    limit: int,
    offset: int,
) -> ServicePage:
    m = SystemService
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if tier is not None:
        conds.append(m.tier == tier)
    if owner is not None:
        conds.append(m.owner == owner)
    match = cs._search(q, m.service_key, m.name)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.tier, m.name], limit, offset)
    return ServicePage(
        items=[ServiceRead(**i) for i in await _service_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=await _service_counts(db),
    )


async def get_service(db: AsyncSession, service_id: uuid.UUID) -> ServiceDetail:
    row = await cs._get(db, SystemService, service_id, "Service")
    item = (await _service_items(db, [row]))[0]
    return ServiceDetail(
        **item, history=await ms.target_history(db, AuditTargetType.system_service, row.id)
    )


async def create_service(
    db: AsyncSession, ctx: AdminContext, payload: ServiceCreate
) -> ServiceDetail:
    await write_guard(ctx)
    await pcs._key_free(db, SystemService.service_key, payload.service_key)
    now = cs._now()
    row = SystemService(
        id=uuid.uuid4(),
        service_key=payload.service_key,
        **payload.model_dump(include={*_SERVICE_FIELDS, *_HEALTH_FIELDS}),
        checked_at=now,
        created_at=now,
        updated_at=now,
    )
    await pcs._insert(db, row)
    await cs._write(
        db,
        ctx,
        AuditAction.system_service_created,
        AuditTargetType.system_service,
        row,
        reason=payload.reason,
        before=None,
        after={
            **cs._state(row, (*_SERVICE_FIELDS, *_HEALTH_FIELDS)),
            "service_key": row.service_key,
        },
        permission=PERM_MANAGE,
    )
    return await get_service(db, row.id)


async def update_service(
    db: AsyncSession, ctx: AdminContext, service_id: uuid.UUID, payload: ServiceUpdate
) -> ServiceDetail:
    await write_guard(ctx)
    row = await cs._locked(db, SystemService, service_id, "Service")
    before = cs._state(row, _SERVICE_FIELDS)
    for name in payload.model_fields_set - {"reason"}:
        setattr(row, name, getattr(payload, name))
    await cs._write(
        db,
        ctx,
        AuditAction.system_service_updated,
        AuditTargetType.system_service,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _SERVICE_FIELDS),
        permission=PERM_MANAGE,
    )
    return await get_service(db, row.id)


async def record_health(
    db: AsyncSession, ctx: AdminContext, service_id: uuid.UUID, payload: ServiceHealthUpdate
) -> ServiceDetail:
    await write_guard(ctx)
    row = await cs._locked(db, SystemService, service_id, "Service")
    before = cs._state(row, _HEALTH_FIELDS)
    for name in payload.model_fields_set - {"reason"}:
        setattr(row, name, getattr(payload, name))
    row.checked_at = cs._now()
    await cs._write(
        db,
        ctx,
        AuditAction.system_service_health_updated,
        AuditTargetType.system_service,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _HEALTH_FIELDS),
        permission=PERM_OPERATE,
    )
    return await get_service(db, row.id)


# ------------------------------------------------------------------ incidents


_INCIDENT_FIELDS = (
    "title",
    "severity",
    "state",
    "affected",
    "impact",
    "started_at",
    "resolved_at",
)


async def _incident_items(db: AsyncSession, rows: list[SystemIncident]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.opened_by for r in rows})
    alerts = await _grouped(db, SystemAlert.incident_id, [r.id for r in rows])
    return [
        {
            "id": r.id,
            "reference": r.reference,
            "title": r.title,
            "severity": r.severity,
            "state": r.state,
            "affected": r.affected,
            "impact": r.impact,
            "started_at": ms._aware(r.started_at),
            "resolved_at": ms._opt_aware(r.resolved_at),
            "opened_by": people.get(r.opened_by) if r.opened_by else None,
            "alert_count": alerts.get(r.id, 0),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def list_incidents(
    db: AsyncSession,
    *,
    state: SystemIncidentState | None,
    severity: SystemSeverity | None,
    open_only: bool,
    q: str | None,
    limit: int,
    offset: int,
) -> SystemIncidentPage:
    m = SystemIncident
    conds: list[ColumnElement[bool]] = []
    if state is not None:
        conds.append(m.state == state)
    if severity is not None:
        conds.append(m.severity == severity)
    if open_only:
        conds.append(m.state != SystemIncidentState.resolved)
    match = cs._search(q, m.reference, m.title, m.affected)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.started_at.desc()], limit, offset)
    by_state = await _by(db, m.state)
    return SystemIncidentPage(
        items=[SystemIncidentRead(**i) for i in await _incident_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=SystemIncidentCounts(
            **{s.value: by_state.get(s.value, 0) for s in SystemIncidentState}
        ),
    )


async def get_incident(db: AsyncSession, incident_id: uuid.UUID) -> SystemIncidentDetail:
    row = await cs._get(db, SystemIncident, incident_id, "Incident")
    item = (await _incident_items(db, [row]))[0]
    return SystemIncidentDetail(
        **item, history=await ms.target_history(db, AuditTargetType.system_incident, row.id)
    )


async def open_incident(
    db: AsyncSession, ctx: AdminContext, payload: SystemIncidentCreate
) -> SystemIncidentDetail:
    await write_guard(ctx)
    now = cs._now()
    started = _not_future(payload.started_at, now, "started_at") if payload.started_at else now
    row = SystemIncident(
        id=uuid.uuid4(),
        reference=await new_reference(db, SystemIncident.reference, "INC", now),
        title=payload.title,
        severity=payload.severity,
        state=payload.state,
        affected=payload.affected,
        impact=payload.impact,
        started_at=started,
        opened_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.system_incident_opened,
        AuditTargetType.system_incident,
        row,
        reason=payload.reason,
        before=None,
        after={**cs._state(row, _INCIDENT_FIELDS), "reference": row.reference},
        permission=PERM_OPERATE,
    )
    return await get_incident(db, row.id)


async def update_incident(
    db: AsyncSession, ctx: AdminContext, incident_id: uuid.UUID, payload: SystemIncidentUpdate
) -> SystemIncidentDetail:
    await write_guard(ctx)
    row = await cs._locked(db, SystemIncident, incident_id, "Incident")
    if row.state == SystemIncidentState.resolved:
        raise conflict("A resolved incident cannot be changed.", INVALID_STATE)
    now = cs._now()
    given = payload.model_fields_set - {"reason"}
    before = cs._state(row, _INCIDENT_FIELDS)
    for name in given - {"started_at"}:
        setattr(row, name, getattr(payload, name))
    if payload.started_at is not None:
        row.started_at = _not_future(payload.started_at, now, "started_at")
    resolving = row.state == SystemIncidentState.resolved
    if resolving:
        row.resolved_at = now
    await cs._write(
        db,
        ctx,
        AuditAction.system_incident_resolved if resolving else AuditAction.system_incident_updated,
        AuditTargetType.system_incident,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _INCIDENT_FIELDS),
        permission=PERM_OPERATE,
    )
    return await get_incident(db, row.id)


# ------------------------------------------------------------------ alerts


_ALERT_FIELDS = (
    "rule",
    "severity",
    "state",
    "incident_id",
    "started_at",
    "acknowledged_by",
    "acknowledged_at",
    "resolved_by",
    "resolved_at",
)


async def _alert_items(db: AsyncSession, rows: list[SystemAlert]) -> list[dict[str, Any]]:
    services: dict[uuid.UUID, ServiceRef] = {}
    service_ids = {r.service_id for r in rows}
    if service_ids:
        found = await db.execute(
            select(SystemService.id, SystemService.service_key, SystemService.name).where(
                SystemService.id.in_(service_ids)
            )
        )
        services = {
            sid: ServiceRef(id=sid, service_key=key, name=name) for sid, key, name in found.all()
        }
    incidents: dict[uuid.UUID, IncidentRef] = {}
    incident_ids = {r.incident_id for r in rows if r.incident_id is not None}
    if incident_ids:
        found_incidents = await db.execute(
            select(SystemIncident.id, SystemIncident.reference, SystemIncident.state).where(
                SystemIncident.id.in_(incident_ids)
            )
        )
        incidents = {
            iid: IncidentRef(id=iid, reference=ref, state=SystemIncidentState(state))
            for iid, ref, state in found_incidents.all()
        }
    people = await ms._people(db, {p for r in rows for p in (r.acknowledged_by, r.resolved_by)})
    return [
        {
            "id": r.id,
            "service": services[r.service_id],
            "rule": r.rule,
            "severity": r.severity,
            "state": r.state,
            "incident": incidents.get(r.incident_id) if r.incident_id else None,
            "started_at": ms._aware(r.started_at),
            "acknowledged_by": people.get(r.acknowledged_by) if r.acknowledged_by else None,
            "acknowledged_at": ms._opt_aware(r.acknowledged_at),
            "resolved_by": people.get(r.resolved_by) if r.resolved_by else None,
            "resolved_at": ms._opt_aware(r.resolved_at),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def _incident_exists(db: AsyncSession, incident_id: uuid.UUID) -> None:
    if await db.get(SystemIncident, incident_id) is None:
        raise cs._field_error(["incident_id"], "No incident with this id.")


async def list_alerts(
    db: AsyncSession,
    *,
    state: AlertState | None,
    severity: SystemSeverity | None,
    service_id: uuid.UUID | None,
    incident_id: uuid.UUID | None,
    open_only: bool,
    q: str | None,
    limit: int,
    offset: int,
) -> SystemAlertPage:
    m = SystemAlert
    conds: list[ColumnElement[bool]] = []
    if state is not None:
        conds.append(m.state == state)
    if severity is not None:
        conds.append(m.severity == severity)
    if service_id is not None:
        conds.append(m.service_id == service_id)
    if incident_id is not None:
        conds.append(m.incident_id == incident_id)
    if open_only:
        conds.append(m.state != AlertState.resolved)
    match = cs._search(q, m.rule)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.started_at.desc()], limit, offset)
    by_state = await _by(db, m.state)
    return SystemAlertPage(
        items=[SystemAlertRead(**i) for i in await _alert_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=SystemAlertCounts(**{s.value: by_state.get(s.value, 0) for s in AlertState}),
    )


async def get_alert(db: AsyncSession, alert_id: uuid.UUID) -> SystemAlertDetail:
    row = await cs._get(db, SystemAlert, alert_id, "Alert")
    item = (await _alert_items(db, [row]))[0]
    return SystemAlertDetail(
        **item, history=await ms.target_history(db, AuditTargetType.system_alert, row.id)
    )


async def raise_alert(
    db: AsyncSession, ctx: AdminContext, payload: SystemAlertCreate
) -> SystemAlertDetail:
    await write_guard(ctx)
    if await db.get(SystemService, payload.service_id) is None:
        raise cs._field_error(["service_id"], "No service with this id.")
    if payload.incident_id is not None:
        await _incident_exists(db, payload.incident_id)
    now = cs._now()
    started = _not_future(payload.started_at, now, "started_at") if payload.started_at else now
    row = SystemAlert(
        id=uuid.uuid4(),
        service_id=payload.service_id,
        rule=payload.rule,
        severity=payload.severity,
        state=AlertState.firing,
        incident_id=payload.incident_id,
        started_at=started,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.system_alert_raised,
        AuditTargetType.system_alert,
        row,
        reason=payload.reason,
        before=None,
        after={**cs._state(row, _ALERT_FIELDS), "service_id": row.service_id},
        permission=PERM_OPERATE,
    )
    return await get_alert(db, row.id)


async def update_alert(
    db: AsyncSession, ctx: AdminContext, alert_id: uuid.UUID, payload: SystemAlertUpdate
) -> SystemAlertDetail:
    await write_guard(ctx)
    row = await cs._locked(db, SystemAlert, alert_id, "Alert")
    if row.state == AlertState.resolved:
        raise conflict("A resolved alert cannot be changed.", INVALID_STATE)
    given = payload.model_fields_set - {"reason"}
    target = payload.state if payload.state is not None else row.state
    if target != row.state and target not in _ALERT_MOVES[row.state]:
        raise conflict(f"An alert cannot move from {row.state} to {target}.", INVALID_STATE)
    if payload.incident_id is not None and payload.incident_id != row.incident_id:
        await _incident_exists(db, payload.incident_id)
    before = cs._state(row, _ALERT_FIELDS)
    now = cs._now()
    moved = target != row.state
    for name in given:
        setattr(row, name, getattr(payload, name))
    action = AuditAction.system_alert_updated
    if moved and target == AlertState.acknowledged:
        row.acknowledged_by, row.acknowledged_at = ctx.user.id, now
        action = AuditAction.system_alert_acknowledged
    elif moved and target == AlertState.resolved:
        row.resolved_by, row.resolved_at = ctx.user.id, now
        action = AuditAction.system_alert_resolved
    await cs._write(
        db,
        ctx,
        action,
        AuditTargetType.system_alert,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _ALERT_FIELDS),
        permission=PERM_OPERATE,
    )
    return await get_alert(db, row.id)


# ------------------------------------------------------------------ summary


async def summary(db: AsyncSession) -> SystemSummary:
    tier1 = [
        s
        for (s,) in (
            await db.execute(select(SystemService.status).where(SystemService.tier == 1))
        ).all()
    ]
    overall = ServiceStatus(max(tier1, key=lambda s: _STATUS_RANK[s])) if tier1 else None
    unresolved = SystemIncident.state != SystemIncidentState.resolved
    by_severity = await _by(db, SystemIncident.severity, unresolved)
    return SystemSummary(
        overall_status=overall,
        services=await _service_counts(db),
        tier1_not_operational=sum(1 for s in tier1 if s != ServiceStatus.operational),
        open_incidents=await _count(db, SystemIncident, unresolved),
        open_incidents_by_severity={sev: by_severity.get(sev.value, 0) for sev in SystemSeverity},
        firing_alerts=await _count(db, SystemAlert, SystemAlert.state == AlertState.firing),
        acknowledged_alerts=await _count(
            db, SystemAlert, SystemAlert.state == AlertState.acknowledged
        ),
    )
