"""Support tickets (Step 15h).

Requester side (signed-in users only, plan H4):
- A user raises a ticket in the app (``channel = in_app``) with a subject,
  a first message, an optional active category and an optional
  organization they are an active member of (422 otherwise). Priority
  starts at ``normal``; staff triage it. Rate limited, and at most
  ``SUPPORT_MAX_OPEN_TICKETS`` unresolved tickets per user (409
  ``TICKET_LIMIT``).
- Users only ever see their own tickets (anyone else's is 404) and never
  see internal notes or staff names.
- A reply from the requester moves ``pending`` / ``resolved`` back to
  ``open``. ``closed`` is final (409 for everyone).

Staff side:
- Support staff read and answer tickets, add internal notes, change status,
  priority and category, take or release a ticket and claim the next one.
  Assigning someone else needs a manager (403).
- The first staff reply (not a note) sets ``first_response_at`` and moves
  ``new`` to ``open``. The first-response target is set from the priority
  (``SUPPORT_SLA_*_HOURS``) and recomputed when the priority changes before
  the first reply. ``sla_state`` is computed on read (plan H2).
- Nobody handles a ticket they raised themselves (409 ``SELF_ACTION``).
- Every staff write records one ``audit_events`` row (category
  ``admin_action``) in the same transaction. Message text is not copied
  into the audit log (only its id, kind and length). Reads are not audited.
"""

import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.exceptions import (
    INVALID_STATE,
    SELF_ACTION,
    conflict,
    not_found,
    rate_limited,
    validation_error,
)
from app.models.audit import AuditAction, AuditTargetType
from app.models.organization import Organization
from app.models.support import (
    SLA_AT_RISK_SHARE,
    TICKET_DONE,
    TICKET_OPEN,
    SupportChannel,
    SupportTicket,
    SupportTicketCategory,
    SupportTicketMessage,
    TicketPriority,
    TicketSlaState,
    TicketStatus,
)
from app.models.user import ReviewState, User, UserRole, UserRoleRow
from app.schemas.support import (
    PREVIEW_MAX,
    AdminTicketCounts,
    AdminTicketDetail,
    AdminTicketListItem,
    AdminTicketMessage,
    AdminTicketPage,
    MyTicketDetail,
    MyTicketListItem,
    MyTicketMessage,
    MyTicketPage,
    StaffTicketMessage,
    TicketCategoryList,
    TicketCategoryRef,
    TicketCreate,
    TicketReply,
    TicketRequester,
    TicketSla,
    TicketUpdate,
)
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard
from app.services.rate_limiter import rate_limiter

ms = moderation_service

PERM_WORK = "support.work"
PERM_ASSIGN = "support.assign"
TICKET_LIMIT = "TICKET_LIMIT"

TicketSort = Literal["sla_asc", "created_desc", "updated_desc", "priority_desc"]

# Reference data for scripts/bootstrap_support_categories.py (plan H10):
# the keys the /admin/support page already filters on.
DEFAULT_CATEGORIES: tuple[tuple[str, str], ...] = (
    ("category_payments_billing", "Payments & billing"),
    ("category_startup_account", "Account access"),
    ("category_verification", "Verification"),
    ("category_safety_scams", "Safety & scams"),
    ("category_product_help", "Product help"),
    ("category_hiring_applications", "Hiring & offers"),
    ("category_privacy_data_rights", "Privacy & DPDP"),
    ("category_security", "Security"),
)

_OPEN = [s.value for s in TICKET_OPEN]
_DONE = [s.value for s in TICKET_DONE]
# Waiting on staff: what claim-next picks from.
_STAFF_TURN = [TicketStatus.new.value, TicketStatus.open.value, TicketStatus.escalated.value]
_PRIORITY_RANK = {"low": 0, "normal": 1, "high": 2, "urgent": 3}
# No 0/O/1/I: ticket numbers are read out over the phone.
_NUMBER_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _now() -> datetime:
    return datetime.now(UTC)


def _field_error(loc: list[str | int], message: str) -> Exception:
    return validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )


