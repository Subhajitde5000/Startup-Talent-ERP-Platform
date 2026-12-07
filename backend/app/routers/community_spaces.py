"""Community spaces router (Step 10a): thin HTTP layer, member side.

Every route needs a signed-in user. A space the caller's roles may not
see is a 404 everywhere — a role lounge never leaks its existence. Writes
need a verified email and are rate-limited per actor.
"""

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import SpaceListOut, SpaceModeratorsOut, SpaceRead
from app.services import community_space_service

router = APIRouter(prefix="/community/spaces", tags=["community spaces"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.get(
    "",
    response_model=SpaceListOut,
    summary="List community spaces visible to the caller",
    description=(
        "Open topic spaces plus the role lounges the caller's roles allow, in display "
        "order, with the joined state. Archived spaces and foreign lounges are left out."
    ),
    responses={401: {"description": "Not signed in"}},
)
async def list_spaces(db: DB, user: Actor) -> SpaceListOut:
    return await community_space_service.list_spaces(db, user)


@router.get(
    "/{slug}",
    response_model=SpaceRead,
    summary="Space detail with rules",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Unknown, archived, or a lounge the caller's roles may not see"},
    },
)
async def get_space(slug: str, db: DB, user: Actor) -> SpaceRead:
    return await community_space_service.get_space(db, user, slug)


@router.post(
    "/{slug}/join",
    response_model=SpaceRead,
    summary="Join (follow) a space",
    description=(
        "Idempotent. Join and follow are one state: the Following feed tab reads the "
        "same membership. The member count moves in the same transaction."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified"},
        404: {"description": "Space not visible to the caller"},
        429: {"description": "Too many membership changes"},
    },
)
async def join_space(slug: str, db: DB, user: Actor) -> SpaceRead:
    return await community_space_service.join_space(db, user, slug)


@router.delete(
    "/{slug}/membership",
    response_model=SpaceRead,
    summary="Leave a space",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Space not visible to the caller"},
    },
)
async def leave_space(slug: str, db: DB, user: Actor) -> SpaceRead:
    return await community_space_service.leave_space(db, user, slug)


@router.get(
    "/{slug}/moderators",
    response_model=SpaceModeratorsOut,
    summary="List the moderators and hosts of a space",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Space not visible to the caller"},
    },
)
async def list_moderators(slug: str, db: DB, user: Actor) -> SpaceModeratorsOut:
    return await community_space_service.list_moderators(db, user, slug)
