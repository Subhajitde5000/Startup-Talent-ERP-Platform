"""Admin matching rules and fairness metrics (Step 15n).

- Read: analyst and above (``matching.read``). Write: manager and above
  (``matching.manage``). No deletes: pause a rule; a fairness measurement is
  never changed, record a new one.
- Rules: the key is unique (409 ``KEY_TAKEN``) and fixed after creation.
  Every write takes a reason and records one ``audit_events`` row (category
  ``configuration``) in the same transaction; a write that changes nothing
  is 409 ``INVALID_STATE``.
- Calibrate: new weights for up to 50 rules in one transaction. Every rule
  must exist (422 at ``rules.<i>.id``); each rule whose weight changes gets
  its own audit row (``matching.rule.calibrated``); if none changes, 409.
- Fairness metrics are append-only; ``measured_at`` cannot be in the future.
- A registry only (plan N2): no ranking code reads these rows yet.
"""

import uuid
from typing import Any

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, conflict
from app.models.audit import AuditAction, AuditTargetType
from app.models.matching import (
    FairnessMetric,
    FairnessStatus,
    FairnessUnit,
    MatchingRule,
    MatchingRuleKind,
    MatchingRuleStatus,
    MatchingSurface,
)
from app.schemas.matching import (
    FairnessMetricCreate,
    FairnessMetricPage,
    FairnessMetricRead,
    MatchingCalibration,
    MatchingCalibrationResult,
    MatchingRuleCounts,
    MatchingRuleCreate,
    MatchingRuleDetail,
    MatchingRulePage,
    MatchingRuleRead,
    MatchingRuleUpdate,
)
from app.services import audit_service
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services.admin_staff_service import write_guard
from app.services.platform_config_service import _insert, _key_free

PERM = "matching.manage"

_RULE_FIELDS = (
    "name",
    "surface",
    "kind",
    "weight",
    "status",
    "description",
    "fairness_check",
)


def _rule_state(row: MatchingRule) -> dict[str, Any]:
    return cs._state(row, _RULE_FIELDS)


