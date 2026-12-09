"""Community user profile router: thin HTTP layer.

Profile cards and a member's post list are readable by any signed-in
member (anonymity and lounge visibility are enforced in the service).
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import CommunityProfileRead, ProfilePostPage
from app.services import community_profile_service

router = APIRouter(prefix="/community/users", tags=["community profiles"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]

Limit = Annotated[int, Query(ge=1, le=50)]
Cursor = Annotated[str | None, Query(max_length=200)]


@router.get(
    "/{user_id}",
    response_model=CommunityProfileRead,
    summary="A member's community profile card",
    description=(
        "Public card and contribution count. `post_count` counts only what "
        "the caller may see (own posts for the owner; visible non-anonymous "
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
