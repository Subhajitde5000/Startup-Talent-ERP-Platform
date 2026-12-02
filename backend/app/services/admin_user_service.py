"""Admin console: users and organizations (Step 15c).

Rules (plan 15c, approved):

- Reading users and organizations needs ``support`` or above (D6); the
  router enforces the level, this module the per-row rules.
- Targets: an unknown user id is 404; a session id that belongs to a
  different user is 404 (no cross-user session oracle); a deleted
  organization is 404 like everywhere else (``org_or_404``).
- You cannot act on yourself (409 ``SELF_ACTION``). Active admin staff are
  managed only through ``/admin/staff`` (409 ``ADMIN_ACCOUNT``), so a support
  admin can never suspend or sign out a super admin from here.
- A change that would not change anything, or any action on a deleted
  account, is 409 ``INVALID_STATE``.
- Every write goes through the shared admin write rate limit and records one
  ``audit_events`` row (before/after + reason) in the same transaction.
- Suspension is enforced on the next request by ``get_current_user``; it
  also ends every session. Force logout ends refresh sessions only: an
  access token already issued stays valid until it expires (at most
  ``ACCESS_TOKEN_EXPIRE_MINUTES``, plan D5).
- Delete is a soft delete (status ``deleted`` + ``deleted_at`` + sessions
  ended, plan D4). Wiping personal data is the erasure workflow of 15i.
- "Verify" is a manual override of ``users.verification`` and
  ``organizations.verified_at`` (plan D3); 15d approvals reuse the same
  columns.
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, and_, case, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import (
    ADMIN_ACCOUNT,
    INVALID_STATE,
    SELF_ACTION,
    conflict,
    not_found,
    validation_error,
)
from app.models.admin import AdminMember
from app.models.audit import AuditAction, AuditTargetType
from app.models.auth import AuthSession
from app.models.job import Job
from app.models.moderation import CaseStatus, ModerationTarget, UserReport
from app.models.organization import (
    MemberStatus,
    Organization,
    OrganizationMember,
    OrgRole,
    OrgType,
)
from app.models.profile import DataRequest
from app.models.user import AccountStatus, ReviewState, User, UserRole, UserRoleRow
from app.schemas.admin import AdminReasonRequest
from app.schemas.admin_users import (
    AdminOrgDetail,
    AdminOrgListItem,
    AdminOrgMember,
    AdminOrgPage,
    AdminOrgVerificationUpdate,
    AdminUserDeleteRequest,
    AdminUserDetail,
    AdminUserListItem,
    AdminUserMembership,
    AdminUserOrgRef,
    AdminUserPage,
    AdminUserSession,
    AdminUserSummary,
    AdminUserVerificationUpdate,
)
from app.schemas.profile import DeleteRequestRead
from app.services import audit_service, organization_service
from app.services.admin_staff_service import write_guard

PERM_READ = "users.read"
PERM_MANAGE = "users.manage"
PERM_VERIFY = "users.verify"
PERM_ORGS = "orgs.manage"
PERM_DELETE = "users.delete"

SESSION_PREVIEW = 20
DATA_REQUEST_PREVIEW = 10
MEMBER_PREVIEW = 100

ORG_ACTIVE = AccountStatus.active.value
ORG_SUSPENDED = AccountStatus.suspended.value


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _like(q: str) -> str:
    return "%" + q.lower().replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"


def _as_uuid(q: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(q)
    except ValueError:
        return None


# ------------------------------------------------------------------ users: reads


async def _roles(
    db: AsyncSession, user_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[UserRole]]:
    out: dict[uuid.UUID, list[UserRole]] = {uid: [] for uid in user_ids}
    if not user_ids:
        return out
    rows = await db.execute(
        select(UserRoleRow.user_id, UserRoleRow.role)
        .where(UserRoleRow.user_id.in_(user_ids), UserRoleRow.revoked_at.is_(None))
        .order_by(UserRoleRow.user_id, UserRoleRow.is_primary.desc(), UserRoleRow.role)
    )
    for uid, role in rows.all():
        out[uid].append(UserRole(role))
    return out


async def _admins(db: AsyncSession, user_ids: Sequence[uuid.UUID]) -> set[uuid.UUID]:
    if not user_ids:
        return set()
    rows = await db.execute(
        select(AdminMember.user_id).where(
            AdminMember.user_id.in_(user_ids), AdminMember.revoked_at.is_(None)
        )
    )
    return set(rows.scalars())


_ROLE_ORDER = case(
    (OrganizationMember.role == OrgRole.owner, 0),
    (OrganizationMember.role == OrgRole.admin, 1),
    (OrganizationMember.role == OrgRole.member, 2),
    else_=3,
)


async def _orgs(
    db: AsyncSession, user_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[AdminUserOrgRef]]:
    """Active memberships of live organizations: owner/admin roles first,
    then oldest first (the first one is shown as the user's organization)."""
    out: dict[uuid.UUID, list[AdminUserOrgRef]] = {uid: [] for uid in user_ids}
    if not user_ids:
        return out
    rows = await db.execute(
        select(OrganizationMember, Organization)
        .join(Organization, Organization.id == OrganizationMember.org_id)
        .where(
            OrganizationMember.user_id.in_(user_ids),
            OrganizationMember.deleted_at.is_(None),
            OrganizationMember.status == MemberStatus.active,
            Organization.deleted_at.is_(None),
        )
        .order_by(_ROLE_ORDER, OrganizationMember.created_at, OrganizationMember.id)
    )
    for member, org in rows.all():
        out[member.user_id].append(
            AdminUserOrgRef(
                org_id=org.id, name=org.name, type=org.type, status=org.status, role=member.role
            )
        )
    return out


def _list_item(
    user: User,
    *,
    roles: list[UserRole],
    orgs: list[AdminUserOrgRef],
    is_admin: bool,
) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.primary_email,
        "display_name": user.display_name,
        "roles": roles,
        "status": user.status,
        "verification": user.verification,
        "two_factor_enabled": user.two_factor_enabled,
        "region": user.region,
        "primary_org": orgs[0] if orgs else None,
        "org_count": len(orgs),
        "is_admin": is_admin,
        "email_verified": user.email_verified_at is not None,
        "created_at": user.created_at,
        "last_active_at": user.last_active_at,
    }