async def seed_categories(db: AsyncSession) -> int:
    """Idempotent bootstrap of the ticket categories (plan H10)."""
    existing = set((await db.execute(select(SupportTicketCategory.key))).scalars())
    added = 0
    for key, label in DEFAULT_CATEGORIES:
        if key not in existing:
            db.add(SupportTicketCategory(key=key, label=label, is_active=True))
            added += 1
    if added:
        await db.commit()
    return added


# ------------------------------------------------------------------ SLA


def sla_windows() -> dict[str, timedelta]:
    s = get_settings()
    return {
        TicketPriority.urgent.value: timedelta(hours=s.SUPPORT_SLA_URGENT_HOURS),
        TicketPriority.high.value: timedelta(hours=s.SUPPORT_SLA_HIGH_HOURS),
        TicketPriority.normal.value: timedelta(hours=s.SUPPORT_SLA_NORMAL_HOURS),
        TicketPriority.low.value: timedelta(hours=s.SUPPORT_SLA_LOW_HOURS),
    }


def sla_state(t: SupportTicket, now: datetime) -> TicketSlaState | None:
    """First-response SLA. Met or breached once staff replied; paused while
    waiting on the requester; none for a ticket closed without a reply."""
    if t.sla_target_at is None:
        return None
    target = ms._aware(t.sla_target_at)
    if t.first_response_at is not None:
        first = ms._aware(t.first_response_at)
        return TicketSlaState.met if first <= target else TicketSlaState.breached
    if t.status in _DONE:
        return None
    if t.status == TicketStatus.pending:
        return TicketSlaState.paused
    if target < now:
        return TicketSlaState.breached
    if target - now < sla_windows()[t.priority] * SLA_AT_RISK_SHARE:
        return TicketSlaState.at_risk
    return TicketSlaState.on_track


def _sla_sql(state: TicketSlaState, now: datetime) -> ColumnElement[bool]:
    t = SupportTicket
    responded = t.first_response_at.is_not(None)
    waiting = and_(
        t.first_response_at.is_(None),
        t.status.in_(_OPEN),
        t.status != TicketStatus.pending,
        t.sla_target_at.is_not(None),
    )
    at_risk = or_(
        *[
            and_(t.priority == p, t.sla_target_at < now + w * SLA_AT_RISK_SHARE)
            for p, w in sla_windows().items()
        ]
    )
    if state == TicketSlaState.met:
        return and_(responded, t.first_response_at <= t.sla_target_at)
    if state == TicketSlaState.paused:
        return and_(t.first_response_at.is_(None), t.status == TicketStatus.pending)
    if state == TicketSlaState.breached:
        return or_(
            and_(responded, t.first_response_at > t.sla_target_at),
            and_(waiting, t.sla_target_at < now),
        )
    if state == TicketSlaState.at_risk:
        return and_(waiting, t.sla_target_at >= now, at_risk)
    return and_(waiting, t.sla_target_at >= now, ~at_risk)


# ------------------------------------------------------------------ helpers


def _ticket_number(now: datetime) -> str:
    suffix = "".join(secrets.choice(_NUMBER_ALPHABET) for _ in range(6))
    return f"TCK-{now.year}-{suffix}"


async def _new_number(db: AsyncSession, now: datetime) -> str:
    for _ in range(8):
        number = _ticket_number(now)
        taken = await db.scalar(
            select(SupportTicket.id).where(SupportTicket.ticket_number == number)
        )
        if taken is None:
            return number
    raise conflict("Could not allocate a ticket number. Please try again.")  # pragma: no cover


async def _primary_role(db: AsyncSession, user_id: uuid.UUID) -> str | None:
    rows = (
        await db.execute(
            select(UserRoleRow.role, UserRoleRow.is_primary)
            .where(UserRoleRow.user_id == user_id, UserRoleRow.revoked_at.is_(None))
            .order_by(UserRoleRow.is_primary.desc(), UserRoleRow.role)
        )
    ).all()
    return str(UserRole(rows[0][0]).value) if rows else None


