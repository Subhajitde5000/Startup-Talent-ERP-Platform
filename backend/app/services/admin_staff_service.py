"""Admin's own account and staff management (Step 15a). No HTTP code here.

Own account (any level): profile read/edit, own sessions, recovery codes.
Staff (plan A8/A9): managers may list; only a super_admin may create, edit,
revoke or reset MFA. Guards:
- no self-demotion, self-revoke or self MFA reset (409 ``SELF_ACTION``);
- the last active super_admin can never be demoted or revoked
  (409 ``LAST_SUPER_ADMIN``);
- editing your own IP allow-list must keep your current IP inside it;
- a ``user_id`` that is not an admin member is 404, never another user's data.
Every write is audited in the same transaction in ``audit_events`` (Step 15b).
"""

from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import BackgroundTasks
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import ADMIN_CAPABILITIES, AdminContext, has_level
from app.core.config import get_settings
from app.core.exceptions import (
    ADMIN_REVOKED,
    EMAIL_IN_USE,
    LAST_SUPER_ADMIN,
    SELF_ACTION,
    conflict,
    invalid_mfa_code,
    not_found,
    rate_limited,
    validation_error,
)
from app.core.request_ip import ip_in
from app.core.security import generate_opaque_token, hash_password, hash_token
from app.models.admin import AdminMember, AdminPermissionLevel
from app.models.audit import AuditAction, AuditTargetType
from app.models.auth import AuthSession, LoginAttempt, PasswordResetToken
from app.models.user import AccountStatus, User, UserRole, UserRoleRow
from app.schemas.admin import (
    AdminMeRead,
    AdminMeUpdate,
    AdminMfaStatus,
    AdminPermissionRead,
    AdminReasonRequest,
    AdminSessionPage,
    AdminSessionRead,
    AdminStaffCreate,
    AdminStaffPage,
    AdminStaffRead,
    AdminStaffUpdate,
    RecoveryCodesRegenerateRequest,
    RecoveryCodesResponse,
)
from app.schemas.auth import _validate_password
from app.schemas.common import clean_text
from app.services import audit_service, email_service
from app.services.admin_auth_service import (
    ADMIN_SESSION,
    _aware,
    check_totp,
    issue_recovery_codes,
    live_totp,
    recovery_codes_remaining,
    revoke_admin_sessions,
    wipe_mfa,
)
from app.services.auth_service import _get_user_by_email
from app.services.rate_limiter import rate_limiter

StaffStatus = Literal["active", "revoked", "all"]


def _now() -> datetime:
    return datetime.now(UTC)


async def write_guard(ctx: AdminContext) -> None:
    """Per-admin write rate limit shared by every console write (15a+)."""
    settings = get_settings()
    if not await rate_limiter.check(
        f"admin_write:{ctx.user.id}",
        settings.ADMIN_WRITE_LIMIT,
        settings.ADMIN_WRITE_WINDOW_SECONDS,
    ):
        raise rate_limited()


_write_guard = write_guard

_OWN = "admin.profile.manage_own"
_MANAGE = "admin.staff.manage"


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    *,
    permission: str,
    target_id: UUID,
    target_type: AuditTargetType = AuditTargetType.admin_member,
    **kwargs: object,
) -> None:
    """Who/where (IP, device, session, route, request id) come from ``ctx``."""
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=target_type,
        target_id=target_id,
        **kwargs,  # type: ignore[arg-type]
    )


# ----------------------------------------------------------------- own account


async def get_me(db: AsyncSession, ctx: AdminContext) -> AdminMeRead:
    user, member = ctx.user, ctx.member
    factor = await live_totp(db, user.id)
    confirmed = factor is not None and factor.confirmed_at is not None
    return AdminMeRead(
        id=user.id,
        email=user.primary_email,
        display_name=user.display_name,
        handle=user.handle,
        title=user.headline,
        avatar_url=user.avatar_url,
        avatar_initials=user.avatar_initials,
        permission_level=member.permission_level,
        department=member.department,
        emergency_phone=member.emergency_phone,
        ip_allowlist=list(member.ip_allowlist or []),
        session_ttl_min=member.session_ttl_min,
        last_review_at=member.last_review_at,
        admin_since=member.created_at,
        current_session_id=ctx.session.id,
        session_expires_at=_aware(ctx.session.expires_at),
        current_ip=ctx.ip,
        mfa=AdminMfaStatus(
            totp_enabled=confirmed,
            totp_confirmed_at=factor.confirmed_at if confirmed and factor else None,
            recovery_codes_remaining=await recovery_codes_remaining(db, user.id),
        ),
        permissions=[
            AdminPermissionRead(
                key=cap.key,
                label=cap.label,
                module=cap.module,
                minimum_level=cap.minimum_level,
                can_write=cap.can_write,
                can_delete=cap.can_delete,
            )
            for cap in ADMIN_CAPABILITIES
            if has_level(member, cap.minimum_level)
        ],
    )


