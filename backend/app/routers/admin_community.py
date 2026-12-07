"""Admin community spaces router (Step 10a): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as every console
router.

Permission levels (plan 10a, approved):
- list every space, archived included: analyst and above
  (``community.spaces.read``);
- create, edit, archive and set space moderators / hosts: manager and above
  (``community.spaces.manage``).

Every write needs a reason and is audited with before / after values.
Post and comment moderation is Step 10h.
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.schemas.community import (
    CommunityAdminSpaceCreate,
    CommunityAdminSpaceMemberRead,
    CommunityAdminSpacePage,
    CommunityAdminSpaceRead,
    CommunityAdminSpaceRoleSet,
    CommunityAdminSpaceUpdate,
)
from app.services import community_space_service

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Space not found"}}

TAG: list[str | Enum] = ["admin-community"]


@router.get(
    "/community/spaces",
    response_model=CommunityAdminSpacePage,
    tags=TAG,
    summary="Every community space (analyst and above)",
    description="`archived` filters; `q` matches the name or slug.",
    responses=_ERRORS,
)
async def list_spaces(
    ctx: Analyst,
    db: DB,
    archived: bool | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CommunityAdminSpacePage:
    return await community_space_service.list_admin(
        db,
        archived=archived,
        q=(q.strip() or None) if q else None,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/community/spaces",
    response_model=CommunityAdminSpaceRead,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create a space (manager and above)",
    description="Empty `allowed_roles` = open to every role; otherwise a role lounge. "
    "409 KEY_TAKEN for a used slug.",
    responses={**_ERRORS, 409: {"description": "Slug taken"}},
)
async def create_space(
    payload: CommunityAdminSpaceCreate, ctx: Manager, db: DB
) -> CommunityAdminSpaceRead:
    return await community_space_service.create_space(db, ctx, payload)


@router.patch(
    "/community/spaces/{space_id}",
    response_model=CommunityAdminSpaceRead,
    tags=TAG,
    summary="Edit or archive a space (manager and above)",
    description="Send only what changes. `is_archived: true` makes it read-only.",
    responses={**_ONE, 409: {"description": "Slug taken"}},
)
async def update_space(
    space_id: uuid.UUID, payload: CommunityAdminSpaceUpdate, ctx: Manager, db: DB
) -> CommunityAdminSpaceRead:
    return await community_space_service.update_space(db, ctx, space_id, payload)


@router.put(
    "/community/spaces/{space_id}/members/{user_id}",
    response_model=CommunityAdminSpaceMemberRead,
    tags=TAG,
    summary="Set a member's space role (manager and above)",
    description="`moderator` / `host` make the user space staff (joining them if needed); "
    "`member` takes the staff role away. 422 NO_SPACE_ACCESS when the user holds no role "
    "that can enter the space; 404 MEMBER_NOT_FOUND for `member` on a non-member.",
    responses=_ONE,
)
async def set_member_role(
    space_id: uuid.UUID,
    user_id: uuid.UUID,
    payload: CommunityAdminSpaceRoleSet,
    ctx: Manager,
    db: DB,
) -> CommunityAdminSpaceMemberRead:
    return await community_space_service.set_member_role(db, ctx, space_id, user_id, payload)
