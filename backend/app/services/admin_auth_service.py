"""Admin console authentication (Step 15a). No HTTP code here.

Flow (plan A1-A3):
1. ``login``: email + password for an ACTIVE admin member, inside the member's
   IP allow-list. Returns a 5-minute MFA challenge, never tokens. On the
   first login (or after an MFA reset) it also creates a pending TOTP secret
   and returns it once for the authenticator app.
2. ``verify_mfa``: challenge + TOTP code (or a single-use recovery code once
   enrolled). Only now is an ``admin`` session created. Completing enrollment
   also returns 10 recovery codes, once.
3. ``refresh``: rotates the session (reuse of a rotated token revokes the
   chain, as for users). Refused after ``session_ttl_min`` idle minutes or
   past the absolute cap ``ADMIN_SESSION_MAX_HOURS`` (rotation never extends
   ``expires_at``).
4. ``logout``: revokes the session.

Failures are written to ``login_attempts`` (``admin_*`` reasons) and answer
with the same generic errors as user login, so the admin endpoint does not
reveal which emails are admins. Successful sign-in, enrollment, recovery-code
use and sign-out are audited in ``audit_events`` (Step 15b). Failed sign-ins
stay in ``login_attempts`` only, so an attacker cannot flood the audit chain.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import crypto, totp
from app.core.admin_dependencies import check_account, ip_allowed
from app.core.config import get_settings
from app.core.exceptions import (
    AuthError,
    admin_ip_not_allowed,
    invalid_credentials,
    invalid_mfa_code,
    invalid_token,
    rate_limited,
    token_expired,
    token_reused,
)
from app.core.security import (
    create_admin_access_token,
    create_admin_challenge_token,
    decode_admin_challenge_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models.admin import AdminMember, MfaFactorKind, UserMfaFactor
from app.models.audit import AuditAction, AuditTargetType
from app.models.auth import AuthSession
from app.models.fraud import AlertType
from app.models.moderation import SeverityLevel
from app.models.user import User
from app.schemas.admin import (
    AdminLoginRequest,
    AdminLoginResponse,
    AdminMfaVerifyRequest,
    AdminTokenResponse,
)
from app.services import audit_service, security_alert_service
from app.services.auth_service import (
    _get_user_by_email,
    _normalise_email,
    _record_attempt,
    _revoke_chain,
)
from app.services.rate_limiter import rate_limiter

ADMIN_SESSION = "admin"
_DUMMY_HASH: list[str] = []


def _password_ok(password: str, password_hash: str | None) -> bool:
    """Always run one argon2 verification, so the response time does not
    reveal whether the email exists, is an admin, or has a password yet."""
    if password_hash:
        return verify_password(password, password_hash)
    if not _DUMMY_HASH:
        _DUMMY_HASH.append(hash_password(generate_opaque_token()))
    verify_password(password, _DUMMY_HASH[0])
    return False


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


@dataclass
class IssuedAdminSession:
    """What the router needs: the body, plus the refresh token for the cookie."""

    body: AdminTokenResponse
    refresh_token: str
    cookie_max_age: int


# ----------------------------------------------------------------- MFA helpers


async def live_totp(db: AsyncSession, user_id: UUID) -> UserMfaFactor | None:
    return (
        await db.execute(
            select(UserMfaFactor).where(
                UserMfaFactor.user_id == user_id,
                UserMfaFactor.kind == MfaFactorKind.totp,
                UserMfaFactor.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()


def _aad(user_id: UUID) -> bytes:
    return b"totp:" + user_id.bytes


def _step_of(factor: UserMfaFactor) -> int | None:
    if factor.last_used_at is None:
        return None
    return int(_aware(factor.last_used_at).timestamp() // totp.STEP_SECONDS)


def check_totp(factor: UserMfaFactor, code: str) -> bool:
    """Accept ``code`` for a time step after the last accepted one, and
    record that step (replay protection). The caller commits."""
    secret = crypto.decrypt(factor.secret_encrypted or "", aad=_aad(factor.user_id))
    step = totp.match_step(secret, code, last_step=_step_of(factor))
    if step is None:
        return False
    factor.last_used_at = datetime.fromtimestamp(step * totp.STEP_SECONDS, UTC)
    return True


async def _start_enrollment(db: AsyncSession, user: User) -> tuple[str, str]:
    """Replace any pending (unconfirmed) TOTP with a fresh one."""
    pending = await live_totp(db, user.id)
    if pending is not None:
        pending.deleted_at = _now()
        await db.flush()
    secret = totp.new_secret()
    db.add(
        UserMfaFactor(
            user_id=user.id,
            kind=MfaFactorKind.totp,
            label="Authenticator app",
            secret_encrypted=crypto.encrypt(secret, aad=_aad(user.id)),
        )
    )
    await db.flush()
    return secret, totp.provisioning_uri(secret, user.primary_email)


async def issue_recovery_codes(db: AsyncSession, user_id: UUID) -> list[str]:
    """Retire every unused recovery code and stage 10 new ones."""
    await db.execute(
        update(UserMfaFactor)
        .where(
            UserMfaFactor.user_id == user_id,
            UserMfaFactor.kind == MfaFactorKind.recovery_code,
            UserMfaFactor.deleted_at.is_(None),
        )
        .values(deleted_at=_now())
        .execution_options(synchronize_session="fetch")
    )
    codes = totp.new_recovery_codes()
    now = _now()
    for code in codes:
        db.add(
            UserMfaFactor(
                user_id=user_id,
                kind=MfaFactorKind.recovery_code,
                label="Recovery code",
                code_hash=hash_token(code),
                confirmed_at=now,
            )
        )
    await db.flush()
    return codes


async def recovery_codes_remaining(db: AsyncSession, user_id: UUID) -> int:
    count = await db.scalar(
        select(func.count())
        .select_from(UserMfaFactor)
        .where(
            UserMfaFactor.user_id == user_id,
            UserMfaFactor.kind == MfaFactorKind.recovery_code,
            UserMfaFactor.deleted_at.is_(None),
        )
    )
    return int(count or 0)


async def _use_recovery_code(db: AsyncSession, user_id: UUID, code: str) -> bool:
    factor = (
        await db.execute(
            select(UserMfaFactor).where(
                UserMfaFactor.user_id == user_id,
                UserMfaFactor.kind == MfaFactorKind.recovery_code,
                UserMfaFactor.code_hash == hash_token(totp.normalise_recovery_code(code)),
                UserMfaFactor.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if factor is None:
        return False
    factor.last_used_at = factor.deleted_at = _now()
    return True


async def wipe_mfa(db: AsyncSession, user: User) -> None:
    """Soft-delete every factor; the next login re-enrolls (MFA reset)."""
    await db.execute(
        update(UserMfaFactor)
        .where(UserMfaFactor.user_id == user.id, UserMfaFactor.deleted_at.is_(None))
        .values(deleted_at=_now())
        .execution_options(synchronize_session="fetch")
    )
    user.two_factor_enabled = False


async def revoke_admin_sessions(db: AsyncSession, user_id: UUID, reason: str) -> int:
    result = await db.execute(
        select(AuthSession).where(
            AuthSession.user_id == user_id,
            AuthSession.kind == ADMIN_SESSION,
            AuthSession.revoked_at.is_(None),
        )
    )
    sessions = list(result.scalars().all())
    for session in sessions:
        session.revoked_at = _now()
        session.revoked_reason = reason
    return len(sessions)


# ----------------------------------------------------------------- sessions


def access_minutes(member: AdminMember) -> int:
    """Never longer than the idle timeout, so an idle admin is not carried
    past ``session_ttl_min`` by a still-valid access token."""
    return min(get_settings().ADMIN_ACCESS_TOKEN_EXPIRE_MINUTES, member.session_ttl_min)


async def _issue(
    db: AsyncSession,
    *,
    user: User,
    member: AdminMember,
    ip: str | None,
    user_agent: str | None,
    expires_at: datetime | None = None,
    recovery_codes: list[str] | None = None,
) -> tuple[AuthSession, IssuedAdminSession]:
    now = _now()
    raw_refresh = generate_opaque_token()
    session = AuthSession(
        user_id=user.id,
        kind=ADMIN_SESSION,
        refresh_token_hash=hash_token(raw_refresh),
        user_agent=(user_agent or "")[:512] or None,
        ip=ip,
        last_used_at=now,
        expires_at=expires_at or now + timedelta(hours=get_settings().ADMIN_SESSION_MAX_HOURS),
    )
    db.add(session)
    await db.flush()
    minutes = access_minutes(member)
    session_expires = _aware(session.expires_at)
    body = AdminTokenResponse(
        access_token=create_admin_access_token(user.id, session.id, minutes=minutes),
        expires_in=minutes * 60,
        session_expires_at=session_expires,
        recovery_codes=recovery_codes,
    )
    max_age = max(int((session_expires - now).total_seconds()), 0)
    return session, IssuedAdminSession(body=body, refresh_token=raw_refresh, cookie_max_age=max_age)


async def _active_member(db: AsyncSession, user_id: UUID) -> AdminMember | None:
    member = await db.get(AdminMember, user_id)
    return member if member is not None and member.revoked_at is None else None


# ----------------------------------------------------------------- endpoints


async def login(
    db: AsyncSession, payload: AdminLoginRequest, *, ip: str | None, user_agent: str | None
) -> AdminLoginResponse:
    settings = get_settings()
    email = _normalise_email(payload.email)

    async def _fail(reason: str, user_id: UUID | None) -> None:
        await _record_attempt(
            db,
            email=email,
            user_id=user_id,
            ip=ip,
            user_agent=user_agent,
            succeeded=False,
            failure_reason=reason,
        )
        await db.commit()

    if not await rate_limiter.check(
        f"admin_login:ip:{ip}",
        settings.ADMIN_LOGIN_IP_LIMIT,
        settings.ADMIN_LOGIN_IP_WINDOW_SECONDS,
    ):
        await _fail("admin_rate_limited_ip", None)
        raise rate_limited("Too many login attempts. Please try again later.")
    if not await rate_limiter.check(
        f"admin_login:acct:{email}",
        settings.ADMIN_LOGIN_ACCOUNT_LIMIT,
        settings.ADMIN_LOGIN_ACCOUNT_WINDOW_SECONDS,
    ):
        await _fail("admin_rate_limited_account", None)
        raise rate_limited("Too many login attempts. Please try again later.")

    user = await _get_user_by_email(db, email)
    password_ok = _password_ok(payload.password, user.password_hash if user else None)
    member = await _active_member(db, user.id) if user is not None else None
    if user is None or member is None or not password_ok:
        # Same answer for "no such user", "not an admin" and "wrong password".
        await _fail("admin_invalid_credentials", user.id if user else None)
        raise invalid_credentials()
    try:
        check_account(user)
    except AuthError:
        await _fail("admin_account_inactive", user.id)
        raise
    if not ip_allowed(member, ip):
        await _fail("admin_ip_not_allowed", user.id)
        raise admin_ip_not_allowed()

    minutes = settings.ADMIN_MFA_CHALLENGE_MINUTES
    factor = await live_totp(db, user.id)
    if factor is not None and factor.confirmed_at is not None:
        await db.commit()
        return AdminLoginResponse(
            status="mfa_required",
            challenge_token=create_admin_challenge_token(
                user.id, purpose="verify", minutes=minutes
            ),
            expires_in=minutes * 60,
        )
    secret, uri = await _start_enrollment(db, user)
    await db.commit()
    return AdminLoginResponse(
        status="mfa_enrollment_required",
        challenge_token=create_admin_challenge_token(user.id, purpose="enroll", minutes=minutes),
        expires_in=minutes * 60,
        otpauth_uri=uri,
        secret=secret,
    )


async def verify_mfa(
    db: AsyncSession,
    payload: AdminMfaVerifyRequest,
    *,
    ip: str | None,
    user_agent: str | None,
    request_id: str | None = None,
    route: str | None = None,
) -> IssuedAdminSession:
    settings = get_settings()
    try:
        user_id, purpose, jti = decode_admin_challenge_token(payload.challenge_token)
    except jwt.InvalidTokenError:
        raise invalid_token("This sign-in attempt expired. Please sign in again.") from None

    if not await rate_limiter.check(
        f"admin_mfa:jti:{jti}",
        settings.ADMIN_MFA_CHALLENGE_LIMIT,
        settings.ADMIN_MFA_CHALLENGE_MINUTES * 60,
    ) or not await rate_limiter.check(
        f"admin_mfa:acct:{user_id}",
        settings.ADMIN_MFA_ACCOUNT_LIMIT,
        settings.ADMIN_MFA_ACCOUNT_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many verification attempts. Please sign in again later.")

    user = await db.get(User, user_id)
    member = await _active_member(db, user_id)
    if user is None or member is None:
        raise invalid_token("This sign-in attempt expired. Please sign in again.")
    check_account(user)
    if not ip_allowed(member, ip):
        raise admin_ip_not_allowed()

    factor = await live_totp(db, user_id)
    enrolled = factor is not None and factor.confirmed_at is not None
    if factor is None or (purpose == "enroll") == enrolled:
        # MFA state changed since the password step (reset, or enrolled in
        # another tab): the challenge no longer matches, start again.
        raise invalid_token("This sign-in attempt expired. Please sign in again.")

    method = "totp"
    ok = False
    if totp.TOTP_PATTERN.match(payload.code):
        ok = check_totp(factor, payload.code)
    elif purpose == "verify":
        ok = await _use_recovery_code(db, user_id, payload.code)
        method = "recovery_code"
    if not ok:
        await _record_attempt(
            db,
            email=user.primary_email,
            user_id=user_id,
            ip=ip,
            user_agent=user_agent,
            succeeded=False,
            failure_reason="admin_mfa_failed",
        )
        await db.commit()
        raise invalid_mfa_code()

    recovery_codes: list[str] | None = None
    if purpose == "enroll":
        factor.confirmed_at = _now()
        user.two_factor_enabled = True
        recovery_codes = await issue_recovery_codes(db, user_id)
    remaining = await recovery_codes_remaining(db, user_id) if method == "recovery_code" else None

    session, issued = await _issue(
        db, user=user, member=member, ip=ip, user_agent=user_agent, recovery_codes=recovery_codes
    )
    user.last_active_at = _now()
    await _record_attempt(
        db,
        email=user.primary_email,
        user_id=user_id,
        ip=ip,
        user_agent=user_agent,
        succeeded=True,
    )
    # Audit last, right before commit (keeps the chain lock short).
    actor = audit_service.actor_for_member(
        member,
        ip=ip,
        user_agent=user_agent,
        session_id=session.id,
        request_id=request_id,
        route=route,
    )
    if purpose == "enroll":
        await audit_service.record(
            db,
            actor,
            AuditAction.admin_mfa_enrolled,
            target_type=AuditTargetType.admin_member,
            target_id=user_id,
            target_field="mfa",
            after={"mfa_enrolled": True, "codes_issued": len(recovery_codes or [])},
        )
    elif method == "recovery_code":
        await audit_service.record(
            db,
            actor,
            AuditAction.admin_recovery_code_used,
            target_type=AuditTargetType.admin_member,
            target_id=user_id,
            after={"remaining_codes": remaining},
        )
    await audit_service.record(
        db,
        actor,
        AuditAction.admin_login,
        target_type=AuditTargetType.admin_session,
        target_id=session.id,
        after={"method": method},
    )
    await db.commit()
    return issued


async def refresh(
    db: AsyncSession, raw_refresh: str | None, *, ip: str | None, user_agent: str | None
) -> IssuedAdminSession:
    settings = get_settings()
    if not await rate_limiter.check(
        f"admin_refresh:ip:{ip}",
        settings.ADMIN_REFRESH_IP_LIMIT,
        settings.ADMIN_REFRESH_IP_WINDOW_SECONDS,
    ):
        raise rate_limited()
    if not raw_refresh:
        raise invalid_token("Missing admin session.")
    session = (
        await db.execute(
            select(AuthSession).where(AuthSession.refresh_token_hash == hash_token(raw_refresh))
        )
    ).scalar_one_or_none()
    if session is None or session.kind != ADMIN_SESSION:
        raise invalid_token("Invalid admin session.")
    if session.revoked_at is not None:
        if session.revoked_reason == "rotated":
            await _revoke_chain(db, session)
            # Step 15g: a rotated admin token came back (stolen or replayed).
            await security_alert_service.raise_alert(
                db,
                AlertType.admin_refresh_token_reuse,
                severity=SeverityLevel.critical,
                summary="A rotated admin refresh token was used again; the admin session "
                "chain was revoked.",
                user_id=session.user_id,
                ip=ip,
                detail=f"Session {session.id}",
            )
            await db.commit()
            raise token_reused()
        raise invalid_token("Your admin session has ended. Please sign in again.")

    member = await _active_member(db, session.user_id)
    now = _now()
    last = _aware(session.last_used_at or session.created_at)
    reason = None
    if _aware(session.expires_at) <= now:
        reason = "expired"
    elif member is not None and now - last > timedelta(minutes=member.session_ttl_min):
        reason = "idle_timeout"
    if reason is not None:
        session.revoked_at = now
        session.revoked_reason = reason
        await db.commit()
        raise token_expired()

    user = await db.get(User, session.user_id)
    if member is None or user is None:
        raise invalid_token("Your admin session has ended. Please sign in again.")
    check_account(user)
    if not ip_allowed(member, ip):
        raise admin_ip_not_allowed()

    new_session, issued = await _issue(
        db,
        user=user,
        member=member,
        ip=ip,
        user_agent=user_agent,
        expires_at=_aware(session.expires_at),
    )
    session.revoked_at = now
    session.revoked_reason = "rotated"
    session.replaced_by_session_id = new_session.id
    user.last_active_at = now
    await db.commit()
    return issued


async def logout(
    db: AsyncSession,
    raw_refresh: str | None,
    *,
    ip: str | None = None,
    user_agent: str | None = None,
    request_id: str | None = None,
    route: str | None = None,
) -> None:
    if not raw_refresh:
        return
    session = (
        await db.execute(
            select(AuthSession).where(AuthSession.refresh_token_hash == hash_token(raw_refresh))
        )
    ).scalar_one_or_none()
    if session is None or session.kind != ADMIN_SESSION or session.revoked_at is not None:
        return
    session.revoked_at = _now()
    session.revoked_reason = "logout"
    member = await db.get(AdminMember, session.user_id)
    if member is not None:
        await audit_service.record(
            db,
            audit_service.actor_for_member(
                member,
                ip=ip,
                user_agent=user_agent,
                session_id=session.id,
                request_id=request_id,
                route=route,
            ),
            AuditAction.admin_logout,
            target_type=AuditTargetType.admin_session,
            target_id=session.id,
        )
    await db.commit()