async def _limit(user: User, kind: Literal["ticket", "reply"]) -> None:
    s = get_settings()
    if kind == "ticket":
        ok = await rate_limiter.check(
            f"support_ticket:{user.id}", s.SUPPORT_TICKET_LIMIT, s.SUPPORT_TICKET_WINDOW_SECONDS
        )
        message = "Too many support tickets. Please try again later."
    else:
        ok = await rate_limiter.check(
            f"support_reply:{user.id}", s.SUPPORT_REPLY_LIMIT, s.SUPPORT_REPLY_WINDOW_SECONDS
        )
        message = "Too many replies. Please try again later."
    if not ok:
        raise rate_limited(message)


async def _active_category(
    db: AsyncSession, category_id: uuid.UUID | None, field: str = "category_id"
) -> SupportTicketCategory | None:
    if category_id is None:
        return None
    found = await db.get(SupportTicketCategory, category_id)
    if found is None or not found.is_active:
        raise _field_error([field], "Unknown category.")
    return found


async def _categories(
    db: AsyncSession, ids: set[uuid.UUID | None]
) -> dict[uuid.UUID, TicketCategoryRef]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = await db.execute(
        select(SupportTicketCategory).where(SupportTicketCategory.id.in_(wanted))
    )
    return {c.id: TicketCategoryRef(id=c.id, key=c.key, label=c.label) for c in rows.scalars()}


async def list_categories(db: AsyncSession) -> TicketCategoryList:
    rows = await db.execute(
        select(SupportTicketCategory)
        .where(SupportTicketCategory.is_active.is_(True))
        .order_by(SupportTicketCategory.label)
    )
    return TicketCategoryList(
        items=[TicketCategoryRef(id=c.id, key=c.key, label=c.label) for c in rows.scalars()]
    )


def _add_message(
    db: AsyncSession,
    t: SupportTicket,
    author_id: uuid.UUID,
    body: str,
    *,
    from_staff: bool,
    internal: bool = False,
    now: datetime,
) -> SupportTicketMessage:
    m = SupportTicketMessage(
        id=uuid.uuid4(),
        ticket_id=t.id,
        author_id=author_id,
        from_staff=from_staff,
        is_internal=internal,
        body=body,
        created_at=now,
    )
    db.add(m)
    t.updated_at = now
    return m


# ------------------------------------------------------------------ requester side


def _my_item(t: SupportTicket, cats: dict[uuid.UUID, TicketCategoryRef]) -> dict[str, Any]:
    return {
        "id": t.id,
        "ticket_number": t.ticket_number,
        "subject": t.subject,
        "category": cats.get(t.category_id) if t.category_id else None,
        "status": TicketStatus(t.status),
        "created_at": ms._aware(t.created_at),
        "updated_at": ms._aware(t.updated_at),
    }


