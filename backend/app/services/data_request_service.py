"""Data requests (Step 15i): access, erasure and other rights requests, and
requests from an authority (police, regulator, court).

- Self-service erasure requests still come from ``/users/me/delete-request``
  (Step 3a) and land in this queue. Staff record requests received
  outside the product here.
- Support staff record rights requests, work them (status received /
  verifying / in_progress, priority, scope, subject) and take or release
  them. A manager records authority requests, changes deadlines, assigns
  others and closes requests (fulfilled / rejected / expired).
- Deadlines (plan I3): rights requests are due ``DATA_REQUEST_DUE_DAYS``
  after receipt (server-set); authority requests take ``due_at`` from the
  notice. ``overdue`` and ``days_left`` are computed.
- Closing records a decision only (plan I4): nothing is exported or erased
  here. The detail shows a live inventory of what the platform holds about
  the linked account; ``records_identified`` snapshots its total when the
  request moves to ``in_progress`` and when it is closed.
- Nobody handles a request about themselves (409 ``SELF_ACTION``). A
  closed request is final (409). Unknown subjects or assignees are 422 on
  the field.
- Every write records one ``audit_events`` row (category
  ``admin_action``) in the same transaction; reads are not audited.
"""

import math
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.exceptions import INVALID_STATE, SELF_ACTION, conflict, not_found, validation_error
from app.models.audit import AuditAction, AuditTargetType
from app.models.auth import AuthSession
from app.models.consent import UserConsent
from app.models.file import File
from app.models.job_alert import JobAlert
from app.models.job_application import JobApplication
from app.models.mentorship import Mentorship
from app.models.moderation import UserReport
from app.models.organization import OrganizationMember
from app.models.practice import PracticeSession
from app.models.profile import (
    AUTHORITY_REQUEST_TYPES,
    CasePriority,
    DataRequest,
    DataRequestStatus,
    DataRequestType,
)
from app.models.resume import Resume
from app.models.saved_job import SavedJob
from app.models.support import SupportTicket
from app.models.user import AccountStatus, User
from app.schemas.data_request import (
    SCOPE_PREVIEW,
    AdminDataRequestCounts,
    AdminDataRequestDetail,
    AdminDataRequestListItem,
    AdminDataRequestPage,
    DataRequestClose,
    DataRequestCreate,
    DataRequestUpdate,
    DataSubjectRef,
    RecordArea,
    RecordInventory,
    RequestKind,
)
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard

ms = moderation_service

PERM_MANAGE = "data_requests.manage"
PERM_DECIDE = "data_requests.decide"

DataRequestSort = Literal["due_asc", "received_desc", "priority_desc"]

OPEN_STATUSES: tuple[DataRequestStatus, ...] = (
    DataRequestStatus.received,
    DataRequestStatus.verifying,
    DataRequestStatus.in_progress,
)
_OPEN = [s.value for s in OPEN_STATUSES]
_AUTHORITY = [t.value for t in AUTHORITY_REQUEST_TYPES]
_PRIORITY_RANK = {"low": 0, "normal": 1, "high": 2, "urgent": 3, "critical": 4}
# How far ahead a deadline may be set (a typo guard, not a legal rule).
MAX_DUE_DAYS = 365


def _now() -> datetime:
    return datetime.now(UTC)


def _field_error(loc: list[str | int], message: str) -> Exception:
    return validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )


def _kind(request_type: str) -> RequestKind:
    return "authority" if request_type in _AUTHORITY else "rights"


def _check_due(due_at: datetime, now: datetime) -> datetime:
    due = ms._aware(due_at)
    if due <= now or due > now + timedelta(days=MAX_DUE_DAYS):
        raise _field_error(
            ["due_at"], f"The deadline must be in the future and within {MAX_DUE_DAYS} days."
        )
    return due


