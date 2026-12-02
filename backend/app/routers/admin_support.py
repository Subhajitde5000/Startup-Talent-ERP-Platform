"""Admin support tickets router (Step 15h): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15g.

Permission levels (plan 15h, approved):
- categories, list, read, reply, internal note, status / priority / category, take or
  release, claim next: support and above (``support.work``);
- assign to someone else: manager and above (checked in the service, 403
  below that; ``support.assign``).

Every write is audited. Status and field changes need a reason; a reply or
note is its own record (audited without a reason, the text is not copied).
"""

import uuid
from enum import Enum
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.support import TicketPriority, TicketSlaState, TicketStatus
from app.schemas.support import (
    AdminTicketDetail,
    AdminTicketPage,
    StaffTicketMessage,
    TicketCategoryList,
    TicketUpdate,
)
from app.services import support_service
from app.services.support_service import TicketSort

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Ticket not found"}}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "SELF_ACTION (you raised it) or INVALID_STATE (closed, no change)"},
    422: {"description": "Validation error (no extra fields)"},
}

TAG: list[str | Enum] = ["admin-support"]


@router.get(
    "/support/categories",
    response_model=TicketCategoryList,
    tags=TAG,
    summary="Active ticket categories (support and above)",
    description="The same active list requesters choose from, for the queue filter and re-categorising.",
    responses=_ERRORS,
)
async def list_categories(ctx: Support, db: DB) -> TicketCategoryList:
    return await support_service.list_categories(db)


@router.get(
    "/support/tickets",
    response_model=AdminTicketPage,
    tags=TAG,
    summary="Support tickets (support and above)",
    description=(
        "Filters combine with AND. `open_only` hides resolved and closed tickets. `sla` "
        "uses the computed first-response state. `q` matches the subject, the ticket "
        "number or the requester's email. `counts` are queue-wide."
    ),
    responses=_ERRORS,
)
async def list_tickets(
    ctx: Support,
    db: DB,
    status: TicketStatus | None = None,
    open_only: bool = False,
    priority: TicketPriority | None = None,
    category_id: uuid.UUID | None = None,
    sla: TicketSlaState | None = None,
    assigned: Literal["me", "unassigned"] | None = None,
    requester_id: uuid.UUID | None = None,
    q: Search = None,
    sort: TicketSort = "sla_asc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminTicketPage:
    return await support_service.list_tickets(
        db,
        me=ctx.user.id,
        status=status,
        open_only=open_only,
        priority=priority,
        category_id=category_id,
        sla=sla,
        assigned=assigned,
        requester_id=requester_id,
        q=(q.strip() or None) if q else None,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/support/tickets/claim-next",
    response_model=AdminTicketDetail,
    tags=TAG,
    summary="Take the next unassigned ticket (support and above)",
    description=(
        "Assigns you the unassigned ticket waiting on staff (new, open or escalated) with "
        "the earliest SLA target. 404 when none is waiting."
    ),
    responses={**_ERRORS, 404: {"description": "No unassigned tickets are waiting"}},
)
async def claim_next(ctx: Support, db: DB) -> AdminTicketDetail:
    return await support_service.claim_next(db, ctx)


@router.get(
    "/support/tickets/{ticket_id}",
    response_model=AdminTicketDetail,
    tags=TAG,
    summary="One ticket with the full thread and history (support and above)",
    description="Includes internal notes and staff names (never shown to the requester).",
    responses=_ONE,
)
async def get_ticket(ticket_id: uuid.UUID, ctx: Support, db: DB) -> AdminTicketDetail:
    return await support_service.get_ticket(db, ticket_id)


@router.patch(
    "/support/tickets/{ticket_id}",
    response_model=AdminTicketDetail,
    tags=TAG,
    summary="Change status, priority, category or assignee (support and above)",
    description=(
        "`assignee_id`: support staff may take an unassigned ticket or release their own; "
        "anything else needs a manager (403). `closed` is final. A priority change before "
        "the first reply moves the SLA target."
    ),
    responses=_WRITE,
)
async def update_ticket(
    ticket_id: uuid.UUID, payload: TicketUpdate, ctx: Support, db: DB
) -> AdminTicketDetail:
    return await support_service.update_ticket(db, ctx, ticket_id, payload)


@router.post(
    "/support/tickets/{ticket_id}/messages",
    response_model=AdminTicketDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Reply to the requester or add an internal note (support and above)",
    description=(
        "`internal: true` adds a staff-only note. The first reply sets the first response "
        "time and moves a new ticket to open."
    ),
    responses=_WRITE,
)
async def add_message(
    ticket_id: uuid.UUID, payload: StaffTicketMessage, ctx: Support, db: DB
) -> AdminTicketDetail:
    return await support_service.add_staff_message(db, ctx, ticket_id, payload)