async def _my_ticket_or_404(
    db: AsyncSession, user: User, ticket_id: uuid.UUID, *, lock: bool = False
) -> SupportTicket:
    query = (
        select(SupportTicket)
        .where(SupportTicket.id == ticket_id, SupportTicket.requester_id == user.id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Ticket not found.")
    return found


async def get_my_ticket(db: AsyncSession, user: User, ticket_id: uuid.UUID) -> MyTicketDetail:
    t = await _my_ticket_or_404(db, user, ticket_id)
    cats = await _categories(db, {t.category_id})
    messages = (
        await db.execute(
            select(SupportTicketMessage)
            .where(
                SupportTicketMessage.ticket_id == t.id,
                SupportTicketMessage.is_internal.is_(False),
            )
            .order_by(SupportTicketMessage.created_at, SupportTicketMessage.id)
        )
    ).scalars()
    return MyTicketDetail(
        **_my_item(t, cats),
        organization_id=t.requester_org,
        messages=[
            MyTicketMessage(
                id=m.id, from_staff=m.from_staff, body=m.body, created_at=ms._aware(m.created_at)
            )
            for m in messages
        ],
    )


async def list_my_tickets(
    db: AsyncSession,
    user: User,
    *,
    status: TicketStatus | None,
    open_only: bool,
    limit: int,
    offset: int,
) -> MyTicketPage:
    conds: list[ColumnElement[bool]] = [SupportTicket.requester_id == user.id]
    if status is not None:
        conds.append(SupportTicket.status == status)
    if open_only:
        conds.append(SupportTicket.status.in_(_OPEN))
    total = await db.scalar(select(func.count()).select_from(SupportTicket).where(*conds))
    rows = list(
        (
            await db.execute(
                select(SupportTicket)
                .where(*conds)
                .order_by(SupportTicket.updated_at.desc(), SupportTicket.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    cats = await _categories(db, {t.category_id for t in rows})
    return MyTicketPage(
        items=[MyTicketListItem(**_my_item(t, cats)) for t in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def create_ticket(db: AsyncSession, user: User, payload: TicketCreate) -> MyTicketDetail:
    await _limit(user, "ticket")
    category = await _active_category(db, payload.category_id)
    if payload.organization_id is not None and not await ms._is_active_member(
        db, payload.organization_id, user.id
    ):
        raise _field_error(["organization_id"], "You are not a member of this organization.")
    open_count = await db.scalar(
        select(func.count())
        .select_from(SupportTicket)
        .where(SupportTicket.requester_id == user.id, SupportTicket.status.in_(_OPEN))
    )
    if int(open_count or 0) >= get_settings().SUPPORT_MAX_OPEN_TICKETS:
        raise conflict(
            "You have too many open tickets. Please wait for a reply on the ones you have.",
            TICKET_LIMIT,
        )
    now = _now()
    priority = TicketPriority.normal
    t = SupportTicket(
        id=uuid.uuid4(),
        ticket_number=await _new_number(db, now),
        requester_id=user.id,
        requester_org=payload.organization_id,
        requester_role=await _primary_role(db, user.id),
        channel=SupportChannel.in_app,
        subject=payload.subject,
        category_id=category.id if category is not None else None,
        priority=priority,
        status=TicketStatus.new,
        sla_target_at=now + sla_windows()[priority],
        created_at=now,
        updated_at=now,
    )
    db.add(t)
    await db.flush()
    _add_message(db, t, user.id, payload.body, from_staff=False, now=now)
    await db.commit()
    return await get_my_ticket(db, user, t.id)


async def reply_my_ticket(
    db: AsyncSession, user: User, ticket_id: uuid.UUID, payload: TicketReply
) -> MyTicketDetail:
    await _limit(user, "reply")
    t = await _my_ticket_or_404(db, user, ticket_id, lock=True)
    if t.status == TicketStatus.closed:
        raise conflict("This ticket is closed. Please open a new one.", INVALID_STATE)
    now = _now()
    _add_message(db, t, user.id, payload.body, from_staff=False, now=now)
    if t.status in (TicketStatus.pending, TicketStatus.resolved):
        t.status = TicketStatus.open
        t.resolved_at = None
    await db.commit()
    return await get_my_ticket(db, user, t.id)


# ------------------------------------------------------------------ staff reads


async def _admin_items(
    db: AsyncSession, tickets: list[SupportTicket], now: datetime
) -> list[dict[str, Any]]:
    user_ids = {t.requester_id for t in tickets if t.requester_id}
    org_ids = {t.requester_org for t in tickets if t.requester_org}
    users = (
        {u.id: u for u in (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars()}
        if user_ids
        else {}
    )
    orgs = (
        dict(
            (
                await db.execute(
                    select(Organization.id, Organization.name).where(Organization.id.in_(org_ids))
                )
            ).all()
        )
        if org_ids
        else {}
    )
    cats = await _categories(db, {t.category_id for t in tickets})
    people = await ms._people(db, {t.assigned_to for t in tickets})
    first: dict[uuid.UUID, str] = {}
    ids = [t.id for t in tickets]
    if ids:
        earliest = (
            select(
                SupportTicketMessage.ticket_id,
                func.min(SupportTicketMessage.created_at).label("at"),
            )
            .where(
                SupportTicketMessage.ticket_id.in_(ids),
                SupportTicketMessage.from_staff.is_(False),
            )
            .group_by(SupportTicketMessage.ticket_id)
            .subquery()
        )
        rows = await db.execute(
            select(SupportTicketMessage.ticket_id, SupportTicketMessage.body)
            .join(
                earliest,
                and_(
                    earliest.c.ticket_id == SupportTicketMessage.ticket_id,
                    earliest.c.at == SupportTicketMessage.created_at,
                ),
            )
            .where(SupportTicketMessage.from_staff.is_(False))
        )
        for ticket_id, body in rows.all():
            first.setdefault(ticket_id, ms._clip(body, PREVIEW_MAX) or "")
    out = []
    for t in tickets:
        user = users.get(t.requester_id) if t.requester_id else None
        out.append(
            {
                "id": t.id,
                "ticket_number": t.ticket_number,
                "channel": t.channel,
                "subject": t.subject,
                "requester": TicketRequester(
                    id=t.requester_id,
                    display_name=user.display_name if user is not None else None,
                    email=user.primary_email if user is not None else None,
                    role=UserRole(t.requester_role) if t.requester_role else None,
                    verified=user is not None and user.verification == ReviewState.verified,
                    organization_id=t.requester_org,
                    organization_name=orgs.get(t.requester_org) if t.requester_org else None,
                ),
                "category": cats.get(t.category_id) if t.category_id else None,
                "priority": TicketPriority(t.priority),
                "status": TicketStatus(t.status),
                "sla": TicketSla(
                    state=sla_state(t, now),
                    target_at=ms._opt_aware(t.sla_target_at),
                ),
                "assigned_to": people.get(t.assigned_to) if t.assigned_to else None,
                "first_message": first.get(t.id),
                "first_response_at": ms._opt_aware(t.first_response_at),
                "resolved_at": ms._opt_aware(t.resolved_at),
                "created_at": ms._aware(t.created_at),
                "updated_at": ms._aware(t.updated_at),
            }
        )
    return out


async def _counts(db: AsyncSession, me: uuid.UUID, now: datetime) -> AdminTicketCounts:
    t = SupportTicket

    def _count(cond: ColumnElement[bool]) -> Any:
        return select(func.count()).select_from(t).where(cond).scalar_subquery()

    is_open = t.status.in_(_OPEN)
    row = (
        await db.execute(
            select(
                _count(is_open),
                _count(t.status == TicketStatus.new),
                _count(t.status == TicketStatus.pending),
                _count(t.status == TicketStatus.on_hold),
                _count(t.status == TicketStatus.escalated),
                _count(and_(is_open, t.assigned_to.is_(None))),
                _count(and_(is_open, t.assigned_to == me)),
                _count(and_(is_open, _sla_sql(TicketSlaState.breached, now))),
                _count(and_(t.status.in_(_DONE), t.resolved_at >= now - timedelta(days=7))),
            )
        )
    ).one()
    responded = await db.execute(
        select(t.created_at, t.first_response_at).where(
            t.first_response_at.is_not(None), t.created_at >= now - timedelta(days=30)
        )
    )
    hours = [
        (ms._aware(done) - ms._aware(opened)).total_seconds() / 3600
        for opened, done in responded.all()
        if done is not None
    ]
    return AdminTicketCounts(
        open=row[0],
        new=row[1],
        pending=row[2],
        on_hold=row[3],
        escalated=row[4],
        unassigned=row[5],
        mine=row[6],
        sla_breached=row[7],
        resolved_last_7_days=row[8],
        avg_first_response_hours_30d=round(sum(hours) / len(hours), 1) if hours else None,
    )


async def list_tickets(
    db: AsyncSession,
    *,
    me: uuid.UUID,
    status: TicketStatus | None,
    open_only: bool,
    priority: TicketPriority | None,
    category_id: uuid.UUID | None,
    sla: TicketSlaState | None,
    assigned: Literal["me", "unassigned"] | None,
    requester_id: uuid.UUID | None,
    q: str | None,
    sort: TicketSort,
    limit: int,
    offset: int,
) -> AdminTicketPage:
    now = _now()
    t = SupportTicket
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(t.status == status)
    if open_only:
        conds.append(t.status.in_(_OPEN))
    if priority is not None:
        conds.append(t.priority == priority)
    if category_id is not None:
        conds.append(t.category_id == category_id)
    if sla is not None:
        conds.append(_sla_sql(sla, now))
    if assigned == "me":
        conds.append(t.assigned_to == me)
    elif assigned == "unassigned":
        conds.append(t.assigned_to.is_(None))
    if requester_id is not None:
        conds.append(t.requester_id == requester_id)
    if q:
        like = ms._like(q)
        by_email = select(User.id).where(func.lower(User.primary_email).like(like, escape="\\"))
        conds.append(
            or_(
                func.lower(t.subject).like(like, escape="\\"),
                func.lower(t.ticket_number).like(like, escape="\\"),
                t.requester_id.in_(by_email),
            )
        )
    total = await db.scalar(select(func.count()).select_from(t).where(*conds))
    order: list[Any]
    if sort == "created_desc":
        order = [t.created_at.desc()]
    elif sort == "updated_desc":
        order = [t.updated_at.desc()]
    elif sort == "priority_desc":
        rank = case(_PRIORITY_RANK, value=t.priority, else_=0)
        order = [rank.desc(), t.created_at.asc()]
    else:
        order = [t.sla_target_at.is_(None), t.sla_target_at.asc()]
    tickets = list(
        (
            await db.execute(
                select(t).where(*conds).order_by(*order, t.id).limit(limit).offset(offset)
            )
        ).scalars()
    )
    return AdminTicketPage(
        items=[AdminTicketListItem(**i) for i in await _admin_items(db, tickets, now)],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _counts(db, me, now),
    )


async def _ticket_or_404(
    db: AsyncSession, ticket_id: uuid.UUID, *, lock: bool = False
) -> SupportTicket:
    query = (
        select(SupportTicket)
        .where(SupportTicket.id == ticket_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Ticket not found.")
    return found


async def get_ticket(db: AsyncSession, ticket_id: uuid.UUID) -> AdminTicketDetail:
    t = await _ticket_or_404(db, ticket_id)
    item = (await _admin_items(db, [t], _now()))[0]
    messages = list(
        (
            await db.execute(
                select(SupportTicketMessage)
                .where(SupportTicketMessage.ticket_id == t.id)
                .order_by(SupportTicketMessage.created_at, SupportTicketMessage.id)
            )
        ).scalars()
    )
    people = await ms._people(db, {m.author_id for m in messages})
    return AdminTicketDetail(
        **item,
        messages=[
            AdminTicketMessage(
                id=m.id,
                from_staff=m.from_staff,
                internal=m.is_internal,
                author=people.get(m.author_id) if m.author_id else None,
                body=m.body,
                created_at=ms._aware(m.created_at),
            )
            for m in messages
        ],
        history=await ms.target_history(db, AuditTargetType.support_ticket, t.id),
    )


# ------------------------------------------------------------------ staff writes


def _state(t: SupportTicket) -> dict[str, Any]:
    return {
        "status": t.status,
        "priority": t.priority,
        "category_id": t.category_id,
        "assigned_to": t.assigned_to,
        "sla_target_at": t.sla_target_at,
    }


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    t: SupportTicket,
    *,
    permission: str,
    reason: str | None,
    field: str | None,
    before: dict[str, Any] | None,
    after: dict[str, Any],
) -> None:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=AuditTargetType.support_ticket,
        target_id=t.id,
        target_field=field,
        org_id=t.requester_org,
        reason=reason,
        before=audit_service.snapshot(before) if before is not None else None,
        after=audit_service.snapshot(after),
    )


async def _writable(db: AsyncSession, ctx: AdminContext, ticket_id: uuid.UUID) -> SupportTicket:
    await write_guard(ctx)
    t = await _ticket_or_404(db, ticket_id, lock=True)
    if t.requester_id == ctx.user.id:
        raise conflict("You cannot handle a ticket you raised.", SELF_ACTION)
    if t.status == TicketStatus.closed:
        raise conflict("The ticket is closed.", INVALID_STATE)
    return t


def _set_status(t: SupportTicket, status: str, now: datetime) -> None:
    if status == TicketStatus.resolved:
        t.resolved_at = now
    elif status == TicketStatus.closed:
        t.resolved_at = t.resolved_at or now
    else:
        t.resolved_at = None
    t.status = status


async def update_ticket(
    db: AsyncSession, ctx: AdminContext, ticket_id: uuid.UUID, payload: TicketUpdate
) -> AdminTicketDetail:
    t = await _writable(db, ctx, ticket_id)
    given = payload.model_fields_set - {"reason"}
    before = _state(t)
    now = _now()
    permission = PERM_WORK
    if "assignee_id" in given and payload.assignee_id != t.assigned_to:
        mine = {None, ctx.user.id}
        if not (payload.assignee_id in mine and t.assigned_to in mine):
            permission = PERM_ASSIGN
            ms._require_manager(
                ctx,
                "Only managers can assign a ticket to someone else or take over a "
                "colleague's ticket.",
            )
        if payload.assignee_id is not None:
            await ms.check_assignee(db, payload.assignee_id, "Tickets")
        t.assigned_to = payload.assignee_id
    if "category_id" in given:
        category = await _active_category(db, payload.category_id)
        t.category_id = category.id if category is not None else None
    if "priority" in given and payload.priority is not None:
        t.priority = payload.priority
        if t.first_response_at is None:
            t.sla_target_at = ms._aware(t.created_at) + sla_windows()[t.priority]
    if "status" in given and payload.status is not None and payload.status != t.status:
        _set_status(t, payload.status, now)
    after = _state(t)
    changed = {
        k for k in after if audit_service.snapshot(after[k]) != audit_service.snapshot(before[k])
    }
    if not changed:
        raise conflict("Nothing would change.", INVALID_STATE)
    t.updated_at = now
    await _audit(
        db,
        ctx,
        AuditAction.support_ticket_updated,
        t,
        permission=permission,
        reason=payload.reason,
        field=",".join(sorted(changed)),
        before={k: before[k] for k in sorted(changed)},
        after={k: after[k] for k in sorted(changed)},
    )
    await db.commit()
    return await get_ticket(db, t.id)


async def add_staff_message(
    db: AsyncSession, ctx: AdminContext, ticket_id: uuid.UUID, payload: StaffTicketMessage
) -> AdminTicketDetail:
    t = await _writable(db, ctx, ticket_id)
    now = _now()
    before = _state(t) | {"first_response_at": t.first_response_at}
    m = _add_message(
        db, t, ctx.user.id, payload.body, from_staff=True, internal=payload.internal, now=now
    )
    if not payload.internal:
        if t.first_response_at is None:
            t.first_response_at = now
        if t.status == TicketStatus.new:
            t.status = TicketStatus.open
    await db.flush()
    after = _state(t) | {"first_response_at": t.first_response_at}
    changed = sorted(
        k for k in after if audit_service.snapshot(after[k]) != audit_service.snapshot(before[k])
    )
    await _audit(
        db,
        ctx,
        AuditAction.support_ticket_replied,
        t,
        permission=PERM_WORK,
        reason=None,
        field="internal_note" if payload.internal else "reply",
        before={k: before[k] for k in changed} if changed else None,
        after={
            "message_id": m.id,
            "internal": payload.internal,
            "length": len(payload.body),
            **{k: after[k] for k in changed},
        },
    )
    await db.commit()
    return await get_ticket(db, t.id)


async def claim_next(db: AsyncSession, ctx: AdminContext) -> AdminTicketDetail:
    """Take the unassigned ticket waiting on staff with the earliest SLA
    target (never one you raised). 404 when the queue is empty."""
    await write_guard(ctx)
    query = (
        select(SupportTicket)
        .where(
            SupportTicket.assigned_to.is_(None),
            SupportTicket.status.in_(_STAFF_TURN),
            or_(
                SupportTicket.requester_id.is_(None),
                SupportTicket.requester_id != ctx.user.id,
            ),
        )
        .order_by(
            SupportTicket.sla_target_at.is_(None),
            SupportTicket.sla_target_at.asc(),
            SupportTicket.created_at.asc(),
            SupportTicket.id,
        )
        .limit(1)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    )
    t = (await db.execute(query)).scalar_one_or_none()
    if t is None:
        raise not_found("No unassigned tickets are waiting.")
    t.assigned_to = ctx.user.id
    t.updated_at = _now()
    await _audit(
        db,
        ctx,
        AuditAction.support_ticket_updated,
        t,
        permission=PERM_WORK,
        reason="Claimed the next ticket in the queue.",
        field="assigned_to",
        before={"assigned_to": None},
        after={"assigned_to": ctx.user.id},
    )
    await db.commit()
    return await get_ticket(db, t.id)