async def _subject(db: AsyncSession, user_id: uuid.UUID) -> User:
    user = await db.get(User, user_id)
    if user is None or user.deleted_at is not None or user.status == AccountStatus.deleted:
        raise _field_error(["data_subject_id"], "Unknown user.")
    return user


def _guard_self(ctx: AdminContext, subject_id: uuid.UUID | None) -> None:
    if subject_id is not None and subject_id == ctx.user.id:
        raise conflict("You cannot handle a data request about yourself.", SELF_ACTION)


# ------------------------------------------------------------------ inventory


async def inventory(db: AsyncSession, user_id: uuid.UUID) -> RecordInventory:
    """What the platform holds about one account, area by area (plan I4)."""

    async def _count(model: Any, *conds: ColumnElement[bool]) -> int:
        return int(await db.scalar(select(func.count()).select_from(model).where(*conds)) or 0)

    user = await db.get(User, user_id)
    areas = [
        ("account", "Account and profile", 1 if user is not None else 0),
        (
            "memberships",
            "Organization memberships",
            await _count(
                OrganizationMember,
                OrganizationMember.user_id == user_id,
                OrganizationMember.deleted_at.is_(None),
            ),
        ),
        (
            "applications",
            "Job applications",
            await _count(
                JobApplication,
                JobApplication.applicant_id == user_id,
                JobApplication.deleted_at.is_(None),
            ),
        ),
        ("saved_jobs", "Saved jobs", await _count(SavedJob, SavedJob.user_id == user_id)),
        ("job_alerts", "Job alerts", await _count(JobAlert, JobAlert.user_id == user_id)),
        (
            "resumes",
            "Resumes",
            await _count(Resume, Resume.user_id == user_id, Resume.deleted_at.is_(None)),
        ),
        (
            "practice",
            "Interview practice sessions",
            await _count(
                PracticeSession,
                PracticeSession.user_id == user_id,
                PracticeSession.deleted_at.is_(None),
            ),
        ),
        (
            "mentorships",
            "Mentorships (as mentor)",
            await _count(
                Mentorship, Mentorship.mentor_id == user_id, Mentorship.deleted_at.is_(None)
            ),
        ),
        (
            "files",
            "Uploaded files",
            await _count(File, File.uploaded_by == user_id, File.deleted_at.is_(None)),
        ),
        (
            "support_tickets",
            "Support tickets",
            await _count(SupportTicket, SupportTicket.requester_id == user_id),
        ),
        (
            "consents",
            "Consent decisions",
            await _count(UserConsent, UserConsent.user_id == user_id),
        ),
        (
            "reports",
            "Reports filed",
            await _count(UserReport, UserReport.reporter_id == user_id),
        ),
        (
            "sign_in_sessions",
            "Sign-in sessions",
            await _count(AuthSession, AuthSession.user_id == user_id),
        ),
    ]
    return RecordInventory(
        areas=[RecordArea(area=a, label=label, count=n) for a, label, n in areas],
        total=sum(n for _, _, n in areas),
    )


# ------------------------------------------------------------------ views


async def _items(db: AsyncSession, rows: list[DataRequest], now: datetime) -> list[dict[str, Any]]:
    subject_ids = {r.data_subject_id for r in rows if r.data_subject_id}
    users = (
        {
            u.id: u
            for u in (await db.execute(select(User).where(User.id.in_(subject_ids)))).scalars()
        }
        if subject_ids
        else {}
    )
    people = await ms._people(db, {r.assigned_to for r in rows})
    out = []
    for r in rows:
        due = ms._aware(r.due_at)
        is_open = r.status in _OPEN
        subject = None
        if r.data_subject_id is not None:
            user = users.get(r.data_subject_id)
            subject = DataSubjectRef(
                id=r.data_subject_id,
                display_name=user.display_name if user is not None else None,
                email=user.primary_email if user is not None else None,
                deleted=user is None
                or user.deleted_at is not None
                or user.status == AccountStatus.deleted,
            )
        out.append(
            {
                "id": r.id,
                "request_type": DataRequestType(r.request_type),
                "kind": _kind(r.request_type),
                "authority": r.authority,
                "data_subject": subject,
                "data_subject_label": r.data_subject_label,
                "scope_preview": ms._clip(r.scope, SCOPE_PREVIEW),
                "status": DataRequestStatus(r.status),
                "priority": CasePriority(r.priority),
                "received_at": ms._aware(r.received_at),
                "due_at": due,
                "overdue": is_open and due < now,
                "days_left": (math.floor((due - now).total_seconds() / 86400) if is_open else None),
                "fulfilled_at": ms._opt_aware(r.fulfilled_at),
                "records_identified": r.records_identified,
                "assigned_to": people.get(r.assigned_to) if r.assigned_to else None,
                "updated_at": ms._aware(r.updated_at),
            }
        )
    return out


