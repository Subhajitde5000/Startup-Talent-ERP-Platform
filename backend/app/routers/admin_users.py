"""Admin users and organizations router (Step 15c): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a/15b.

Permission levels (plan 15c, approved):
- read users / organizations / summary: support and above (analyst 403);
- suspend, restore, force logout, revoke one session: support and above;
- set user or organization verification, suspend or restore an
  organization: manager and above;
- delete a user (soft delete): super_admin.

Every write needs a reason and is audited (``audit_service.record_admin``).
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.organization import OrgType
from app.models.user import AccountStatus, ReviewState, UserRole
from app.schemas.admin import AdminReasonRequest
from app.schemas.admin_users import (
    AdminOrgDetail,
    AdminOrgPage,
    AdminOrgVerificationUpdate,
    AdminUserDeleteRequest,
    AdminUserDetail,
    AdminUserPage,
    AdminUserSummary,
    AdminUserVerificationUpdate,
)
from app.services import admin_user_service

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
SuperAdmin = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.super_admin))]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[
    str | None,
    Query(max_length=100, description="Matches email, name, organization name or the exact id"),
]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_USER_WRITE_ERRORS: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    404: {"description": "User (or session) not found"},
    409: {"description": "SELF_ACTION, ADMIN_ACCOUNT or INVALID_STATE"},
}
_ORG_WRITE_ERRORS: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    404: {"description": "Organization not found"},
    409: {"description": "INVALID_STATE"},
}


def _q(value: str | None) -> str | None:
    return value.strip() or None if value else None


# ----------------------------------------------------------------- users


@router.get(
    "/users",
    response_model=AdminUserPage,
    tags=["admin-users"],
    summary="Search user accounts (support and above)",
    description="Deleted accounts are left out unless `status=deleted` is asked for.",
    responses=_ERRORS,
)
async def list_users(
    ctx: Support,
    db: DB,
    q: Search = None,
    role: UserRole | None = None,
    status: AccountStatus | None = None,
    verification: ReviewState | None = None,
    is_admin: bool | None = None,
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminUserPage:
    return await admin_user_service.list_users(
        db,
        q=_q(q),
        role=role,
        status=status,
        verification=verification,
        is_admin=is_admin,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/users/summary",
    response_model=AdminUserSummary,
    tags=["admin-users"],
    summary="User and organization totals for the users page (support and above)",
    responses=_ERRORS,
)
async def users_summary(ctx: Support, db: DB) -> AdminUserSummary:
    return await admin_user_service.summary(db)


@router.get(
    "/users/{user_id}",
    response_model=AdminUserDetail,
    tags=["admin-users"],
    summary="One user account with memberships, live sessions and data requests",
    responses={**_ERRORS, 404: {"description": "User not found"}},
)
async def get_user(user_id: uuid.UUID, ctx: Support, db: DB) -> AdminUserDetail:
    return await admin_user_service.get_user(db, user_id)


@router.post(
    "/users/{user_id}/suspend",
    response_model=AdminUserDetail,
    tags=["admin-users"],
    summary="Suspend an account and end its sessions (support and above)",
    responses=_USER_WRITE_ERRORS,
)
async def suspend_user(
    user_id: uuid.UUID, payload: AdminReasonRequest, ctx: Support, db: DB
) -> AdminUserDetail:
    return await admin_user_service.suspend_user(db, ctx, user_id, payload)


@router.post(
    "/users/{user_id}/restore",
    response_model=AdminUserDetail,
    tags=["admin-users"],
    summary="Restore a suspended account (support and above)",
    responses=_USER_WRITE_ERRORS,
)
async def restore_user(
    user_id: uuid.UUID, payload: AdminReasonRequest, ctx: Support, db: DB
) -> AdminUserDetail:
    return await admin_user_service.restore_user(db, ctx, user_id, payload)


@router.post(
    "/users/{user_id}/force-logout",
    response_model=AdminUserDetail,
    tags=["admin-users"],
    summary="End every session of an account (support and above)",
    description="Refresh sessions end now; an access token already issued keeps working "
    "until it expires (15 minutes at most).",
    responses=_USER_WRITE_ERRORS,
)
async def force_logout(
    user_id: uuid.UUID, payload: AdminReasonRequest, ctx: Support, db: DB
) -> AdminUserDetail:
    return await admin_user_service.force_logout(db, ctx, user_id, payload)


@router.post(
    "/users/{user_id}/sessions/{session_id}/revoke",
    response_model=AdminUserDetail,
    tags=["admin-users"],
    summary="End one session of an account (support and above)",
    responses=_USER_WRITE_ERRORS,
)
async def revoke_session(
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    payload: AdminReasonRequest,
    ctx: Support,
    db: DB,
) -> AdminUserDetail:
    return await admin_user_service.revoke_session(db, ctx, user_id, session_id, payload)


@router.post(
    "/users/{user_id}/verification",
    response_model=AdminUserDetail,
    tags=["admin-users"],
    summary="Set an account's verification state (manager and above)",
    responses=_USER_WRITE_ERRORS,
)
async def set_user_verification(
    user_id: uuid.UUID, payload: AdminUserVerificationUpdate, ctx: Manager, db: DB
) -> AdminUserDetail:
    return await admin_user_service.set_user_verification(db, ctx, user_id, payload)


@router.post(
    "/users/{user_id}/delete",
    response_model=AdminUserDetail,
    tags=["admin-users"],
    summary="Delete an account (soft delete, super admin)",
    description="Marks the account deleted and ends its sessions. `confirm_email` must "
    "match the account's email. Personal data is not wiped here (data requests, 15i).",
    responses=_USER_WRITE_ERRORS,
)
async def delete_user(
    user_id: uuid.UUID, payload: AdminUserDeleteRequest, ctx: SuperAdmin, db: DB
) -> AdminUserDetail:
    return await admin_user_service.delete_user(db, ctx, user_id, payload)


# ----------------------------------------------------------------- organizations


@router.get(
    "/organizations",
    response_model=AdminOrgPage,
    tags=["admin-users"],
    summary="Search organizations (support and above)",
    responses=_ERRORS,
)
async def list_orgs(
    ctx: Support,
    db: DB,
    q: Annotated[
        str | None, Query(max_length=100, description="Matches name, slug or the exact id")
    ] = None,
    type: OrgType | None = None,  # noqa: A002 - public query parameter name
    status: AccountStatus | None = None,
    verified: bool | None = None,
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminOrgPage:
    return await admin_user_service.list_orgs(
        db,
        q=_q(q),
        type=type,
        status=status,
        verified=verified,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/organizations/{org_id}",
    response_model=AdminOrgDetail,
    tags=["admin-users"],
    summary="One organization with its active members",
    responses={**_ERRORS, 404: {"description": "Organization not found"}},
)
async def get_org(org_id: uuid.UUID, ctx: Support, db: DB) -> AdminOrgDetail:
    return await admin_user_service.get_org(db, org_id)


@router.post(
    "/organizations/{org_id}/suspend",
    response_model=AdminOrgDetail,
    tags=["admin-users"],
    summary="Suspend an organization (manager and above)",
    responses=_ORG_WRITE_ERRORS,
)
async def suspend_org(
    org_id: uuid.UUID, payload: AdminReasonRequest, ctx: Manager, db: DB
) -> AdminOrgDetail:
    return await admin_user_service.suspend_org(db, ctx, org_id, payload)


@router.post(
    "/organizations/{org_id}/restore",
    response_model=AdminOrgDetail,
    tags=["admin-users"],
    summary="Restore a suspended organization (manager and above)",
    responses=_ORG_WRITE_ERRORS,
)
async def restore_org(
    org_id: uuid.UUID, payload: AdminReasonRequest, ctx: Manager, db: DB
) -> AdminOrgDetail:
    return await admin_user_service.restore_org(db, ctx, org_id, payload)


@router.post(
    "/organizations/{org_id}/verification",
    response_model=AdminOrgDetail,
    tags=["admin-users"],
    summary="Mark an organization verified or not verified (manager and above)",
    responses=_ORG_WRITE_ERRORS,
)
async def set_org_verification(
    org_id: uuid.UUID, payload: AdminOrgVerificationUpdate, ctx: Manager, db: DB
) -> AdminOrgDetail:
    return await admin_user_service.set_org_verification(db, ctx, org_id, payload)
