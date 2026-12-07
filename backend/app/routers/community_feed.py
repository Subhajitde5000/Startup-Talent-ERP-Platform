"""Community feed and discovery router (Step 10e): thin HTTP layer.

Every read is scoped to the spaces the caller's roles may see; lounge
posts never leak into another role's feed. Cursor pagination only.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import FeedPage, FeedTab, MyCommunityStatsOut, TrendingTagsOut
from app.services import community_feed_service

router = APIRouter(prefix="/community", tags=["community"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.get(
    "/feed",
    response_model=FeedPage,
    summary="The community feed (tabs, by space, by tag)",
    description=(
        "Tabs: `for-you` (newest across your visible spaces), `following` "
        "(your joined spaces), `unanswered` (questions without comments), "
        "`top` (last 7 days by `helpful_votes*3 + comment_count*2`). "
        "`space` narrows to one visible space and returns its pinned posts "
        "in a separate `pinned` array on the first page. 404 for a space "
        "your roles may not see; 422 for a bad cursor."
    ),
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Space not found"},
        422: {"description": "Invalid tab, tag or cursor"},
    },
)
async def get_feed(
    db: DB,
    user: Actor,
    tab: FeedTab = "for-you",
    space: Annotated[str | None, Query(min_length=3, max_length=80)] = None,
    tag: Annotated[str | None, Query(min_length=1, max_length=30)] = None,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> FeedPage:
    return await community_feed_service.get_feed(
        db, user, tab=tab, space_slug=space, tag=tag, limit=limit, cursor=cursor
    )


@router.get(
    "/tags/trending",
    response_model=TrendingTagsOut,
    summary="Trending tags of the last 7 days",
    description="Tag counts over the newest visible posts (documented simple score).",
    responses={401: {"description": "Not signed in"}},
)
async def get_trending_tags(
    db: DB,
    user: Actor,
    limit: Annotated[int, Query(ge=1, le=20)] = 10,
) -> TrendingTagsOut:
    return await community_feed_service.trending_tags(db, user, limit=limit)


@router.get(
    "/me/stats",
    response_model=MyCommunityStatsOut,
    summary="My community contribution counters",
    description=(
        "Helpful votes received on your visible posts and comments, and your "
        "visible comments marked as the accepted answer. Hidden, removed or "
        "deleted content never counts."
    ),
    responses={401: {"description": "Not signed in"}},
)
async def get_my_stats(db: DB, user: Actor) -> MyCommunityStatsOut:
    return await community_feed_service.my_stats(db, user)
