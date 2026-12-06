"""Reports and moderation (Step 15e).

Rules (plan 15e, approved):

- Reports: any signed-in user may report a ``user``, ``organization``,
  ``job`` or ``review`` (D1; anything else is 422 ``TARGET_NOT_SUPPORTED``).
  The reporter must be able to see the target (active account, active
  organization, open job or a job they applied to, a public review or a
  review about them); otherwise 404, the same as an unknown id. Reporting
  yourself or something you own is 409 ``SELF_REPORT``; a second open report
  on the same target is 409 ``DUPLICATE_REPORT``. 10 reports per hour.
- Severity comes from the category (D3); a new report joins the active
  ``user_report`` case of its subject (``report_count`` + 1, severity and
  priority only go up) or opens one. Priority follows severity and sets the
  SLA due time (D4); ``sla_state`` is computed on read.
- Admin staff: support triage (update, self-assign, escalate, dismiss a
  report, resolve as dismissed/warned); managers also remove/suspend and
  assign others (D5, D7). Escalated cases can only be changed or resolved
  by a manager. Staff cannot act on cases about themselves, an
  organization they belong to, its jobs, or reviews by or about them
  (409 ``SELF_ACTION``).
- Resolve: ``suspended`` reuses the 15c suspension (users: same guards,
  sessions ended; organizations); ``removed`` closes a job or hides a review
  (the mentor rating is recomputed). What changed is kept in
  ``enforcement``. Other combinations are 409 ``UNSUPPORTED_ACTION``. No
  warning notice is sent (no notification system yet).
- Every admin write records one ``audit_events`` row (category
  ``moderation``) in the same transaction; reads are not audited.

Step 10g/10h (community):

- ``post`` and ``comment`` can be reported too. The reporter must be able
  to read it (a space they can enter, published or flagged); the author
  cannot report their own (409 ``SELF_REPORT``). Reports never hide
  anything by themselves.
- The content scan opens ``content`` cases (``automated_flag``) about
  flagged posts and comments. Resolving such a case without removing
  (``dismissed`` / ``warned``) puts a flagged item back to ``published``.
- ``removed`` on a post or comment sets it to ``removed`` with the
  resolution note (or a standard text) as the reason its author sees; the
  previous status and reason are kept in ``enforcement`` so an overturned
  appeal can restore them (``appeal_service``). Staff cannot act on their
  own posts or comments (409 ``SELF_ACTION``).
"""

import uuid
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, has_level
from app.core.config import get_settings
from app.core.exceptions import (
    INVALID_STATE,
    SELF_ACTION,
    AppException,
    conflict,
    forbidden,
    not_found,
    rate_limited,
    validation_error,
)
from app.models.admin import AdminMember, AdminPermissionLevel
from app.models.appeal import APPEAL_PENDING, DISPUTE_ACTIVE, Dispute, ModerationAppeal
from app.models.audit import AuditAction, AuditEvent, AuditTargetType
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityPost,
    CommunitySpace,
    ModeratedVia,
    PostStatus,
)
from app.models.job import Job, JobStatus
from app.models.job_application import JobApplication
from app.models.mentorship import Mentorship
from app.models.moderation import (
    ACTIVE_STATUSES,
    AT_RISK_SHARE,
    CATEGORY_SEVERITY,
    PRIORITY_RANK,
    SEVERITY_PRIORITY,
    SEVERITY_RANK,
    SLA_WINDOWS,
    SUPPORTED_TARGETS,
    CaseSource,
    CaseStatus,
    CaseType,
    ModerationCase,
    ModerationTarget,
    ReportCategory,
    ResolutionAction,
    SeverityLevel,
    UserReport,
)
from app.models.organization import MemberStatus, Organization, OrganizationMember
from app.models.policy import TrustPolicy
from app.models.profile import CasePriority
from app.models.session import MentoringSession
from app.models.session_review import SessionReview
from app.models.user import AccountStatus, User
from app.schemas.admin import AdminReasonRequest
from app.schemas.moderation import (
    AdminCaseDetail,
    AdminCaseHistoryItem,
    AdminCaseListItem,
    AdminCasePage,
    AdminCaseReport,
    AdminCaseSubject,
    AdminModerationSummary,
    AdminReportCounts,
    AdminReportDetail,
    AdminReporter,
    AdminReportListItem,
    AdminReportPage,
    CaseAssign,
    CaseCreate,
    CasePolicyRef,
    CaseResolve,
    CaseUpdate,
    ModerationPersonRef,
    ModerationSubjectRef,
    MyReport,
    MyReportPage,
    ReportCreate,
    ReportReceipt,
    SlaState,
)
from app.services import admin_user_service, audit_service, session_review_service
from app.services import community_access as community
from app.services.admin_staff_service import write_guard
from app.services.rate_limiter import rate_limiter

PERM_SUMMARY = "moderation.summary"
PERM_READ = "moderation.read"
PERM_TRIAGE = "moderation.triage"
PERM_ENFORCE = "moderation.enforce"

SELF_REPORT = "SELF_REPORT"
DUPLICATE_REPORT = "DUPLICATE_REPORT"
TARGET_NOT_SUPPORTED = "TARGET_NOT_SUPPORTED"
UNSUPPORTED_ACTION = "UNSUPPORTED_ACTION"
CASE_EXISTS = "CASE_EXISTS"

REMOVED_NOTE = "Removed by the Forma trust and safety team for breaking the community guidelines."
_CONTENT_TARGETS = (ModerationTarget.post, ModerationTarget.comment)

REPORT_PREVIEW = 50
HISTORY_PREVIEW = 50
PREVIEW_CHARS = 500

CaseSort = Literal["created_desc", "sla_asc", "severity_desc"]
ReportSort = Literal["created_desc", "severity_desc"]

_ACTIVE = [s.value for s in ACTIVE_STATUSES]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _opt_aware(value: datetime | None) -> datetime | None:
    return _aware(value) if value is not None else None


def _like(q: str) -> str:
    return "%" + q.lower().replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"


