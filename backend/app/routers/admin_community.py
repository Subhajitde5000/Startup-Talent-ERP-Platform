"""Admin community router (Steps 10a, 10h): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as every console
router.

Permission levels (plan 10a, approved):
- list every space, archived included: analyst and above
  (``community.spaces.read``);
- create, edit, archive and set space moderators / hosts: manager and above
  (``community.spaces.manage``).
- 10h: read mutes: analyst and above (``community.mutes.read``); the
  reported list, hide / restore / pin / lock posts and comments, mute and
  unmute: support and above (``community.moderate``); reveal an author:
  manager and above (``community.authors.reveal``).

Every write needs a reason and is audited with before / after values.
Removing content with an appealable decision is the 15e case resolve.
"""

import uuid
from enum import Enum
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.schemas.admin import AdminReasonRequest
from app.schemas.community import (
    AdminCommentModeration,
    AdminModerationState,
    AdminPostModeration,
    AdminReportedPage,
    AdminSpaceCreate,
    AdminSpaceMemberRead,
    AdminSpacePage,
    AdminSpaceRead,
    AdminSpaceRoleSet,
    AdminSpaceUpdate,
    AuthorLookupCreate,
    AuthorLookupResult,
    MuteCreate,
    MutePage,
    MuteRead,
)
from app.services import community_moderation_service, community_space_service

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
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
    response_model=AdminSpacePage,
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
) -> AdminSpacePage:
    return await community_space_service.list_admin(
        db,
        archived=archived,
        q=(q.strip() or None) if q else None,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/community/spaces",
    response_model=AdminSpaceRead,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create a space (manager and above)",
    description="Empty `allowed_roles` = open to every role; otherwise a role lounge. "
    "409 KEY_TAKEN for a used slug.",
    responses={**_ERRORS, 409: {"description": "Slug taken"}},
)
async def create_space(payload: AdminSpaceCreate, ctx: Manager, db: DB) -> AdminSpaceRead:
    return await community_space_service.create_space(db, ctx, payload)


@router.patch(
    "/community/spaces/{space_id}",
    response_model=AdminSpaceRead,
    tags=TAG,
    summary="Edit or archive a space (manager and above)",
    description="Send only what changes. `is_archived: true` makes it read-only.",
    responses={**_ONE, 409: {"description": "Slug taken"}},
)
async def update_space(
    space_id: uuid.UUID, payload: AdminSpaceUpdate, ctx: Manager, db: DB
) -> AdminSpaceRead:
    return await community_space_service.update_space(db, ctx, space_id, payload)


@router.put(
    "/community/spaces/{space_id}/members/{user_id}",
    response_model=AdminSpaceMemberRead,
    tags=TAG,
    summary="Set a member's space role (manager and above)",
    description="`moderator` / `host` make the user space staff (joining them if needed); "
    "`member` takes the staff role away. 422 NO_SPACE_ACCESS when the user holds no role "
    "that can enter the space; 404 MEMBER_NOT_FOUND for `member` on a non-member.",
    responses=_ONE,
)
async def set_member_role(
    space_id: uuid.UUID, user_id: uuid.UUID, payload: AdminSpaceRoleSet, ctx: Manager, db: DB
) -> AdminSpaceMemberRead:
    return await community_space_service.set_member_role(db, ctx, space_id, user_id, payload)


# ------------------------------------------------------------------ 10h moderation

_MOD: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    404: {"description": "Post or comment not found (or deleted)"},
    409: {"description": "SELF_ACTION, INVALID_STATE (removed by a decision) or PIN_LIMIT"},
}


@router.get(
    "/community/reported",
    response_model=AdminReportedPage,
    tags=TAG,
    summary="Reported and flagged posts and comments (support and above)",
    description="Live posts and comments with an active moderation case, most recent activity "
    "first. Reporters are in the moderation console (case detail), not here.",
    responses={**_ERRORS, 404: {"description": "Space not found"}},
)
async def list_reported(
    ctx: Support,
    db: DB,
    space: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    target_type: Literal["post", "comment"] | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AdminReportedPage:
    return await community_moderation_service.admin_reported(
        db, space_slug=space, target_type=target_type, limit=limit, offset=offset
    )


@router.post(
    "/community/posts/{post_id}/moderation",
    response_model=AdminModerationState,
    tags=TAG,
    summary="Hide, restore, pin, unpin, lock or unlock a post (support and above)",
    description="`hide` takes over a space moderator's hide; the reason is shown to the author. "
    "`changed: false` when it was already in that state (nothing is audited).",
    responses=_MOD,
)
async def moderate_post(
    post_id: uuid.UUID, payload: AdminPostModeration, ctx: Support, db: DB
) -> AdminModerationState:
    return await community_moderation_service.admin_moderate_post(db, ctx, post_id, payload)


@router.post(
    "/community/comments/{comment_id}/moderation",
    response_model=AdminModerationState,
    tags=TAG,
    summary="Hide or restore a comment (support and above)",
    responses=_MOD,
)
async def moderate_comment(
    comment_id: uuid.UUID, payload: AdminCommentModeration, ctx: Support, db: DB
) -> AdminModerationState:
    return await community_moderation_service.admin_moderate_comment(db, ctx, comment_id, payload)


@router.post(
    "/community/author-lookups",
    response_model=AuthorLookupResult,
    tags=TAG,
    summary="Reveal who wrote a post or comment (manager and above)",
    description="Works for anonymous and deleted content. Every lookup is audited "
    "(`community.author.revealed`, sensitive access) with its reason; 20 per hour.",
    responses={**_ERRORS, 404: {"description": "Post or comment not found"}},
)
async def reveal_author(payload: AuthorLookupCreate, ctx: Manager, db: DB) -> AuthorLookupResult:
    return await community_moderation_service.reveal_author(db, ctx, payload)


@router.get(
    "/community/mutes",
    response_model=MutePage,
    tags=TAG,
    summary="Community mutes (analyst and above)",
    description="Newest first. `active=true` keeps mutes in force now.",
    responses=_ERRORS,
)
async def list_mutes(
    ctx: Analyst,
    db: DB,
    active: bool | None = None,
    user_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> MutePage:
    return await community_moderation_service.list_mutes(
        db, active=active, user_id=user_id, limit=limit, offset=offset
    )


@router.post(
    "/community/mutes",
    response_model=MuteRead,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Mute a member in the community (support and above)",
    description="1 hour to 30 days. A muted member can read but not post, comment, edit, vote, "
    "join or moderate (403 COMMUNITY_MUTED). 409 ALREADY_MUTED; 409 SELF_ACTION.",
    responses={
        **_ERRORS,
        404: {"description": "User not found"},
        409: {"description": "ALREADY_MUTED or SELF_ACTION"},
    },
)
async def create_mute(payload: MuteCreate, ctx: Support, db: DB) -> MuteRead:
    return await community_moderation_service.create_mute(db, ctx, payload)


@router.post(
    "/community/mutes/{mute_id}/lift",
    response_model=MuteRead,
    tags=TAG,
    summary="Lift a mute early (support and above)",
    responses={
        **_ERRORS,
        404: {"description": "Mute not found"},
        409: {"description": "Already lifted, or SELF_ACTION"},
    },
)
async def lift_mute(
    mute_id: uuid.UUID, payload: AdminReasonRequest, ctx: Support, db: DB
) -> MuteRead:
    return await community_moderation_service.lift_mute(db, ctx, mute_id, payload.reason)