async def update_me(db: AsyncSession, ctx: AdminContext, payload: AdminMeUpdate) -> AdminMeRead:
    await _write_guard(ctx)
    user, member = ctx.user, ctx.member
    targets: dict[str, tuple[object, str]] = {
        "display_name": (user, "display_name"),
        "title": (user, "headline"),
        "avatar_initials": (user, "avatar_initials"),
        "department": (member, "department"),
        "emergency_phone": (member, "emergency_phone"),
    }
    before: dict[str, object] = {}
    after: dict[str, object] = {}
    for field in sorted(payload.model_fields_set):
        obj, attr = targets[field]
        new = getattr(payload, field)
        old = getattr(obj, attr)
        if old != new:
            setattr(obj, attr, new)
            # The audit helper redacts any key containing "phone", so the
            # number itself never reaches the log (only that it changed).
            before[field] = old
            after[field] = new
    if after:
        await _audit(
            db,
            ctx,
            AuditAction.admin_profile_updated,
            permission=_OWN,
            target_id=user.id,
            target_field=",".join(after),
            before=before,
            after=after,
        )
        await db.commit()
    return await get_me(db, ctx)


async def list_sessions(
    db: AsyncSession, ctx: AdminContext, *, limit: int, offset: int
) -> AdminSessionPage:
    conditions = (
        AuthSession.user_id == ctx.user.id,
        AuthSession.kind == ADMIN_SESSION,
        AuthSession.revoked_at.is_(None),
        AuthSession.expires_at > _now(),
    )
    total = await db.scalar(select(func.count()).select_from(AuthSession).where(*conditions))
    rows = (
        await db.execute(
            select(AuthSession)
            .where(*conditions)
            .order_by(AuthSession.created_at.desc(), AuthSession.id)
            .limit(limit)
            .offset(offset)
        )
    ).scalars()
    return AdminSessionPage(
        items=[
            AdminSessionRead(
                id=s.id,
                created_at=s.created_at,
                last_used_at=s.last_used_at,
                expires_at=s.expires_at,
                ip=s.ip,
                user_agent=s.user_agent,
                is_current=s.id == ctx.session.id,
            )
            for s in rows
        ],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def revoke_own_session(db: AsyncSession, ctx: AdminContext, session_id: UUID) -> None:
    await _write_guard(ctx)
    session = await db.get(AuthSession, session_id)
    if (
        session is None
        or session.user_id != ctx.user.id
        or session.kind != ADMIN_SESSION
        or session.revoked_at is not None
    ):
        raise not_found("Session not found.")
    session.revoked_at = _now()
    session.revoked_reason = "revoked_by_owner"
    await _audit(
        db,
        ctx,
        AuditAction.admin_session_revoked,
        permission=_OWN,
        target_type=AuditTargetType.admin_session,
        target_id=session.id,
        before={"status": "active"},
        after={"status": "revoked", "revoked_reason": "revoked_by_owner"},
    )
    await db.commit()


async def regenerate_recovery_codes(
    db: AsyncSession, ctx: AdminContext, payload: RecoveryCodesRegenerateRequest
) -> RecoveryCodesResponse:
    settings = get_settings()
    if not await rate_limiter.check(
        f"admin_mfa:acct:{ctx.user.id}",
        settings.ADMIN_MFA_ACCOUNT_LIMIT,
        settings.ADMIN_MFA_ACCOUNT_WINDOW_SECONDS,
    ):
        raise rate_limited()
    factor = await live_totp(db, ctx.user.id)
    if factor is None or factor.confirmed_at is None or not check_totp(factor, payload.code):
        raise invalid_mfa_code()
    codes = await issue_recovery_codes(db, ctx.user.id)
    await _audit(
        db,
        ctx,
        AuditAction.admin_recovery_codes_regenerated,
        permission=_OWN,
        target_id=ctx.user.id,
        after={"codes_issued": len(codes)},
    )
    await db.commit()
    return RecoveryCodesResponse(recovery_codes=codes)


# ----------------------------------------------------------------- staff


def _staff_read(
    user: User,
    member: AdminMember,
    *,
    last_login_at: datetime | None,
    show_phone: bool,
) -> AdminStaffRead:
    return AdminStaffRead(
        user_id=user.id,
        email=user.primary_email,
        display_name=user.display_name,
        title=user.headline,
        permission_level=member.permission_level,
        department=member.department,
        emergency_phone=member.emergency_phone if show_phone else None,
        ip_allowlist=list(member.ip_allowlist or []),
        session_ttl_min=member.session_ttl_min,
        mfa_enrolled=user.two_factor_enabled,
        status="revoked" if member.revoked_at is not None else "active",
        last_login_at=last_login_at,
        last_review_at=member.last_review_at,
        created_at=member.created_at,
        revoked_at=member.revoked_at,
    )


async def _last_logins(db: AsyncSession, user_ids: list[UUID]) -> dict[UUID, datetime]:
    if not user_ids:
        return {}
    rows = await db.execute(
        select(LoginAttempt.user_id, func.max(LoginAttempt.created_at))
        .where(LoginAttempt.user_id.in_(user_ids), LoginAttempt.succeeded.is_(True))
        .group_by(LoginAttempt.user_id)
    )
    return {uid: ts for uid, ts in rows.all() if uid is not None}


def _show_phone(ctx: AdminContext) -> bool:
    return has_level(ctx.member, AdminPermissionLevel.super_admin)


async def _read_one(db: AsyncSession, ctx: AdminContext, user: User, member: AdminMember):
    logins = await _last_logins(db, [user.id])
    return _staff_read(user, member, last_login_at=logins.get(user.id), show_phone=_show_phone(ctx))


async def list_staff(
    db: AsyncSession,
    ctx: AdminContext,
    *,
    level: AdminPermissionLevel | None,
    status: StaffStatus,
    q: str | None,
    limit: int,
    offset: int,
) -> AdminStaffPage:
    conditions: list[ColumnElement[bool]] = [User.deleted_at.is_(None)]
    if level is not None:
        conditions.append(AdminMember.permission_level == level)
    if status == "active":
        conditions.append(AdminMember.revoked_at.is_(None))
    elif status == "revoked":
        conditions.append(AdminMember.revoked_at.is_not(None))
    if q:
        pattern = (
            "%" + q.lower().replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"
        )
        conditions.append(
            or_(
                func.lower(User.primary_email).like(pattern, escape="\\"),
                func.lower(User.display_name).like(pattern, escape="\\"),
            )
        )
    base = select(User, AdminMember).join(AdminMember, AdminMember.user_id == User.id)
    total = await db.scalar(
        select(func.count())
        .select_from(AdminMember)
        .join(User, AdminMember.user_id == User.id)
        .where(*conditions)
    )
    rows = (
        await db.execute(
            base.where(*conditions)
            .order_by(func.lower(User.display_name), User.id)
            .limit(limit)
            .offset(offset)
        )
    ).all()
    logins = await _last_logins(db, [u.id for u, _ in rows])
    show_phone = _show_phone(ctx)
    return AdminStaffPage(
        items=[
            _staff_read(u, m, last_login_at=logins.get(u.id), show_phone=show_phone)
            for u, m in rows
        ],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def _target(db: AsyncSession, user_id: UUID) -> tuple[User, AdminMember]:
    member = await db.get(AdminMember, user_id)
    user = await db.get(User, user_id) if member is not None else None
    if member is None or user is None or user.deleted_at is not None:
        raise not_found("Admin not found.")
    return user, member


async def _active_super_admins(db: AsyncSession) -> int:
    count = await db.scalar(
        select(func.count())
        .select_from(AdminMember)
        .join(User, AdminMember.user_id == User.id)
        .where(
            AdminMember.permission_level == AdminPermissionLevel.super_admin,
            AdminMember.revoked_at.is_(None),
            User.deleted_at.is_(None),
            User.status == AccountStatus.active,
        )
    )
    return int(count or 0)


async def create_staff(
    db: AsyncSession,
    ctx: AdminContext,
    payload: AdminStaffCreate,
    *,
    background_tasks: BackgroundTasks | None = None,
) -> AdminStaffRead:
    """New DEDICATED account (plan A1/A8): the email must be unused. The
    person sets a password through a single-use emailed link (the existing
    reset-password flow) and enrolls MFA at the first admin login."""
    await _write_guard(ctx)
    settings = get_settings()
    email = payload.email.strip().lower()
    if await _get_user_by_email(db, email) is not None:
        raise conflict("An account with this email already exists.", code=EMAIL_IN_USE)
    now = _now()
    user = User(
        primary_email=email,
        password_hash=None,
        display_name=payload.display_name,
        headline=payload.title,
        status=AccountStatus.active,
        email_verified_at=now,
    )
    db.add(user)
    await db.flush()
    db.add(UserRoleRow(user_id=user.id, role=UserRole.admin, is_primary=True))
    member = AdminMember(
        user_id=user.id,
        permission_level=payload.permission_level,
        department=payload.department,
        ip_allowlist=payload.ip_allowlist,
        session_ttl_min=payload.session_ttl_min,
        last_review_at=now,
    )
    db.add(member)
    raw_token = generate_opaque_token()
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=hash_token(raw_token),
            expires_at=now + timedelta(hours=settings.ADMIN_SETUP_LINK_HOURS),
            requested_ip=ctx.ip,
        )
    )
    await _audit(
        db,
        ctx,
        AuditAction.admin_staff_created,
        permission=_MANAGE,
        target_id=user.id,
        after={
            "email": email,
            "permission_level": payload.permission_level,
            "department": payload.department,
            "ip_allowlist": payload.ip_allowlist,
            "session_ttl_min": payload.session_ttl_min,
        },
    )
    await db.commit()
    await db.refresh(member)

    link = f"{settings.FRONTEND_BASE_URL.rstrip('/')}/reset-password?token={raw_token}"
    subject = "Your Forma admin console account"
    body = (
        f"An admin console account was created for you. Set your password with this "
        f"single-use link (expires in {settings.ADMIN_SETUP_LINK_HOURS} hours): {link}\n"
        "You will set up an authenticator app the first time you sign in to the admin "
        "console. If you did not expect this email, contact your security team."
    )
    if background_tasks is not None:
        background_tasks.add_task(email_service.safe_send_email, email, subject, body)
    else:
        await email_service.safe_send_email(email, subject, body)
    return _staff_read(user, member, last_login_at=None, show_phone=True)


