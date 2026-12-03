"""What needs an admin's attention (Step 15q): queue cards, notifications,
the "next task" list and "Mark all read".

Read-only over the earlier admin steps' tables; the one write is the
caller's own ``admin_preferences.notifications_read_at``.

Notifications are worked out on every request (plan D1), one per source
and state with a count, never one per record and never with a name, email
or record id in the text. ``occurred_at`` is when the newest matching
record entered that state (for example the latest SLA breach, or the
moment the latest at-risk case crossed the at-risk line), capped at now;
an item is unread when it is later than the admin's read time (D2), so a
new breach makes it unread again.

Who sees what (plan permission table):
- system, compliance: analyst and above;
- queues, security: support and above (AI reviews overdue: manager);
- approvals: manager and above; audit-export approvals super admin only,
  and never your own request, DPIA or AI review.
The tab follows the admin's 15l in-app setting (D3): approvals ->
``approvals``, queues -> ``sla_breaches``, system -> ``maintenance``;
security and compliance are the locked categories (always on).

Queue cards (anonymous counts) are analyst and above. "Next task" items
are support and above: only items assigned to you or to nobody, soonest
due first; AI reviews only for managers (the ones you may claim or decide).
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.models.admin import LEVEL_RANK, AdminPermissionLevel
from app.models.ai_quality import AI_REVIEW_WAITING, AiReview, AiReviewStatus
from app.models.appeal import APPEAL_PENDING, DISPUTE_ACTIVE, Dispute, ModerationAppeal
from app.models.audit import AuditAction, AuditExportRequest, AuditTargetType, ExportStatus
from app.models.compliance import ComplianceVendor, DpiaAssessment, DpiaStatus, VendorStatus
from app.models.compliance_ops import (
    CalendarStatus,
    ComplianceCalendarItem,
    ComplianceIncident,
    IncidentStatus,
)
from app.models.content import ContentItem, ContentStatus
from app.models.fraud import AlertStatus, DetectionStatus, FraudDetection, SecurityAlert
from app.models.moderation import AT_RISK_SHARE, SLA_WINDOWS, CasePriority, ModerationCase
from app.models.opportunities import Opportunity, OpportunityStatus
from app.models.organization import Organization, OrgType
from app.models.platform_config import AdminPreferences, NotificationCategory, channel_column
from app.models.platform_config import NotificationChannel as Channel
from app.models.profile import DataRequest
from app.models.support import SLA_AT_RISK_SHARE, SupportTicket, TicketStatus
from app.models.system_status import AlertState, SystemAlert, SystemIncident, SystemIncidentState
from app.models.verification import Verification, VerificationStatus
from app.schemas.admin_insights import (
    AdminAttentionSeverity,
    AdminNextUpItem,
    AdminNotification,
    AdminNotificationPage,
    AdminNotificationTab,
    AdminQueueCard,
    AdminQueueKey,
)
from app.services import admin_preferences_service, audit_service
from app.services import moderation_service as ms
from app.services.admin_staff_service import write_guard
from app.services.data_request_service import OPEN_STATUSES as DATA_REQUEST_OPEN
from app.services.support_service import _OPEN as TICKET_OPEN
from app.services.support_service import sla_windows

_L = AdminPermissionLevel
_SEV = AdminAttentionSeverity
_TAB = AdminNotificationTab
# A data request or regulator clock this close to its deadline is flagged.
DATA_REQUEST_WARN = timedelta(hours=72)
INCIDENT_CLOCK_URGENT = timedelta(hours=24)
DISPUTE_WARN_DAYS = 2
CALENDAR_WARN_DAYS = 7
VENDOR_WARN_DAYS = 30
MAX_ALERTS = 6
MAX_NEXT_UP = 5
# Capability recorded on the audit event of "Mark all read".
READ_PERMISSION = "notifications.read"
_SEVERITY_RANK = {_SEV.critical: 0, _SEV.medium: 1, _SEV.low: 2}
# Tab -> the 15l preference that switches it off in-app (None = locked on).
_TAB_PREFERENCE: dict[AdminNotificationTab, NotificationCategory | None] = {
    _TAB.approvals: NotificationCategory.approvals,
    _TAB.queues: NotificationCategory.sla_breaches,
    _TAB.system: NotificationCategory.maintenance,
    _TAB.security: None,
    _TAB.compliance: None,
}
_MODERATION_ACTIVE = ms._ACTIVE
_DISPUTE_ACTIVE = [s.value for s in DISPUTE_ACTIVE]
_APPEAL_PENDING = [s.value for s in APPEAL_PENDING]
_DATA_REQUEST_OPEN = [s.value for s in DATA_REQUEST_OPEN]
_AI_WAITING = [s.value for s in AI_REVIEW_WAITING]


def _now() -> datetime:
    return datetime.now(UTC)


def _day_start(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=UTC)


def _hours(window: timedelta) -> float:
    return round(window.total_seconds() / 3600, 1)


def _n(count: int, one: str, many: str) -> str:
    return f"{count} {one if count == 1 else many}"


@dataclass(frozen=True)
class _Viewer:
    admin_id: uuid.UUID
    level: AdminPermissionLevel
    now: datetime

    def at_least(self, level: AdminPermissionLevel) -> bool:
        return LEVEL_RANK[self.level] >= LEVEL_RANK[level]


def viewer(ctx: AdminContext, now: datetime | None = None) -> _Viewer:
    return _Viewer(ctx.user.id, ctx.member.permission_level, now or _now())


async def _count_max(
    db: AsyncSession, model: Any, cond: ColumnElement[bool], column: Any
) -> tuple[int, Any]:
    row = (
        await db.execute(select(func.count(), func.max(column)).select_from(model).where(cond))
    ).one()
    return int(row[0] or 0), row[1]


def _cap(value: datetime, now: datetime) -> datetime:
    return min(ms._aware(value), now)


# ------------------------------------------------------------------ SLA conditions


def _verification_window() -> timedelta:
    return timedelta(hours=get_settings().VERIFICATION_SLA_HOURS)


def _verification_pending() -> ColumnElement[bool]:
    return Verification.status == VerificationStatus.pending


def _moderation_active() -> ColumnElement[bool]:
    return ModerationCase.status.in_(_MODERATION_ACTIVE)


def _ticket_open() -> ColumnElement[bool]:
    return SupportTicket.status.in_(TICKET_OPEN)


def _ticket_waiting() -> ColumnElement[bool]:
    """Open, no staff reply yet, not paused on the requester (15h rules)."""
    t = SupportTicket
    return and_(
        t.status.in_(TICKET_OPEN),
        t.status != TicketStatus.pending,
        t.first_response_at.is_(None),
        t.sla_target_at.is_not(None),
    )


def _ticket_at_risk(now: datetime) -> ColumnElement[bool]:
    t = SupportTicket
    return and_(
        _ticket_waiting(),
        t.sla_target_at >= now,
        or_(
            *[
                and_(t.priority == p, t.sla_target_at < now + w * SLA_AT_RISK_SHARE)
                for p, w in sla_windows().items()
            ]
        ),
    )


def _data_request_open() -> ColumnElement[bool]:
    return DataRequest.status.in_(_DATA_REQUEST_OPEN)


# ------------------------------------------------------------------ queue cards


_AUDIENCE = case(
    (Organization.type == OrgType.startup.value, "startup"),
    (Organization.type == OrgType.employer.value, "employer"),
    (Organization.type == OrgType.investor_firm.value, "investor"),
    (Verification.verification_type == "mentor", "mentor"),
    (Verification.verification_type == "investor", "investor"),
    (Verification.verification_type.in_(["founder", "dpiit"]), "startup"),
    else_="other",
)
_VERIFICATION_QUEUES = {
    "startup": AdminQueueKey.verifications_startup,
    "mentor": AdminQueueKey.verifications_mentor,
    "investor": AdminQueueKey.verifications_investor,
    "employer": AdminQueueKey.verifications_employer,
    "other": AdminQueueKey.verifications_other,
}


async def _verification_cards(db: AsyncSession, now: datetime) -> list[AdminQueueCard]:
    """Pending requests by who they are for: the organization's type, else
    the verification type (mentor, investor, founder/DPIIT = startup),
    else ``other`` (individual identity and KYC checks)."""
    window = _verification_window()
    due = Verification.sla_due_at
    rows = (
        await db.execute(
            select(
                _AUDIENCE,
                func.count(),
                func.min(Verification.submitted_at),
                func.min(due),
                func.sum(case((due < now, 1), else_=0)),
                func.sum(
                    case((and_(due >= now, due < now + window * SLA_AT_RISK_SHARE), 1), else_=0)
                ),
            )
            .select_from(Verification)
            .outerjoin(Organization, Organization.id == Verification.subject_org_id)
            .where(_verification_pending())
            .group_by(_AUDIENCE)
        )
    ).all()
    found = {r[0]: r for r in rows}
    cards = []
    for audience, key in _VERIFICATION_QUEUES.items():
        r = found.get(audience)
        cards.append(
            AdminQueueCard(
                key=key,
                count=int(r[1]) if r else 0,
                assigned_to_me=None,
                oldest_waiting_since=ms._opt_aware(r[2]) if r else None,
                next_due_at=ms._opt_aware(r[3]) if r else None,
                target_hours=_hours(window) if r else None,
                breached=int(r[4] or 0) if r else 0,
                at_risk=int(r[5] or 0) if r else 0,
                link="/admin/verifications",
            )
        )
    return cards


async def _moderation_card(db: AsyncSession, me: uuid.UUID, now: datetime) -> AdminQueueCard:
    c = ModerationCase
    breached = and_(c.sla_due_at.is_not(None), c.sla_due_at < now)
    at_risk = and_(c.sla_due_at >= now, ms._at_risk_sql(now))
    row = (
        await db.execute(
            select(
                func.count(),
                func.sum(case((c.assigned_to == me, 1), else_=0)),
                func.min(c.created_at),
                func.sum(case((breached, 1), else_=0)),
                func.sum(case((at_risk, 1), else_=0)),
            ).where(_moderation_active())
        )
    ).one()
    nxt = (
        await db.execute(
            select(c.sla_due_at, c.priority)
            .where(_moderation_active(), c.sla_due_at.is_not(None))
            .order_by(c.sla_due_at.asc())
            .limit(1)
        )
    ).first()
    return AdminQueueCard(
        key=AdminQueueKey.moderation,
        count=int(row[0] or 0),
        assigned_to_me=int(row[1] or 0),
        oldest_waiting_since=ms._opt_aware(row[2]),
        next_due_at=ms._opt_aware(nxt[0]) if nxt else None,
        target_hours=_hours(SLA_WINDOWS[CasePriority(nxt[1])]) if nxt else None,
        breached=int(row[3] or 0),
        at_risk=int(row[4] or 0),
        link="/admin/moderation",
    )


async def _support_card(db: AsyncSession, me: uuid.UUID, now: datetime) -> AdminQueueCard:
    t = SupportTicket
    breached = and_(_ticket_waiting(), t.sla_target_at < now)
    row = (
        await db.execute(
            select(
                func.count(),
                func.sum(case((t.assigned_to == me, 1), else_=0)),
                func.min(t.created_at),
                func.sum(case((breached, 1), else_=0)),
                func.sum(case((_ticket_at_risk(now), 1), else_=0)),
            ).where(_ticket_open())
        )
    ).one()
    nxt = (
        await db.execute(
            select(t.sla_target_at, t.priority)
            .where(_ticket_waiting())
            .order_by(t.sla_target_at.asc())
            .limit(1)
        )
    ).first()
    return AdminQueueCard(
        key=AdminQueueKey.support,
        count=int(row[0] or 0),
        assigned_to_me=int(row[1] or 0),
        oldest_waiting_since=ms._opt_aware(row[2]),
        next_due_at=ms._opt_aware(nxt[0]) if nxt else None,
        target_hours=_hours(sla_windows()[nxt[1]]) if nxt else None,
        breached=int(row[3] or 0),
        at_risk=int(row[4] or 0),
        link="/admin/support",
    )


async def _data_request_card(db: AsyncSession, me: uuid.UUID, now: datetime) -> AdminQueueCard:
    d = DataRequest
    row = (
        await db.execute(
            select(
                func.count(),
                func.sum(case((d.assigned_to == me, 1), else_=0)),
                func.min(d.received_at),
                func.sum(case((d.due_at < now, 1), else_=0)),
                func.sum(
                    case((and_(d.due_at >= now, d.due_at < now + DATA_REQUEST_WARN), 1), else_=0)
                ),
            ).where(_data_request_open())
        )
    ).one()
    nxt = (
        await db.execute(
            select(d.due_at, d.received_at)
            .where(_data_request_open())
            .order_by(d.due_at.asc())
            .limit(1)
        )
    ).first()
    return AdminQueueCard(
        key=AdminQueueKey.data_requests,
        count=int(row[0] or 0),
        assigned_to_me=int(row[1] or 0),
        oldest_waiting_since=ms._opt_aware(row[2]),
        next_due_at=ms._opt_aware(nxt[0]) if nxt else None,
        target_hours=_hours(ms._aware(nxt[0]) - ms._aware(nxt[1])) if nxt else None,
        breached=int(row[3] or 0),
        at_risk=int(row[4] or 0),
        link="/admin/data-requests",
    )


async def queue_cards(db: AsyncSession, v: _Viewer) -> list[AdminQueueCard]:
    """The dashboard's queue cards, in display order."""
    return [
        *await _verification_cards(db, v.now),
        await _moderation_card(db, v.admin_id, v.now),
        await _support_card(db, v.admin_id, v.now),
        await _data_request_card(db, v.admin_id, v.now),
    ]