def _as_uuid(q: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(q)
    except ValueError:
        return None


def _clip(value: str | None, limit: int) -> str | None:
    if not value:
        return None
    value = value.strip()
    return value if len(value) <= limit else value[: limit - 1] + "…"


def _not_supported(loc: str) -> AppException:
    message = (
        "Reports and cases are available for users, organizations, jobs, reviews, "
        "community posts and comments only."
    )
    return AppException(
        TARGET_NOT_SUPPORTED,
        message,
        422,
        [{"loc": ["body", loc], "msg": message, "type": "value_error"}],
    )


def _sla_due(priority: str, start: datetime) -> datetime:
    return start + SLA_WINDOWS[CasePriority(priority)]


def sla_state(c: ModerationCase, now: datetime) -> SlaState | None:
    if c.status not in _ACTIVE or c.sla_due_at is None:
        return None
    due = _aware(c.sla_due_at)
    if due < now:
        return "breached"
    if due - now < SLA_WINDOWS[CasePriority(c.priority)] * AT_RISK_SHARE:
        return "at_risk"
    return "ok"


def _at_risk_sql(now: datetime) -> ColumnElement[bool]:
    return or_(
        *[
            and_(
                ModerationCase.priority == p.value,
                ModerationCase.sla_due_at < now + w * AT_RISK_SHARE,
            )
            for p, w in SLA_WINDOWS.items()
        ]
    )


def _sla_condition(state: SlaState, now: datetime) -> ColumnElement[bool]:
    active = ModerationCase.status.in_(_ACTIVE)
    breached = ModerationCase.sla_due_at < now
    if state == "breached":
        return and_(active, breached)
    if state == "at_risk":
        return and_(active, ~breached, _at_risk_sql(now))
    return and_(active, ModerationCase.sla_due_at.is_not(None), ~breached, ~_at_risk_sql(now))


def _rank_order(column: Any, ranks: dict[str, int]) -> Any:
    return case(ranks, value=column, else_=-1)


# ------------------------------------------------------------------ targets


@dataclass
class Target:
    type: ModerationTarget
    id: uuid.UUID
    label: str | None = None
    gone: bool = False
    status: str | None = None
    preview: str | None = None
    org: Organization | None = None
    # Visible to every signed-in user (else only to the people below).
    public: bool = False
    # A review's, post's or comment's author / the mentor it is about.
    author_id: uuid.UUID | None = None
    mentor_id: uuid.UUID | None = None
    row: Any = field(default=None, repr=False)
    # Community post or comment (10g): the space it lives in.
    space: CommunitySpace | None = field(default=None, repr=False)


async def _load_target(
    db: AsyncSession, ttype: ModerationTarget | str, tid: uuid.UUID, *, lock: bool = False
) -> Target | None:
    """The subject of a report or case, or None if it never existed."""
    ttype = ModerationTarget(ttype)
    if ttype == ModerationTarget.user:
        uq = select(User).where(User.id == tid)
        user = (await db.execute(uq.with_for_update() if lock else uq)).scalar_one_or_none()
        if user is None:
            return None
        gone = user.deleted_at is not None or user.status == AccountStatus.deleted
        return Target(
            ttype,
            tid,
            label=_clip(user.display_name, 200),
            gone=gone,
            status=str(user.status),
            preview=_clip(" — ".join(p for p in (user.headline, user.bio) if p), PREVIEW_CHARS),
            public=not gone,
            row=user,
        )
    if ttype == ModerationTarget.organization:
        oq = select(Organization).where(Organization.id == tid)
        org = (await db.execute(oq.with_for_update() if lock else oq)).scalar_one_or_none()
        if org is None:
            return None
        return Target(
            ttype,
            tid,
            label=_clip(org.name, 200),
            gone=org.deleted_at is not None,
            status=org.status,
            preview=_clip(org.summary, PREVIEW_CHARS),
            org=org,
            public=org.deleted_at is None and org.status == AccountStatus.active.value,
            row=org,
        )
    if ttype == ModerationTarget.job:
        jq = select(Job).where(Job.id == tid)
        job = (await db.execute(jq.with_for_update() if lock else jq)).scalar_one_or_none()
        if job is None:
            return None
        org = await db.get(Organization, job.org_id)
        org_live = org is not None and org.deleted_at is None
        return Target(
            ttype,
            tid,
            label=_clip(f"{job.title} · {org.name}" if org is not None else job.title, 200),
            gone=job.deleted_at is not None or not org_live,
            status=job.status,
            preview=_clip(job.description, PREVIEW_CHARS),
            org=org,
            public=job.deleted_at is None
            and job.status == JobStatus.open
            and org_live
            and org is not None
            and org.status == AccountStatus.active.value,
            row=job,
        )
    if ttype == ModerationTarget.review:
        rq = select(SessionReview).where(SessionReview.id == tid)
        review = (await db.execute(rq.with_for_update() if lock else rq)).scalar_one_or_none()
        if review is None:
            return None
        found = (
            await db.execute(
                select(Mentorship.mentor_id, Mentorship.deleted_at, User.display_name)
                .join(MentoringSession, MentoringSession.mentorship_id == Mentorship.id)
                .join(User, User.id == Mentorship.mentor_id)
                .where(MentoringSession.id == review.session_id)
            )
        ).first()
        mentor_id, mentorship_deleted, mentor_name = found if found else (None, None, None)
        gone = review.deleted_at is not None
        return Target(
            ttype,
            tid,
            label=_clip(
                f"Session review for {mentor_name}" if mentor_name else "Session review", 200
            ),
            gone=gone,
            status="removed" if gone else "visible",
            preview=_clip(review.public_text, PREVIEW_CHARS),
            public=not gone and review.public_consent and mentorship_deleted is None,
            author_id=review.reviewer_id,
            mentor_id=mentor_id,
            row=review,
        )
    if ttype == ModerationTarget.post:
        pq = select(CommunityPost).where(CommunityPost.id == tid)
        post = (await db.execute(pq.with_for_update() if lock else pq)).scalar_one_or_none()
        if post is None:
            return None
        return Target(
            ttype,
            tid,
            label=_clip(post.title, 200),
            gone=post.deleted_at is not None,
            status=post.status,
            preview=_clip(post.content, PREVIEW_CHARS),
            author_id=post.author_id,
            row=post,
            space=await db.get(CommunitySpace, post.space_id),
        )
    if ttype == ModerationTarget.comment:
        cq = select(CommunityComment).where(CommunityComment.id == tid)
        comment = (await db.execute(cq.with_for_update() if lock else cq)).scalar_one_or_none()
        if comment is None:
            return None
        parent_post = await db.get(CommunityPost, comment.post_id)
        return Target(
            ttype,
            tid,
            label=_clip(f"Comment on \u201c{parent_post.title}\u201d", 200)
            if parent_post is not None
            else "Comment",
            gone=comment.deleted_at is not None
            or parent_post is None
            or parent_post.deleted_at is not None,
            status=comment.status,
            preview=_clip(comment.body, PREVIEW_CHARS),
            author_id=comment.author_id,
            row=comment,
            space=await db.get(CommunitySpace, parent_post.space_id)
            if parent_post is not None
            else None,
        )
    return None


async def _is_active_member(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    found = await db.scalar(
        select(OrganizationMember.id).where(
            OrganizationMember.org_id == org_id,
            OrganizationMember.user_id == user_id,
            OrganizationMember.status == MemberStatus.active,
            OrganizationMember.deleted_at.is_(None),
        )
    )
    return found is not None


async def _involves(
    db: AsyncSession, target: Target, user_id: uuid.UUID, *, staff: bool = False
) -> bool:
    """Is this the person themselves, or something they own? For staff a
    review about them counts too (they may still report it as a user)."""
    if target.type == ModerationTarget.user:
        return target.id == user_id
    if target.type in (ModerationTarget.organization, ModerationTarget.job):
        return target.org is not None and await _is_active_member(db, target.org.id, user_id)
    if target.type == ModerationTarget.review:
        return target.author_id == user_id or (staff and target.mentor_id == user_id)
    if target.type in _CONTENT_TARGETS:
        return target.author_id is not None and target.author_id == user_id
    return False


async def _content_visible(db: AsyncSession, target: Target, user: User) -> bool:
    """A post or comment the user can read in the community (10g)."""
    if target.space is None or target.status not in VISIBLE_STATUSES:
        return False
    if not community.can_enter(target.space, await community.active_roles(db, user.id)):
        return False
    if target.type == ModerationTarget.comment:
        post = await db.get(CommunityPost, target.row.post_id)
        return post is not None and post.status in VISIBLE_STATUSES
    return True


async def _visible_to(db: AsyncSession, target: Target, user: User) -> bool:
    if target.gone:
        return False
    if target.type in _CONTENT_TARGETS:
        return await _content_visible(db, target, user)
    if target.public:
        return True
    if target.type == ModerationTarget.job:
        applied = await db.scalar(
            select(JobApplication.id).where(
                JobApplication.job_id == target.id,
                JobApplication.applicant_id == user.id,
                JobApplication.deleted_at.is_(None),
            )
        )
        return applied is not None
    if target.type == ModerationTarget.review:
        return target.mentor_id == user.id
    return False


# ------------------------------------------------------------------ reporter side


async def _report_limit(user: User) -> None:
    settings = get_settings()
    if not await rate_limiter.check(
        f"report_submit:{user.id}",
        settings.REPORT_SUBMIT_LIMIT,
        settings.REPORT_SUBMIT_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many reports. Please try again later.")


def _higher(a: str, b: str, ranks: dict[str, int]) -> str:
    return a if ranks[a] >= ranks[b] else b


async def _active_case(
    db: AsyncSession, subject_type: str, subject_id: uuid.UUID, case_type: CaseType
) -> ModerationCase | None:
    return (
        await db.execute(
            select(ModerationCase)
            .where(
                ModerationCase.subject_type == subject_type,
                ModerationCase.subject_id == subject_id,
                ModerationCase.case_type == case_type,
                ModerationCase.status.in_(_ACTIVE),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _join_or_open_case(
    db: AsyncSession,
    target: Target,
    severity: SeverityLevel,
    now: datetime,
    *,
    case_type: CaseType = CaseType.user_report,
    source: CaseSource = CaseSource.user_report,
    count_report: bool = True,
) -> ModerationCase:
    """The active case of this type about the target, raised to
    ``severity`` if higher, or a new one. 15g: confirmed fraud detections
    use ``case_type=fraud``, ``source=automated_flag`` and do not count as
    a report."""
    for _ in range(2):
        existing = await _active_case(db, target.type, target.id, case_type)
        if existing is not None:
            if count_report:
                existing.report_count += 1
            existing.severity = _higher(existing.severity, severity, SEVERITY_RANK)
            wanted = SEVERITY_PRIORITY[SeverityLevel(existing.severity)]
            if PRIORITY_RANK[wanted] > PRIORITY_RANK[existing.priority]:
                existing.priority = wanted
                due = _sla_due(wanted, now)
                if existing.sla_due_at is None or due < _aware(existing.sla_due_at):
                    existing.sla_due_at = due
            existing.updated_at = now
            return existing
        priority = SEVERITY_PRIORITY[severity]
        new_case = ModerationCase(
            id=uuid.uuid4(),
            case_type=case_type,
            source=source,
            severity=severity,
            subject_type=target.type,
            subject_id=target.id,
            subject_label=target.label,
            report_count=1 if count_report else 0,
            status=CaseStatus.open,
            priority=priority,
            sla_due_at=_sla_due(priority, now),
            created_at=now,
            updated_at=now,
        )
        try:
            async with db.begin_nested():
                db.add(new_case)
                await db.flush()
        except IntegrityError:
            continue  # another report opened it at the same moment: join it
        return new_case
    raise conflict("Please try again.", INVALID_STATE)


async def submit_report(db: AsyncSession, user: User, payload: ReportCreate) -> ReportReceipt:
    if payload.target_type not in SUPPORTED_TARGETS:
        raise _not_supported("target_type")
    await _report_limit(user)
    target = await _load_target(db, payload.target_type, payload.target_id)
    if target is None or target.gone:
        raise not_found("Not found.")
    if await _involves(db, target, user.id):
        raise conflict("You cannot report yourself or something you own.", SELF_REPORT)
    if not await _visible_to(db, target, user):
        raise not_found("Not found.")
    duplicate = await db.scalar(
        select(UserReport.id).where(
            UserReport.reporter_id == user.id,
            UserReport.target_type == target.type,
            UserReport.target_id == target.id,
            UserReport.status == CaseStatus.open,
        )
    )
    if duplicate is not None:
        raise conflict("You already have an open report about this.", DUPLICATE_REPORT)
    now = _now()
    severity = CATEGORY_SEVERITY.get(payload.category, SeverityLevel.low)
    owning_case = await _join_or_open_case(db, target, severity, now)
    report = UserReport(
        id=uuid.uuid4(),
        reporter_id=user.id,
        target_type=target.type,
        target_id=target.id,
        category=payload.category,
        severity=severity,
        status=CaseStatus.open,
        description=payload.description,
        case_id=owning_case.id,
        created_at=now,
        updated_at=now,
    )
    db.add(report)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise conflict("You already have an open report about this.", DUPLICATE_REPORT) from None
    return ReportReceipt(
        id=report.id,
        target_type=ModerationTarget(report.target_type),
        target_id=report.target_id,
        category=ReportCategory(report.category),
        status=CaseStatus(report.status),
        created_at=_aware(report.created_at),
    )


def _outcome(
    r: UserReport, c: ModerationCase | None
) -> Literal["action_taken", "no_action"] | None:
    if r.status == CaseStatus.closed:
        return "no_action"
    if r.status != CaseStatus.resolved or c is None or c.resolution_action is None:
        return None
    return "no_action" if c.resolution_action == ResolutionAction.dismissed else "action_taken"


async def list_my_reports(db: AsyncSession, user: User, *, limit: int, offset: int) -> MyReportPage:
    """``GET /reports`` (10g): the caller's own reports, newest first."""
    total = await db.scalar(
        select(func.count()).select_from(UserReport).where(UserReport.reporter_id == user.id)
    )
    rows = (
        await db.execute(
            select(UserReport, ModerationCase)
            .outerjoin(ModerationCase, ModerationCase.id == UserReport.case_id)
            .where(UserReport.reporter_id == user.id)
            .order_by(UserReport.created_at.desc(), UserReport.id)
            .limit(limit)
            .offset(offset)
        )
    ).all()
    return MyReportPage(
        items=[
            MyReport(
                id=r.id,
                target_type=ModerationTarget(r.target_type),
                target_id=r.target_id,
                category=ReportCategory(r.category),
                status=CaseStatus(r.status),
                created_at=_aware(r.created_at),
                label=c.subject_label if c is not None else None,
                outcome=_outcome(r, c),
                resolved_at=_opt_aware(r.resolved_at),
            )
            for r, c in rows
        ],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


# ------------------------------------------------------------------ admin: reads


async def _people(
    db: AsyncSession, ids: set[uuid.UUID | None]
) -> dict[uuid.UUID, ModerationPersonRef]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = await db.execute(select(User.id, User.display_name).where(User.id.in_(wanted)))
    return {uid: ModerationPersonRef(id=uid, display_name=name) for uid, name in rows.all()}


async def _categories(
    db: AsyncSession, case_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[ReportCategory]]:
    found: dict[uuid.UUID, Counter[str]] = {cid: Counter() for cid in case_ids}
    if not case_ids:
        return {}
    rows = await db.execute(
        select(UserReport.case_id, UserReport.category, func.count())
        .where(UserReport.case_id.in_(list(case_ids)))
        .group_by(UserReport.case_id, UserReport.category)
    )
    for cid, category, n in rows.all():
        if cid is not None:
            found[cid][category] = int(n)
    return {
        cid: [ReportCategory(c) for c, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
        for cid, counts in found.items()
    }


def _list_item(
    c: ModerationCase,
    now: datetime,
    categories: list[ReportCategory],
    people: dict[uuid.UUID, ModerationPersonRef],
) -> dict[str, Any]:
    return {
        "id": c.id,
        "case_type": CaseType(c.case_type),
        "source": CaseSource(c.source),
        "severity": SeverityLevel(c.severity),
        "priority": CasePriority(c.priority),
        "status": CaseStatus(c.status),
        "subject": ModerationSubjectRef(
            type=ModerationTarget(c.subject_type), id=c.subject_id, label=c.subject_label
        ),
        "report_count": c.report_count,
        "categories": categories,
        "sla_due_at": _opt_aware(c.sla_due_at),
        "sla_state": sla_state(c, now),
        "assigned_to": people.get(c.assigned_to) if c.assigned_to else None,
        "resolution_action": ResolutionAction(c.resolution_action) if c.resolution_action else None,
        "resolved_at": _opt_aware(c.resolved_at),
        "created_at": _aware(c.created_at),
        "updated_at": _aware(c.updated_at),
    }


async def _list_items(db: AsyncSession, cases: Sequence[ModerationCase]) -> list[AdminCaseListItem]:
    now = _now()
    categories = await _categories(db, [c.id for c in cases])
    people = await _people(db, {c.assigned_to for c in cases})
    return [
        AdminCaseListItem(**_list_item(c, now, categories.get(c.id, []), people)) for c in cases
    ]


async def list_cases(
    db: AsyncSession,
    ctx: AdminContext,
    *,
    status: CaseStatus | None,
    active_only: bool,
    severity: SeverityLevel | None,
    priority: CasePriority | None,
    case_type: CaseType | None,
    source: CaseSource | None,
    subject_type: ModerationTarget | None,
    assigned: Literal["me", "unassigned"] | None,
    assignee_id: uuid.UUID | None,
    sla: SlaState | None,
    q: str | None,
    sort: CaseSort,
    limit: int,
    offset: int,
) -> AdminCasePage:
    now = _now()
    conditions: list[ColumnElement[bool]] = []
    if status is not None:
        conditions.append(ModerationCase.status == status)
    if active_only:
        conditions.append(ModerationCase.status.in_(_ACTIVE))
    if severity is not None:
        conditions.append(ModerationCase.severity == severity)
    if priority is not None:
        conditions.append(ModerationCase.priority == priority)
    if case_type is not None:
        conditions.append(ModerationCase.case_type == case_type)
    if source is not None:
        conditions.append(ModerationCase.source == source)
    if subject_type is not None:
        conditions.append(ModerationCase.subject_type == subject_type)
    if assigned == "me":
        conditions.append(ModerationCase.assigned_to == ctx.user.id)
    elif assigned == "unassigned":
        conditions.append(ModerationCase.assigned_to.is_(None))
    if assignee_id is not None:
        conditions.append(ModerationCase.assigned_to == assignee_id)
    if sla is not None:
        conditions.append(_sla_condition(sla, now))
    if q:
        matches: list[ColumnElement[bool]] = [
            func.lower(ModerationCase.subject_label).like(_like(q), escape="\\")
        ]
        as_id = _as_uuid(q)
        if as_id is not None:
            matches += [ModerationCase.id == as_id, ModerationCase.subject_id == as_id]
        conditions.append(or_(*matches))
    total = await db.scalar(select(func.count()).select_from(ModerationCase).where(*conditions))
    order: dict[str, list[Any]] = {
        "created_desc": [ModerationCase.created_at.desc()],
        "sla_asc": [ModerationCase.sla_due_at.asc()],
        "severity_desc": [
            _rank_order(ModerationCase.severity, SEVERITY_RANK).desc(),
            ModerationCase.sla_due_at.asc(),
        ],
    }
    rows = (
        await db.execute(
            select(ModerationCase)
            .where(*conditions)
            .order_by(*order[sort], ModerationCase.id)
            .limit(limit)
            .offset(offset)
        )
    ).scalars()
    return AdminCasePage(
        items=await _list_items(db, list(rows)),
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def summary(db: AsyncSession) -> AdminModerationSummary:
    now = _now()
    week = now - timedelta(days=7)
    active = ModerationCase.status.in_(_ACTIVE)

    def count(model: Any, *conds: ColumnElement[bool]) -> Any:
        return select(func.count()).select_from(model).where(*conds).scalar_subquery()

    row = (
        await db.execute(
            select(
                count(ModerationCase, active),
                count(ModerationCase, _sla_condition("breached", now)),
                count(ModerationCase, _sla_condition("at_risk", now)),
                count(ModerationCase, active, ModerationCase.assigned_to.is_(None)),
                count(UserReport, UserReport.status == CaseStatus.open),
                count(UserReport, UserReport.created_at >= now - timedelta(hours=24)),
                count(
                    ModerationCase,
                    ModerationCase.status == CaseStatus.resolved,
                    ModerationCase.resolved_at >= week,
                ),
                count(ModerationAppeal, ModerationAppeal.status.in_(list(APPEAL_PENDING))),
                count(Dispute, Dispute.status.in_(list(DISPUTE_ACTIVE))),
            )
        )
    ).one()
    by_status = dict(
        (
            await db.execute(
                select(ModerationCase.status, func.count())
                .where(active)
                .group_by(ModerationCase.status)
            )
        ).all()
    )
    by_severity = dict(
        (
            await db.execute(
                select(ModerationCase.severity, func.count())
                .where(active)
                .group_by(ModerationCase.severity)
            )
        ).all()
    )
    resolved = await db.execute(
        select(ModerationCase.created_at, ModerationCase.resolved_at).where(
            ModerationCase.status == CaseStatus.resolved, ModerationCase.resolved_at >= week
        )
    )
    hours = [
        (_aware(done) - _aware(opened)).total_seconds() / 3600
        for opened, done in resolved.all()
        if done is not None
    ]
    return AdminModerationSummary(
        active_cases=row[0],
        sla_breached=row[1],
        sla_at_risk=row[2],
        unassigned=row[3],
        open_reports=row[4],
        reports_last_24h=row[5],
        resolved_last_7_days=row[6],
        avg_resolution_hours_7d=round(sum(hours) / len(hours), 1) if hours else None,
        pending_appeals=row[7],
        open_disputes=row[8],
        by_status={s: int(by_status.get(s.value, 0)) for s in ACTIVE_STATUSES},
        by_severity={s: int(by_severity.get(s.value, 0)) for s in SeverityLevel},
    )


async def _case_or_404(
    db: AsyncSession, case_id: uuid.UUID, *, lock: bool = False
) -> ModerationCase:
    query = (
        select(ModerationCase)
        .where(ModerationCase.id == case_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Case not found.")
    return found


def _reporter(user: User | None) -> AdminReporter | None:
    if user is None:
        return None
    return AdminReporter(id=user.id, display_name=user.display_name, email=user.primary_email)


async def _subject_view(db: AsyncSession, c: ModerationCase) -> AdminCaseSubject:
    target = await _load_target(db, c.subject_type, c.subject_id)
    if target is None:
        return AdminCaseSubject(
            type=ModerationTarget(c.subject_type),
            id=c.subject_id,
            label=c.subject_label,
            exists=False,
            status=None,
            preview=None,
            org_id=None,
            org_name=None,
        )
    return AdminCaseSubject(
        type=target.type,
        id=target.id,
        label=target.label or c.subject_label,
        exists=not target.gone,
        status=target.status,
        preview=target.preview,
        org_id=target.org.id if target.org is not None else None,
        org_name=target.org.name if target.org is not None else None,
    )


async def _history(db: AsyncSession, c: ModerationCase) -> list[AdminCaseHistoryItem]:
    report_ids = select(UserReport.id).where(UserReport.case_id == c.id)
    appeal_ids = select(ModerationAppeal.id).where(ModerationAppeal.original_case_id == c.id)
    events = list(
        (
            await db.execute(
                select(AuditEvent)
                .where(
                    or_(
                        # 15f: the appeal of this decision (indexed target
                        # lookup; audit_events.case_id has no index).
                        and_(
                            AuditEvent.target_type == AuditTargetType.moderation_appeal,
                            AuditEvent.target_id.in_(appeal_ids),
                        ),
                        and_(
                            AuditEvent.target_type == AuditTargetType.moderation_case,
                            AuditEvent.target_id == c.id,
                        ),
                        and_(
                            AuditEvent.target_type == AuditTargetType.user_report,
                            AuditEvent.target_id.in_(report_ids),
                        ),
                    )
                )
                .order_by(AuditEvent.id.desc())
                .limit(HISTORY_PREVIEW)
            )
        ).scalars()
    )
    return await _history_items(db, events)


async def target_history(
    db: AsyncSession, target_type: AuditTargetType, target_id: uuid.UUID
) -> list[AdminCaseHistoryItem]:
    """Audit rows about one target, newest first (15f appeals, disputes)."""
    events = list(
        (
            await db.execute(
                select(AuditEvent)
                .where(AuditEvent.target_type == target_type, AuditEvent.target_id == target_id)
                .order_by(AuditEvent.id.desc())
                .limit(HISTORY_PREVIEW)
            )
        ).scalars()
    )
    return await _history_items(db, events)


async def _history_items(
    db: AsyncSession, events: Sequence[AuditEvent]
) -> list[AdminCaseHistoryItem]:
    people = await _people(db, {e.actor_id for e in events})
    return [
        AdminCaseHistoryItem(
            id=e.id,
            created_at=_aware(e.created_at),
            action=e.action,
            actor=people.get(e.actor_id) if e.actor_id else None,
            actor_role=e.actor_role,
            reason=e.reason,
            before=e.before_state,
            after=e.after_state,
        )
        for e in events
    ]


async def _detail(db: AsyncSession, c: ModerationCase) -> AdminCaseDetail:
    now = _now()
    reports = (
        await db.execute(
            select(UserReport, User)
            .outerjoin(User, User.id == UserReport.reporter_id)
            .where(UserReport.case_id == c.id)
            .order_by(UserReport.created_at.desc(), UserReport.id)
            .limit(REPORT_PREVIEW)
        )
    ).all()
    reports_total = await db.scalar(
        select(func.count()).select_from(UserReport).where(UserReport.case_id == c.id)
    )
    categories = await _categories(db, [c.id])
    people = await _people(db, {c.assigned_to, c.resolved_by})
    return AdminCaseDetail(
        **_list_item(c, now, categories.get(c.id, []), people),
        resolution_note=c.resolution_note,
        enforcement=c.enforcement,
        resolved_by=people.get(c.resolved_by) if c.resolved_by else None,
        subject_detail=await _subject_view(db, c),
        reports=[
            AdminCaseReport(
                id=r.id,
                category=ReportCategory(r.category),
                severity=SeverityLevel(r.severity),
                status=CaseStatus(r.status),
                description=r.description,
                reporter=_reporter(reporter),
                dismiss_reason=r.dismiss_reason,
                created_at=_aware(r.created_at),
                resolved_at=_opt_aware(r.resolved_at),
            )
            for r, reporter in reports
        ],
        reports_total=int(reports_total or 0),
        history=await _history(db, c),
        policy=await _policy_ref(db, c.policy_id),
    )


async def _policy_ref(db: AsyncSession, policy_id: uuid.UUID | None) -> CasePolicyRef | None:
    if policy_id is None:
        return None
    policy = await db.get(TrustPolicy, policy_id)
    if policy is None:
        return None
    return CasePolicyRef(id=policy.id, title=policy.title, version=policy.version)


async def get_case(db: AsyncSession, case_id: uuid.UUID) -> AdminCaseDetail:
    return await _detail(db, await _case_or_404(db, case_id))


# ------------------------------------------------------------------ admin: writes


def _require_manager(ctx: AdminContext, message: str) -> None:
    if not has_level(ctx.member, AdminPermissionLevel.manager):
        raise forbidden(message)


def _require_active(c: ModerationCase) -> None:
    if c.status not in _ACTIVE:
        raise conflict(f"The case is already {c.status}.", INVALID_STATE)


async def _guard_self(
    db: AsyncSession, ctx: AdminContext, subject_type: str, subject_id: uuid.UUID
) -> None:
    target = await _load_target(db, subject_type, subject_id)
    if target is not None and await _involves(db, target, ctx.user.id, staff=True):
        raise conflict(
            "You cannot moderate yourself, an organization you belong to or content about you.",
            SELF_ACTION,
        )


async def _writable_case(db: AsyncSession, ctx: AdminContext, case_id: uuid.UUID) -> ModerationCase:
    """Rate limit, the locked case, then the self-moderation guard."""
    await write_guard(ctx)
    c = await _case_or_404(db, case_id, lock=True)
    await _guard_self(db, ctx, c.subject_type, c.subject_id)
    return c


async def _audit_case(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    c: ModerationCase,
    *,
    permission: str,
    reason: str | None,
    field: str | None,
    before: dict[str, Any] | None,
    after: dict[str, Any],
) -> None:
    org_id = None
    if c.subject_type == ModerationTarget.organization:
        org_id = c.subject_id
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=AuditTargetType.moderation_case,
        target_id=c.id,
        target_field=field,
        org_id=org_id,
        case_id=c.id,
        reason=reason,
        before=before,
        after=after,
    )


async def _commit_detail(db: AsyncSession, c: ModerationCase) -> AdminCaseDetail:
    await db.commit()
    return await _detail(db, await _case_or_404(db, c.id))


async def open_case(db: AsyncSession, ctx: AdminContext, payload: CaseCreate) -> AdminCaseDetail:
    if payload.subject_type not in SUPPORTED_TARGETS:
        raise _not_supported("subject_type")
    await write_guard(ctx)
    target = await _load_target(db, payload.subject_type, payload.subject_id)
    if target is None or target.gone:
        raise not_found("Subject not found.")
    await _guard_self(db, ctx, target.type, target.id)
    existing = await _active_case(db, target.type, target.id, CaseType.staff)
    if existing is not None:
        raise conflict(
            f"There is already an open staff case about this ({existing.id}).", CASE_EXISTS
        )
    now = _now()
    priority = SEVERITY_PRIORITY[payload.severity]
    c = ModerationCase(
        id=uuid.uuid4(),
        case_type=CaseType.staff,
        source=CaseSource.staff,
        severity=payload.severity,
        subject_type=target.type,
        subject_id=target.id,
        subject_label=target.label,
        report_count=0,
        status=CaseStatus.open,
        priority=priority,
        sla_due_at=_sla_due(priority, now),
        created_at=now,
        updated_at=now,
    )
    try:
        async with db.begin_nested():
            db.add(c)
            await db.flush()
    except IntegrityError:
        raise conflict("There is already an open staff case about this.", CASE_EXISTS) from None
    await _audit_case(
        db,
        ctx,
        AuditAction.moderation_case_opened,
        c,
        permission=PERM_TRIAGE,
        reason=payload.reason,
        field=None,
        before=None,
        after={
            "subject_type": c.subject_type,
            "subject_id": c.subject_id,
            "severity": c.severity,
            "priority": c.priority,
        },
    )
    return await _commit_detail(db, c)


async def update_case(
    db: AsyncSession, ctx: AdminContext, case_id: uuid.UUID, payload: CaseUpdate
) -> AdminCaseDetail:
    c = await _writable_case(db, ctx, case_id)
    _require_active(c)
    if c.status == CaseStatus.escalated:
        _require_manager(ctx, "Escalated cases can only be changed by a manager.")
    before: dict[str, Any] = {}
    after: dict[str, Any] = {}
    if payload.priority is not None and payload.priority != c.priority:
        before.update(priority=c.priority, sla_due_at=c.sla_due_at)
        c.priority = payload.priority
        c.sla_due_at = _sla_due(c.priority, _aware(c.created_at))
        after.update(priority=c.priority, sla_due_at=c.sla_due_at)
    if payload.severity is not None and payload.severity != c.severity:
        before["severity"] = c.severity
        c.severity = payload.severity
        after["severity"] = c.severity
    if payload.status is not None and payload.status != c.status:
        before["status"] = c.status
        c.status = payload.status
        after["status"] = c.status
    if "policy_id" in payload.model_fields_set and payload.policy_id != c.policy_id:
        if payload.policy_id is not None and await db.get(TrustPolicy, payload.policy_id) is None:
            message = "Unknown policy."
            raise validation_error(
                message,
                details=[{"loc": ["body", "policy_id"], "msg": message, "type": "value_error"}],
            )
        before["policy_id"] = c.policy_id
        c.policy_id = payload.policy_id
        after["policy_id"] = c.policy_id
    if not after:
        raise conflict("Nothing would change.", INVALID_STATE)
    c.updated_at = _now()
    await _audit_case(
        db,
        ctx,
        AuditAction.moderation_case_updated,
        c,
        permission=PERM_TRIAGE,
        reason=payload.reason,
        field=",".join(sorted(after)),
        before=before,
        after=after,
    )
    return await _commit_detail(db, c)


async def check_assignee(
    db: AsyncSession, assignee_id: uuid.UUID, what: str, *, field: str = "assignee_id"
) -> None:
    """422 on ``field`` unless it is active support staff or above (shared
    by 15e cases, 15f appeals and disputes, 15g policy owners)."""
    member = await db.get(AdminMember, assignee_id)
    if (
        member is None
        or member.revoked_at is not None
        or not has_level(member, AdminPermissionLevel.support)
    ):
        message = f"{what} can only be assigned to active support staff or above."
        raise validation_error(
            message,
            details=[{"loc": ["body", field], "msg": message, "type": "value_error"}],
        )


async def assign_case(
    db: AsyncSession, ctx: AdminContext, case_id: uuid.UUID, payload: CaseAssign
) -> AdminCaseDetail:
    c = await _writable_case(db, ctx, case_id)
    _require_active(c)
    if payload.assignee_id == c.assigned_to:
        raise conflict("Nothing would change.", INVALID_STATE)
    mine = {None, ctx.user.id}
    if payload.assignee_id not in mine or c.assigned_to not in mine:
        _require_manager(
            ctx, "Only managers can assign a case to someone else or take over a colleague's case."
        )
    if c.status == CaseStatus.escalated:
        _require_manager(ctx, "Escalated cases can only be changed by a manager.")
    if payload.assignee_id is not None:
        await check_assignee(db, payload.assignee_id, "Cases")
    before = {"assigned_to": c.assigned_to}
    c.assigned_to = payload.assignee_id
    c.updated_at = _now()
    self_only = payload.assignee_id in mine and before["assigned_to"] in mine
    await _audit_case(
        db,
        ctx,
        AuditAction.moderation_case_assigned,
        c,
        permission=PERM_TRIAGE if self_only else PERM_ENFORCE,
        reason=payload.reason,
        field="assigned_to",
        before=before,
        after={"assigned_to": c.assigned_to},
    )
    return await _commit_detail(db, c)


async def escalate_case(
    db: AsyncSession, ctx: AdminContext, case_id: uuid.UUID, payload: AdminReasonRequest
) -> AdminCaseDetail:
    c = await _writable_case(db, ctx, case_id)
    _require_active(c)
    if c.status == CaseStatus.escalated:
        raise conflict("The case is already escalated.", INVALID_STATE)
    now = _now()
    before = {"status": c.status, "priority": c.priority, "sla_due_at": c.sla_due_at}
    order = list(CasePriority)
    c.priority = order[min(PRIORITY_RANK[c.priority] + 1, len(order) - 1)]
    due = _sla_due(c.priority, now)
    if c.sla_due_at is None or due < _aware(c.sla_due_at):
        c.sla_due_at = due
    c.status = CaseStatus.escalated
    c.updated_at = now
    await _audit_case(
        db,
        ctx,
        AuditAction.moderation_case_escalated,
        c,
        permission=PERM_TRIAGE,
        reason=payload.reason,
        field="status",
        before=before,
        after={"status": c.status, "priority": c.priority, "sla_due_at": c.sla_due_at},
    )
    return await _commit_detail(db, c)


async def _unflag(db: AsyncSession, c: ModerationCase) -> dict[str, Any] | None:
    """10g: a scan case closed without removal puts a flagged post or
    comment back to published."""
    if c.case_type != CaseType.content or c.subject_type not in _CONTENT_TARGETS:
        return None
    target = await _load_target(db, c.subject_type, c.subject_id, lock=True)
    if target is None or target.gone or target.row.status != PostStatus.flagged:
        return None
    target.row.status = PostStatus.published
    target.row.updated_at = _now()
    return {"status_before": PostStatus.flagged.value, "status_after": PostStatus.published.value}


async def _remove_content(
    db: AsyncSession, ctx: AdminContext, c: ModerationCase, note: str | None
) -> dict[str, Any]:
    target = await _load_target(db, c.subject_type, c.subject_id, lock=True)
    if target is None or target.gone:
        raise conflict(f"The {c.subject_type} no longer exists.", INVALID_STATE)
    row: CommunityPost | CommunityComment = target.row
    if row.status == PostStatus.removed:
        raise conflict(f"The {c.subject_type} is already removed.", INVALID_STATE)
    reason_before, via_before = row.removed_reason, row.moderated_via
    before = await community.apply_status(
        db,
        row,
        PostStatus.removed,
        reason=_clip(note, 500) or REMOVED_NOTE,
        by=ctx.user.id,
        via=ModeratedVia.case,
    )
    return {
        "status_before": before,
        "reason_before": reason_before,
        "via_before": via_before,
        "removed": True,
    }


async def _enforce(
    db: AsyncSession,
    ctx: AdminContext,
    c: ModerationCase,
    action: ResolutionAction,
    reason: str,
    note: str | None = None,
) -> dict[str, Any] | None:
    subject = ModerationTarget(c.subject_type)
    if subject in _CONTENT_TARGETS and action in (
        ResolutionAction.dismissed,
        ResolutionAction.warned,
    ):
        unflagged = await _unflag(db, c)
        if action == ResolutionAction.dismissed:
            return unflagged
        return {"notice_sent": False, **(unflagged or {})}
    if action == ResolutionAction.dismissed:
        return None
    if action == ResolutionAction.warned:
        # No notification system yet: the decision is recorded only.
        return {"notice_sent": False}
    if action == ResolutionAction.suspended:
        if subject == ModerationTarget.user:
            return await admin_user_service.suspend_user_in_transaction(
                db, ctx, c.subject_id, reason=reason, permission=PERM_ENFORCE
            )
        if subject == ModerationTarget.organization:
            return await admin_user_service.suspend_org_in_transaction(
                db, ctx, c.subject_id, reason=reason, permission=PERM_ENFORCE
            )
        raise conflict(
            "Only users and organizations can be suspended. Use removed for content.",
            UNSUPPORTED_ACTION,
        )
    # removed
    if subject in _CONTENT_TARGETS:
        return await _remove_content(db, ctx, c, note)
    target = await _load_target(db, subject, c.subject_id, lock=True)
    if subject == ModerationTarget.job:
        if target is None or target.gone:
            raise conflict("The job no longer exists.", INVALID_STATE)
        job: Job = target.row
        before = job.status
        changed = job.status in (JobStatus.open, JobStatus.paused)
        if changed:
            now = _now()
            job.status = JobStatus.closed
            job.closed_at = now
            job.updated_at = now
        return {"job_status_before": before, "job_closed": changed}
    if subject == ModerationTarget.review:
        if target is None or target.gone:
            raise conflict("The review is already removed.", INVALID_STATE)
        review: SessionReview = target.row
        review.deleted_at = _now()
        if target.mentor_id is not None:
            await session_review_service.refresh_mentor_rating(db, target.mentor_id)
        return {"review_hidden": True}
    raise conflict(
        "Accounts and organizations cannot be removed. Use suspended instead.",
        UNSUPPORTED_ACTION,
    )


async def resolve_case(
    db: AsyncSession, ctx: AdminContext, case_id: uuid.UUID, payload: CaseResolve
) -> AdminCaseDetail:
    c = await _writable_case(db, ctx, case_id)
    _require_active(c)
    if payload.action in (ResolutionAction.removed, ResolutionAction.suspended):
        _require_manager(ctx, "Removing content or suspending needs a manager.")
    elif c.status == CaseStatus.escalated:
        _require_manager(ctx, "Escalated cases can only be resolved by a manager.")
    enforcement = await _enforce(db, ctx, c, payload.action, payload.reason, payload.note)
    now = _now()
    before = {"status": c.status}
    c.status = CaseStatus.resolved
    c.resolution_action = payload.action
    c.resolution_note = payload.note
    c.resolved_by = ctx.user.id
    c.resolved_at = now
    c.enforcement = audit_service.snapshot(enforcement) if enforcement is not None else None
    c.updated_at = now
    open_reports = list(
        (
            await db.execute(
                select(UserReport).where(
                    UserReport.case_id == c.id, UserReport.status == CaseStatus.open
                )
            )
        ).scalars()
    )
    for report in open_reports:
        report.status = CaseStatus.resolved
        report.resolved_at = now
        report.updated_at = now
    enforcing = payload.action in (ResolutionAction.removed, ResolutionAction.suspended)
    await _audit_case(
        db,
        ctx,
        AuditAction.moderation_case_resolved,
        c,
        permission=PERM_ENFORCE if enforcing else PERM_TRIAGE,
        reason=payload.reason,
        field="status",
        before=before,
        after={
            "status": c.status,
            "resolution_action": c.resolution_action,
            "enforcement": c.enforcement,
            "reports_resolved": len(open_reports),
        },
    )
    return await _commit_detail(db, c)


# ------------------------------------------------------------------ admin: reports


def _report_item(
    r: UserReport, owning_case: ModerationCase | None, reporter: User | None
) -> dict[str, Any]:
    return {
        "id": r.id,
        "target": ModerationSubjectRef(
            type=ModerationTarget(r.target_type),
            id=r.target_id,
            label=owning_case.subject_label if owning_case is not None else None,
        ),
        "category": ReportCategory(r.category),
        "severity": SeverityLevel(r.severity),
        "status": CaseStatus(r.status),
        "description": r.description,
        "reporter": _reporter(reporter),
        "case_id": r.case_id,
        "case_status": CaseStatus(owning_case.status) if owning_case is not None else None,
        "case_resolution_action": (
            ResolutionAction(owning_case.resolution_action)
            if owning_case is not None and owning_case.resolution_action is not None
            else None
        ),
        "dismiss_reason": r.dismiss_reason,
        "created_at": _aware(r.created_at),
        "resolved_at": _opt_aware(r.resolved_at),
    }


def _report_query() -> Any:
    return (
        select(UserReport, ModerationCase, User)
        .outerjoin(ModerationCase, ModerationCase.id == UserReport.case_id)
        .outerjoin(User, User.id == UserReport.reporter_id)
    )


async def list_reports(
    db: AsyncSession,
    *,
    status: CaseStatus | None,
    category: ReportCategory | None,
    severity: SeverityLevel | None,
    target_type: ModerationTarget | None,
    case_id: uuid.UUID | None,
    q: str | None,
    sort: ReportSort,
    limit: int,
    offset: int,
) -> AdminReportPage:
    conditions: list[ColumnElement[bool]] = []
    if status is not None:
        conditions.append(UserReport.status == status)
    if category is not None:
        conditions.append(UserReport.category == category)
    if severity is not None:
        conditions.append(UserReport.severity == severity)
    if target_type is not None:
        conditions.append(UserReport.target_type == target_type)
    if case_id is not None:
        conditions.append(UserReport.case_id == case_id)
    if q:
        pattern = _like(q)
        matches: list[ColumnElement[bool]] = [
            func.lower(ModerationCase.subject_label).like(pattern, escape="\\"),
            func.lower(User.primary_email).like(pattern, escape="\\"),
            func.lower(UserReport.description).like(pattern, escape="\\"),
        ]
        as_id = _as_uuid(q)
        if as_id is not None:
            matches += [UserReport.id == as_id, UserReport.target_id == as_id]
        conditions.append(or_(*matches))
    total = await db.scalar(
        select(func.count())
        .select_from(UserReport)
        .outerjoin(ModerationCase, ModerationCase.id == UserReport.case_id)
        .outerjoin(User, User.id == UserReport.reporter_id)
        .where(*conditions)
    )
    order: dict[str, list[Any]] = {
        "created_desc": [UserReport.created_at.desc()],
        "severity_desc": [
            _rank_order(UserReport.severity, SEVERITY_RANK).desc(),
            UserReport.created_at.desc(),
        ],
    }
    rows = (
        await db.execute(
            _report_query()
            .where(*conditions)
            .order_by(*order[sort], UserReport.id)
            .limit(limit)
            .offset(offset)
        )
    ).all()
    return AdminReportPage(
        items=[AdminReportListItem(**_report_item(r, c, u)) for r, c, u in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _report_counts(db),
    )


async def _report_counts(db: AsyncSession) -> AdminReportCounts:
    resolved = UserReport.status == CaseStatus.resolved.value
    case_dismissed = ModerationCase.resolution_action == ResolutionAction.dismissed.value
    acted = ModerationCase.resolution_action.in_(
        [a.value for a in ResolutionAction if a != ResolutionAction.dismissed]
    )

    def _count(cond: ColumnElement[bool]) -> Any:
        return func.coalesce(func.sum(case((cond, 1), else_=0)), 0)

    row = (
        await db.execute(
            select(
                func.count(),
                _count(UserReport.status == CaseStatus.open.value),
                _count(and_(resolved, acted)),
                _count(
                    or_(
                        UserReport.status == CaseStatus.closed.value,
                        and_(resolved, case_dismissed),
                    )
                ),
            )
            .select_from(UserReport)
            .outerjoin(ModerationCase, ModerationCase.id == UserReport.case_id)
        )
    ).one()
    return AdminReportCounts(
        total=int(row[0]), open=int(row[1]), actioned=int(row[2]), dismissed=int(row[3])
    )


async def _report_or_404(
    db: AsyncSession, report_id: uuid.UUID, *, lock: bool = False
) -> UserReport:
    query = (
        select(UserReport)
        .where(UserReport.id == report_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Report not found.")
    return found


async def get_report(db: AsyncSession, report_id: uuid.UUID) -> AdminReportDetail:
    await _report_or_404(db, report_id)
    r, c, u = (
        await db.execute(
            _report_query()
            .where(UserReport.id == report_id)
            .execution_options(populate_existing=True)
        )
    ).one()
    return AdminReportDetail(
        **_report_item(r, c, u),
        case=(await _list_items(db, [c]))[0] if c is not None else None,
    )


async def dismiss_report(
    db: AsyncSession, ctx: AdminContext, report_id: uuid.UUID, payload: AdminReasonRequest
) -> AdminReportDetail:
    await write_guard(ctx)
    report = await _report_or_404(db, report_id, lock=True)
    if report.status != CaseStatus.open:
        raise conflict(f"Only open reports can be dismissed (now {report.status}).", INVALID_STATE)
    if report.reporter_id == ctx.user.id:
        raise conflict("You cannot dismiss your own report.", SELF_ACTION)
    await _guard_self(db, ctx, report.target_type, report.target_id)
    owning_case = (
        await _case_or_404(db, report.case_id, lock=True) if report.case_id is not None else None
    )
    now = _now()
    report.status = CaseStatus.closed
    report.dismiss_reason = payload.reason
    report.resolved_at = now
    report.updated_at = now
    count_before = None
    if owning_case is not None and owning_case.report_count > 0:
        count_before = owning_case.report_count
        owning_case.report_count -= 1
        owning_case.updated_at = now
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.moderation_report_dismissed,
        permission=PERM_TRIAGE,
        target_type=AuditTargetType.user_report,
        target_id=report.id,
        target_field="status",
        case_id=report.case_id,
        reason=payload.reason,
        before={"status": CaseStatus.open, "case_report_count": count_before},
        after={
            "status": CaseStatus.closed,
            "case_report_count": owning_case.report_count if owning_case is not None else None,
        },
    )
    await db.commit()
    return await get_report(db, report.id)
