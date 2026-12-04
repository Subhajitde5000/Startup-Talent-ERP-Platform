"""Admin console router (Step 15a): thin HTTP layer, logic in services.

All routes live under ``/api/v1/admin`` and answer 404 on non-admin hosts
when ``ADMIN_ALLOWED_HOSTS`` is set. The refresh token travels only in an
HttpOnly, Secure, SameSite=Strict cookie scoped to ``/api/v1/admin/auth``
(plan A5); the access token is returned in the body for in-memory use.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import (
    AdminContext,
    CurrentAdmin,
    enforce_admin_host,
    request_route,
    require_admin_level,
)
from app.core.config import get_settings
from app.core.request_ip import client_ip
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.schemas.admin import (
    AdminLoginRequest,
    AdminLoginResponse,
    AdminMeRead,
    AdminMeUpdate,
    AdminMfaVerifyRequest,
    AdminReasonRequest,
    AdminSessionPage,
    AdminStaffCreate,
    AdminStaffPage,
    AdminStaffRead,
    AdminStaffUpdate,
    AdminTokenResponse,
    RecoveryCodesRegenerateRequest,
    RecoveryCodesResponse,
)
from app.schemas.platform_config import AdminPreferencesRead, AdminPreferencesUpdate
from app.services import admin_auth_service, admin_preferences_service, admin_staff_service
from app.services.admin_auth_service import IssuedAdminSession
from app.services.admin_staff_service import StaffStatus

REFRESH_COOKIE = "forma_admin_refresh"

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
SuperAdmin = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.super_admin))]
RefreshCookie = Annotated[str | None, Cookie(alias=REFRESH_COOKIE)]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]

_AUTH_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Missing, invalid or expired admin credentials"},
    403: {"description": "Account inactive or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ADMIN_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
}


def _cookie_path() -> str:
    return f"{get_settings().API_V1_PREFIX}/admin/auth"


def _set_refresh_cookie(response: Response, issued: IssuedAdminSession) -> None:
    response.set_cookie(
        REFRESH_COOKIE,
        issued.refresh_token,
        max_age=issued.cookie_max_age,
        httponly=True,
        secure=get_settings().ADMIN_COOKIE_SECURE,
        samesite="strict",
        path=_cookie_path(),
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        REFRESH_COOKIE,
        path=_cookie_path(),
        httponly=True,
        secure=get_settings().ADMIN_COOKIE_SECURE,
        samesite="strict",
    )


# ----------------------------------------------------------------- auth


@router.post(
    "/auth/login",
    response_model=AdminLoginResponse,
    tags=["admin-auth"],
    summary="Admin sign-in, step 1: password",
    description="Checks email and password for an active admin inside its IP allow-list. "
    "Never returns tokens: it returns a 5-minute MFA challenge (and, on first sign-in "
    "or after an MFA reset, a new authenticator secret). Errors are generic.",
    responses=_AUTH_ERRORS,
)
async def login(payload: AdminLoginRequest, request: Request, db: DB) -> AdminLoginResponse:
    return await admin_auth_service.login(
        db, payload, ip=client_ip(request), user_agent=request.headers.get("user-agent")
    )


@router.post(
    "/auth/mfa/verify",
    response_model=AdminTokenResponse,
    tags=["admin-auth"],
    summary="Admin sign-in, step 2: MFA code",
    description="Verifies a TOTP code (or a single-use recovery code once enrolled) against "
    "the challenge from step 1 and starts an admin session. The refresh token is set as an "
    "HttpOnly cookie. Completing enrollment also returns 10 recovery codes, once.",
    responses=_AUTH_ERRORS,
)
async def verify_mfa(
    payload: AdminMfaVerifyRequest, request: Request, response: Response, db: DB
) -> AdminTokenResponse:
    issued = await admin_auth_service.verify_mfa(
        db,
        payload,
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
        request_id=getattr(request.state, "request_id", None),
        route=request_route(request),
    )
    _set_refresh_cookie(response, issued)
    return issued.body


@router.post(
    "/auth/refresh",
    response_model=AdminTokenResponse,
    tags=["admin-auth"],
    summary="Rotate the admin session",
    description="Reads the refresh cookie and rotates it. Fails after the idle timeout "
    "(session_ttl_min) or the absolute session cap; reuse of a rotated token ends the chain.",
    responses=_AUTH_ERRORS,
)
async def refresh(
    request: Request, response: Response, db: DB, refresh_token: RefreshCookie = None
) -> AdminTokenResponse:
    issued = await admin_auth_service.refresh(
        db, refresh_token, ip=client_ip(request), user_agent=request.headers.get("user-agent")
    )
    _set_refresh_cookie(response, issued)
    return issued.body


@router.post(
    "/auth/logout",
    status_code=204,
    tags=["admin-auth"],
    summary="Sign out of the admin console",
    description="Revokes the session behind the refresh cookie and clears the cookie.",
)
async def logout(request: Request, db: DB, refresh_token: RefreshCookie = None) -> Response:
    await admin_auth_service.logout(
        db,
        refresh_token,
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent"),
        request_id=getattr(request.state, "request_id", None),
        route=request_route(request),
    )
    response = Response(status_code=204)
    _clear_refresh_cookie(response)
    return response


# ----------------------------------------------------------------- own account


@router.get(
    "/me",
    response_model=AdminMeRead,
    tags=["admin-me"],
    summary="Your admin profile, access and MFA status",
    responses=_ADMIN_ERRORS,
)
async def get_me(ctx: CurrentAdmin, db: DB) -> AdminMeRead:
    return await admin_staff_service.get_me(db, ctx)


@router.patch(
    "/me",
    response_model=AdminMeRead,
    tags=["admin-me"],
    summary="Edit your admin profile",
    description="Name, role title, department, emergency phone and initials. Permission "
    "level, IP allow-list and session timeout are set by a super admin only (422 here).",
    responses=_ADMIN_ERRORS,
)
async def update_me(payload: AdminMeUpdate, ctx: CurrentAdmin, db: DB) -> AdminMeRead:
    return await admin_staff_service.update_me(db, ctx, payload)


@router.get(
    "/me/sessions",
    response_model=AdminSessionPage,
    tags=["admin-me"],
    summary="Your active admin sessions",
    responses=_ADMIN_ERRORS,
)
async def list_sessions(
    ctx: CurrentAdmin, db: DB, limit: Limit = 20, offset: Offset = 0
) -> AdminSessionPage:
    return await admin_staff_service.list_sessions(db, ctx, limit=limit, offset=offset)


@router.delete(
    "/me/sessions/{session_id}",
    status_code=204,
    tags=["admin-me"],
    summary="Revoke one of your admin sessions",
    description="404 for a session that is not yours, already ended, or not an admin session.",
    responses=_ADMIN_ERRORS,
)
async def revoke_session(session_id: uuid.UUID, ctx: CurrentAdmin, db: DB) -> Response:
    await admin_staff_service.revoke_own_session(db, ctx, session_id)
    return Response(status_code=204)


@router.post(
    "/me/mfa/recovery-codes",
    response_model=RecoveryCodesResponse,
    tags=["admin-me"],
    summary="Generate new recovery codes",
    description="Needs a current authenticator code. Old unused codes stop working; the "
    "new codes are shown once.",
    responses=_ADMIN_ERRORS,
)
async def regenerate_recovery_codes(
    payload: RecoveryCodesRegenerateRequest, ctx: CurrentAdmin, db: DB
) -> RecoveryCodesResponse:
    return await admin_staff_service.regenerate_recovery_codes(db, ctx, payload)


@router.get(
    "/me/preferences",
    response_model=AdminPreferencesRead,
    tags=["admin-me"],
    summary="Your console preferences (Step 15l)",
    description="Notification channels per category and display settings. The defaults "
    "apply until you change something (`updated_at` is null until then).",
    responses=_ADMIN_ERRORS,
)
async def get_preferences(ctx: CurrentAdmin, db: DB) -> AdminPreferencesRead:
    return await admin_preferences_service.get_preferences(db, ctx)


@router.patch(
    "/me/preferences",
    response_model=AdminPreferencesRead,
    tags=["admin-me"],
    summary="Change your console preferences (Step 15l)",
    description="Send only what changes; notifications per category and channel. Security "
    "and escalation alerts are always on (422 when turned off). Like PATCH /admin/me, no "
    "reason is needed and a request that changes nothing writes nothing.",
    responses={**_ADMIN_ERRORS, 422: {"description": "Validation error"}},
)
async def update_preferences(
    payload: AdminPreferencesUpdate, ctx: CurrentAdmin, db: DB
) -> AdminPreferencesRead:
    return await admin_preferences_service.update_preferences(db, ctx, payload)


# ----------------------------------------------------------------- staff


@router.get(
    "/staff",
    response_model=AdminStaffPage,
    tags=["admin-staff"],
    summary="List admin staff (manager and above)",
    responses=_ADMIN_ERRORS,
)
async def list_staff(
    ctx: Manager,
    db: DB,
    level: AdminPermissionLevel | None = None,
    status: StaffStatus = "active",
    q: Annotated[str | None, Query(max_length=100)] = None,
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminStaffPage:
    return await admin_staff_service.list_staff(
        db,
        ctx,
        level=level,
        status=status,
        q=q.strip() if q else None,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/staff",
    response_model=AdminStaffRead,
    status_code=201,
    tags=["admin-staff"],
    summary="Create an admin account (super admin)",
    description="Creates a new dedicated account (the email must be unused) and emails a "
    "single-use set-password link. MFA is enrolled at the first admin sign-in.",
    responses={**_ADMIN_ERRORS, 409: {"description": "EMAIL_IN_USE"}},
)
async def create_staff(
    payload: AdminStaffCreate, ctx: SuperAdmin, db: DB, background_tasks: BackgroundTasks
) -> AdminStaffRead:
    return await admin_staff_service.create_staff(
        db, ctx, payload, background_tasks=background_tasks
    )


@router.patch(
    "/staff/{user_id}",
    response_model=AdminStaffRead,
    tags=["admin-staff"],
    summary="Change an admin's level, department, IP allow-list or session timeout",
    responses={
        **_ADMIN_ERRORS,
        404: {"description": "Not an admin"},
        409: {"description": "SELF_ACTION, LAST_SUPER_ADMIN or ADMIN_REVOKED"},
    },
)
async def update_staff(
    user_id: uuid.UUID, payload: AdminStaffUpdate, ctx: SuperAdmin, db: DB
) -> AdminStaffRead:
    return await admin_staff_service.update_staff(db, ctx, user_id, payload)


@router.post(
    "/staff/{user_id}/revoke",
    response_model=AdminStaffRead,
    tags=["admin-staff"],
    summary="Revoke an admin's access (super admin)",
    description="Ends admin access, the admin role and every admin session. A reason is "
    "required and audited.",
    responses={
        **_ADMIN_ERRORS,
        404: {"description": "Not an admin"},
        409: {"description": "SELF_ACTION, LAST_SUPER_ADMIN or ADMIN_REVOKED"},
    },
)
async def revoke_staff(
    user_id: uuid.UUID, payload: AdminReasonRequest, ctx: SuperAdmin, db: DB
) -> AdminStaffRead:
    return await admin_staff_service.revoke_staff(db, ctx, user_id, payload)


@router.post(
    "/staff/{user_id}/reset-mfa",
    response_model=AdminStaffRead,
    tags=["admin-staff"],
    summary="Reset an admin's MFA (super admin)",
    description="Removes the authenticator and recovery codes and ends every session; the "
    "admin enrolls again at the next sign-in. A reason is required and audited.",
    responses={
        **_ADMIN_ERRORS,
        404: {"description": "Not an admin"},
        409: {"description": "SELF_ACTION or ADMIN_REVOKED"},
    },
)
async def reset_staff_mfa(
    user_id: uuid.UUID, payload: AdminReasonRequest, ctx: SuperAdmin, db: DB
) -> AdminStaffRead:
    return await admin_staff_service.reset_staff_mfa(db, ctx, user_id, payload)