# ------------------------------------------------------------------ notifications


@dataclass
class _Item:
    key: str
    category: AdminNotificationTab
    severity: AdminAttentionSeverity
    title: str
    detail: str
    count: int
    link: str
    occurred_at: datetime


class _Collector:
    def __init__(self, db: AsyncSession, v: _Viewer) -> None:
        self.db = db
        self.v = v
        self.items: list[_Item] = []

    def add(
        self,
        key: str,
        category: AdminNotificationTab,
        severity: AdminAttentionSeverity,
        count: int,
        occurred: datetime | None,
        title: str,
        detail: str,
        link: str,
    ) -> None:
        if count <= 0 or occurred is None:
            return
        self.items.append(
            _Item(key, category, severity, title, detail, count, link, _cap(occurred, self.v.now))
        )

    async def count_max(
        self, model: Any, cond: ColumnElement[bool], column: Any
    ) -> tuple[int, Any]:
        return await _count_max(self.db, model, cond, column)

    # -------------------------------------------------------------- queues

    async def queues(self) -> None:
        now = self.v.now
        q = _TAB.queues
        window = _verification_window()
        n, last = await self.count_max(
            Verification,
            and_(_verification_pending(), Verification.sla_due_at < now),
            Verification.sla_due_at,
        )
        self.add(
            "queues.verifications.breached",
            q,
            _SEV.critical,
            n,
            last,
            f"{_n(n, 'verification request is', 'verification requests are')} past the review target",
            f"Pending longer than the {_hours(window):g}-hour target.",
            "/admin/verifications",
        )

        c = ModerationCase
        n, last = await self.count_max(
            c, and_(_moderation_active(), c.sla_due_at < now), c.sla_due_at
        )
        self.add(
            "queues.moderation.breached",
            q,
            _SEV.critical,
            n,
            last,
            f"{_n(n, 'moderation case is', 'moderation cases are')} past SLA",
            "Open cases whose resolution target has passed.",
            "/admin/moderation",
        )
        rows = (
            await self.db.execute(
                select(c.priority, func.count(), func.max(c.sla_due_at))
                .where(_moderation_active(), c.sla_due_at >= now, ms._at_risk_sql(now))
                .group_by(c.priority)
            )
        ).all()
        n = sum(int(r[1]) for r in rows)
        entered = [
            ms._aware(r[2]) - SLA_WINDOWS[CasePriority(r[0])] * AT_RISK_SHARE
            for r in rows
            if r[2] is not None
        ]
        self.add(
            "queues.moderation.at_risk",
            q,
            _SEV.medium,
            n,
            max(entered, default=None),
            f"{_n(n, 'moderation case is', 'moderation cases are')} close to SLA",
            "Less than a quarter of the target time is left.",
            "/admin/moderation",
        )

        t = SupportTicket
        n, last = await self.count_max(
            t, and_(_ticket_waiting(), t.sla_target_at < now), t.sla_target_at
        )
        self.add(
            "queues.support.breached",
            q,
            _SEV.critical,
            n,
            last,
            f"{_n(n, 'support ticket is', 'support tickets are')} past the first-response target",
            "No staff reply yet and the target time has passed.",
            "/admin/support",
        )
        rows = (
            await self.db.execute(
                select(t.priority, func.count(), func.max(t.sla_target_at))
                .where(_ticket_at_risk(now))
                .group_by(t.priority)
            )
        ).all()
        n = sum(int(r[1]) for r in rows)
        windows = sla_windows()
        entered = [
            ms._aware(r[2]) - windows[r[0]] * SLA_AT_RISK_SHARE for r in rows if r[2] is not None
        ]
        self.add(
            "queues.support.at_risk",
            q,
            _SEV.medium,
            n,
            max(entered, default=None),
            f"{_n(n, 'support ticket is', 'support tickets are')} close to the first-response target",
            "Less than a quarter of the target time is left.",
            "/admin/support",
        )

        today = now.date()
        d = Dispute
        active = d.status.in_(_DISPUTE_ACTIVE)
        n, last = await self.count_max(d, and_(active, d.deadline < today), d.deadline)
        self.add(
            "queues.disputes.overdue",
            q,
            _SEV.critical,
            n,
            _day_start(last) + timedelta(days=1) if last else None,
            f"{_n(n, 'dispute is', 'disputes are')} past the deadline",
            "Unresolved after the deadline set on the dispute.",
            "/admin/disputes",
        )
        soon = today + timedelta(days=DISPUTE_WARN_DAYS)
        n, last = await self.count_max(
            d, and_(active, d.deadline >= today, d.deadline <= soon), d.deadline
        )
        self.add(
            "queues.disputes.due_soon",
            q,
            _SEV.medium,
            n,
            _day_start(last) - timedelta(days=DISPUTE_WARN_DAYS) if last else None,
            f"{_n(n, 'dispute is', 'disputes are')} due within {DISPUTE_WARN_DAYS} days",
            "The deadline is close and the dispute is still open.",
            "/admin/disputes",
        )

        if self.v.at_least(_L.manager):
            r = AiReview
            n, last = await self.count_max(
                r, and_(r.status.in_(_AI_WAITING), r.sla_deadline < now), r.sla_deadline
            )
            self.add(
                "queues.ai_reviews.overdue",
                q,
                _SEV.medium,
                n,
                last,
                f"{_n(n, 'AI review is', 'AI reviews are')} past the review target",
                "Waiting longer than 5 business days.",
                "/admin/ai-quality",
            )

    # -------------------------------------------------------------- security

    async def security(self) -> None:
        s = _TAB.security
        a = SecurityAlert
        is_open = a.status.in_([AlertStatus.open.value, AlertStatus.acknowledged.value])
        high = a.severity.in_(["high", "critical"])
        n, last = await self.count_max(a, and_(is_open, high), a.created_at)
        self.add(
            "security.alerts.high",
            s,
            _SEV.critical,
            n,
            last,
            f"{_n(n, 'open security alert', 'open security alerts')} of high or critical severity",
            "Token reuse and similar account-security signals.",
            "/admin/audit",
        )
        n, last = await self.count_max(a, and_(is_open, ~high), a.created_at)
        self.add(
            "security.alerts.other",
            s,
            _SEV.medium,
            n,
            last,
            f"{_n(n, 'open security alert', 'open security alerts')}",
            "Lower-severity account-security signals waiting for review.",
            "/admin/audit",
        )
        f = FraudDetection
        n, last = await self.count_max(
            f,
            f.status.in_([DetectionStatus.open.value, DetectionStatus.in_review.value]),
            f.created_at,
        )
        self.add(
            "security.fraud.open",
            s,
            _SEV.medium,
            n,
            last,
            f"{_n(n, 'fraud detection is', 'fraud detections are')} waiting for review",
            "Confirm or mark as false positive.",
            "/admin/fraud",
        )

    # -------------------------------------------------------------- compliance

    async def compliance(self) -> None:
        now = self.v.now
        cp = _TAB.compliance
        d = DataRequest
        n, last = await self.count_max(d, and_(_data_request_open(), d.due_at < now), d.due_at)
        self.add(
            "compliance.data_requests.overdue",
            cp,
            _SEV.critical,
            n,
            last,
            f"{_n(n, 'data request is', 'data requests are')} past the statutory deadline",
            "Access, correction or erasure requests still open after their due date.",
            "/admin/data-requests",
        )
        n, last = await self.count_max(
            d,
            and_(_data_request_open(), d.due_at >= now, d.due_at < now + DATA_REQUEST_WARN),
            d.due_at,
        )
        self.add(
            "compliance.data_requests.due_soon",
            cp,
            _SEV.medium,
            n,
            ms._aware(last) - DATA_REQUEST_WARN if last else None,
            f"{_n(n, 'data request is', 'data requests are')} due within 72 hours",
            "Close the request or record why it is delayed.",
            "/admin/data-requests",
        )

        i = ComplianceIncident
        clock = and_(
            i.notification_required.is_(True),
            i.regulator_notified_at.is_(None),
            i.notification_clock_due.is_not(None),
            i.status != IncidentStatus.closed,
        )
        n, last = await self.count_max(
            i,
            and_(clock, i.notification_clock_due < now + INCIDENT_CLOCK_URGENT),
            i.notification_clock_due,
        )
        self.add(
            "compliance.incidents.clock_urgent",
            cp,
            _SEV.critical,
            n,
            ms._aware(last) - INCIDENT_CLOCK_URGENT if last else None,
            f"{_n(n, 'incident has', 'incidents have')} the regulator deadline passed or under 24 hours away",
            "The 72-hour notification clock is running and the regulator has not been told.",
            "/admin/compliance",
        )
        n, last = await self.count_max(
            i, and_(clock, i.notification_clock_due >= now + INCIDENT_CLOCK_URGENT), i.aware_at
        )
        self.add(
            "compliance.incidents.clock_running",
            cp,
            _SEV.medium,
            n,
            last,
            f"{_n(n, 'incident has', 'incidents have')} a regulator notification clock running",
            "Notify the regulator before the 72-hour deadline.",
            "/admin/compliance",
        )

        today = now.date()
        k = ComplianceCalendarItem
        upcoming = k.status == CalendarStatus.upcoming
        n, last = await self.count_max(k, and_(upcoming, k.due_date < today), k.due_date)
        self.add(
            "compliance.calendar.overdue",
            cp,
            _SEV.critical,
            n,
            _day_start(last) + timedelta(days=1) if last else None,
            f"{_n(n, 'compliance calendar item is', 'compliance calendar items are')} overdue",
            "Mark them done or waived, or move the date.",
            "/admin/compliance",
        )
        soon = today + timedelta(days=CALENDAR_WARN_DAYS)
        n, last = await self.count_max(
            k, and_(upcoming, k.due_date >= today, k.due_date <= soon), k.due_date
        )
        self.add(
            "compliance.calendar.due_soon",
            cp,
            _SEV.medium,
            n,
            _day_start(last) - timedelta(days=CALENDAR_WARN_DAYS) if last else None,
            f"{_n(n, 'compliance calendar item is', 'compliance calendar items are')} due within 7 days",
            "Filings, reviews and renewals coming up.",
            "/admin/compliance",
        )
        vd = ComplianceVendor
        horizon = today + timedelta(days=VENDOR_WARN_DAYS)
        n, last = await self.count_max(
            vd,
            and_(
                vd.status != VendorStatus.terminated,
                vd.terms_expires_on.is_not(None),
                vd.terms_expires_on <= horizon,
            ),
            vd.terms_expires_on,
        )
        self.add(
            "compliance.vendors.expiring",
            cp,
            _SEV.low,
            n,
            _day_start(last) - timedelta(days=VENDOR_WARN_DAYS) if last else None,
            f"{_n(n, 'vendor has', 'vendors have')} terms expired or expiring within 30 days",
            "Renew or end the agreement and update the vendor record.",
            "/admin/compliance",
        )

    # -------------------------------------------------------------- approvals

    async def approvals(self) -> None:
        me = self.v.admin_id
        ap = _TAB.approvals
        if self.v.at_least(_L.super_admin):
            e = AuditExportRequest
            n, last = await self.count_max(
                e, and_(e.status == ExportStatus.pending, e.requester_id != me), e.created_at
            )
            self.add(
                "approvals.audit_exports",
                ap,
                _SEV.medium,
                n,
                last,
                f"{_n(n, 'audit export request needs', 'audit export requests need')} a second approver",
                "Another super admin asked for an audit log export.",
                "/admin/audit",
            )
        p = DpiaAssessment
        n, last = await self.count_max(
            p,
            and_(
                p.status == DpiaStatus.in_review,
                or_(p.created_by.is_(None), p.created_by != me),
            ),
            p.updated_at,
        )
        self.add(
            "approvals.dpia",
            ap,
            _SEV.medium,
            n,
            last,
            f"{_n(n, 'DPIA is', 'DPIAs are')} waiting for a decision",
            "A manager other than the author approves or rejects.",
            "/admin/compliance",
        )
        o = Opportunity
        n, last = await self.count_max(o, o.status == OpportunityStatus.under_review, o.updated_at)
        self.add(
            "approvals.opportunities",
            ap,
            _SEV.low,
            n,
            last,
            f"{_n(n, 'opportunity is', 'opportunities are')} waiting for review",
            "Publish, send back to draft or archive.",
            "/admin/opportunities",
        )
        ci = ContentItem
        n, last = await self.count_max(ci, ci.status == ContentStatus.under_review, ci.updated_at)
        self.add(
            "approvals.content",
            ap,
            _SEV.low,
            n,
            last,
            f"{_n(n, 'content item is', 'content items are')} waiting for review",
            "Announcements, rubrics and templates submitted for publishing.",
            "/admin/content",
        )
        r = AiReview
        n, last = await self.count_max(
            r,
            and_(
                r.status == AiReviewStatus.open,
                or_(r.requested_by.is_(None), r.requested_by != me),
            ),
            r.submitted_at,
        )
        self.add(
            "approvals.ai_reviews",
            ap,
            _SEV.low,
            n,
            last,
            f"{_n(n, 'AI review is', 'AI reviews are')} waiting to be claimed",
            "A manager other than the one who opened it claims and decides.",
            "/admin/ai-quality",
        )

    # -------------------------------------------------------------- system

    async def system(self) -> None:
        sy = _TAB.system
        a = SystemAlert
        rows = (
            await self.db.execute(
                select(a.severity, func.count(), func.max(a.started_at))
                .where(a.state == AlertState.firing)
                .group_by(a.severity)
            )
        ).all()
        mapped = {"critical": _SEV.critical, "high": _SEV.medium, "medium": _SEV.low}
        for severity, count, last in rows:
            n = int(count)
            self.add(
                f"system.alerts.{severity}",
                sy,
                mapped.get(severity, _SEV.low),
                n,
                last,
                f"{_n(n, 'system alert is', 'system alerts are')} firing ({severity})",
                "Acknowledge or resolve on the system status page.",
                "/admin/system",
            )
        i = SystemIncident
        rows = (
            await self.db.execute(
                select(i.severity, func.count(), func.max(i.started_at))
                .where(i.state != SystemIncidentState.resolved)
                .group_by(i.severity)
            )
        ).all()
        if rows:
            n = sum(int(r[1]) for r in rows)
            worst = min((mapped.get(r[0], _SEV.low) for r in rows), key=_SEVERITY_RANK.__getitem__)
            self.add(
                "system.incidents.open",
                sy,
                worst,
                n,
                max(ms._aware(r[2]) for r in rows),
                f"{_n(n, 'system incident is', 'system incidents are')} open",
                "Follow the incident on the system status page.",
                "/admin/system",
            )