async def _rule_items(db: AsyncSession, rows: list[MatchingRule]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.updated_by for r in rows})
    return [
        {
            "id": r.id,
            "key": r.key,
            "name": r.name,
            "surface": r.surface,
            "kind": r.kind,
            "weight": r.weight,
            "status": r.status,
            "description": r.description,
            "fairness_check": r.fairness_check,
            "updated_by": people.get(r.updated_by) if r.updated_by else None,
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


# ------------------------------------------------------------------ rules


async def list_rules(
    db: AsyncSession,
    *,
    surface: MatchingSurface | None,
    status: MatchingRuleStatus | None,
    kind: MatchingRuleKind | None,
    q: str | None,
    limit: int,
    offset: int,
) -> MatchingRulePage:
    m = MatchingRule
    conds: list[ColumnElement[bool]] = []
    if surface is not None:
        conds.append(m.surface == surface)
    if status is not None:
        conds.append(m.status == status)
    if kind is not None:
        conds.append(m.kind == kind)
    match = cs._search(q, m.key, m.name, m.description)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.surface, m.key], limit, offset)
    by_status = await cs._status_counts(db, m)
    return MatchingRulePage(
        items=[MatchingRuleRead(**i) for i in await _rule_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=MatchingRuleCounts(
            **{s.value: by_status.get(s.value, 0) for s in MatchingRuleStatus}
        ),
    )


async def get_rule(db: AsyncSession, rule_id: uuid.UUID) -> MatchingRuleDetail:
    row = await cs._get(db, MatchingRule, rule_id, "Matching rule")
    item = (await _rule_items(db, [row]))[0]
    return MatchingRuleDetail(
        **item, history=await ms.target_history(db, AuditTargetType.matching_rule, row.id)
    )


async def create_rule(
    db: AsyncSession, ctx: AdminContext, payload: MatchingRuleCreate
) -> MatchingRuleDetail:
    await write_guard(ctx)
    await _key_free(db, MatchingRule.key, payload.key)
    now = cs._now()
    row = MatchingRule(
        id=uuid.uuid4(),
        key=payload.key,
        name=payload.name,
        surface=payload.surface,
        kind=payload.kind,
        weight=payload.weight,
        status=payload.status,
        description=payload.description,
        fairness_check=payload.fairness_check,
        updated_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    await _insert(db, row)
    await cs._write(
        db,
        ctx,
        AuditAction.matching_rule_created,
        AuditTargetType.matching_rule,
        row,
        reason=payload.reason,
        before=None,
        after={**_rule_state(row), "key": row.key},
        permission=PERM,
    )
    return await get_rule(db, row.id)


async def update_rule(
    db: AsyncSession, ctx: AdminContext, rule_id: uuid.UUID, payload: MatchingRuleUpdate
) -> MatchingRuleDetail:
    await write_guard(ctx)
    row = await cs._locked(db, MatchingRule, rule_id, "Matching rule")
    before = _rule_state(row)
    for name in payload.model_fields_set - {"reason"}:
        setattr(row, name, getattr(payload, name))
    row.updated_by = ctx.user.id
    await cs._write(
        db,
        ctx,
        AuditAction.matching_rule_updated,
        AuditTargetType.matching_rule,
        row,
        reason=payload.reason,
        before=before,
        after=_rule_state(row),
        permission=PERM,
    )
    return await get_rule(db, row.id)


async def calibrate(
    db: AsyncSession, ctx: AdminContext, payload: MatchingCalibration
) -> MatchingCalibrationResult:
    await write_guard(ctx)
    ids = [item.id for item in payload.rules]
    found = {
        r.id: r
        for r in (
            await db.execute(
                select(MatchingRule)
                .where(MatchingRule.id.in_(ids))
                .order_by(MatchingRule.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalars()
    }
    for i, item in enumerate(payload.rules):
        if item.id not in found:
            raise cs._field_error(["rules", i, "id"], "No matching rule has this id.")

    now = cs._now()
    changed: list[MatchingRule] = []
    for item in payload.rules:
        row = found[item.id]
        if row.weight == item.weight:
            continue
        old = row.weight
        row.weight = item.weight
        row.updated_by = ctx.user.id
        row.updated_at = now
        changed.append(row)
        await audit_service.record_admin(
            db,
            ctx,
            AuditAction.matching_rule_calibrated,
            permission=PERM,
            target_type=AuditTargetType.matching_rule,
            target_id=row.id,
            target_field="weight",
            reason=payload.reason,
            before=audit_service.snapshot({"weight": old}),
            after=audit_service.snapshot({"weight": row.weight}),
        )
    if not changed:
        raise conflict("Nothing would change.", INVALID_STATE)
    await db.commit()
    rows = [found[i] for i in ids]
    return MatchingCalibrationResult(
        items=[MatchingRuleRead(**i) for i in await _rule_items(db, rows)],
        changed=len(changed),
    )


# ------------------------------------------------------------ fairness metrics


async def _metric_items(db: AsyncSession, rows: list[FairnessMetric]) -> list[FairnessMetricRead]:
    people = await ms._people(db, {r.recorded_by for r in rows})
    return [
        FairnessMetricRead(
            id=r.id,
            metric_key=r.metric_key,
            label=r.label,
            surface=MatchingSurface(r.surface) if r.surface else None,
            status=FairnessStatus(r.status),
            value=r.value,
            unit=FairnessUnit(r.unit) if r.unit else None,
            note=r.note,
            measured_at=ms._aware(r.measured_at),
            recorded_by=people.get(r.recorded_by) if r.recorded_by else None,
            created_at=ms._aware(r.created_at),
        )
        for r in rows
    ]


async def list_metrics(
    db: AsyncSession,
    *,
    metric_key: str | None,
    surface: MatchingSurface | None,
    status: FairnessStatus | None,
    limit: int,
    offset: int,
) -> FairnessMetricPage:
    m = FairnessMetric
    conds: list[ColumnElement[bool]] = []
    if metric_key is not None:
        conds.append(m.metric_key == metric_key)
    if surface is not None:
        conds.append(m.surface == surface)
    if status is not None:
        conds.append(m.status == status)
    order = [m.measured_at.desc(), m.created_at.desc(), m.id]
    rows, total = await cs._page(db, m, conds, order, limit, offset)

    newest = (
        select(m.metric_key, func.max(m.measured_at).label("at"))
        .where(*conds)
        .group_by(m.metric_key)
        .subquery()
    )
    candidates = (
        await db.execute(
            select(m)
            .join(newest, (m.metric_key == newest.c.metric_key) & (m.measured_at == newest.c.at))
            .where(*conds)
            .order_by(m.metric_key, m.created_at.desc(), m.id)
        )
    ).scalars()
    latest: dict[str, FairnessMetric] = {}
    for row in candidates:
        # Two measurements at the same instant: the one recorded last wins.
        latest.setdefault(row.metric_key, row)
    return FairnessMetricPage(
        items=await _metric_items(db, rows),
        total=total,
        limit=limit,
        offset=offset,
        latest=await _metric_items(db, list(latest.values())),
    )


async def record_metric(
    db: AsyncSession, ctx: AdminContext, payload: FairnessMetricCreate
) -> FairnessMetricRead:
    await write_guard(ctx)
    now = cs._now()
    measured_at = payload.measured_at or now
    if measured_at > now:
        raise cs._field_error(["measured_at"], "Cannot be in the future.")
    row = FairnessMetric(
        id=uuid.uuid4(),
        metric_key=payload.metric_key,
        label=payload.label,
        surface=payload.surface,
        status=payload.status,
        value=payload.value,
        unit=payload.unit,
        note=payload.note,
        measured_at=measured_at,
        recorded_by=ctx.user.id,
        created_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.fairness_metric_recorded,
        AuditTargetType.fairness_metric,
        row,
        reason=payload.reason,
        before=None,
        after=cs._state(
            row,
            ("metric_key", "label", "surface", "status", "value", "unit", "note", "measured_at"),
        ),
        permission=PERM,
    )
    return (await _metric_items(db, [row]))[0]