async def update_staff(
    db: AsyncSession, ctx: AdminContext, user_id: UUID, payload: AdminStaffUpdate
) -> AdminStaffRead:
    await _write_guard(ctx)
    user, member = await _target(db, user_id)
    if member.revoked_at is not None:
        raise conflict("This admin's access has been revoked.", code=ADMIN_REVOKED)
    fields = payload.model_fields_set
    is_self = user.id == ctx.user.id
    new_level = payload.permission_level
    if "permission_level" in fields and new_level != member.permission_level:
        if is_self:
            raise conflict("You cannot change your own permission level.", code=SELF_ACTION)
        if (
            member.permission_level == AdminPermissionLevel.super_admin
            and await _active_super_admins(db) <= 1
        ):
            raise conflict("The last super admin cannot be demoted.", code=LAST_SUPER_ADMIN)
    if (
        is_self
        and "ip_allowlist" in fields
        and payload.ip_allowlist
        and not ip_in(ctx.ip, payload.ip_allowlist)
    ):
        raise validation_error(
            "Your current IP must stay inside your own allow-list.",
            {"field": "ip_allowlist", "current_ip": ctx.ip},
        )

    before: dict[str, object] = {}
    after: dict[str, object] = {}
    for field in sorted(fields):
        new = getattr(payload, field)
        old = getattr(member, field)
        if old != new:
            before[field] = old.value if isinstance(old, AdminPermissionLevel) else old
            after[field] = new.value if isinstance(new, AdminPermissionLevel) else new
            setattr(member, field, new)
    member.last_review_at = _now()
    await _audit(
        db,
        ctx,
        AuditAction.admin_staff_updated,
        permission=_MANAGE,
        target_id=user.id,
        target_field=",".join(after) or None,
        before=before,
        after=after,
    )
    await db.commit()
    await db.refresh(member)
    return await _read_one(db, ctx, user, member)