async def _in_app_enabled(
    db: AsyncSession, admin_id: uuid.UUID
) -> tuple[set[AdminNotificationTab], AdminPreferences | None]:
    row = await admin_preferences_service._row(db, admin_id, lock=False)
    state = admin_preferences_service._state(row)
    tabs = {
        tab
        for tab, category in _TAB_PREFERENCE.items()
        if category is None or state[channel_column(category, Channel.in_app)]
    }
    return tabs, row


async def collect(db: AsyncSession, v: _Viewer) -> tuple[list[AdminNotification], datetime | None]:
    """Every notification this admin may see and has not switched off,
    most severe first, then newest first; plus their read time."""
    collector = _Collector(db, v)
    enabled, prefs = await _in_app_enabled(db, v.admin_id)
    if _TAB.system in enabled:
        await collector.system()
    await collector.compliance()
    if v.at_least(_L.support):
        if _TAB.queues in enabled:
            await collector.queues()
        await collector.security()
    if v.at_least(_L.manager) and _TAB.approvals in enabled:
        await collector.approvals()
    read_at = ms._opt_aware(prefs.notifications_read_at) if prefs is not None else None
    items = [
        AdminNotification(
            key=i.key,
            category=i.category,
            severity=i.severity,
            title=i.title,
            detail=i.detail,
            count=i.count,
            link=i.link,
            occurred_at=i.occurred_at,
            unread=read_at is None or i.occurred_at > read_at,
        )
        for i in collector.items
    ]
    items.sort(key=lambda x: (_SEVERITY_RANK[x.severity], -x.occurred_at.timestamp()))
    return items, read_at


