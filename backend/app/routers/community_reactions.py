"""Community reactions, bookmarks and views router (Step 10d).

One reaction per user, kind and target; PUT is idempotent and DELETE
removes silently. Bookmarks are the ``bookmark`` reaction kind on posts
with their own endpoints. Views are deduplicated and throttled.
"""

import uuid
from enum import StrEnum
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import BookmarkPage
from app.services import community_reaction_service

router = APIRouter(prefix="/community", tags=["community reactions"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


class VoteKindParam(StrEnum):
    """Kinds a member toggles directly (bookmark has its own endpoints)."""

    helpful = "helpful"
    insightful = "insightful"
    celebrate = "celebrate"


_REACT_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"description": "Not signed in"},
    403: {"description": "Email not verified"},
    404: {"description": "Target not visible to the caller"},
    429: {"description": "Reaction limits reached"},
}


@router.put(
    "/posts/{post_id}/reactions/{kind}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="React to a post (idempotent)",
    description="`helpful` moves the post's helpful count, once per user.",
    responses=_REACT_RESPONSES,
)
async def react_to_post(post_id: uuid.UUID, kind: VoteKindParam, db: DB, user: Actor) -> None:
    await community_reaction_service.add_post_reaction(db, user, post_id, kind.value)


@router.delete(
    "/posts/{post_id}/reactions/{kind}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove own reaction from a post",
    responses=_REACT_RESPONSES,
)
async def unreact_to_post(post_id: uuid.UUID, kind: VoteKindParam, db: DB, user: Actor) -> None:
    await community_reaction_service.remove_post_reaction(db, user, post_id, kind.value)


@router.put(
    "/comments/{comment_id}/reactions/{kind}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="React to a comment (idempotent)",
    responses=_REACT_RESPONSES,
)
async def react_to_comment(comment_id: uuid.UUID, kind: VoteKindParam, db: DB, user: Actor) -> None:
    await community_reaction_service.add_comment_reaction(db, user, comment_id, kind.value)


@router.delete(
    "/comments/{comment_id}/reactions/{kind}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove own reaction from a comment",
    responses=_REACT_RESPONSES,
)
async def unreact_to_comment(
    comment_id: uuid.UUID, kind: VoteKindParam, db: DB, user: Actor
) -> None:
    await community_reaction_service.remove_comment_reaction(db, user, comment_id, kind.value)


@router.put(
    "/posts/{post_id}/bookmark",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Bookmark a post (idempotent)",
    responses=_REACT_RESPONSES,
)
async def bookmark_post(post_id: uuid.UUID, db: DB, user: Actor) -> None:
    await community_reaction_service.add_bookmark(db, user, post_id)


@router.delete(
    "/posts/{post_id}/bookmark",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a bookmark",
    responses=_REACT_RESPONSES,
)
async def unbookmark_post(post_id: uuid.UUID, db: DB, user: Actor) -> None:
    await community_reaction_service.remove_bookmark(db, user, post_id)


@router.get(
    "/bookmarks",
    response_model=BookmarkPage,
    summary="List own bookmarked posts",
    description=(
        "Newest bookmark first, keyset cursor pagination. Posts that went invisible "
        "since bookmarking (deleted, hidden, or a lounge the caller's roles lost) "
        "are filtered out."
    ),
    responses={401: {"description": "Not signed in"}, 422: {"description": "Invalid cursor"}},
)
async def list_bookmarks(
    db: DB,
    user: Actor,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> BookmarkPage:
    return await community_reaction_service.list_bookmarks(db, user, limit=limit, cursor=cursor)


@router.post(
    "/posts/{post_id}/view",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Record that the caller viewed a post",
    description=(
        "Deduplicated server-side: repeat views inside the dedup window are not "
        "logged. Throttled per caller."
    ),
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Post not visible to the caller"},
        429: {"description": "View limit reached"},
    },
)
async def record_view(post_id: uuid.UUID, db: DB, user: Actor) -> None:
    await community_reaction_service.record_view(db, user, post_id)
