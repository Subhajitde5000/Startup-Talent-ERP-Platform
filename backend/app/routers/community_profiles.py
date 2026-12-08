"""Community user profile router: thin HTTP layer.

Profile cards, a member's post list and follower/following lists are
readable by any signed-in member (anonymity and lounge visibility are
enforced in the service). Follow/unfollow and removing one of your own
followers need a verified email and are rate limited.

The literal ``/me/followers/{follower_id}`` route is declared before the
``/{user_id}`` routes so FastAPI never tries to parse ``me`` as a UUID.
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import CommunityProfileRead, FollowPage, ProfilePostPage
from app.services import community_profile_service

router = APIRouter(prefix="/community/users", tags=["community profiles"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]

Limit = Annotated[int, Query(ge=1, le=50)]
Cursor = Annotated[str | None, Query(max_length=200)]


@router.delete(
    "/me/followers/{follower_id}",
    status_code=204,
    summary="Remove one of my followers",
    description=(
        "Drops the follower's edge to the caller. Idempotent: removing a "
        "member who does not follow you succeeds with 204."
    ),
    responses={401: {"description": "Not signed in"}, 403: {"description": "Email unverified"}},
)
async def remove_my_follower(follower_id: uuid.UUID, db: DB, user: Actor) -> None:
    await community_profile_service.remove_follower(db, user, follower_id)


@router.get(
    "/{user_id}",
    response_model=CommunityProfileRead,
    summary="A member's community profile card",
    description=(
        "Public card, contribution count and follower/following counts, "
        "plus the caller's follow state. `post_count` counts only what the "
        "caller may see (own posts for the owner; visible non-anonymous "
        "posts in viewer-visible spaces for everyone else)."
    ),
    responses={401: {"description": "Not signed in"}, 404: {"description": "Member not found"}},
)
async def get_profile(user_id: uuid.UUID, db: DB, user: Actor) -> CommunityProfileRead:
    return await community_profile_service.get_profile(db, user, user_id)


@router.get(
    "/{user_id}/posts",
    response_model=ProfilePostPage,
    summary="A member's posts, newest first",
    description=(
        "Owners see every non-deleted post of their own, including "
        "anonymous ones (for management). Everyone else sees only visible, "
        "non-anonymous posts in spaces their roles may enter. Cursor "
        "pagination; 422 for a bad cursor."
    ),
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Member not found"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_member_posts(
    user_id: uuid.UUID,
    db: DB,
    user: Actor,
    cursor: Cursor = None,
    limit: Limit = 20,
    status: Annotated[Literal["published", "draft"] | None, Query()] = None,
) -> ProfilePostPage:
    return await community_profile_service.list_posts(
        db, user, user_id, limit=limit, cursor=cursor, status=status
    )


@router.get(
    "/{user_id}/followers",
    response_model=FollowPage,
    summary="Who follows this member",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Member not found"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_followers(
    user_id: uuid.UUID, db: DB, user: Actor, cursor: Cursor = None, limit: Limit = 20
) -> FollowPage:
    return await community_profile_service.list_followers(
        db, user, user_id, limit=limit, cursor=cursor
    )


@router.get(
    "/{user_id}/following",
    response_model=FollowPage,
    summary="Who this member follows",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Member not found"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_following(
    user_id: uuid.UUID, db: DB, user: Actor, cursor: Cursor = None, limit: Limit = 20
) -> FollowPage:
    return await community_profile_service.list_following(
        db, user, user_id, limit=limit, cursor=cursor
    )


@router.put(
    "/{user_id}/follow",
    response_model=CommunityProfileRead,
    summary="Follow a member",
    description="Idempotent. Needs a verified email. Following yourself is a 409.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email unverified"},
        404: {"description": "Member not found"},
        409: {"description": "Self-follow"},
    },
)
async def follow_member(user_id: uuid.UUID, db: DB, user: Actor) -> CommunityProfileRead:
    return await community_profile_service.follow(db, user, user_id)


@router.delete(
    "/{user_id}/follow",
    response_model=CommunityProfileRead,
    summary="Unfollow a member",
    description="Idempotent. Returns the refreshed profile card.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email unverified"},
        404: {"description": "Member not found"},
        409: {"description": "Self-follow"},
    },
)
async def unfollow_member(user_id: uuid.UUID, db: DB, user: Actor) -> CommunityProfileRead:
    return await community_profile_service.unfollow(db, user, user_id)