def top_alerts(items: list[AdminNotification]) -> list[AdminNotification]:
    """The dashboard strip: critical and medium only, at most six."""
    return [i for i in items if i.severity != _SEV.low][:MAX_ALERTS]


async def list_notifications(
    db: AsyncSession, ctx: AdminContext, category: AdminNotificationTab | None
) -> AdminNotificationPage:
    v = viewer(ctx)
    items, read_at = await collect(db, v)
    counts = {"all": len(items), **{t.value: 0 for t in AdminNotificationTab}}
    for item in items:
        counts[item.category.value] += 1
    shown = items if category is None else [i for i in items if i.category == category]
    return AdminNotificationPage(
        items=shown,
        counts=counts,
        unread=sum(1 for i in items if i.unread),
        read_at=read_at,
        generated_at=v.now,
    )


async def mark_all_read(db: AsyncSession, ctx: AdminContext) -> AdminNotificationPage:
    """Set your own read time to now (audited like a preference change)."""
    await write_guard(ctx)
    admin_id = ctx.user.id
    now = _now()
    row = await admin_preferences_service._row(db, admin_id, lock=True)
    if row is None:
        candidate = AdminPreferences(
            admin_id=admin_id,
            **admin_preferences_service._defaults(),
            created_at=now,
            updated_at=now,
        )
        try:
            async with db.begin_nested():
                db.add(candidate)
                await db.flush()
            row = candidate
        except IntegrityError:
            # Created by a concurrent request of the same admin: use it.
            row = await admin_preferences_service._row(db, admin_id, lock=True)
            if row is None:
                raise
    before = ms._opt_aware(row.notifications_read_at)
    row.notifications_read_at = now
    row.updated_at = now
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.admin_notifications_read,
        permission=READ_PERMISSION,
        target_type=AuditTargetType.admin_member,
        target_id=admin_id,
        target_field="notifications_read_at",
        before=audit_service.snapshot({"notifications_read_at": before}),
        after=audit_service.snapshot({"notifications_read_at": now}),
    )
    await db.commit()
    return await list_notifications(db, ctx, None)