async def revoke_staff(
    db: AsyncSession, ctx: AdminContext, user_id: UUID, payload: AdminReasonRequest
) -> AdminStaffRead:
    """Final in 15a (plan A14): access, admin role and sessions all end."""
    await _write_guard(ctx)
    if user_id == ctx.user.id:
        raise conflict("You cannot revoke your own admin access.", code=SELF_ACTION)
    user, member = await _target(db, user_id)
    if member.revoked_at is not None:
        raise conflict("This admin's access is already revoked.", code=ADMIN_REVOKED)
    if (
        member.permission_level == AdminPermissionLevel.super_admin
        and await _active_super_admins(db) <= 1
    ):
        raise conflict("The last super admin cannot be revoked.", code=LAST_SUPER_ADMIN)
    now = _now()
    member.revoked_at = now
    role = await db.get(UserRoleRow, (user.id, UserRole.admin))
    if role is not None and role.revoked_at is None:
        role.revoked_at = now
    ended = await revoke_admin_sessions(db, user.id, "admin_access_revoked")
    await _audit(
        db,
        ctx,
        AuditAction.admin_staff_revoked,
        permission=_MANAGE,
        target_id=user.id,
        target_field="status",
        reason=payload.reason,
        before={"status": "active", "permission_level": member.permission_level},
        after={"status": "revoked", "sessions_ended": ended},
    )
    await db.commit()
    await db.refresh(member)
    return await _read_one(db, ctx, user, member)


