"""Fraud detections and security alerts (Step 15g, part 2).

Fraud detections
- Written by a detector (none exists yet, D13); staff only review them.
  Support staff list, read and review (``fraud.review``).
- ``confirmed``: when the target is a user, organization, job or review
  that still exists, a 15e moderation case of type ``fraud`` (source
  ``automated_flag``) is opened, or the active one joined and raised to the
  detection's severity; the detection keeps the case id. Enforcement stays
  a human decision on that case. Other targets (a cluster, an endpoint, a
  deleted account) are closed without a case.
- ``false_positive`` closes the detection only.
- Nobody reviews a detection about themselves or their organization (409
  ``SELF_ACTION``, the 15e guard).

Security alerts
- ``security_alert_service.raise_alert`` is the producer, called by the
  sign-in code in the same transaction as the event (D13: refresh-token reuse, user and admin). A
  repeat of an open or acknowledged alert of the same type for the same
  user increments ``occurrences`` instead of adding a row.
- Support staff list them (``security_alerts.read``); a manager
  acknowledges, resolves or marks a false positive
  (``security_alerts.manage``). Resolved and false-positive alerts are
  final; a new occurrence opens a new alert.

Every staff write records one ``audit_events`` row in the same
transaction. Raising an alert is not an admin action and is not audited.
"""

import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, conflict, not_found
from app.models.audit import AuditAction, AuditTargetType
from app.models.fraud import (
    ALERT_ACTIVE,
    AlertStatus,
    AlertType,
    DetectionOutcome,
    DetectionStatus,
    FraudDetection,
    SecurityAlert,
    ThreatType,
)
from app.models.moderation import (
    SUPPORTED_TARGETS,
    CaseSource,
    CaseType,
    ModerationTarget,
    SeverityLevel,
)
from app.models.policy import PolicyAction
from app.models.user import User
from app.schemas.fraud import (
    AdminAlertCounts,
    AdminAlertItem,
    AdminAlertPage,
    AdminDetectionCounts,
    AdminDetectionDetail,
    AdminDetectionListItem,
    AdminDetectionPage,
    AlertUpdate,
    DetectionReview,
    DetectionTarget,
)
from app.schemas.moderation import AdminReporter
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard

ms = moderation_service

PERM_REVIEW = "fraud.review"
PERM_ALERTS_MANAGE = "security_alerts.manage"

HIGH_RISK = 80
DetectionSort = Literal["risk_desc", "detected_desc"]
_ALERT_ACTIVE = [s.value for s in ALERT_ACTIVE]
_DETECTION_OPEN = [DetectionStatus.open.value, DetectionStatus.in_review.value]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _opt(value: datetime | None) -> datetime | None:
    return _aware(value) if value is not None else None


def severity_for(score: int) -> SeverityLevel:
    if score >= 90:
        return SeverityLevel.critical
    if score >= 75:
        return SeverityLevel.high
    if score >= 50:
        return SeverityLevel.medium
    return SeverityLevel.low


# ------------------------------------------------------------------ detections


def _detection_item(d: FraudDetection) -> dict[str, Any]:
    target = None
    if d.target_type is not None and d.target_id is not None:
        target = DetectionTarget(
            type=ModerationTarget(d.target_type), id=d.target_id, label=d.target_label
        )
    return {
        "id": d.id,
        "threat_type": ThreatType(d.threat_type),
        "target": target,
        "target_label": d.target_label,
        "risk_score": d.risk_score,
        "signals": list(d.signals or []),
        "automated_action": PolicyAction(d.automated_action) if d.automated_action else None,
        "status": DetectionStatus(d.status),
        "outcome": DetectionOutcome(d.outcome) if d.outcome else None,
        "case_id": d.case_id,
        "detected_at": _aware(d.detected_at),
        "reviewed_at": _opt(d.reviewed_at),
    }


def _count(model: Any, cond: ColumnElement[bool] | None = None) -> Any:
    query = select(func.count()).select_from(model)
    if cond is not None:
        query = query.where(cond)
    return query.scalar_subquery()


