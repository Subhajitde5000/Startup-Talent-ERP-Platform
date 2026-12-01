"""Admin console auth dependencies (Step 15a).

Deny by default, like ``app/core/dependencies.py``, but for admin tokens:

- ``enforce_admin_host``: when ``ADMIN_ALLOWED_HOSTS`` is set, admin routes
  answer 404 on any other host (the admin subdomain policy).
- ``get_current_admin``: admin access token -> live ``admin`` session ->
  active account -> active ``admin_members`` row -> IP inside the allow-list.
  The session row is read on every request, so revoking a session, revoking
  the member or resetting MFA takes effect immediately, not when the
  10-minute access token expires.
- ``require_admin_level(level)``: the permission-level check per endpoint.

A user token fails here (different secret, type and audience) with 401, and
an admin token fails ``get_current_user`` with 401: neither works on the
other's routes.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated

import jwt
from fastapi import Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import (
    account_inactive,
    account_suspended,
    admin_ip_not_allowed,
    forbidden,
    invalid_token,
    not_found,
    token_expired,
)
from app.core.request_ip import client_ip, ip_in, request_host
from app.core.security import decode_admin_access_token
from app.db.session import get_db
from app.models.admin import LEVEL_RANK, AdminMember, AdminPermissionLevel
from app.models.auth import AuthSession
from app.models.user import AccountStatus, User

# Capabilities shown on the admin's own access page (GET /admin/me). Each
# later sub-step appends its rows next to the dependency it adds.


@dataclass(frozen=True)
class AdminCapability:
    key: str
    label: str
    minimum_level: AdminPermissionLevel
    # Display metadata for the access table: which console area it covers and
    # whether it lets the holder change or remove records (vs. read only).
    module: str
    can_write: bool
    can_delete: bool


ADMIN_CAPABILITIES: list[AdminCapability] = [
    AdminCapability(
        key="admin.profile.manage_own",
        label="Manage your own admin profile, sessions and recovery codes",
        minimum_level=AdminPermissionLevel.analyst,
        module="Own admin account",
        can_write=True,
        can_delete=True,
    ),
    AdminCapability(
        key="admin.staff.read",
        label="View the admin staff list",
        minimum_level=AdminPermissionLevel.manager,
        module="Admin staff",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="readiness.review",
        label="Sign off or reject startup readiness items",
        minimum_level=AdminPermissionLevel.manager,
        module="Startup readiness review",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="admin.staff.manage",
        label="Create admins, change permission levels, revoke access and reset MFA",
        minimum_level=AdminPermissionLevel.super_admin,
        module="Admin staff",
        can_write=True,
        can_delete=True,
    ),
]


@dataclass
class AdminContext:
    user: User
    member: AdminMember
    session: AuthSession
    ip: str | None


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def has_level(member: AdminMember, level: AdminPermissionLevel) -> bool:
    return LEVEL_RANK[member.permission_level] >= LEVEL_RANK[level]


def ip_allowed(member: AdminMember, ip: str | None) -> bool:
    """Empty allow-list = no IP restriction (plan A6)."""
    return not member.ip_allowlist or ip_in(ip, member.ip_allowlist)


def check_account(user: User | None) -> User:
    if user is None or user.deleted_at is not None:
        raise invalid_token("Invalid token.")
    if user.status == AccountStatus.suspended:
        raise account_suspended()
    if user.status in (AccountStatus.deactivated, AccountStatus.deleted):
        raise account_inactive()
    return user


async def enforce_admin_host(request: Request) -> None:
    allowed = get_settings().ADMIN_ALLOWED_HOSTS
    if allowed and request_host(request) not in {h.lower() for h in allowed}:
        raise not_found()


async def get_current_admin(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    authorization: Annotated[str | None, Header()] = None,
) -> AdminContext:
    await enforce_admin_host(request)
    if not authorization or not authorization.lower().startswith("bearer "):
        raise invalid_token("Missing or invalid Authorization header.")
    try:
        user_id, session_id = decode_admin_access_token(authorization.split(" ", 1)[1].strip())
    except jwt.ExpiredSignatureError:
        raise token_expired() from None
    except jwt.InvalidTokenError:
        raise invalid_token() from None

    session = await db.get(AuthSession, session_id)
    if (
        session is None
        or session.user_id != user_id
        or session.kind != "admin"
        or session.revoked_at is not None
        or _aware(session.expires_at) <= datetime.now(UTC)
    ):
        raise invalid_token("Your admin session has ended. Please sign in again.")
    user = check_account(await db.get(User, user_id))
    member = await db.get(AdminMember, user_id)
    if member is None or member.revoked_at is not None:
        raise invalid_token("Your admin session has ended. Please sign in again.")
    ip = client_ip(request)
    if not ip_allowed(member, ip):
        raise admin_ip_not_allowed()
    return AdminContext(user=user, member=member, session=session, ip=ip)


CurrentAdmin = Annotated[AdminContext, Depends(get_current_admin)]


def require_admin_level(level: AdminPermissionLevel):
    """Dependency factory: the admin's level must be ``level`` or higher."""

    async def _check(ctx: CurrentAdmin) -> AdminContext:
        if not has_level(ctx.member, level):
            raise forbidden("Your admin permission level does not allow this action.")
        return ctx

    return _check