async def list_users(
    db: AsyncSession,
    *,
    q: str | None,
    role: UserRole | None,
    status: AccountStatus | None,
    verification: ReviewState | None,
    is_admin: bool | None,
    limit: int,
    offset: int,
) -> AdminUserPage:
    conditions: list[ColumnElement[bool]] = []
    if status is None:
        # Deleted accounts appear only when asked for explicitly.
        conditions.append(User.status != AccountStatus.deleted)
    else:
        conditions.append(User.status == status)
    if verification is not None:
        conditions.append(User.verification == verification)
    if role is not None:
        conditions.append(
            exists().where(
                UserRoleRow.user_id == User.id,
                UserRoleRow.role == role,
                UserRoleRow.revoked_at.is_(None),
            )
        )
    if is_admin is not None:
        admin_exists = exists().where(
            AdminMember.user_id == User.id, AdminMember.revoked_at.is_(None)
        )
        conditions.append(admin_exists if is_admin else ~admin_exists)
    if q:
        pattern = _like(q)
        matches: list[ColumnElement[bool]] = [
            func.lower(User.primary_email).like(pattern, escape="\\"),
            func.lower(User.display_name).like(pattern, escape="\\"),
        ]
        # ...or the name of a live organization the user is an active member of.
        matches.append(
            exists()
            .where(
                OrganizationMember.user_id == User.id,
                OrganizationMember.deleted_at.is_(None),
                OrganizationMember.status == MemberStatus.active,
                Organization.id == OrganizationMember.org_id,
                Organization.deleted_at.is_(None),
                func.lower(Organization.name).like(pattern, escape="\\"),
            )
            .correlate(User)
        )
        as_id = _as_uuid(q)
        if as_id is not None:
            matches.append(User.id == as_id)
        conditions.append(or_(*matches))
    total = await db.scalar(select(func.count()).select_from(User).where(*conditions))
    users = list(
        (
            await db.execute(
                select(User)
                .where(*conditions)
                .order_by(User.created_at.desc(), User.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    ids = [u.id for u in users]
    roles, orgs, admins = await _roles(db, ids), await _orgs(db, ids), await _admins(db, ids)
    return AdminUserPage(
        items=[
            AdminUserListItem(
                **_list_item(u, roles=roles[u.id], orgs=orgs[u.id], is_admin=u.id in admins)
            )
            for u in users
        ],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def summary(db: AsyncSession) -> AdminUserSummary:
    counted = User.status != AccountStatus.deleted
    cutoff = _now() - timedelta(days=7)
    row = (
        await db.execute(
            select(
                func.count(),
                func.sum(case((User.created_at >= cutoff, 1), else_=0)),
                func.sum(case((User.two_factor_enabled.is_(True), 1), else_=0)),
            ).where(counted)
        )
    ).one()
    total, signups, two_factor = int(row[0] or 0), int(row[1] or 0), int(row[2] or 0)
    by_status = {
        str(getattr(status, "value", status)): int(count)
        for status, count in (
            await db.execute(select(User.status, func.count()).where(counted).group_by(User.status))
        ).all()
    }
    by_role = {
        str(getattr(role, "value", role)): int(count)
        for role, count in (
            await db.execute(
                select(UserRoleRow.role, func.count(func.distinct(UserRoleRow.user_id)))
                .join(User, User.id == UserRoleRow.user_id)
                .where(UserRoleRow.revoked_at.is_(None), counted)
                .group_by(UserRoleRow.role)
            )
        ).all()
    }
    active_orgs = await db.scalar(
        select(func.count())
        .select_from(Organization)
        .where(Organization.deleted_at.is_(None), Organization.status == ORG_ACTIVE)
    )
    return AdminUserSummary(
        total_users=total,
        signups_last_7_days=signups,
        two_factor_rate=round(100 * two_factor / total, 1) if total else 0.0,
        suspended=by_status.get(AccountStatus.suspended.value, 0),
        by_role={r.value: by_role.get(r.value, 0) for r in UserRole},
        by_status={s.value: by_status.get(s.value, 0) for s in AccountStatus},
        active_organizations=int(active_orgs or 0),
    )


async def _user_or_404(db: AsyncSession, user_id: uuid.UUID, *, lock: bool = False) -> User:
    query = select(User).where(User.id == user_id).execution_options(populate_existing=True)
    if lock:
        query = query.with_for_update()
    user = (await db.execute(query)).scalar_one_or_none()
    if user is None:
        raise not_found("User not found.")
    return user


async def _live_sessions(db: AsyncSession, user_id: uuid.UUID) -> list[AuthSession]:
    rows = await db.execute(
        select(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .order_by(AuthSession.created_at.desc())
    )
    now = _now()
    return [s for s in rows.scalars() if _aware(s.expires_at) > now]


async def _detail(db: AsyncSession, user: User) -> AdminUserDetail:
    roles, orgs, admins = (
        await _roles(db, [user.id]),
        await _orgs(db, [user.id]),
        await _admins(db, [user.id]),
    )
    memberships = (
        await db.execute(
            select(OrganizationMember, Organization)
            .join(Organization, Organization.id == OrganizationMember.org_id)
            .where(
                OrganizationMember.user_id == user.id,
                OrganizationMember.deleted_at.is_(None),
                Organization.deleted_at.is_(None),
            )
            .order_by(OrganizationMember.created_at, OrganizationMember.id)
        )
    ).all()
    sessions = (await _live_sessions(db, user.id))[:SESSION_PREVIEW]
    requests = (
        await db.execute(
            select(DataRequest)
            .where(DataRequest.data_subject_id == user.id)
            .order_by(DataRequest.received_at.desc())
            .limit(DATA_REQUEST_PREVIEW)
        )
    ).scalars()
    open_reports = await db.scalar(
        select(func.count())
        .select_from(UserReport)
        .where(
            UserReport.target_type == ModerationTarget.user,
            UserReport.target_id == user.id,
            UserReport.status == CaseStatus.open,
        )
    )
    return AdminUserDetail(
        **_list_item(user, roles=roles[user.id], orgs=orgs[user.id], is_admin=user.id in admins),
        open_reports=int(open_reports or 0),
        handle=user.handle,
        headline=user.headline,
        locale=user.locale,
        timezone=user.timezone,
        email_verified_at=user.email_verified_at,
        updated_at=user.updated_at,
        deleted_at=user.deleted_at,
        memberships=[
            AdminUserMembership(
                org_id=org.id,
                name=org.name,
                type=org.type,
                org_status=org.status,
                role=member.role,
                status=member.status,
                title=member.title,
                joined_at=member.joined_at,
            )
            for member, org in memberships
        ],
        sessions=[
            AdminUserSession(
                id=s.id,
                kind=s.kind,
                user_agent=s.user_agent,
                ip=s.ip,
                region=s.region,
                created_at=s.created_at,
                last_used_at=s.last_used_at,
                expires_at=s.expires_at,
            )
            for s in sessions
        ],
        data_requests=[
            DeleteRequestRead(
                id=r.id,
                request_type=r.request_type,
                status=r.status,
                priority=r.priority,
                received_at=r.received_at,
                due_at=r.due_at,
                fulfilled_at=r.fulfilled_at,
            )
            for r in requests
        ],
    )


async def get_user(db: AsyncSession, user_id: uuid.UUID) -> AdminUserDetail:
    return await _detail(db, await _user_or_404(db, user_id))


# ------------------------------------------------------------------ users: writes


async def _writable_target(db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID) -> User:
    """Rate limit, self/admin/deleted guards, then the locked target row."""
    await write_guard(ctx)
    return await _guarded_target(db, ctx, user_id)


async def _guarded_target(db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID) -> User:
    """Self/admin/deleted guards, then the locked target row (no rate limit)."""
    if user_id == ctx.user.id:
        raise conflict("You cannot do this to your own account.", code=SELF_ACTION)
    user = await _user_or_404(db, user_id, lock=True)
    if await _admins(db, [user.id]):
        raise conflict(
            "This is an admin staff account. Manage it from the admin staff page.",
            code=ADMIN_ACCOUNT,
        )
    if user.status == AccountStatus.deleted or user.deleted_at is not None:
        raise conflict("This account has been deleted.", code=INVALID_STATE)
    return user


async def _end_sessions(db: AsyncSession, user_id: uuid.UUID, reason: str) -> int:
    rows = await db.execute(
        select(AuthSession).where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
    )
    sessions = list(rows.scalars())
    now = _now()
    for session in sessions:
        session.revoked_at = now
        session.revoked_reason = reason
    return len(sessions)


async def _audit_user(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    user: User,
    *,
    permission: str,
    reason: str,
    field: str | None = None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    target_type: AuditTargetType = AuditTargetType.user,
    target_id: uuid.UUID | None = None,
) -> None:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=target_type,
        target_id=target_id or user.id,
        target_field=field,
        reason=reason,
        before=before,
        after=after,
    )


async def _commit_detail(db: AsyncSession, user: User) -> AdminUserDetail:
    await db.commit()
    return await _detail(db, await _user_or_404(db, user.id))


async def suspend_user(
    db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID, payload: AdminReasonRequest
) -> AdminUserDetail:
    user = await _writable_target(db, ctx, user_id)
    await _suspend(db, ctx, user, reason=payload.reason, permission=PERM_MANAGE)
    return await _commit_detail(db, user)


async def _suspend(
    db: AsyncSession, ctx: AdminContext, user: User, *, reason: str, permission: str
) -> dict[str, Any]:
    if user.status not in (AccountStatus.active, AccountStatus.pending):
        raise conflict(f"Only active accounts can be suspended (now {user.status}).", INVALID_STATE)
    before = user.status
    user.status = AccountStatus.suspended
    ended = await _end_sessions(db, user.id, "admin_suspended")
    await _audit_user(
        db,
        ctx,
        AuditAction.user_suspended,
        user,
        permission=permission,
        reason=reason,
        field="status",
        before={"status": before},
        after={"status": AccountStatus.suspended, "sessions_ended": ended},
    )
    return {"user_status_before": str(before), "sessions_ended": ended}


async def suspend_user_in_transaction(
    db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID, *, reason: str, permission: str
) -> dict[str, Any]:
    """Suspend with the same guards and audit row as ``suspend_user`` but
    without the rate limit or commit: the caller (15e moderation) already
    ran ``write_guard`` and commits its own change in the same transaction.
    Returns what changed, for the caller's records."""
    user = await _guarded_target(db, ctx, user_id)
    return await _suspend(db, ctx, user, reason=reason, permission=permission)


async def restore_user(
    db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID, payload: AdminReasonRequest
) -> AdminUserDetail:
    user = await _writable_target(db, ctx, user_id)
    await _restore(db, ctx, user, reason=payload.reason, permission=PERM_MANAGE)
    return await _commit_detail(db, user)


async def _restore(
    db: AsyncSession, ctx: AdminContext, user: User, *, reason: str, permission: str
) -> dict[str, Any]:
    if user.status != AccountStatus.suspended:
        raise conflict("Only suspended accounts can be restored.", INVALID_STATE)
    # Never skip email verification: an unverified account goes back to pending.
    after = AccountStatus.active if user.email_verified_at is not None else AccountStatus.pending
    user.status = after
    await _audit_user(
        db,
        ctx,
        AuditAction.user_restored,
        user,
        permission=permission,
        reason=reason,
        field="status",
        before={"status": AccountStatus.suspended},
        after={"status": after},
    )
    return {"user_status_after": str(after)}


async def restore_user_in_transaction(
    db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID, *, reason: str, permission: str
) -> dict[str, Any]:
    """``restore_user`` without the rate limit or commit, for a caller that
    commits its own change in the same transaction (15f: an overturned
    appeal). Same guards and audit row."""
    user = await _guarded_target(db, ctx, user_id)
    return await _restore(db, ctx, user, reason=reason, permission=permission)


async def force_logout(
    db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID, payload: AdminReasonRequest
) -> AdminUserDetail:
    user = await _writable_target(db, ctx, user_id)
    ended = await _end_sessions(db, user.id, "admin_force_logout")
    await _audit_user(
        db,
        ctx,
        AuditAction.user_sessions_revoked,
        user,
        permission=PERM_MANAGE,
        reason=payload.reason,
        field="sessions",
        after={"sessions_ended": ended},
    )
    return await _commit_detail(db, user)


async def revoke_session(
    db: AsyncSession,
    ctx: AdminContext,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    payload: AdminReasonRequest,
) -> AdminUserDetail:
    user = await _writable_target(db, ctx, user_id)
    session = (
        await db.execute(
            select(AuthSession).where(
                AuthSession.id == session_id,
                AuthSession.user_id == user.id,
                AuthSession.revoked_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if session is None or _aware(session.expires_at) <= _now():
        raise not_found("Session not found.")
    session.revoked_at = _now()
    session.revoked_reason = "admin_revoked"
    await _audit_user(
        db,
        ctx,
        AuditAction.user_session_revoked,
        user,
        permission=PERM_MANAGE,
        reason=payload.reason,
        target_type=AuditTargetType.auth_session,
        target_id=session.id,
        before={"user_id": str(user.id), "kind": session.kind, "ip": session.ip},
        after={"revoked": True},
    )
    return await _commit_detail(db, user)


async def set_user_verification(
    db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID, payload: AdminUserVerificationUpdate
) -> AdminUserDetail:
    user = await _writable_target(db, ctx, user_id)
    if user.verification == payload.state:
        raise conflict(f"The account is already {payload.state.value}.", INVALID_STATE)
    before = user.verification
    user.verification = ReviewState(payload.state)
    await _audit_user(
        db,
        ctx,
        AuditAction.user_verification_set,
        user,
        permission=PERM_VERIFY,
        reason=payload.reason,
        field="verification",
        before={"verification": before},
        after={"verification": user.verification},
    )
    return await _commit_detail(db, user)


async def delete_user(
    db: AsyncSession, ctx: AdminContext, user_id: uuid.UUID, payload: AdminUserDeleteRequest
) -> AdminUserDetail:
    user = await _writable_target(db, ctx, user_id)
    if payload.confirm_email.lower() != user.primary_email.lower():
        message = "Type the account's email address to confirm."
        raise validation_error(
            message,
            details=[{"loc": ["body", "confirm_email"], "msg": message, "type": "value_error"}],
        )
    before = user.status
    now = _now()
    user.status = AccountStatus.deleted
    user.deleted_at = now
    ended = await _end_sessions(db, user.id, "admin_deleted")
    await _audit_user(
        db,
        ctx,
        AuditAction.user_deleted,
        user,
        permission=PERM_DELETE,
        reason=payload.reason,
        field="status",
        before={"status": before},
        after={"status": AccountStatus.deleted, "sessions_ended": ended},
    )
    return await _commit_detail(db, user)


# ------------------------------------------------------------------ organizations


def _member_count():  # noqa: ANN202 - SQLAlchemy scalar subquery
    return (
        select(func.count())
        .select_from(OrganizationMember)
        .where(
            OrganizationMember.org_id == Organization.id,
            OrganizationMember.deleted_at.is_(None),
            OrganizationMember.status == MemberStatus.active,
        )
        .correlate(Organization)
        .scalar_subquery()
    )


def _org_item(org: Organization, members: int) -> dict[str, Any]:
    return {
        "id": org.id,
        "name": org.name,
        "slug": org.slug,
        "type": org.type,
        "status": org.status,
        "verified_at": org.verified_at,
        "city": org.city,
        "region": org.region,
        "country": org.country,
        "member_count": members,
        "created_at": org.created_at,
    }


async def list_orgs(
    db: AsyncSession,
    *,
    q: str | None,
    type: OrgType | None,  # noqa: A002 - mirrors the query parameter
    status: AccountStatus | None,
    verified: bool | None,
    limit: int,
    offset: int,
) -> AdminOrgPage:
    conditions: list[ColumnElement[bool]] = [Organization.deleted_at.is_(None)]
    if type is not None:
        conditions.append(Organization.type == type)
    if status is not None:
        conditions.append(Organization.status == status.value)
    if verified is not None:
        conditions.append(
            Organization.verified_at.is_not(None)
            if verified
            else Organization.verified_at.is_(None)
        )
    if q:
        pattern = _like(q)
        matches: list[ColumnElement[bool]] = [
            func.lower(Organization.name).like(pattern, escape="\\"),
            func.lower(Organization.slug).like(pattern, escape="\\"),
        ]
        as_id = _as_uuid(q)
        if as_id is not None:
            matches.append(Organization.id == as_id)
        conditions.append(or_(*matches))
    total = await db.scalar(select(func.count()).select_from(Organization).where(*conditions))
    rows = (
        await db.execute(
            select(Organization, _member_count())
            .where(*conditions)
            .order_by(Organization.created_at.desc(), Organization.id)
            .limit(limit)
            .offset(offset)
        )
    ).all()
    return AdminOrgPage(
        items=[AdminOrgListItem(**_org_item(org, int(count or 0))) for org, count in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def _org_detail(db: AsyncSession, org: Organization) -> AdminOrgDetail:
    live = and_(
        OrganizationMember.org_id == org.id,
        OrganizationMember.deleted_at.is_(None),
        OrganizationMember.status == MemberStatus.active,
    )
    count = await db.scalar(select(func.count()).select_from(OrganizationMember).where(live))
    open_jobs = await db.scalar(
        select(func.count())
        .select_from(Job)
        .where(Job.org_id == org.id, Job.status == "open", Job.deleted_at.is_(None))
    )
    members = (
        await db.execute(
            select(OrganizationMember, User)
            .join(User, User.id == OrganizationMember.user_id)
            .where(live)
            .order_by(_ROLE_ORDER, OrganizationMember.joined_at, OrganizationMember.id)
            .limit(MEMBER_PREVIEW)
        )
    ).all()
    return AdminOrgDetail(
        **_org_item(org, int(count or 0)),
        summary=org.summary,
        website=org.website,
        founded_year=org.founded_year,
        logo_url=org.logo_url,
        logo_initials=org.logo_initials,
        updated_at=org.updated_at,
        open_jobs=int(open_jobs or 0),
        members=[
            AdminOrgMember(
                user_id=user.id,
                display_name=user.display_name,
                email=user.primary_email,
                verification=user.verification,
                role=member.role,
                status=member.status,
                title=member.title,
                is_founder=member.is_founder,
                joined_at=member.joined_at,
            )
            for member, user in members
        ],
    )


async def _org(db: AsyncSession, org_id: uuid.UUID, *, lock: bool = False) -> Organization:
    query = (
        select(Organization)
        .where(Organization.id == org_id, Organization.deleted_at.is_(None))
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    org = (await db.execute(query)).scalar_one_or_none()
    if org is None:
        raise not_found("Organization not found.")
    return org


async def get_org(db: AsyncSession, org_id: uuid.UUID) -> AdminOrgDetail:
    return await _org_detail(db, await organization_service.org_or_404(db, org_id))


async def _audit_org(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    org: Organization,
    *,
    permission: str,
    reason: str,
    field: str,
    before: dict[str, Any],
    after: dict[str, Any],
) -> AdminOrgDetail:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=AuditTargetType.organization,
        target_id=org.id,
        target_field=field,
        org_id=org.id,
        reason=reason,
        before=before,
        after=after,
    )
    await db.commit()
    return await _org_detail(db, await _org(db, org.id))


async def suspend_org(
    db: AsyncSession, ctx: AdminContext, org_id: uuid.UUID, payload: AdminReasonRequest
) -> AdminOrgDetail:
    await write_guard(ctx)
    org = await _org(db, org_id, lock=True)
    _suspend_org_row(org)
    return await _audit_org(
        db,
        ctx,
        AuditAction.org_suspended,
        org,
        permission=PERM_ORGS,
        reason=payload.reason,
        field="status",
        before={"status": ORG_ACTIVE},
        after={"status": ORG_SUSPENDED},
    )


def _suspend_org_row(org: Organization) -> None:
    if org.status != ORG_ACTIVE:
        raise conflict(
            f"Only active organizations can be suspended (now {org.status}).", INVALID_STATE
        )
    org.status = ORG_SUSPENDED


async def suspend_org_in_transaction(
    db: AsyncSession, ctx: AdminContext, org_id: uuid.UUID, *, reason: str, permission: str
) -> dict[str, Any]:
    """``suspend_org`` without the rate limit or commit (see
    ``suspend_user_in_transaction``); writes the same audit row."""
    org = await _org(db, org_id, lock=True)
    _suspend_org_row(org)
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.org_suspended,
        permission=permission,
        target_type=AuditTargetType.organization,
        target_id=org.id,
        target_field="status",
        org_id=org.id,
        reason=reason,
        before={"status": ORG_ACTIVE},
        after={"status": ORG_SUSPENDED},
    )
    return {"org_status_before": ORG_ACTIVE}


async def restore_org_in_transaction(
    db: AsyncSession, ctx: AdminContext, org_id: uuid.UUID, *, reason: str, permission: str
) -> dict[str, Any]:
    """``restore_org`` without the rate limit or commit (see
    ``restore_user_in_transaction``); writes the same audit row."""
    org = await _org(db, org_id, lock=True)
    if org.status != ORG_SUSPENDED:
        raise conflict("Only suspended organizations can be restored.", INVALID_STATE)
    org.status = ORG_ACTIVE
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.org_restored,
        permission=permission,
        target_type=AuditTargetType.organization,
        target_id=org.id,
        target_field="status",
        org_id=org.id,
        reason=reason,
        before={"status": ORG_SUSPENDED},
        after={"status": ORG_ACTIVE},
    )
    return {"org_status_after": ORG_ACTIVE}


async def restore_org(
    db: AsyncSession, ctx: AdminContext, org_id: uuid.UUID, payload: AdminReasonRequest
) -> AdminOrgDetail:
    await write_guard(ctx)
    org = await _org(db, org_id, lock=True)
    if org.status != ORG_SUSPENDED:
        raise conflict("Only suspended organizations can be restored.", INVALID_STATE)
    org.status = ORG_ACTIVE
    return await _audit_org(
        db,
        ctx,
        AuditAction.org_restored,
        org,
        permission=PERM_ORGS,
        reason=payload.reason,
        field="status",
        before={"status": ORG_SUSPENDED},
        after={"status": ORG_ACTIVE},
    )


async def set_org_verification(
    db: AsyncSession, ctx: AdminContext, org_id: uuid.UUID, payload: AdminOrgVerificationUpdate
) -> AdminOrgDetail:
    await write_guard(ctx)
    org = await _org(db, org_id, lock=True)
    if payload.verified == (org.verified_at is not None):
        state = "verified" if payload.verified else "not verified"
        raise conflict(f"The organization is already {state}.", INVALID_STATE)
    before = org.verified_at
    org.verified_at = _now() if payload.verified else None
    return await _audit_org(
        db,
        ctx,
        AuditAction.org_verification_set,
        org,
        permission=PERM_VERIFY,
        reason=payload.reason,
        field="verified_at",
        before={"verified": before is not None, "verified_at": before},
        after={"verified": payload.verified, "verified_at": org.verified_at},
    )
