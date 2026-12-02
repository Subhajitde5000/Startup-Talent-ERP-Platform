"""Support tickets, requester side (Step 15h): thin layer.

Signed-in users raise tickets, list and read their own, and reply. Anyone
else's ticket is 404. Internal notes and staff names are never returned.
Ticket number, status, priority, SLA and assignment are set by the server;
extra request fields are a 422.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.support import TicketStatus
from app.models.user import User
from app.schemas.support import (
    MyTicketDetail,
    MyTicketPage,
    TicketCategoryList,
    TicketCreate,
    TicketReply,
)
from app.services import support_service

router = APIRouter(prefix="/support", tags=["support"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]

_AUTH: dict[int | str, dict[str, str]] = {401: {"description": "Not signed in"}}
_ONE: dict[int | str, dict[str, str]] = {**_AUTH, 404: {"description": "Ticket not found"}}


@router.get(
    "/categories",
    response_model=TicketCategoryList,
    summary="Ticket categories",
    responses=_AUTH,
)
async def list_categories(db: DB, user: Actor) -> TicketCategoryList:
    return await support_service.list_categories(db)


@router.post(
    "/tickets",
    response_model=MyTicketDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Raise a support ticket",
    description=(
        "`subject` 3-200 characters, `body` (the first message) 1-5000. `category_id` must "
        "be an active category and `organization_id` an organization you are an active "
        "member of (422 otherwise). 409 `TICKET_LIMIT` when you already have too many "
        "unresolved tickets."
    ),
    responses={
        **_AUTH,
        409: {"description": "TICKET_LIMIT"},
        422: {"description": "Validation error (no extra fields)"},
        429: {"description": "Too many tickets"},
    },
)
async def create_ticket(payload: TicketCreate, db: DB, user: Actor) -> MyTicketDetail:
    return await support_service.create_ticket(db, user, payload)


@router.get(
    "/tickets",
    response_model=MyTicketPage,
    summary="My support tickets",
    description="Newest activity first. `open_only` hides resolved and closed tickets.",
    responses=_AUTH,
)
async def list_my_tickets(
    db: DB,
    user: Actor,
    status: TicketStatus | None = None,
    open_only: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> MyTicketPage:
    return await support_service.list_my_tickets(
        db, user, status=status, open_only=open_only, limit=limit, offset=offset
    )


@router.get(
    "/tickets/{ticket_id}",
    response_model=MyTicketDetail,
    summary="One of my tickets with its conversation",
    responses=_ONE,
)
async def get_my_ticket(ticket_id: uuid.UUID, db: DB, user: Actor) -> MyTicketDetail:
    return await support_service.get_my_ticket(db, user, ticket_id)


@router.post(
    "/tickets/{ticket_id}/messages",
    response_model=MyTicketDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Reply on my ticket",
    description=(
        "A reply on a ticket waiting for you or already resolved reopens it. 409 "
        "`INVALID_STATE` on a closed ticket."
    ),
    responses={
        **_ONE,
        409: {"description": "INVALID_STATE (closed)"},
        422: {"description": "Validation error"},
        429: {"description": "Too many replies"},
    },
)
async def reply_my_ticket(
    ticket_id: uuid.UUID, payload: TicketReply, db: DB, user: Actor
) -> MyTicketDetail:
    return await support_service.reply_my_ticket(db, user, ticket_id, payload)