async def reset_staff_mfa(
    db: AsyncSession, ctx: AdminContext, user_id: UUID, payload: AdminReasonRequest
) -> AdminStaffRead:
    """Wipe the target's factors and end their sessions; their next login
    re-enrolls. Your own MFA is reset only by the bootstrap CLI (break-glass)."""
    await _write_guard(ctx)
    if user_id == ctx.user.id:
        raise conflict("You cannot reset your own MFA here.", code=SELF_ACTION)
    user, member = await _target(db, user_id)
    if member.revoked_at is not None:
        raise conflict("This admin's access has been revoked.", code=ADMIN_REVOKED)
    await wipe_mfa(db, user)
    ended = await revoke_admin_sessions(db, user.id, "mfa_reset")
    await _audit(
        db,
        ctx,
        AuditAction.admin_mfa_reset,
        permission=_MANAGE,
        target_id=user.id,
        target_field="mfa",
        reason=payload.reason,
        after={"mfa_enrolled": False, "sessions_ended": ended},
    )
    await db.commit()
    await db.refresh(user)
    return await _read_one(db, ctx, user, member)


# ----------------------------------------------------------------- CLI (A12)


class BootstrapError(Exception):
    """A refusal the CLI prints as-is (exit code 1)."""


async def _active_admin_count(db: AsyncSession) -> int:
    count = await db.scalar(
        select(func.count())
        .select_from(AdminMember)
        .join(User, AdminMember.user_id == User.id)
        .where(AdminMember.revoked_at.is_(None), User.deleted_at.is_(None))
    )
    return int(count or 0)


async def bootstrap_first_admin(
    db: AsyncSession, *, email: str, display_name: str, password: str
) -> User:
    """Create the FIRST super_admin. Refused once any active admin exists
    (from then on admins are created in the console), so the command can
    never be used to add a backdoor account. There is no public sign-up."""
    email = email.strip().lower()
    name = clean_text(display_name, 160)
    if not name:
        raise BootstrapError("A display name is required.")
    try:
        _validate_password(password)
    except ValueError as exc:
        raise BootstrapError(str(exc)) from None
    if await _active_admin_count(db) > 0:
        raise BootstrapError(
            "An active admin already exists. Create further admins in the admin console "
            "(Staff), or use `reset-mfa` if the last super admin lost their authenticator."
        )
    if await _get_user_by_email(db, email) is not None:
        raise BootstrapError(
            "An account with this email already exists. Admin accounts are dedicated: "
            "use a new email address."
        )
    now = _now()
    user = User(
        primary_email=email,
        password_hash=hash_password(password),
        display_name=name,
        status=AccountStatus.active,
        email_verified_at=now,
    )
    db.add(user)
    await db.flush()
    db.add(UserRoleRow(user_id=user.id, role=UserRole.admin, is_primary=True))
    db.add(
        AdminMember(
            user_id=user.id,
            permission_level=AdminPermissionLevel.super_admin,
            last_review_at=now,
        )
    )
    await audit_service.record(
        db,
        audit_service.SYSTEM_CLI,
        AuditAction.admin_bootstrapped,
        target_type=AuditTargetType.admin_member,
        target_id=user.id,
        after={"email": email, "permission_level": AdminPermissionLevel.super_admin},
    )
    await db.commit()
    return user


async def break_glass_reset_mfa(db: AsyncSession, *, email: str) -> int:
    """Wipe an active admin's MFA and end their admin sessions from the
    server shell (lost authenticator AND recovery codes, e.g. the only super
    admin). Returns the number of sessions ended. Audited with source=cli."""
    user = await _get_user_by_email(db, email.strip().lower())
    member = await db.get(AdminMember, user.id) if user is not None else None
    if user is None or member is None or member.revoked_at is not None:
        raise BootstrapError("No active admin with this email.")
    await wipe_mfa(db, user)
    ended = await revoke_admin_sessions(db, user.id, "mfa_reset")
    await audit_service.record(
        db,
        audit_service.SYSTEM_CLI,
        AuditAction.admin_mfa_reset,
        target_type=AuditTargetType.admin_member,
        target_id=user.id,
        target_field="mfa",
        reason="Break-glass MFA reset from the server command line.",
        after={"mfa_enrolled": False, "sessions_ended": ended},
    )
    await db.commit()
    return ended