async def _counts(db: AsyncSession, now: datetime) -> AdminDataRequestCounts:
    d = DataRequest

    def _count(cond: ColumnElement[bool]) -> Any:
        return select(func.count()).select_from(d).where(cond).scalar_subquery()

    is_open = d.status.in_(_OPEN)
    row = (
        await db.execute(
            select(
                _count(is_open),
                _count(and_(is_open, d.due_at < now)),
                _count(and_(is_open, d.due_at >= now, d.due_at < now + timedelta(days=7))),
                _count(and_(is_open, d.request_type.in_(_AUTHORITY))),
                _count(and_(is_open, d.assigned_to.is_(None))),
                _count(and_(~is_open, d.updated_at >= now - timedelta(days=30))),
            )
        )
    ).one()
    return AdminDataRequestCounts(
        open=row[0],
        overdue=row[1],
        due_within_7_days=row[2],
        authority_open=row[3],
        unassigned=row[4],
        closed_last_30_days=row[5],
    )


async def list_requests(
    db: AsyncSession,
    *,
    me: uuid.UUID,
    status: DataRequestStatus | None,
    open_only: bool,
    overdue: bool,
    request_type: DataRequestType | None,
    kind: RequestKind | None,
    assigned: Literal["me", "unassigned"] | None,
    data_subject_id: uuid.UUID | None,
    q: str | None,
    sort: DataRequestSort,
    limit: int,
    offset: int,
) -> AdminDataRequestPage:
    now = _now()
    d = DataRequest
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(d.status == status)
    if open_only:
        conds.append(d.status.in_(_OPEN))
    if overdue:
        conds.append(and_(d.status.in_(_OPEN), d.due_at < now))
    if request_type is not None:
        conds.append(d.request_type == request_type)
    if kind == "authority":
        conds.append(d.request_type.in_(_AUTHORITY))
    elif kind == "rights":
        conds.append(d.request_type.not_in(_AUTHORITY))
    if assigned == "me":
        conds.append(d.assigned_to == me)
    elif assigned == "unassigned":
        conds.append(d.assigned_to.is_(None))
    if data_subject_id is not None:
        conds.append(d.data_subject_id == data_subject_id)
    if q:
        like = ms._like(q)
        as_id = ms._as_uuid(q)
        by_email = select(User.id).where(func.lower(User.primary_email).like(like, escape="\\"))
        text_match = or_(
            func.lower(func.coalesce(d.data_subject_label, "")).like(like, escape="\\"),
            func.lower(func.coalesce(d.authority, "")).like(like, escape="\\"),
            d.data_subject_id.in_(by_email),
        )
        conds.append(or_(d.id == as_id, text_match) if as_id is not None else text_match)
    total = await db.scalar(select(func.count()).select_from(d).where(*conds))
    order: list[Any]
    if sort == "received_desc":
        order = [d.received_at.desc()]
    elif sort == "priority_desc":
        order = [case(_PRIORITY_RANK, value=d.priority, else_=0).desc(), d.due_at.asc()]
    else:
        order = [d.due_at.asc()]
    rows = list(
        (
            await db.execute(
                select(d).where(*conds).order_by(*order, d.id).limit(limit).offset(offset)
            )
        ).scalars()
    )
    return AdminDataRequestPage(
        items=[AdminDataRequestListItem(**i) for i in await _items(db, rows, now)],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _counts(db, now),
    )


