"""Admin platform configuration router (Step 15l): thin HTTP layer.

Under ``/api/v1/admin/config`` with the same host enforcement as 15a-15k.

Permission levels (plan 15l, approved): every GET analyst and above
(``config.read``); feature flag writes manager and above
(``flags.manage``); platform limit writes super admin
(``limits.manage``). No deletes: archive a flag. Every write needs a
reason and is audited (category ``configuration``). Your own console
preferences live under ``/admin/me/preferences`` (``app/routers/admin.py``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.platform_config import (
    FlagEnvironment,
    FlagKind,
    FlagStatus,
    LimitScope,
    PlatformTeam,
)
from app.schemas.platform_config import (
    FeatureFlagCreate,
    FeatureFlagDetail,
    FeatureFlagPage,
    FeatureFlagUpdate,
    PlatformLimitCreate,
    PlatformLimitDetail,
    PlatformLimitPage,
    PlatformLimitUpdate,
)
from app.services import platform_config_service as svc

router = APIRouter(prefix="/admin/config", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
SuperAdmin = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.super_admin))]
RowId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Not found"}}
_CREATE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    409: {"description": "KEY_TAKEN (the key is already used)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "INVALID_STATE (nothing changed / not allowed in this state)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-config"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


# ------------------------------------------------------------ feature flags


@router.get(
    "/flags",
    response_model=FeatureFlagPage,
    tags=TAG,
    summary="Feature flags (analyst and above)",
    description="By key. `q` matches key, name, description or an exact id. `counts` are "
    "per status over all flags.",
    responses=_ERRORS,
)
async def list_flags(
    ctx: Analyst,
    db: DB,
    status: FlagStatus | None = None,
    owner_team: PlatformTeam | None = None,
    flag_type: FlagKind | None = None,
    environment: FlagEnvironment | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> FeatureFlagPage:
    return await svc.list_flags(
        db,
        status=status,
        owner_team=owner_team,
        flag_type=flag_type,
        environment=environment,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/flags",
    response_model=FeatureFlagDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create a feature flag (manager and above)",
    responses=_CREATE,
)
async def create_flag(payload: FeatureFlagCreate, ctx: Manager, db: DB) -> FeatureFlagDetail:
    return await svc.create_flag(db, ctx, payload)


@router.get(
    "/flags/{flag_id}",
    response_model=FeatureFlagDetail,
    tags=TAG,
    summary="One feature flag with history (analyst and above)",
    responses=_ONE,
)
async def get_flag(flag_id: RowId, ctx: Analyst, db: DB) -> FeatureFlagDetail:
    return await svc.get_flag(db, flag_id)


@router.patch(
    "/flags/{flag_id}",
    response_model=FeatureFlagDetail,
    tags=TAG,
    summary="Change or archive a feature flag (manager and above)",
    description="The key cannot change. Archiving (status `archived`) is final.",
    responses=_WRITE,
)
async def update_flag(
    flag_id: RowId, payload: FeatureFlagUpdate, ctx: Manager, db: DB
) -> FeatureFlagDetail:
    return await svc.update_flag(db, ctx, flag_id, payload)


# ------------------------------------------------------------ platform limits


@router.get(
    "/limits",
    response_model=PlatformLimitPage,
    tags=TAG,
    summary="Platform limits (analyst and above)",
    description="By key. `q` matches key, label, unit or an exact id.",
    responses=_ERRORS,
)
async def list_limits(
    ctx: Analyst,
    db: DB,
    scope: LimitScope | None = None,
    owner_team: PlatformTeam | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> PlatformLimitPage:
    return await svc.list_limits(
        db, scope=scope, owner_team=owner_team, q=_q(q), limit=limit, offset=offset
    )


@router.post(
    "/limits",
    response_model=PlatformLimitDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create a platform limit (super admin)",
    responses=_CREATE,
)
async def create_limit(
    payload: PlatformLimitCreate, ctx: SuperAdmin, db: DB
) -> PlatformLimitDetail:
    return await svc.create_limit(db, ctx, payload)


@router.get(
    "/limits/{limit_id}",
    response_model=PlatformLimitDetail,
    tags=TAG,
    summary="One platform limit with history (analyst and above)",
    responses=_ONE,
)
async def get_limit(limit_id: RowId, ctx: Analyst, db: DB) -> PlatformLimitDetail:
    return await svc.get_limit(db, limit_id)


@router.patch(
    "/limits/{limit_id}",
    response_model=PlatformLimitDetail,
    tags=TAG,
    summary="Change a platform limit (super admin)",
    description="The key cannot change. Exactly one of value_num / value_text after the change.",
    responses=_WRITE,
)
async def update_limit(
    limit_id: RowId, payload: PlatformLimitUpdate, ctx: SuperAdmin, db: DB
) -> PlatformLimitDetail:
    return await svc.update_limit(db, ctx, limit_id, payload)