# ------------------------------------------------------------------ next task


def _mine_or_free(column: Any, me: uuid.UUID) -> ColumnElement[bool]:
    return or_(column.is_(None), column == me)


async def next_up(db: AsyncSession, v: _Viewer) -> list[AdminNextUpItem] | None:
    """Up to five items the admin can work on now, soonest due first.
    Null below support: an analyst cannot act on any queue."""
    if not v.at_least(_L.support):
        return None
    me = v.admin_id
    items: list[AdminNextUpItem] = []
    window = _verification_window()

    vf = Verification
    for vrow in (
        await db.execute(
            select(vf)
            .where(_verification_pending())
            .order_by(vf.sla_due_at.asc().nulls_last(), vf.submitted_at.asc())
            .limit(MAX_NEXT_UP)
        )
    ).scalars():
        items.append(
            AdminNextUpItem(
                kind="verification",
                id=vrow.id,
                queue="Verifications",
                title=f"{vrow.verification_type.replace('_', ' ').capitalize()} verification",
                subject=vrow.applicant_name,
                priority=vrow.risk,
                waiting_since=ms._aware(vrow.submitted_at),
                due_at=ms._opt_aware(vrow.sla_due_at),
                target_hours=_hours(window),
                assigned_to_me=False,
                link=f"/admin/verifications/{vrow.verification_type}/{vrow.id}",
            )
        )

    mc = ModerationCase
    for mrow in (
        await db.execute(
            select(mc)
            .where(_moderation_active(), _mine_or_free(mc.assigned_to, me))
            .order_by(mc.sla_due_at.asc().nulls_last(), mc.created_at.asc())
            .limit(MAX_NEXT_UP)
        )
    ).scalars():
        items.append(
            AdminNextUpItem(
                kind="moderation_case",
                id=mrow.id,
                queue="Moderation",
                title=f"Moderation case: {mrow.subject_type.replace('_', ' ')}",
                subject=mrow.subject_label,
                priority=mrow.priority,
                waiting_since=ms._aware(mrow.created_at),
                due_at=ms._opt_aware(mrow.sla_due_at),
                target_hours=_hours(SLA_WINDOWS[CasePriority(mrow.priority)]),
                assigned_to_me=mrow.assigned_to == me,
                link=f"/admin/moderation/{mrow.id}",
            )
        )

    t = SupportTicket
    windows = sla_windows()
    for trow in (
        await db.execute(
            select(t)
            .where(
                _ticket_open(),
                t.status != TicketStatus.pending,
                _mine_or_free(t.assigned_to, me),
            )
            .order_by(t.sla_target_at.asc().nulls_last(), t.created_at.asc())
            .limit(MAX_NEXT_UP)
        )
    ).scalars():
        items.append(
            AdminNextUpItem(
                kind="support_ticket",
                id=trow.id,
                queue="Support",
                title=f"Support ticket {trow.ticket_number}",
                subject=trow.subject,
                priority=trow.priority,
                waiting_since=ms._aware(trow.created_at),
                due_at=ms._opt_aware(trow.sla_target_at)
                if trow.first_response_at is None
                else None,
                target_hours=_hours(windows[trow.priority]),
                assigned_to_me=trow.assigned_to == me,
                link=f"/admin/support/{trow.id}",
            )
        )

    ap = ModerationAppeal
    for arow in (
        await db.execute(
            select(ap)
            .where(ap.status.in_(_APPEAL_PENDING), _mine_or_free(ap.assigned_to, me))
            .order_by(ap.created_at.asc())
            .limit(MAX_NEXT_UP)
        )
    ).scalars():
        items.append(
            AdminNextUpItem(
                kind="appeal",
                id=arow.id,
                queue="Appeals",
                title=f"Appeal of a {arow.original_decision} decision",
                subject=None,
                priority=arow.priority,
                waiting_since=ms._aware(arow.created_at),
                due_at=None,
                target_hours=None,
                assigned_to_me=arow.assigned_to == me,
                link=f"/admin/appeals?id={arow.id}",
            )
        )

    dp = Dispute
    for drow in (
        await db.execute(
            select(dp)
            .where(dp.status.in_(_DISPUTE_ACTIVE), _mine_or_free(dp.assigned_to, me))
            .order_by(dp.deadline.asc().nulls_last(), dp.created_at.asc())
            .limit(MAX_NEXT_UP)
        )
    ).scalars():
        items.append(
            AdminNextUpItem(
                kind="dispute",
                id=drow.id,
                queue="Disputes",
                title="Dispute",
                subject=drow.title,
                priority=None,
                waiting_since=ms._aware(drow.created_at),
                due_at=_day_start(drow.deadline) + timedelta(days=1) if drow.deadline else None,
                target_hours=None,
                assigned_to_me=drow.assigned_to == me,
                link=f"/admin/disputes?id={drow.id}",
            )
        )

    dr = DataRequest
    for qrow in (
        await db.execute(
            select(dr)
            .where(_data_request_open(), _mine_or_free(dr.assigned_to, me))
            .order_by(dr.due_at.asc())
            .limit(MAX_NEXT_UP)
        )
    ).scalars():
        due = ms._aware(qrow.due_at)
        received = ms._aware(qrow.received_at)
        items.append(
            AdminNextUpItem(
                kind="data_request",
                id=qrow.id,
                queue="Data requests",
                title=f"{str(qrow.request_type).replace('_', ' ').capitalize()} request",
                subject=None,
                priority=str(qrow.priority),
                waiting_since=received,
                due_at=due,
                target_hours=_hours(due - received),
                assigned_to_me=qrow.assigned_to == me,
                link=f"/admin/data-requests/{qrow.id}",
            )
        )

    if v.at_least(_L.manager):
        r = AiReview
        claimable = and_(
            r.status == AiReviewStatus.open,
            or_(r.requested_by.is_(None), r.requested_by != me),
        )
        mine = and_(r.status == AiReviewStatus.in_review, r.reviewer_id == me)
        for rrow in (
            await db.execute(
                select(r)
                .where(or_(claimable, mine))
                .order_by(r.sla_deadline.asc())
                .limit(MAX_NEXT_UP)
            )
        ).scalars():
            submitted = ms._aware(rrow.submitted_at)
            deadline = ms._aware(rrow.sla_deadline)
            items.append(
                AdminNextUpItem(
                    kind="ai_review",
                    id=rrow.id,
                    queue="AI quality",
                    title="AI output review",
                    subject=rrow.category,
                    priority=None,
                    waiting_since=submitted,
                    due_at=deadline,
                    target_hours=_hours(deadline - submitted),
                    assigned_to_me=rrow.reviewer_id == me,
                    link=f"/admin/ai-quality/reviews/{rrow.id}",
                )
            )

    far = datetime.max.replace(tzinfo=UTC)
    items.sort(key=lambda i: (i.due_at or far, i.waiting_since))
    return items[:MAX_NEXT_UP]
