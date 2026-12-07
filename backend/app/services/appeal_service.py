"""Appeals of moderation decisions (Step 15f).

Rules (plan 15f, approved):

- Who may appeal (D1): the user a decision was about; the author of a
  removed review or (Step 10g) community post or comment; an active owner or admin of an organization whose profile
  or job was acted on (members and viewers get 403). Anyone else gets 404,
  the same as an unknown case, so case ids cannot be probed. A suspended
  user cannot sign in, so support may record an appeal received by email on
  their behalf (D2, ``record_appeal``); an organization's appeal works while
  the organization is suspended (its members can still sign in).
- Only resolved decisions that changed something (``warned``, ``removed``,
  ``suspended``; never ``dismissed``) can be appealed, once, within
  ``APPEAL_WINDOW_DAYS`` of the decision (409 ``NOT_APPEALABLE`` /
  ``APPEAL_WINDOW_CLOSED`` / ``APPEAL_EXISTS``). ``APPEAL_SUBMIT_LIMIT``
  appeals per user per window.
- Original decision, priority, appellant and organization are copied by the
  server from the case; clients never send them.
- Staff: support reads, self-assigns (open -> in_review) and records
  appeals; a manager assigns others and decides. The manager who made the
  original decision cannot decide its appeal, and nobody can handle an
  appeal about themselves or their own organization (409 ``SELF_ACTION``).
- ``overturned`` undoes what the decision changed (D3): a suspended account
  or organization is restored through the 15c code (its own audit row), a
  removed job goes back to its previous status, a hidden review is shown
  again (mentor rating recomputed), a removed community post or comment
  gets its earlier status back (10g). What happened is kept in ``reversal``;
  something no longer reversible (deleted account, job closed since) is
  recorded, not forced. The case keeps its resolution and history.
- No notification is sent (D4): the appellant sees the outcome and
  ``decision_note`` in ``GET /moderation/decisions``.
- Every admin write records one ``audit_events`` row (category
  ``moderation``) in the same transaction. An appeal filed by the user
  themselves is not an admin action and is not audited (like 15e reports).
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, has_level
from app.core.config import get_settings
from app.core.exceptions import (
    INVALID_STATE,
    SELF_ACTION,
    conflict,
    forbidden,
    not_found,
    rate_limited,
)
from app.models.admin import AdminPermissionLevel
from app.models.appeal import (
    APPEAL_PENDING,
    APPEALABLE_ACTIONS,
    DISPUTE_ACTIVE,
    AppealOutcome,
    Dispute,
    ModerationAppeal,
)
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import VISIBLE_STATUSES, CommunityComment, CommunityPost
from app.models.community import PostStatus as CommunityStatus
from app.models.job import Job, JobStatus
from app.models.moderation import (
    PRIORITY_RANK,
    CaseStatus,
    ModerationCase,
    ModerationTarget,
    ResolutionAction,
)
from app.models.organization import MemberStatus, Organization, OrganizationMember, OrgRole
from app.models.profile import CasePriority
from app.models.session_review import SessionReview
from app.models.user import AccountStatus, User
from app.schemas.appeal import (
    AdminAppealCounts,
    AdminAppealDetail,
    AdminAppealListItem,
    AdminAppealPage,
    AdminAppealRecord,
    AdminOrgRef,
    AppealCreate,
    AppealDecide,
    MyAppeal,
    MyDecision,
    MyDecisionPage,
)
from app.schemas.moderation import AdminReporter, CaseAssign, ModerationSubjectRef
from app.services import (
    admin_user_service,
    audit_service,
    moderation_service,
    session_review_service,
)
from app.services.admin_staff_service import write_guard
from app.services.rate_limiter import rate_limiter

ms = moderation_service

PERM_READ = "appeals.read"
PERM_MANAGE = "appeals.manage"
PERM_DECIDE = "appeals.decide"

NOT_APPEALABLE = "NOT_APPEALABLE"
APPEAL_WINDOW_CLOSED = "APPEAL_WINDOW_CLOSED"
APPEAL_EXISTS = "APPEAL_EXISTS"

AppealSort = Literal["created_desc", "created_asc", "priority_desc"]
_PENDING = [s.value for s in APPEAL_PENDING]
_APPEALABLE = [a.value for a in APPEALABLE_ACTIONS]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _opt_aware(value: datetime | None) -> datetime | None:
    return _aware(value) if value is not None else None


def _window() -> timedelta:
    return timedelta(days=get_settings().APPEAL_WINDOW_DAYS)


# ------------------------------------------------------------------ standing


async def _member_role(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> str | None:
    return await db.scalar(
        select(OrganizationMember.role).where(
            OrganizationMember.org_id == org_id,
            OrganizationMember.user_id == user_id,
            OrganizationMember.status == MemberStatus.active,
            OrganizationMember.deleted_at.is_(None),
        )
    )


async def _subject_org_id(db: AsyncSession, c: ModerationCase) -> uuid.UUID | None:
    if c.subject_type == ModerationTarget.organization:
        return c.subject_id
    if c.subject_type == ModerationTarget.job:
        return await db.scalar(select(Job.org_id).where(Job.id == c.subject_id))
    return None


async def _live_org(db: AsyncSession, org_id: uuid.UUID | None) -> Organization | None:
    """The organization unless deleted. Suspended is fine: it may appeal."""
    if org_id is None:
        return None
    org = await db.get(Organization, org_id)
    return org if org is not None and org.deleted_at is None else None


@dataclass
class Standing:
    org_id: uuid.UUID | None


async def _content_author(db: AsyncSession, c: ModerationCase) -> uuid.UUID | None:
    """The author of a review or community post / comment (anonymous ones
    too: the author may appeal their own content)."""
    if c.subject_type == ModerationTarget.review:
        return await db.scalar(
            select(SessionReview.reviewer_id).where(SessionReview.id == c.subject_id)
        )
    if c.subject_type == ModerationTarget.post:
        return await db.scalar(
            select(CommunityPost.author_id).where(CommunityPost.id == c.subject_id)
        )
    if c.subject_type == ModerationTarget.comment:
        return await db.scalar(
            select(CommunityComment.author_id).where(CommunityComment.id == c.subject_id)
        )
    return None


_AUTHORED = (ModerationTarget.review, ModerationTarget.post, ModerationTarget.comment)


async def _standing(db: AsyncSession, c: ModerationCase, user: User) -> Standing | None:
    """May ``user`` appeal this case? None = no (caller answers 404). An
    organization member below owner/admin gets 403."""
    if c.subject_type == ModerationTarget.user:
        return Standing(None) if c.subject_id == user.id else None
    if c.subject_type in (ModerationTarget.post, ModerationTarget.comment):
        author = await _content_author(db, c)
        return Standing(None) if author is not None and author == user.id else None
    if c.subject_type == ModerationTarget.review:
        author = await db.scalar(
            select(SessionReview.reviewer_id).where(SessionReview.id == c.subject_id)
        )
        return Standing(None) if author == user.id else None
    org = await _live_org(db, await _subject_org_id(db, c))
    if org is None:
        return None
    role = await _member_role(db, org.id, user.id)
    if role is None:
        return None
    if role not in (OrgRole.owner, OrgRole.admin):
        raise forbidden("Only organization owners and admins can appeal for the organization.")
    return Standing(org.id)


async def _require_org_admin(db: AsyncSession, org_id: uuid.UUID, user: User) -> None:
    """404 for a deleted organization or a non-member (no existence oracle),
    403 for a member below owner/admin. Suspended organizations pass."""
    org = await _live_org(db, org_id)
    role = await _member_role(db, org_id, user.id) if org is not None else None
    if role is None:
        raise not_found("Organization not found.")
    if role not in (OrgRole.owner, OrgRole.admin):
        raise forbidden("Only organization owners and admins can see moderation decisions.")


def _deadline(c: ModerationCase) -> datetime:
    assert c.resolved_at is not None
    return _aware(c.resolved_at) + _window()


def _check_appealable(c: ModerationCase, now: datetime) -> None:
    if c.status != CaseStatus.resolved or c.resolution_action not in _APPEALABLE:
        raise conflict("This decision cannot be appealed.", NOT_APPEALABLE)
    if now > _deadline(c):
        days = get_settings().APPEAL_WINDOW_DAYS
        raise conflict(
            f"Appeals must be made within {days} days of the decision.", APPEAL_WINDOW_CLOSED
        )


async def _new_appeal(
    db: AsyncSession,
    c: ModerationCase,
    *,
    user_id: uuid.UUID | None,
    org_id: uuid.UUID | None,
    reason: str,
    recorded_by: uuid.UUID | None,
) -> ModerationAppeal:
    now = _now()
    _check_appealable(c, now)
    existing = await db.scalar(
        select(ModerationAppeal.id).where(ModerationAppeal.original_case_id == c.id)
    )
    if existing is not None:
        raise conflict("This decision has already been appealed.", APPEAL_EXISTS)
    appeal = ModerationAppeal(
        id=uuid.uuid4(),
        user_id=user_id,
        organization_id=org_id,
        original_case_id=c.id,
        original_decision=c.resolution_action,
        reason=reason,
        status=CaseStatus.open,
        priority=c.priority,
        recorded_by=recorded_by,
        created_at=now,
        updated_at=now,
    )
    try:
        async with db.begin_nested():
            db.add(appeal)
            await db.flush()
    except IntegrityError:
        raise conflict("This decision has already been appealed.", APPEAL_EXISTS) from None
    return appeal


# ------------------------------------------------------------------ appellant side


def _mine(a: ModerationAppeal) -> MyAppeal:
    return MyAppeal(
        id=a.id,
        case_id=a.original_case_id,
        status=CaseStatus(a.status),
        outcome=AppealOutcome(a.outcome) if a.outcome else None,
        original_decision=ResolutionAction(a.original_decision),
        reason=a.reason,
        created_at=_aware(a.created_at),
        decided_at=_opt_aware(a.decided_at),
        decision_note=a.decision_note,
    )


async def list_decisions(
    db: AsyncSession,
    user: User,
    *,
    organization_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> MyDecisionPage:
    if organization_id is None:
        authored = select(SessionReview.id).where(SessionReview.reviewer_id == user.id)
        my_posts = select(CommunityPost.id).where(CommunityPost.author_id == user.id)
        my_comments = select(CommunityComment.id).where(CommunityComment.author_id == user.id)
        about: ColumnElement[bool] = or_(
            and_(
                ModerationCase.subject_type == ModerationTarget.user,
                ModerationCase.subject_id == user.id,
            ),
            and_(
                ModerationCase.subject_type == ModerationTarget.review,
                ModerationCase.subject_id.in_(authored),
            ),
            and_(
                ModerationCase.subject_type == ModerationTarget.post,
                ModerationCase.subject_id.in_(my_posts),
            ),
            and_(
                ModerationCase.subject_type == ModerationTarget.comment,
                ModerationCase.subject_id.in_(my_comments),
            ),
        )
    else:
        await _require_org_admin(db, organization_id, user)
        jobs = select(Job.id).where(Job.org_id == organization_id)
        about = or_(
            and_(
                ModerationCase.subject_type == ModerationTarget.organization,
                ModerationCase.subject_id == organization_id,
            ),
            and_(
                ModerationCase.subject_type == ModerationTarget.job,
                ModerationCase.subject_id.in_(jobs),
            ),
        )
    conds = [
        about,
        ModerationCase.status == CaseStatus.resolved,
        ModerationCase.resolution_action.in_(_APPEALABLE),
    ]
    total = await db.scalar(select(func.count()).select_from(ModerationCase).where(*conds))
    cases = list(
        (
            await db.execute(
                select(ModerationCase)
                .where(*conds)
                .order_by(ModerationCase.resolved_at.desc(), ModerationCase.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    ids = [c.id for c in cases]
    appeals = {
        a.original_case_id: a
        for a in (
            await db.execute(
                select(ModerationAppeal).where(ModerationAppeal.original_case_id.in_(ids))
            )
        ).scalars()
    }
    categories = await ms._categories(db, ids)
    now = _now()
    items = []
    for c in cases:
        assert c.resolution_action is not None and c.resolved_at is not None
        appeal = appeals.get(c.id)
        deadline = _deadline(c)
        items.append(
            MyDecision(
                case_id=c.id,
                subject=ModerationSubjectRef(
                    type=ModerationTarget(c.subject_type), id=c.subject_id, label=c.subject_label
                ),
                organization_id=organization_id,
                action=ResolutionAction(c.resolution_action),
                categories=categories.get(c.id, []),
                resolved_at=_aware(c.resolved_at),
                appealable=appeal is None and now <= deadline,
                appeal_deadline=deadline,
                appeal=_mine(appeal) if appeal is not None else None,
            )
        )
    active_disputes = None
    if organization_id is not None:
        active_disputes = int(
            await db.scalar(
                select(func.count())
                .select_from(Dispute)
                .where(
                    Dispute.status.in_([s.value for s in DISPUTE_ACTIVE]),
                    or_(
                        Dispute.claimant_org_id == organization_id,
                        Dispute.respondent_org_id == organization_id,
                    ),
                )
            )
            or 0
        )
    return MyDecisionPage(
        items=items,
        total=int(total or 0),
        limit=limit,
        offset=offset,
        active_disputes=active_disputes,
    )


async def _appeal_limit(user: User) -> None:
    settings = get_settings()
    if not await rate_limiter.check(
        f"appeal_submit:{user.id}",
        settings.APPEAL_SUBMIT_LIMIT,
        settings.APPEAL_SUBMIT_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many appeals. Please try again later.")


async def submit_appeal(db: AsyncSession, user: User, payload: AppealCreate) -> MyAppeal:
    await _appeal_limit(user)
    found = (
        await db.execute(
            select(ModerationCase).where(ModerationCase.id == payload.case_id).with_for_update()
        )
    ).scalar_one_or_none()
    standing = await _standing(db, found, user) if found is not None else None
    if found is None or standing is None:
        raise not_found("Decision not found.")
    appeal = await _new_appeal(
        db, found, user_id=user.id, org_id=standing.org_id, reason=payload.reason, recorded_by=None
    )
    await db.commit()
    return _mine(appeal)


# ------------------------------------------------------------------ admin: reads


def _reporter(user: User | None) -> AdminReporter | None:
    if user is None:
        return None
    return AdminReporter(id=user.id, display_name=user.display_name, email=user.primary_email)


def _row_item(
    a: ModerationAppeal,
    c: ModerationCase,
    appellant: User | None,
    org: Organization | None,
    people: dict[uuid.UUID, Any],
) -> dict[str, Any]:
    return {
        "id": a.id,
        "case_id": a.original_case_id,
        "appellant": _reporter(appellant),
        "organization": AdminOrgRef(id=org.id, name=org.name) if org is not None else None,
        "subject": ModerationSubjectRef(
            type=ModerationTarget(c.subject_type), id=c.subject_id, label=c.subject_label
        ),
        "original_decision": ResolutionAction(a.original_decision),
        "priority": CasePriority(a.priority),
        "status": CaseStatus(a.status),
        "outcome": AppealOutcome(a.outcome) if a.outcome else None,
        "assigned_to": people.get(a.assigned_to) if a.assigned_to else None,
        "recorded_by": people.get(a.recorded_by) if a.recorded_by else None,
        "created_at": _aware(a.created_at),
        "decided_at": _opt_aware(a.decided_at),
        "updated_at": _aware(a.updated_at),
    }


def _joined() -> Any:
    return (
        select(ModerationAppeal, ModerationCase, User, Organization)
        .join(ModerationCase, ModerationCase.id == ModerationAppeal.original_case_id)
        .outerjoin(User, User.id == ModerationAppeal.user_id)
        .outerjoin(Organization, Organization.id == ModerationAppeal.organization_id)
    )


async def _counts(db: AsyncSession) -> AdminAppealCounts:
    def _count(cond: ColumnElement[bool] | None = None) -> Any:
        query = select(func.count()).select_from(ModerationAppeal)
        if cond is not None:
            query = query.where(cond)
        return query.scalar_subquery()

    row = (
        await db.execute(
            select(
                _count(),
                _count(ModerationAppeal.status.in_(_PENDING)),
                _count(ModerationAppeal.outcome == AppealOutcome.upheld),
                _count(ModerationAppeal.outcome == AppealOutcome.overturned),
            )
        )
    ).one()
    return AdminAppealCounts(total=row[0], pending=row[1], upheld=row[2], overturned=row[3])


async def list_appeals(
    db: AsyncSession,
    *,
    me: uuid.UUID,
    status: CaseStatus | None,
    pending_only: bool,
    outcome: AppealOutcome | None,
    priority: CasePriority | None,
    assigned: Literal["me", "unassigned"] | None,
    q: str | None,
    sort: AppealSort,
    limit: int,
    offset: int,
) -> AdminAppealPage:
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(ModerationAppeal.status == status)
    if pending_only:
        conds.append(ModerationAppeal.status.in_(_PENDING))
    if outcome is not None:
        conds.append(ModerationAppeal.outcome == outcome)
    if priority is not None:
        conds.append(ModerationAppeal.priority == priority)
    if assigned == "me":
        conds.append(ModerationAppeal.assigned_to == me)
    elif assigned == "unassigned":
        conds.append(ModerationAppeal.assigned_to.is_(None))
    if q:
        as_id = ms._as_uuid(q)
        like = ms._like(q)
        text_match = or_(
            func.lower(User.display_name).like(like, escape="\\"),
            func.lower(User.primary_email).like(like, escape="\\"),
            func.lower(Organization.name).like(like, escape="\\"),
            func.lower(ModerationCase.subject_label).like(like, escape="\\"),
        )
        if as_id is not None:
            conds.append(
                or_(
                    ModerationAppeal.id == as_id,
                    ModerationAppeal.original_case_id == as_id,
                    text_match,
                )
            )
        else:
            conds.append(text_match)
    query = _joined().where(*conds)
    total = await db.scalar(select(func.count()).select_from(query.subquery()))
    if sort == "priority_desc":
        order = [
            ms._rank_order(ModerationAppeal.priority, PRIORITY_RANK).desc(),
            ModerationAppeal.created_at.asc(),
        ]
    elif sort == "created_asc":
        order = [ModerationAppeal.created_at.asc()]
    else:
        order = [ModerationAppeal.created_at.desc()]
    rows = (
        await db.execute(query.order_by(*order, ModerationAppeal.id).limit(limit).offset(offset))
    ).all()
    people = await ms._people(
        db, {a.assigned_to for a, *_ in rows} | {a.recorded_by for a, *_ in rows}
    )
    return AdminAppealPage(
        items=[AdminAppealListItem(**_row_item(a, c, u, o, people)) for a, c, u, o in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _counts(db),
    )


async def _appeal_or_404(
    db: AsyncSession, appeal_id: uuid.UUID, *, lock: bool = False
) -> ModerationAppeal:
    query = (
        select(ModerationAppeal)
        .where(ModerationAppeal.id == appeal_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Appeal not found.")
    return found


async def _detail(db: AsyncSession, appeal_id: uuid.UUID) -> AdminAppealDetail:
    row = (
        await db.execute(
            _joined()
            .where(ModerationAppeal.id == appeal_id)
            .execution_options(populate_existing=True)
        )
    ).first()
    if row is None:
        raise not_found("Appeal not found.")
    a, c, appellant, org = row
    people = await ms._people(db, {a.assigned_to, a.recorded_by, a.decided_by, c.resolved_by})
    case_item = (await ms._list_items(db, [c]))[0]
    return AdminAppealDetail(
        **_row_item(a, c, appellant, org, people),
        reason=a.reason,
        decision_note=a.decision_note,
        decided_by=people.get(a.decided_by) if a.decided_by else None,
        reversal=a.reversal,
        case=case_item,
        case_resolution_note=c.resolution_note,
        case_resolved_by=people.get(c.resolved_by) if c.resolved_by else None,
        case_enforcement=c.enforcement,
        history=await ms.target_history(db, AuditTargetType.moderation_appeal, a.id),
    )


async def get_appeal(db: AsyncSession, appeal_id: uuid.UUID) -> AdminAppealDetail:
    return await _detail(db, appeal_id)


# ------------------------------------------------------------------ admin: writes


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    a: ModerationAppeal,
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
        target_type=AuditTargetType.moderation_appeal,
        target_id=a.id,
        target_field=field,
        org_id=a.organization_id,
        case_id=a.original_case_id,
        reason=reason,
        before=before,
        after=after,
    )


async def _appellant_of(
    db: AsyncSession, c: ModerationCase
) -> tuple[uuid.UUID | None, uuid.UUID | None]:
    """(user, organization) an appeal of this case is made for."""
    if c.subject_type == ModerationTarget.user:
        user = await db.get(User, c.subject_id)
        return (user.id if user is not None and user.deleted_at is None else None), None
    if c.subject_type in _AUTHORED:
        return await _content_author(db, c), None
    org = await _live_org(db, await _subject_org_id(db, c))
    return None, (org.id if org is not None else None)


async def record_appeal(
    db: AsyncSession, ctx: AdminContext, payload: AdminAppealRecord
) -> AdminAppealDetail:
    await write_guard(ctx)
    c = await ms._case_or_404(db, payload.case_id, lock=True)
    await ms._guard_self(db, ctx, c.subject_type, c.subject_id)
    user_id, org_id = await _appellant_of(db, c)
    if user_id is None and org_id is None:
        raise conflict(
            "The person or organization this decision was about no longer exists.",
            NOT_APPEALABLE,
        )
    appeal = await _new_appeal(
        db, c, user_id=user_id, org_id=org_id, reason=payload.statement, recorded_by=ctx.user.id
    )
    await _audit(
        db,
        ctx,
        AuditAction.moderation_appeal_recorded,
        appeal,
        permission=PERM_MANAGE,
        reason=payload.reason,
        field=None,
        before=None,
        after={
            "case_id": c.id,
            "original_decision": appeal.original_decision,
            "user_id": user_id,
            "organization_id": org_id,
        },
    )
    await db.commit()
    return await _detail(db, appeal.id)


async def _writable(
    db: AsyncSession, ctx: AdminContext, appeal_id: uuid.UUID
) -> tuple[ModerationAppeal, ModerationCase]:
    """Rate limit, the locked appeal (still pending), its case, then the
    self-moderation guard on the case subject."""
    await write_guard(ctx)
    a = await _appeal_or_404(db, appeal_id, lock=True)
    if a.status not in _PENDING:
        raise conflict(f"The appeal is already {a.status}.", INVALID_STATE)
    c = await ms._case_or_404(db, a.original_case_id, lock=True)
    await ms._guard_self(db, ctx, c.subject_type, c.subject_id)
    return a, c


async def assign_appeal(
    db: AsyncSession, ctx: AdminContext, appeal_id: uuid.UUID, payload: CaseAssign
) -> AdminAppealDetail:
    a, _ = await _writable(db, ctx, appeal_id)
    if payload.assignee_id == a.assigned_to:
        raise conflict("Nothing would change.", INVALID_STATE)
    mine = {None, ctx.user.id}
    self_only = payload.assignee_id in mine and a.assigned_to in mine
    if not self_only and not has_level(ctx.member, AdminPermissionLevel.manager):
        raise forbidden(
            "Only managers can assign an appeal to someone else or take over a colleague's appeal."
        )
    if payload.assignee_id is not None:
        await ms.check_assignee(db, payload.assignee_id, "Appeals")
    before = {"assigned_to": a.assigned_to, "status": a.status}
    a.assigned_to = payload.assignee_id
    if a.assigned_to is not None and a.status == CaseStatus.open:
        a.status = CaseStatus.in_review
    a.updated_at = _now()
    await _audit(
        db,
        ctx,
        AuditAction.moderation_appeal_assigned,
        a,
        permission=PERM_MANAGE if self_only else PERM_DECIDE,
        reason=payload.reason,
        field="assigned_to",
        before=before,
        after={"assigned_to": a.assigned_to, "status": a.status},
    )
    await db.commit()
    return await _detail(db, a.id)


async def _reverse(
    db: AsyncSession, ctx: AdminContext, c: ModerationCase, reason: str
) -> dict[str, Any]:
    """Undo what the decision changed, as far as still possible (D3)."""
    action = c.resolution_action
    subject = c.subject_type
    enforcement = c.enforcement or {}
    if action == ResolutionAction.warned:
        return {"warning_overturned": True}
    if action == ResolutionAction.suspended and subject == ModerationTarget.user:
        user = (
            await db.execute(
                select(User)
                .where(User.id == c.subject_id)
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if user is None or user.deleted_at is not None or user.status == AccountStatus.deleted:
            return {"user_restored": False, "user_status": "deleted"}
        if user.status != AccountStatus.suspended:
            return {"user_restored": False, "user_status": str(user.status)}
        changed = await admin_user_service.restore_user_in_transaction(
            db, ctx, user.id, reason=reason, permission=PERM_DECIDE
        )
        return {"user_restored": True, **changed}
    if action == ResolutionAction.suspended and subject == ModerationTarget.organization:
        org = await _live_org(db, c.subject_id)
        if org is None:
            return {"org_restored": False, "org_status": "deleted"}
        if org.status != AccountStatus.suspended.value:
            return {"org_restored": False, "org_status": org.status}
        changed = await admin_user_service.restore_org_in_transaction(
            db, ctx, org.id, reason=reason, permission=PERM_DECIDE
        )
        return {"org_restored": True, **changed}
    if action == ResolutionAction.removed and subject == ModerationTarget.job:
        target = await ms._load_target(db, subject, c.subject_id, lock=True)
        if target is None or target.gone:
            return {"job_reopened": False, "job_status": "deleted"}
        job: Job = target.row
        before = enforcement.get("job_status_before")
        if (
            enforcement.get("job_closed")
            and job.status == JobStatus.closed
            and before in (JobStatus.open.value, JobStatus.paused.value)
        ):
            job.status = JobStatus(before)
            job.closed_at = None
            job.updated_at = _now()
            return {"job_reopened": True, "job_status_after": before}
        return {"job_reopened": False, "job_status": str(job.status)}
    if action == ResolutionAction.removed and subject == ModerationTarget.review:
        target = await ms._load_target(db, subject, c.subject_id, lock=True)
        if target is None:
            return {"review_restored": False}
        review: SessionReview = target.row
        if review.deleted_at is None:
            return {"review_restored": False}
        review.deleted_at = None
        if target.mentor_id is not None:
            await session_review_service.refresh_mentor_rating(db, target.mentor_id)
        return {"review_restored": True}
    if action == ResolutionAction.removed and subject == ModerationTarget.post:
        target = await ms._load_target(db, subject, c.subject_id, lock=True)
        before = enforcement.get("post_status_before")
        if target is None or target.gone:
            return {"post_restored": False, "post_status": "deleted"}
        post: CommunityPost = target.row
        if (
            enforcement.get("post_removed")
            and post.status == CommunityStatus.removed
            and before in [s.value for s in CommunityStatus if s != CommunityStatus.removed]
        ):
            post.status = before
            post.removed_reason = None
            post.updated_at = _now()
            return {"post_restored": True, "post_status_after": before}
        return {"post_restored": False, "post_status": str(post.status)}
    if action == ResolutionAction.removed and subject == ModerationTarget.comment:
        target = await ms._load_target(db, subject, c.subject_id, lock=True)
        before = enforcement.get("comment_status_before")
        if target is None or target.gone:
            return {"comment_restored": False, "comment_status": "deleted"}
        comment: CommunityComment = target.row
        if (
            enforcement.get("comment_removed")
            and comment.status == CommunityStatus.removed
            and before in [s.value for s in CommunityStatus if s != CommunityStatus.removed]
        ):
            comment.status = before
            comment.updated_at = _now()
            if before in VISIBLE_STATUSES:
                await ms.bump_comment_count(db, comment.post_id, +1)
            return {"comment_restored": True, "comment_status_after": before}
        return {"comment_restored": False, "comment_status": str(comment.status)}
    return {"reversed": False}


async def decide_appeal(
    db: AsyncSession, ctx: AdminContext, appeal_id: uuid.UUID, payload: AppealDecide
) -> AdminAppealDetail:
    ms._require_manager(ctx, "Only managers can decide appeals.")
    a, c = await _writable(db, ctx, appeal_id)
    if c.resolved_by == ctx.user.id:
        raise conflict(
            "You made the original decision; another manager must decide the appeal.",
            SELF_ACTION,
        )
    reversal = None
    if payload.outcome == AppealOutcome.overturned:
        reversal = await _reverse(db, ctx, c, payload.reason)
    now = _now()
    before = {"status": a.status}
    a.status = CaseStatus.resolved
    a.outcome = payload.outcome
    a.decided_by = ctx.user.id
    a.decided_at = now
    a.decision_note = payload.decision_note
    a.reversal = audit_service.snapshot(reversal) if reversal is not None else None
    a.updated_at = now
    await _audit(
        db,
        ctx,
        AuditAction.moderation_appeal_decided,
        a,
        permission=PERM_DECIDE,
        reason=payload.reason,
        field="status",
        before=before,
        after={"status": a.status, "outcome": a.outcome, "reversal": a.reversal},
    )
    await db.commit()
    return await _detail(db, a.id)
