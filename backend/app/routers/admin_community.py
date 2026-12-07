"""Admin community spaces router (Step 10a): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15q.
Spaces are reference data: reading the full list (archived included)
needs support level, every write needs manager level and records one
audit row (category ``configuration``).
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.schemas.community import (
    AdminSpaceListOut,
    AdminSpaceRead,
    ReportedPage,
    SpaceCreate,
    SpaceMemberRoleSet,
    SpaceModeratorRead,
    SpaceUpdate,
)
from app.services import community_moderation_service, community_space_service

router = APIRouter(
    prefix="/admin/community/spaces",
    tags=["admin community"],
    dependencies=[Depends(enforce_admin_host)],
)

DB = Annotated[AsyncSession, Depends(get_db)]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]


@router.get(
    "",
    response_model=AdminSpaceListOut,
    summary="List all community spaces (archived included)",
    responses={401: {"description": "Not an admin session"}, 403: {"description": "Level"}},
)
async def list_spaces(db: DB, ctx: Support) -> AdminSpaceListOut:
    return await community_space_service.admin_list_spaces(db)


@router.post(
    "",
    response_model=AdminSpaceRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a community space",
    description="Slug is fixed after creation. 409 `SLUG_TAKEN` when it is already used.",
    responses={
        401: {"description": "Not an admin session"},
        403: {"description": "Needs manager level"},
        409: {"description": "SLUG_TAKEN"},
    },
)
async def create_space(payload: SpaceCreate, db: DB, ctx: Manager) -> AdminSpaceRead:
    return await community_space_service.admin_create_space(db, ctx, payload)


@router.patch(
    "/{space_id}",
    response_model=AdminSpaceRead,
    summary="Edit, archive or restore a community space",
    description="`is_archived` archives/restores. 409 `INVALID_STATE` when nothing changes.",
    responses={
        401: {"description": "Not an admin session"},
        403: {"description": "Needs manager level"},
        404: {"description": "Unknown space"},
        409: {"description": "INVALID_STATE"},
    },
)
async def update_space(
    space_id: uuid.UUID, payload: SpaceUpdate, db: DB, ctx: Manager
) -> AdminSpaceRead:
    return await community_space_service.admin_update_space(db, ctx, space_id, payload)


@router.put(
    "/{space_id}/members/{user_id}/role",
    response_model=SpaceModeratorRead,
    summary="Set a user's role in a space (member, moderator or host)",
    description=(
        "Creates the membership when missing; `member` demotes a moderator/host. "
        "The target's platform roles must allow access to the space."
    ),
    responses={
        401: {"description": "Not an admin session"},
        403: {"description": "Needs manager level, or the user's roles do not fit"},
        404: {"description": "Unknown space or user"},
    },
)
async def set_member_role(
    space_id: uuid.UUID,
    user_id: uuid.UUID,
    payload: SpaceMemberRoleSet,
    db: DB,
    ctx: Manager,
) -> SpaceModeratorRead:
    return await community_space_service.admin_set_member_role(db, ctx, space_id, user_id, payload)


# --------------------------------------------------- 10h: reported content

# Separate router: /admin/community/reported sits beside /spaces.
reported_router = APIRouter(
    prefix="/admin/community",
    tags=["admin community"],
    dependencies=[Depends(enforce_admin_host)],
)


@reported_router.get(
    "/reported",
    response_model=ReportedPage,
    summary="Open reports about community posts and comments (all spaces)",
    description=(
        "Newest first, keyset-paginated. Reporters stay private; anonymous authors "
        "stay masked, exactly as in the moderator view."
    ),
    responses={
        401: {"description": "Not an admin session"},
        403: {"description": "Needs support level"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_reported_content(
    db: DB,
    ctx: Support,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> ReportedPage:
    return await community_moderation_service.admin_list_reported(db, cursor=cursor, limit=limit)
