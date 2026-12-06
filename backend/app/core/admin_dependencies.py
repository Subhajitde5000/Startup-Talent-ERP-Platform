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
  Step 15b: a refusal is written to the audit log (outcome ``denied``).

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
        key="audit.read",
        label="Search the admin audit log and see integrity results",
        minimum_level=AdminPermissionLevel.manager,
        module="Audit log",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="audit.integrity.run",
        label="Run an incremental audit integrity check",
        minimum_level=AdminPermissionLevel.manager,
        module="Audit log",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="audit.export.request",
        label="Request a CSV export of the audit log (needs another super admin's approval)",
        minimum_level=AdminPermissionLevel.manager,
        module="Audit log",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="audit.export.decide",
        label="Approve or deny other admins' audit export requests",
        minimum_level=AdminPermissionLevel.super_admin,
        module="Audit log",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="audit.integrity.full",
        label="Run a full re-verification of the audit hash chain",
        minimum_level=AdminPermissionLevel.super_admin,
        module="Audit log",
        can_write=True,
        can_delete=False,
    ),
    # Step 15c users and organizations.
    AdminCapability(
        key="users.read",
        label="Search and view user accounts and organizations",
        minimum_level=AdminPermissionLevel.support,
        module="Users and organizations",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="users.manage",
        label="Suspend, restore and sign out user accounts",
        minimum_level=AdminPermissionLevel.support,
        module="Users and organizations",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="users.verify",
        label="Set the verification state of users and organizations",
        minimum_level=AdminPermissionLevel.manager,
        module="Users and organizations",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="orgs.manage",
        label="Suspend and restore organizations",
        minimum_level=AdminPermissionLevel.manager,
        module="Users and organizations",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="users.delete",
        label="Delete a user account (soft delete)",
        minimum_level=AdminPermissionLevel.super_admin,
        module="Users and organizations",
        can_write=True,
        can_delete=True,
    ),
    AdminCapability(
        key="verifications.summary",
        label="See verification queue totals",
        minimum_level=AdminPermissionLevel.analyst,
        module="Verifications",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="verifications.read",
        label="Open verification requests and their evidence",
        minimum_level=AdminPermissionLevel.support,
        module="Verifications",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="verifications.review",
        label="Record verification check results",
        minimum_level=AdminPermissionLevel.support,
        module="Verifications",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="verifications.decide",
        label="Approve, reject or revoke a verification",
        minimum_level=AdminPermissionLevel.manager,
        module="Verifications",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="moderation.summary",
        label="See moderation queue totals",
        minimum_level=AdminPermissionLevel.analyst,
        module="Moderation",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="moderation.read",
        label="Open moderation cases and user reports, including who reported",
        minimum_level=AdminPermissionLevel.support,
        module="Moderation",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="moderation.triage",
        label="Open, update, self-assign and escalate cases; dismiss reports; resolve as dismissed or warned",
        minimum_level=AdminPermissionLevel.support,
        module="Moderation",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="moderation.enforce",
        label="Resolve cases by removing content or suspending; assign cases to others",
        minimum_level=AdminPermissionLevel.manager,
        module="Moderation",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="appeals.read",
        label="Open appeals of moderation decisions and see who appealed",
        minimum_level=AdminPermissionLevel.support,
        module="Appeals & disputes",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="appeals.manage",
        label="Record an appeal received outside the product; self-assign appeals",
        minimum_level=AdminPermissionLevel.support,
        module="Appeals & disputes",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="appeals.decide",
        label="Uphold or overturn an appeal (not your own decision); assign appeals to others",
        minimum_level=AdminPermissionLevel.manager,
        module="Appeals & disputes",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="disputes.manage",
        label="Record, read and update disputes; self-assign",
        minimum_level=AdminPermissionLevel.support,
        module="Appeals & disputes",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="disputes.resolve",
        label="Resolve disputes with an outcome; assign disputes to others",
        minimum_level=AdminPermissionLevel.manager,
        module="Appeals & disputes",
        can_write=True,
        can_delete=False,
    ),
    # Step 15g
    AdminCapability(
        key="policies.read",
        label="Read trust policies, rules and blocklists; test text against live rules",
        minimum_level=AdminPermissionLevel.support,
        module="Policies",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="policies.manage",
        label="Create and edit trust policies, rules and blocklists",
        minimum_level=AdminPermissionLevel.manager,
        module="Policies",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="fraud.review",
        label="Review fraud detections (confirm or mark false positive)",
        minimum_level=AdminPermissionLevel.support,
        module="Fraud & security",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="security_alerts.read",
        label="See security alerts (token reuse and similar) with the account and IP",
        minimum_level=AdminPermissionLevel.support,
        module="Fraud & security",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="security_alerts.manage",
        label="Investigate, resolve or dismiss security alerts",
        minimum_level=AdminPermissionLevel.manager,
        module="Fraud & security",
        can_write=True,
        can_delete=False,
    ),
    # Step 15h
    AdminCapability(
        key="help.read",
        label="Read every help article, including drafts and internal staff runbooks",
        minimum_level=AdminPermissionLevel.analyst,
        module="Support & help",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="help.manage",
        label="Write, publish and archive help articles and staff runbooks",
        minimum_level=AdminPermissionLevel.manager,
        module="Support & help",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="support.work",
        label="Read and answer support tickets, add internal notes, change status; take tickets",
        minimum_level=AdminPermissionLevel.support,
        module="Support & help",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="support.assign",
        label="Assign support tickets to someone else",
        minimum_level=AdminPermissionLevel.manager,
        module="Support & help",
        can_write=True,
        can_delete=False,
    ),
    # Step 15i
    AdminCapability(
        key="data_requests.manage",
        label="Read, record and work data-rights requests; take requests",
        minimum_level=AdminPermissionLevel.support,
        module="Privacy & compliance",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="data_requests.decide",
        label="Record authority requests, change deadlines, assign others and close requests",
        minimum_level=AdminPermissionLevel.manager,
        module="Privacy & compliance",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="consent.read",
        label="Read consent notices and their acceptance rates",
        minimum_level=AdminPermissionLevel.analyst,
        module="Privacy & compliance",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="consent.manage",
        label="Draft, publish, retire and mark consent notices audited",
        minimum_level=AdminPermissionLevel.manager,
        module="Privacy & compliance",
        can_write=True,
        can_delete=False,
    ),
    # Step 15j
    AdminCapability(
        key="compliance.read",
        label=(
            "Read processing records, vendors, DPIAs, incidents, legal holds, trainings"
            " and the compliance calendar"
        ),
        minimum_level=AdminPermissionLevel.analyst,
        module="Privacy & compliance",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="compliance.manage",
        label=(
            "Edit processing records, vendors and DPIAs; decide DPIAs (not your own);"
            " update and close incidents; place and release legal holds; edit trainings"
            " and the compliance calendar"
        ),
        minimum_level=AdminPermissionLevel.manager,
        module="Privacy & compliance",
        can_write=True,
        can_delete=False,
    ),
    # Step 15k
    AdminCapability(
        key="compliance.incidents.report",
        label="Log a new compliance incident (starts the regulator clock)",
        minimum_level=AdminPermissionLevel.support,
        module="Privacy & compliance",
        can_write=True,
        can_delete=False,
    ),
    # Step 15l
    AdminCapability(
        key="config.read",
        label="View feature flags and platform limits",
        minimum_level=AdminPermissionLevel.analyst,
        module="Platform configuration",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="flags.manage",
        label="Create, change and archive feature flags",
        minimum_level=AdminPermissionLevel.manager,
        module="Platform configuration",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="limits.manage",
        label="Create and change platform limits",
        minimum_level=AdminPermissionLevel.super_admin,
        module="Platform configuration",
        can_write=True,
        can_delete=False,
    ),
    # Step 15m
    AdminCapability(
        key="integrations.read",
        label="View integration providers and webhook endpoints",
        minimum_level=AdminPermissionLevel.analyst,
        module="Integrations",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="integrations.manage",
        label="Add and change integration providers and webhook endpoints",
        minimum_level=AdminPermissionLevel.manager,
        module="Integrations",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="system.read",
        label="View service status, system incidents and alerts",
        minimum_level=AdminPermissionLevel.analyst,
        module="System status",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="system.operate",
        label="Open and update system incidents and alerts, record service health",
        minimum_level=AdminPermissionLevel.support,
        module="System status",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="system.manage",
        label="Add services and change their name, tier or owner",
        minimum_level=AdminPermissionLevel.manager,
        module="System status",
        can_write=True,
        can_delete=False,
    ),
    # Step 15n
    AdminCapability(
        key="opportunities.read",
        label="View opportunities (grants, accelerators, incubators)",
        minimum_level=AdminPermissionLevel.analyst,
        module="Opportunities",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="opportunities.edit",
        label="Create opportunities and edit drafts and listings under review",
        minimum_level=AdminPermissionLevel.support,
        module="Opportunities",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="opportunities.publish",
        label="Make opportunities live, pause or archive them, edit live listings",
        minimum_level=AdminPermissionLevel.manager,
        module="Opportunities",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="matching.read",
        label="View matching rules and fairness metrics",
        minimum_level=AdminPermissionLevel.analyst,
        module="Matching",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="matching.manage",
        label="Add and change matching rules, record fairness metrics",
        minimum_level=AdminPermissionLevel.manager,
        module="Matching",
        can_write=True,
        can_delete=False,
    ),
    # Step 15o
    AdminCapability(
        key="ai_quality.read",
        label="View the AI review queue, its metrics and the AI model registry",
        minimum_level=AdminPermissionLevel.analyst,
        module="AI quality",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="ai_quality.open",
        label="Open a human review of an AI output",
        minimum_level=AdminPermissionLevel.support,
        module="AI quality",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="ai_quality.review",
        label="See the AI output under review (audited), claim, decide and close reviews",
        minimum_level=AdminPermissionLevel.manager,
        module="AI quality",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="ai_quality.models.manage",
        label="Add AI models, change their status and mark them audited",
        minimum_level=AdminPermissionLevel.manager,
        module="AI quality",
        can_write=True,
        can_delete=False,
    ),
    # Step 10a
    AdminCapability(
        key="community.spaces.read",
        label="View every community space, including archived ones",
        minimum_level=AdminPermissionLevel.analyst,
        module="Community",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="community.spaces.manage",
        label="Create, edit and archive community spaces and set space moderators and hosts",
        minimum_level=AdminPermissionLevel.manager,
        module="Community",
        can_write=True,
        can_delete=False,
    ),
    # Step 10h
    AdminCapability(
        key="community.mutes.read",
        label="See community mutes (who, why, until when)",
        minimum_level=AdminPermissionLevel.analyst,
        module="Community",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="community.moderate",
        label="See reported posts and comments; hide, restore, pin and lock them; mute and unmute members",
        minimum_level=AdminPermissionLevel.support,
        module="Community",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="community.authors.reveal",
        label="Reveal who wrote an anonymous post or comment (audited, rate limited)",
        minimum_level=AdminPermissionLevel.manager,
        module="Community",
        can_write=False,
        can_delete=False,
    ),
    # Step 15p
    AdminCapability(
        key="content.read",
        label="View announcements, AI rubrics and templates with their versions",
        minimum_level=AdminPermissionLevel.analyst,
        module="Content",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="content.edit",
        label="Create content and edit drafts and items under review, add versions",
        minimum_level=AdminPermissionLevel.support,
        module="Content",
        can_write=True,
        can_delete=False,
    ),
    AdminCapability(
        key="content.publish",
        label="Publish and archive content, change published content",
        minimum_level=AdminPermissionLevel.manager,
        module="Content",
        can_write=True,
        can_delete=False,
    ),
    # Step 15q
    AdminCapability(
        key="dashboard.read",
        label="See the operations dashboard (totals, queues; named items follow each queue's level)",
        minimum_level=AdminPermissionLevel.analyst,
        module="Dashboard & analytics",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="analytics.read",
        label="See platform analytics (anonymous totals, funnel and trends)",
        minimum_level=AdminPermissionLevel.analyst,
        module="Dashboard & analytics",
        can_write=False,
        can_delete=False,
    ),
    AdminCapability(
        key="notifications.read",
        label="See your own console notifications and mark them read",
        minimum_level=AdminPermissionLevel.analyst,
        module="Dashboard & analytics",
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
    # Step 15b: request facts the audit helper copies into every row.
    user_agent: str | None = None
    request_id: str | None = None
    route: str | None = None


def request_route(request: Request) -> str | None:
    """``METHOD /path/{template}`` of the matched route (never the raw URL,
    which could carry ids or query strings into the audit log)."""
    route = request.scope.get("route")
    template = getattr(route, "path", None)
    if not template:
        return None
    # FastAPI >= 0.16x keeps included routes router-local ("/admin/staff/
    # {user_id}"), so put back the mount prefix ("/api/v1") taken from the
    # real URL: the leading segments that the template does not cover.
    actual = request.url.path.rstrip("/").split("/")
    local = template.rstrip("/").split("/")
    prefix = "/".join(actual[: len(actual) - len(local) + 1]) if len(actual) >= len(local) else ""
    if prefix and not template.startswith(prefix + "/"):
        template = prefix + template
    return f"{request.method} {template}"[:255]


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
    return AdminContext(
        user=user,
        member=member,
        session=session,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
        request_id=getattr(request.state, "request_id", None),
        route=request_route(request),
    )


CurrentAdmin = Annotated[AdminContext, Depends(get_current_admin)]


def require_admin_level(level: AdminPermissionLevel):
    """Dependency factory: the admin's level must be ``level`` or higher."""

    async def _check(
        ctx: CurrentAdmin, db: Annotated[AsyncSession, Depends(get_db)]
    ) -> AdminContext:
        if not has_level(ctx.member, level):
            # Imported here: audit_service imports this module.
            from app.services import audit_service

            await audit_service.record_denied(db, ctx, required=level)
            raise forbidden("Your admin permission level does not allow this action.")
        return ctx

    return _check