async def _detection_counts(db: AsyncSession) -> AdminDetectionCounts:
    open_ = FraudDetection.status.in_(_DETECTION_OPEN)
    row = (
        await db.execute(
            select(
                _count(FraudDetection),
                _count(FraudDetection, open_),
                _count(FraudDetection, and_(open_, FraudDetection.risk_score >= HIGH_RISK)),
                _count(FraudDetection, FraudDetection.outcome == DetectionOutcome.confirmed),
                _count(FraudDetection, FraudDetection.outcome == DetectionOutcome.false_positive),
            )
        )
    ).one()
    return AdminDetectionCounts(
        total=row[0], open=row[1], high_risk_open=row[2], confirmed=row[3], false_positive=row[4]
    )


async def list_detections(
    db: AsyncSession,
    *,
    status: DetectionStatus | None,
    open_only: bool,
    threat_type: ThreatType | None,
    min_score: int | None,
    target_id: uuid.UUID | None,
    q: str | None,
    sort: DetectionSort,
    limit: int,
    offset: int,
) -> AdminDetectionPage:
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(FraudDetection.status == status)
    if open_only:
        conds.append(FraudDetection.status.in_(_DETECTION_OPEN))
    if threat_type is not None:
        conds.append(FraudDetection.threat_type == threat_type)
    if min_score is not None:
        conds.append(FraudDetection.risk_score >= min_score)
    if target_id is not None:
        conds.append(FraudDetection.target_id == target_id)
    if q:
        as_id = ms._as_uuid(q)
        text_match = func.lower(FraudDetection.target_label).like(ms._like(q), escape="\\")
        conds.append(
            or_(FraudDetection.id == as_id, FraudDetection.target_id == as_id, text_match)
            if as_id is not None
            else text_match
        )
    total = await db.scalar(select(func.count()).select_from(FraudDetection).where(*conds))
    order = (
        [FraudDetection.risk_score.desc(), FraudDetection.detected_at.desc()]
        if sort == "risk_desc"
        else [FraudDetection.detected_at.desc()]
    )
    rows = list(
        (
            await db.execute(
                select(FraudDetection)
                .where(*conds)
                .order_by(*order, FraudDetection.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    return AdminDetectionPage(
        items=[AdminDetectionListItem(**_detection_item(d)) for d in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _detection_counts(db),
    )


async def _detection_or_404(
    db: AsyncSession, detection_id: uuid.UUID, *, lock: bool = False
) -> FraudDetection:
    query = (
        select(FraudDetection)
        .where(FraudDetection.id == detection_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Detection not found.")
    return found


async def get_detection(db: AsyncSession, detection_id: uuid.UUID) -> AdminDetectionDetail:
    d = await _detection_or_404(db, detection_id)
    people = await ms._people(db, {d.reviewed_by})
    return AdminDetectionDetail(
        **_detection_item(d),
        review_note=d.review_note,
        reviewed_by=people.get(d.reviewed_by) if d.reviewed_by else None,
        history=await ms.target_history(db, AuditTargetType.fraud_detection, d.id),
    )


async def review_detection(
    db: AsyncSession, ctx: AdminContext, detection_id: uuid.UUID, payload: DetectionReview
) -> AdminDetectionDetail:
    await write_guard(ctx)
    d = await _detection_or_404(db, detection_id, lock=True)
    if d.status == DetectionStatus.resolved:
        raise conflict("The detection is already reviewed.", INVALID_STATE)
    if d.target_type is not None and d.target_id is not None:
        await ms._guard_self(db, ctx, d.target_type, d.target_id)
    now = _now()
    case_id = None
    if (
        payload.outcome == DetectionOutcome.confirmed
        and d.target_type in SUPPORTED_TARGETS
        and d.target_id is not None
    ):
        target = await ms._load_target(db, d.target_type, d.target_id)
        if target is not None and not target.gone:
            case = await ms._join_or_open_case(
                db,
                target,
                severity_for(d.risk_score),
                now,
                case_type=CaseType.fraud,
                source=CaseSource.automated_flag,
                count_report=False,
            )
            case_id = case.id
    before = {"status": d.status}
    d.status = DetectionStatus.resolved
    d.outcome = payload.outcome
    d.review_note = payload.note
    d.case_id = case_id
    d.reviewed_by = ctx.user.id
    d.reviewed_at = now
    d.updated_at = now
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.fraud_detection_reviewed,
        permission=PERM_REVIEW,
        target_type=AuditTargetType.fraud_detection,
        target_id=d.id,
        target_field="status",
        case_id=case_id,
        reason=payload.reason,
        before=before,
        after={"status": d.status, "outcome": d.outcome, "case_id": case_id},
    )
    await db.commit()
    return await get_detection(db, d.id)


# ------------------------------------------------------------------ security alerts


async def _alert_counts(db: AsyncSession) -> AdminAlertCounts:
    row = (
        await db.execute(
            select(
                _count(SecurityAlert),
                _count(SecurityAlert, SecurityAlert.status == AlertStatus.open),
                _count(SecurityAlert, SecurityAlert.status == AlertStatus.acknowledged),
                _count(
                    SecurityAlert,
                    and_(
                        SecurityAlert.status.in_(_ALERT_ACTIVE),
                        SecurityAlert.severity == SeverityLevel.critical,
                    ),
                ),
            )
        )
    ).one()
    return AdminAlertCounts(total=row[0], open=row[1], acknowledged=row[2], critical_active=row[3])


async def _alert_items(db: AsyncSession, alerts: list[SecurityAlert]) -> list[AdminAlertItem]:
    user_ids = {a.user_id for a in alerts if a.user_id}
    users = (
        {u.id: u for u in (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars()}
        if user_ids
        else {}
    )
    people = await ms._people(db, {a.resolved_by for a in alerts})
    out = []
    for a in alerts:
        user = users.get(a.user_id) if a.user_id else None
        out.append(
            AdminAlertItem(
                id=a.id,
                alert_type=AlertType(a.alert_type),
                severity=SeverityLevel(a.severity),
                summary=a.summary,
                detail=a.detail,
                user=(
                    AdminReporter(
                        id=user.id, display_name=user.display_name, email=user.primary_email
                    )
                    if user is not None
                    else None
                ),
                ip=a.ip,
                status=AlertStatus(a.status),
                status_reason=a.status_reason,
                occurrences=a.occurrences,
                last_seen_at=_aware(a.last_seen_at),
                resolved_by=people.get(a.resolved_by) if a.resolved_by else None,
                resolved_at=_opt(a.resolved_at),
                created_at=_aware(a.created_at),
                updated_at=_aware(a.updated_at),
            )
        )
    return out


async def list_alerts(
    db: AsyncSession,
    *,
    status: AlertStatus | None,
    active_only: bool,
    severity: SeverityLevel | None,
    alert_type: AlertType | None,
    user_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> AdminAlertPage:
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(SecurityAlert.status == status)
    if active_only:
        conds.append(SecurityAlert.status.in_(_ALERT_ACTIVE))
    if severity is not None:
        conds.append(SecurityAlert.severity == severity)
    if alert_type is not None:
        conds.append(SecurityAlert.alert_type == alert_type)
    if user_id is not None:
        conds.append(SecurityAlert.user_id == user_id)
    total = await db.scalar(select(func.count()).select_from(SecurityAlert).where(*conds))
    rows = list(
        (
            await db.execute(
                select(SecurityAlert)
                .where(*conds)
                .order_by(SecurityAlert.last_seen_at.desc(), SecurityAlert.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    return AdminAlertPage(
        items=await _alert_items(db, rows),
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _alert_counts(db),
    )


async def update_alert(
    db: AsyncSession, ctx: AdminContext, alert_id: uuid.UUID, payload: AlertUpdate
) -> AdminAlertItem:
    ms._require_manager(ctx, "Only managers can change security alerts.")
    await write_guard(ctx)
    a = (
        await db.execute(
            select(SecurityAlert)
            .where(SecurityAlert.id == alert_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if a is None:
        raise not_found("Alert not found.")
    if a.status not in _ALERT_ACTIVE:
        raise conflict(f"The alert is already {a.status}.", INVALID_STATE)
    if a.status == payload.status:
        raise conflict("Nothing would change.", INVALID_STATE)
    if a.user_id is not None:
        await ms._guard_self(db, ctx, ModerationTarget.user, a.user_id)
    now = _now()
    before = {"status": a.status}
    a.status = payload.status
    a.status_reason = payload.reason
    if payload.status != AlertStatus.acknowledged:
        a.resolved_by = ctx.user.id
        a.resolved_at = now
    a.updated_at = now
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.security_alert_updated,
        permission=PERM_ALERTS_MANAGE,
        target_type=AuditTargetType.security_alert,
        target_id=a.id,
        target_field="status",
        reason=payload.reason,
        before=before,
        after={"status": a.status},
    )
    await db.commit()
    return (await _alert_items(db, [a]))[0]