async def _request_or_404(
    db: AsyncSession, request_id: uuid.UUID, *, lock: bool = False
) -> DataRequest:
    query = (
        select(DataRequest)
        .where(DataRequest.id == request_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Data request not found.")
    return found


async def get_request(db: AsyncSession, request_id: uuid.UUID) -> AdminDataRequestDetail:
    r = await _request_or_404(db, request_id)
    item = (await _items(db, [r], _now()))[0]
    return AdminDataRequestDetail(
        **item,
        scope=r.scope,
        rejection_reason=r.rejection_reason,
        inventory=(
            await inventory(db, r.data_subject_id) if r.data_subject_id is not None else None
        ),
        history=await ms.target_history(db, AuditTargetType.data_request, r.id),
    )


# ------------------------------------------------------------------ writes


def _state(r: DataRequest) -> dict[str, Any]:
    return {
        "status": r.status,
        "priority": r.priority,
        "authority": r.authority,
        "data_subject_id": r.data_subject_id,
        "data_subject_label": r.data_subject_label,
        "scope": r.scope,
        "due_at": ms._aware(r.due_at),
        "assigned_to": r.assigned_to,
        "records_identified": r.records_identified,
    }


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    r: DataRequest,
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
        target_type=AuditTargetType.data_request,
        target_id=r.id,
        target_field=field,
        reason=reason,
        before=audit_service.snapshot(before) if before is not None else None,
        after=audit_service.snapshot(after),
    )


async def _snapshot_records(db: AsyncSession, r: DataRequest) -> None:
    if r.data_subject_id is not None:
        r.records_identified = (await inventory(db, r.data_subject_id)).total


async def create_request(
    db: AsyncSession, ctx: AdminContext, payload: DataRequestCreate
) -> AdminDataRequestDetail:
    authority_type = payload.request_type in AUTHORITY_REQUEST_TYPES
    if authority_type:
        ms._require_manager(ctx, "Only managers can record requests from an authority.")
    await write_guard(ctx)
    now = _now()
    if authority_type:
        if not payload.authority:
            raise _field_error(["authority"], "Name the authority that sent the request.")
        if payload.due_at is None:
            raise _field_error(["due_at"], "Give the deadline from the notice.")
        due = _check_due(payload.due_at, now)
    else:
        if payload.due_at is not None:
            raise _field_error(["due_at"], "The deadline of a rights request is set by the server.")
        due = now + timedelta(days=get_settings().DATA_REQUEST_DUE_DAYS)
    label = payload.data_subject_label
    if payload.data_subject_id is not None:
        _guard_self(ctx, payload.data_subject_id)
        user = await _subject(db, payload.data_subject_id)
        label = label or user.primary_email
    r = DataRequest(
        id=uuid.uuid4(),
        request_type=payload.request_type,
        authority=payload.authority,
        data_subject_id=payload.data_subject_id,
        data_subject_label=label,
        scope=payload.scope,
        status=DataRequestStatus.received,
        priority=payload.priority,
        records_identified=0,
        received_at=now,
        due_at=due,
        created_at=now,
        updated_at=now,
    )
    db.add(r)
    await db.flush()
    await _audit(
        db,
        ctx,
        AuditAction.data_request_created,
        r,
        permission=PERM_DECIDE if authority_type else PERM_MANAGE,
        reason=payload.reason,
        field=None,
        before=None,
        after={**_state(r), "request_type": r.request_type},
    )
    await db.commit()
    return await get_request(db, r.id)


async def _writable(db: AsyncSession, ctx: AdminContext, request_id: uuid.UUID) -> DataRequest:
    await write_guard(ctx)
    r = await _request_or_404(db, request_id, lock=True)
    if r.status not in _OPEN:
        raise conflict(f"The request is already {r.status}.", INVALID_STATE)
    _guard_self(ctx, r.data_subject_id)
    return r


async def update_request(
    db: AsyncSession, ctx: AdminContext, request_id: uuid.UUID, payload: DataRequestUpdate
) -> AdminDataRequestDetail:
    r = await _writable(db, ctx, request_id)
    given = payload.model_fields_set - {"reason"}
    before = _state(r)
    now = _now()
    permission = PERM_MANAGE
    if "assignee_id" in given and payload.assignee_id != r.assigned_to:
        mine = {None, ctx.user.id}
        if not (payload.assignee_id in mine and r.assigned_to in mine):
            permission = PERM_DECIDE
            ms._require_manager(
                ctx,
                "Only managers can assign a data request to someone else or take over a "
                "colleague's request.",
            )
        if payload.assignee_id is not None:
            await ms.check_assignee(db, payload.assignee_id, "Data requests")
        r.assigned_to = payload.assignee_id
    if "due_at" in given and payload.due_at is not None:
        due = _check_due(payload.due_at, now)
        if due != ms._aware(r.due_at):
            permission = PERM_DECIDE
            ms._require_manager(ctx, "Only managers can change a deadline.")
            r.due_at = due
    if "data_subject_id" in given:
        if payload.data_subject_id is not None:
            _guard_self(ctx, payload.data_subject_id)
            await _subject(db, payload.data_subject_id)
        r.data_subject_id = payload.data_subject_id
    if "data_subject_label" in given:
        r.data_subject_label = payload.data_subject_label
    if r.data_subject_id is None and not r.data_subject_label:
        raise _field_error(["data_subject_label"], "A request must say who it is about.")
    if "authority" in given:
        if not payload.authority and r.request_type in _AUTHORITY:
            raise _field_error(["authority"], "An authority request must name the authority.")
        r.authority = payload.authority
    if "scope" in given:
        r.scope = payload.scope
    if "priority" in given and payload.priority is not None:
        r.priority = payload.priority
    if "status" in given and payload.status is not None and payload.status != r.status:
        r.status = payload.status
        if r.status == DataRequestStatus.in_progress:
            await _snapshot_records(db, r)
    after = _state(r)
    changed = {k for k in after if after[k] != before[k]}
    if not changed:
        raise conflict("Nothing would change.", INVALID_STATE)
    r.updated_at = now
    await _audit(
        db,
        ctx,
        AuditAction.data_request_updated,
        r,
        permission=permission,
        reason=payload.reason,
        field=",".join(sorted(changed)),
        before={k: before[k] for k in sorted(changed)},
        after={k: after[k] for k in sorted(changed)},
    )
    await db.commit()
    return await get_request(db, r.id)


async def close_request(
    db: AsyncSession, ctx: AdminContext, request_id: uuid.UUID, payload: DataRequestClose
) -> AdminDataRequestDetail:
    ms._require_manager(ctx, "Only managers can close data requests.")
    r = await _writable(db, ctx, request_id)
    now = _now()
    before = {"status": r.status, "records_identified": r.records_identified}
    r.status = payload.outcome
    r.rejection_reason = payload.note if payload.outcome != DataRequestStatus.fulfilled else None
    r.fulfilled_at = now if payload.outcome == DataRequestStatus.fulfilled else None
    await _snapshot_records(db, r)
    r.updated_at = now
    await _audit(
        db,
        ctx,
        AuditAction.data_request_closed,
        r,
        permission=PERM_DECIDE,
        reason=payload.reason,
        field="status",
        before=before,
        after={
            "status": r.status,
            "records_identified": r.records_identified,
            "note": payload.note,
        },
    )
    await db.commit()
    return await get_request(db, r.id)
