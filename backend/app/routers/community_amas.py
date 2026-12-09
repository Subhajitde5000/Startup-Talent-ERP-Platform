"""AMA router (Step 10i): thin HTTP layer.

Scheduling needs a verified mentor/investor (or platform admin); listing
needs any signed-in member; RSVPs need a verified email. The calendar
link stays client-side; reminders arrive with Step 12.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import AmaCreate, AmaPage, AmaRead, AmaUpdate
from app.services import community_ama_service

router = APIRouter(prefix="/community/amas", tags=["community amas"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.post(
    "",
    response_model=AmaRead,
    status_code=201,
    summary="Schedule an AMA",
    description="Verified mentors and investors (and platform admins) only.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not a verified host, or email not verified"},
        422: {"description": "Invalid input (past start, bad times)"},
        429: {"description": "Too many host actions"},
    },
)
async def schedule_ama(data: AmaCreate, db: DB, user: Actor) -> AmaRead:
    return await community_ama_service.schedule(db, user, data)


@router.get(
    "",
    response_model=AmaPage,
    summary="List upcoming AMAs",
    description=(
        "Scheduled AMAs that have not ended yet, soonest first, with the caller's "
        "RSVP state. Cursor pagination on (starts_at, id)."
    ),
    responses={401: {"description": "Not signed in"}},
)
async def list_amas(
    db: DB,
    user: Actor,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    cursor: Annotated[str | None, Query()] = None,
) -> AmaPage:
    return await community_ama_service.list_upcoming(db, user, limit=limit, cursor=cursor)


@router.patch(
    "/{ama_id}",
    response_model=AmaRead,
    summary="Edit an AMA (host or platform admin)",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the host"},
        404: {"description": "Unknown AMA"},
        409: {"description": "Not scheduled any more, or already started"},
        422: {"description": "Invalid input"},
        429: {"description": "Too many host actions"},
    },
)
async def update_ama(ama_id: uuid.UUID, data: AmaUpdate, db: DB, user: Actor) -> AmaRead:
    return await community_ama_service.update_ama(db, user, ama_id, data)


@router.post(
    "/{ama_id}/cancel",
    response_model=AmaRead,
    summary="Cancel an AMA (host or platform admin)",
    description="An admin cancelling someone else's AMA is audit-logged.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the host"},
        404: {"description": "Unknown AMA"},
        409: {"description": "Not scheduled any more"},
        429: {"description": "Too many host actions"},
    },
)
async def cancel_ama(ama_id: uuid.UUID, db: DB, user: Actor) -> AmaRead:
    return await community_ama_service.cancel(db, user, ama_id)


@router.put(
    "/{ama_id}/rsvp",
    response_model=AmaRead,
    summary="RSVP to an AMA",
    description=(
        "Idempotent. The attendee count moves in the same transaction, under a row lock on the AMA."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified"},
        404: {"description": "Unknown AMA"},
        409: {"description": "Cancelled or already over"},
        429: {"description": "Too many RSVPs"},
    },
)
async def rsvp(ama_id: uuid.UUID, db: DB, user: Actor) -> AmaRead:
    return await community_ama_service.rsvp(db, user, ama_id)


@router.delete(
    "/{ama_id}/rsvp",
    response_model=AmaRead,
    summary="Cancel my RSVP",
    description="Idempotent: removing a missing RSVP is a no-op.",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Unknown AMA"},
        429: {"description": "Too many RSVPs"},
    },
)
async def cancel_rsvp(ama_id: uuid.UUID, db: DB, user: Actor) -> AmaRead:
    return await community_ama_service.cancel_rsvp(db, user, ama_id)
