"""Disputes between users and organizations (Step 15f), admin-only (D5).

- Support staff record disputes (an email to support, a complaint about an
  offer or a mentorship), work them (status open / in_review /
  awaiting_info, deadline, amount, details) and take or drop them
  themselves. A manager assigns others and resolves.
- Each side is exactly one user or one organization; they must differ.
  With a context (offer, hire, mentorship, deliverable) the two parties
  must be the two sides of it, in either order (422 otherwise): offer and
  hire are the employer organization and the candidate, mentorship and
  deliverable are the startup organization and the mentor. Unknown or
  deleted parties and contexts are 422 on the field, never 404, so the
  body cannot be used to probe ids from a different route.
- Nobody handles a dispute they or their organization are a party to (409
  ``SELF_ACTION``).
- No escrow exists (D6): resolving records an outcome and the resolution
  text; no money moves. A resolved dispute is final (409 on any change).
- Every write records one ``audit_events`` row (category ``moderation``)
  in the same transaction; reads are not audited (as for 15e cases).
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Literal

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import (
    INVALID_STATE,
    SELF_ACTION,
    conflict,
    not_found,
    validation_error,
)
from app.models.appeal import DISPUTE_ACTIVE, Dispute, DisputeContext, DisputeOutcome
from app.models.audit import AuditAction, AuditTargetType
from app.models.deliverable import MentorDeliverable
from app.models.hire import Hire
from app.models.job import Job
from app.models.job_application import JobApplication
from app.models.mentorship import Mentorship
from app.models.moderation import CaseStatus
from app.models.offer import JobOffer
from app.models.organization import MemberStatus, Organization, OrganizationMember
from app.models.user import AccountStatus, User
from app.schemas.dispute import (
    AdminDisputeCounts,
    AdminDisputeDetail,
    AdminDisputeListItem,
    AdminDisputePage,
    DisputeContextRef,
    DisputeCreate,
    DisputeResolve,
    DisputeUpdate,
    PartyIn,
    PartyRef,
)
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard

ms = moderation_service

PERM_MANAGE = "disputes.manage"
PERM_RESOLVE = "disputes.resolve"

DisputeSort = Literal["created_desc", "created_asc", "deadline_asc", "amount_desc"]
_ACTIVE = [s.value for s in DISPUTE_ACTIVE]
Party = tuple[Literal["user", "organization"], uuid.UUID]


def _now() -> datetime:
    return datetime.now(UTC)


def _today() -> date:
    return _now().date()


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _field_error(loc: list[str | int], message: str) -> Exception:
    return validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )


# ------------------------------------------------------------------ parties / context


async def _check_party(db: AsyncSession, party: PartyIn, loc: str) -> None:
    if party.type == "user":
        user = await db.get(User, party.id)
        if user is None or user.deleted_at is not None or user.status == AccountStatus.deleted:
            raise _field_error([loc, "id"], "Unknown user.")
    else:
        org = await db.get(Organization, party.id)
        if org is None or org.deleted_at is not None:
            raise _field_error([loc, "id"], "Unknown organization.")


@dataclass
class ContextSides:
    org_id: uuid.UUID
    user_id: uuid.UUID
    label: str | None


async def _context_sides(
    db: AsyncSession, ctype: DisputeContext | str, cid: uuid.UUID
) -> ContextSides | None:
    """The organization and the person on each side of a context, or None
    when it does not exist (or was deleted)."""
    ctype = DisputeContext(ctype)
    if ctype == DisputeContext.offer:
        row = (
            await db.execute(
                select(Job.org_id, JobApplication.applicant_id, JobOffer.title)
                .select_from(JobOffer)
                .join(JobApplication, JobApplication.id == JobOffer.application_id)
                .join(Job, Job.id == JobApplication.job_id)
                .where(JobOffer.id == cid, JobOffer.deleted_at.is_(None))
            )
        ).first()
    elif ctype == DisputeContext.hire:
        row = (
            await db.execute(
                select(Hire.org_id, Hire.user_id, Job.title)
                .select_from(Hire)
                .join(JobApplication, JobApplication.id == Hire.application_id)
                .join(Job, Job.id == JobApplication.job_id)
                .where(Hire.id == cid)
            )
        ).first()
    else:
        mentorship_id = cid
        label: str | None = None
        if ctype == DisputeContext.deliverable:
            found = (
                await db.execute(
                    select(MentorDeliverable.mentorship_id, MentorDeliverable.title).where(
                        MentorDeliverable.id == cid, MentorDeliverable.deleted_at.is_(None)
                    )
                )
            ).first()
            if found is None:
                return None
            mentorship_id, label = found
        mentor = aliased(User)
        m = (
            await db.execute(
                select(
                    Mentorship.startup_org_id,
                    Mentorship.mentor_id,
                    mentor.display_name,
                    Organization.name,
                )
                .join(mentor, mentor.id == Mentorship.mentor_id)
                .join(Organization, Organization.id == Mentorship.startup_org_id)
                .where(Mentorship.id == mentorship_id, Mentorship.deleted_at.is_(None))
            )
        ).first()
        if m is None:
            return None
        return ContextSides(m[0], m[1], label or f"{m[2]} × {m[3]}")
    if row is None:
        return None
    return ContextSides(row[0], row[1], row[2])


def _party(type_: str, id_: uuid.UUID) -> Party:
    return ("user", id_) if type_ == "user" else ("organization", id_)


async def _check_context(db: AsyncSession, payload: DisputeCreate) -> None:
    if payload.context_type is None or payload.context_id is None:
        return
    sides = await _context_sides(db, payload.context_type, payload.context_id)
    if sides is None:
        raise _field_error(["context_id"], f"Unknown {payload.context_type.value}.")
    expected = {("organization", sides.org_id), ("user", sides.user_id)}
    given = {
        _party(payload.claimant.type, payload.claimant.id),
        _party(payload.respondent.type, payload.respondent.id),
    }
    if given != expected:
        raise _field_error(
            ["context_id"],
            "The claimant and the respondent must be the two sides of this "
            f"{payload.context_type.value} (the organization and the person).",
        )


def _party_ids(d: Dispute) -> tuple[set[uuid.UUID], set[uuid.UUID]]:
    users = {i for i in (d.claimant_id, d.respondent_id) if i is not None}
    orgs = {i for i in (d.claimant_org_id, d.respondent_org_id) if i is not None}
    return users, orgs


async def _guard_party(
    db: AsyncSession, ctx: AdminContext, users: set[uuid.UUID], orgs: set[uuid.UUID]
) -> None:
    """409 when the staff member, or an organization they belong to, is a party."""
    me = ctx.user.id
    if me in users:
        raise conflict("You cannot handle a dispute you are a party to.", SELF_ACTION)
    if orgs:
        member = await db.scalar(
            select(OrganizationMember.id).where(
                OrganizationMember.user_id == me,
                OrganizationMember.org_id.in_(orgs),
                OrganizationMember.status == MemberStatus.active,
                OrganizationMember.deleted_at.is_(None),
            )
        )
        if member is not None:
            raise conflict(
                "You cannot handle a dispute your organization is a party to.", SELF_ACTION
            )


# ------------------------------------------------------------------ views


def _party_ref(
    user_id: uuid.UUID | None,
    org_id: uuid.UUID | None,
    users: dict[uuid.UUID, User],
    orgs: dict[uuid.UUID, Organization],
) -> PartyRef | None:
    if user_id is not None:
        user = users.get(user_id)
        return PartyRef(
            type="user",
            id=user_id,
            name=user.display_name if user is not None else None,
            email=user.primary_email if user is not None else None,
        )
    if org_id is not None:
        org = orgs.get(org_id)
        return PartyRef(type="organization", id=org_id, name=org.name if org else None)
    return None


async def _items(db: AsyncSession, disputes: list[Dispute]) -> list[dict[str, Any]]:
    user_ids = {i for d in disputes for i in (d.claimant_id, d.respondent_id) if i}
    org_ids = {i for d in disputes for i in (d.claimant_org_id, d.respondent_org_id) if i}
    users = (
        {u.id: u for u in (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars()}
        if user_ids
        else {}
    )
    orgs = (
        {
            o.id: o
            for o in (
                await db.execute(select(Organization).where(Organization.id.in_(org_ids)))
            ).scalars()
        }
        if org_ids
        else {}
    )
    people = await ms._people(db, {d.assigned_to for d in disputes})
    today = _today()
    out = []
    for d in disputes:
        context = None
        if d.context_type is not None and d.context_id is not None:
            sides = await _context_sides(db, d.context_type, d.context_id)
            context = DisputeContextRef(
                type=DisputeContext(d.context_type),
                id=d.context_id,
                label=sides.label if sides is not None else None,
            )
        out.append(
            {
                "id": d.id,
                "title": d.title,
                "claimant": _party_ref(d.claimant_id, d.claimant_org_id, users, orgs),
                "respondent": _party_ref(d.respondent_id, d.respondent_org_id, users, orgs),
                "context": context,
                "amount": d.amount,
                "currency": d.currency,
                "status": CaseStatus(d.status),
                "deadline": d.deadline,
                "overdue": d.status in _ACTIVE and d.deadline is not None and d.deadline < today,
                "assigned_to": people.get(d.assigned_to) if d.assigned_to else None,
                "resolution_outcome": (
                    DisputeOutcome(d.resolution_outcome) if d.resolution_outcome else None
                ),
                "resolved_at": _aware(d.resolved_at) if d.resolved_at else None,
                "created_at": _aware(d.created_at),
                "updated_at": _aware(d.updated_at),
            }
        )
    return out


async def _counts(db: AsyncSession) -> AdminDisputeCounts:
    def _count(cond: ColumnElement[bool] | None = None) -> Any:
        query = select(func.count()).select_from(Dispute)
        if cond is not None:
            query = query.where(cond)
        return query.scalar_subquery()

    active = Dispute.status.in_(_ACTIVE)
    row = (
        await db.execute(
            select(
                _count(),
                _count(active),
                _count(and_(active, Dispute.deadline < _today())),
                _count(Dispute.status == CaseStatus.resolved),
            )
        )
    ).one()
    return AdminDisputeCounts(total=row[0], active=row[1], overdue=row[2], resolved=row[3])


async def list_disputes(
    db: AsyncSession,
    *,
    me: uuid.UUID,
    status: CaseStatus | None,
    active_only: bool,
    overdue: bool,
    context_type: DisputeContext | None,
    party_id: uuid.UUID | None,
    assigned: Literal["me", "unassigned"] | None,
    q: str | None,
    sort: DisputeSort,
    limit: int,
    offset: int,
) -> AdminDisputePage:
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(Dispute.status == status)
    if active_only:
        conds.append(Dispute.status.in_(_ACTIVE))
    if overdue:
        conds.append(and_(Dispute.status.in_(_ACTIVE), Dispute.deadline < _today()))
    if context_type is not None:
        conds.append(Dispute.context_type == context_type)
    if party_id is not None:
        conds.append(
            or_(
                Dispute.claimant_id == party_id,
                Dispute.claimant_org_id == party_id,
                Dispute.respondent_id == party_id,
                Dispute.respondent_org_id == party_id,
            )
        )
    if assigned == "me":
        conds.append(Dispute.assigned_to == me)
    elif assigned == "unassigned":
        conds.append(Dispute.assigned_to.is_(None))
    if q:
        like = ms._like(q)
        as_id = ms._as_uuid(q)
        text_match = func.lower(Dispute.title).like(like, escape="\\")
        conds.append(or_(Dispute.id == as_id, text_match) if as_id is not None else text_match)
    total = await db.scalar(select(func.count()).select_from(Dispute).where(*conds))
    order: list[Any]
    if sort == "deadline_asc":
        order = [Dispute.deadline.is_(None), Dispute.deadline.asc()]
    elif sort == "amount_desc":
        order = [Dispute.amount.is_(None), Dispute.amount.desc()]
    elif sort == "created_asc":
        order = [Dispute.created_at.asc()]
    else:
        order = [Dispute.created_at.desc()]
    disputes = list(
        (
            await db.execute(
                select(Dispute)
                .where(*conds)
                .order_by(*order, Dispute.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    return AdminDisputePage(
        items=[AdminDisputeListItem(**item) for item in await _items(db, disputes)],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _counts(db),
    )


async def _dispute_or_404(
    db: AsyncSession, dispute_id: uuid.UUID, *, lock: bool = False
) -> Dispute:
    query = (
        select(Dispute).where(Dispute.id == dispute_id).execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Dispute not found.")
    return found


async def get_dispute(db: AsyncSession, dispute_id: uuid.UUID) -> AdminDisputeDetail:
    d = await _dispute_or_404(db, dispute_id)
    item = (await _items(db, [d]))[0]
    people = await ms._people(db, {d.resolved_by, d.created_by})
    return AdminDisputeDetail(
        **item,
        details=d.reason,
        resolution=d.resolution,
        resolved_by=people.get(d.resolved_by) if d.resolved_by else None,
        created_by=people.get(d.created_by) if d.created_by else None,
        history=await ms.target_history(db, AuditTargetType.dispute, d.id),
    )


# ------------------------------------------------------------------ writes


def _state(d: Dispute) -> dict[str, Any]:
    return {
        "title": d.title,
        "status": d.status,
        "deadline": d.deadline,
        "amount": d.amount,
        "currency": d.currency,
        "details": d.reason,
        "assigned_to": d.assigned_to,
    }


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    d: Dispute,
    *,
    permission: str,
    reason: str,
    field: str | None,
    before: dict[str, Any] | None,
    after: dict[str, Any],
) -> None:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=AuditTargetType.dispute,
        target_id=d.id,
        target_field=field,
        # The organization side, so the row shows in that organization's
        # audit filter (claimant first).
        org_id=d.claimant_org_id or d.respondent_org_id,
        reason=reason,
        before=audit_service.snapshot(before) if before is not None else None,
        after=audit_service.snapshot(after),
    )


async def create_dispute(
    db: AsyncSession, ctx: AdminContext, payload: DisputeCreate
) -> AdminDisputeDetail:
    await write_guard(ctx)
    await _check_party(db, payload.claimant, "claimant")
    await _check_party(db, payload.respondent, "respondent")
    await _check_context(db, payload)
    users = {p.id for p in (payload.claimant, payload.respondent) if p.type == "user"}
    orgs = {p.id for p in (payload.claimant, payload.respondent) if p.type == "organization"}
    await _guard_party(db, ctx, users, orgs)
    now = _now()
    d = Dispute(
        id=uuid.uuid4(),
        title=payload.title,
        claimant_id=payload.claimant.id if payload.claimant.type == "user" else None,
        claimant_org_id=payload.claimant.id if payload.claimant.type == "organization" else None,
        respondent_id=payload.respondent.id if payload.respondent.type == "user" else None,
        respondent_org_id=(
            payload.respondent.id if payload.respondent.type == "organization" else None
        ),
        context_type=payload.context_type,
        context_id=payload.context_id,
        amount=payload.amount,
        currency=payload.currency,
        status=CaseStatus.open,
        reason=payload.details,
        deadline=payload.deadline,
        created_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(d)
    await db.flush()
    await _audit(
        db,
        ctx,
        AuditAction.dispute_opened,
        d,
        permission=PERM_MANAGE,
        reason=payload.reason,
        field=None,
        before=None,
        after={
            **_state(d),
            "claimant": {"type": payload.claimant.type, "id": payload.claimant.id},
            "respondent": {"type": payload.respondent.type, "id": payload.respondent.id},
            "context_type": d.context_type,
            "context_id": d.context_id,
        },
    )
    await db.commit()
    return await get_dispute(db, d.id)


async def _writable(db: AsyncSession, ctx: AdminContext, dispute_id: uuid.UUID) -> Dispute:
    await write_guard(ctx)
    d = await _dispute_or_404(db, dispute_id, lock=True)
    if d.status not in _ACTIVE:
        raise conflict(f"The dispute is already {d.status}.", INVALID_STATE)
    users, orgs = _party_ids(d)
    await _guard_party(db, ctx, users, orgs)
    return d


async def update_dispute(
    db: AsyncSession, ctx: AdminContext, dispute_id: uuid.UUID, payload: DisputeUpdate
) -> AdminDisputeDetail:
    d = await _writable(db, ctx, dispute_id)
    given = payload.model_fields_set - {"reason"}
    before = _state(d)
    permission = PERM_MANAGE
    if "assignee_id" in given and payload.assignee_id != d.assigned_to:
        mine = {None, ctx.user.id}
        if not (payload.assignee_id in mine and d.assigned_to in mine):
            permission = PERM_RESOLVE
            ms._require_manager(
                ctx,
                "Only managers can assign a dispute to someone else or take over a "
                "colleague's dispute.",
            )
        if payload.assignee_id is not None:
            await ms.check_assignee(db, payload.assignee_id, "Disputes")
        d.assigned_to = payload.assignee_id
        if d.assigned_to is not None and d.status == CaseStatus.open and "status" not in given:
            d.status = CaseStatus.in_review
    if "title" in given and payload.title is not None:
        d.title = payload.title
    if "status" in given and payload.status is not None:
        d.status = payload.status
    if "deadline" in given:
        d.deadline = payload.deadline
    if "amount" in given:
        d.amount = payload.amount
    if "currency" in given and payload.currency is not None:
        d.currency = payload.currency
    if "details" in given:
        d.reason = payload.details
    after = _state(d)
    changed = {
        k for k in after if audit_service.snapshot(after[k]) != audit_service.snapshot(before[k])
    }
    if not changed:
        raise conflict("Nothing would change.", INVALID_STATE)
    d.updated_at = _now()
    await _audit(
        db,
        ctx,
        AuditAction.dispute_updated,
        d,
        permission=permission,
        reason=payload.reason,
        field=",".join(sorted(changed)),
        before={k: before[k] for k in sorted(changed)},
        after={k: after[k] for k in sorted(changed)},
    )
    await db.commit()
    return await get_dispute(db, d.id)


async def resolve_dispute(
    db: AsyncSession, ctx: AdminContext, dispute_id: uuid.UUID, payload: DisputeResolve
) -> AdminDisputeDetail:
    ms._require_manager(ctx, "Only managers can resolve disputes.")
    d = await _writable(db, ctx, dispute_id)
    now = _now()
    before = {"status": d.status}
    d.status = CaseStatus.resolved
    d.resolution_outcome = payload.outcome
    d.resolution = payload.resolution
    d.resolved_by = ctx.user.id
    d.resolved_at = now
    d.updated_at = now
    await _audit(
        db,
        ctx,
        AuditAction.dispute_resolved,
        d,
        permission=PERM_RESOLVE,
        reason=payload.reason,
        field="status",
        before=before,
        after={"status": d.status, "outcome": d.resolution_outcome},
    )
    await db.commit()
    return await get_dispute(db, d.id)
