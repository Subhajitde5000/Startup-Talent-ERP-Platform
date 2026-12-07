"""Community moderation + compose scan router (Steps 10g/10h): thin HTTP layer.

Moderation actions need a moderator/host membership in the space the
content lives in (or the platform admin role); content in a space the
caller may not see stays a 404. The compose scan is a rate-limited
preview that stores nothing.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import (
    CommentRead,
    ModerationRemoveRequest,
    PostRead,
    ReportedPage,
    ScanRequest,
    ScanResultRead,
)
from app.services import community_moderation_service, community_scan_service

router = APIRouter(prefix="/community", tags=["community moderation"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]

_MOD_RESPONSES: dict[int | str, dict[str, str]] = {
    401: {"description": "Not signed in"},
    403: {"description": "Not a moderator of this space"},
    404: {"description": "Content not visible to the caller"},
    409: {"description": "INVALID_STATE (already in this state)"},
    429: {"description": "Too many moderation actions"},
}


@router.post(
    "/compose/scan",
    response_model=ScanResultRead,
    summary="Preview the compliance scan of a draft (nothing is stored)",
    description=(
        "The same rules that run at publish time: `block` means publishing will fail "
        "with 422 `CONTENT_BLOCKED`; `flag` means it will publish with `status=flagged`."
    ),
    responses={401: {"description": "Not signed in"}, 429: {"description": "Too many scans"}},
)
async def preview_scan(payload: ScanRequest, user: Actor) -> ScanResultRead:
    return await community_scan_service.preview_scan(user, payload.title, payload.content)


# ------------------------------------------------------------------- posts


@router.post(
    "/posts/{post_id}/hide",
    response_model=PostRead,
    summary="Hide a post (space moderators; reversible)",
    responses=_MOD_RESPONSES,
)
async def hide_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_moderation_service.hide_post(db, user, post_id)


@router.post(
    "/posts/{post_id}/remove",
    response_model=PostRead,
    summary="Remove a post with a reason (space moderators)",
    description="The reason is stored on the post; the author can still read it (404 for others).",
    responses=_MOD_RESPONSES,
)
async def remove_post(
    post_id: uuid.UUID, payload: ModerationRemoveRequest, db: DB, user: Actor
) -> PostRead:
    return await community_moderation_service.remove_post(db, user, post_id, payload.reason)


@router.post(
    "/posts/{post_id}/restore",
    response_model=PostRead,
    summary="Restore a hidden, removed or flagged post (space moderators)",
    responses=_MOD_RESPONSES,
)
async def restore_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_moderation_service.restore_post(db, user, post_id)


# ---------------------------------------------------------------- comments


@router.post(
    "/comments/{comment_id}/hide",
    response_model=CommentRead,
    summary="Hide a comment (space moderators; reversible)",
    responses=_MOD_RESPONSES,
)
async def hide_comment(comment_id: uuid.UUID, db: DB, user: Actor) -> CommentRead:
    return await community_moderation_service.hide_comment(db, user, comment_id)


@router.post(
    "/comments/{comment_id}/remove",
    response_model=CommentRead,
    summary="Remove a comment with a reason (space moderators)",
    description="The reason is kept in the audit log (comments carry no reason column).",
    responses=_MOD_RESPONSES,
)
async def remove_comment(
    comment_id: uuid.UUID, payload: ModerationRemoveRequest, db: DB, user: Actor
) -> CommentRead:
    return await community_moderation_service.remove_comment(db, user, comment_id, payload.reason)


@router.post(
    "/comments/{comment_id}/restore",
    response_model=CommentRead,
    summary="Restore a hidden, removed or flagged comment (space moderators)",
    responses=_MOD_RESPONSES,
)
async def restore_comment(comment_id: uuid.UUID, db: DB, user: Actor) -> CommentRead:
    return await community_moderation_service.restore_comment(db, user, comment_id)


# ----------------------------------------------------------- reported queue


@router.get(
    "/moderation/reported",
    response_model=ReportedPage,
    summary="Open reports about content in the spaces you moderate",
    description=(
        "Newest first, keyset-paginated. Reporters stay private; anonymous authors stay "
        "masked. 403 for callers who moderate no space."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not a moderator of any space"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_reported(
    db: DB,
    user: Actor,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> ReportedPage:
    return await community_moderation_service.list_reported(db, user, cursor=cursor, limit=limit)
