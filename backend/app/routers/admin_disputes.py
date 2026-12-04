"""Admin disputes router (Step 15f): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15e.

Permission levels (plan 15f, approved):
- list, read, record, update (status, deadline, amount, details) and
  take or drop: support and above;
- assign to someone else and resolve: manager and above (checked in the
  service, 403 below that).

No escrow: resolving records an outcome; no money moves. Every write needs
a reason and is audited.
"""

import uuid
from enum import Enum
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.appeal import DisputeContext
from app.models.moderation import CaseStatus
from app.schemas.dispute import (
    AdminDisputeDetail,
    AdminDisputePage,
    DisputeCreate,
    DisputeResolve,
    DisputeUpdate,
)
from app.services import dispute_service
from app.services.dispute_service import DisputeSort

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
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Dispute not found"}}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "SELF_ACTION or INVALID_STATE"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-disputes"]


@router.get(
    "/disputes",
    response_model=AdminDisputePage,
    tags=TAG,
    summary="Disputes (support and above)",
    description=(
        "Filters combine with AND. `active_only` keeps open, in-review and awaiting-info "
        "disputes; `overdue` keeps active ones past their deadline. `party_id` matches a "
        "user or organization on either side. `q` matches the title or an exact id. "
        "`counts` are registry-wide."
    ),
    responses=_ERRORS,
)
async def list_disputes(
    ctx: Support,
    db: DB,
    status: CaseStatus | None = None,
    active_only: bool = False,
    overdue: bool = False,
    context_type: DisputeContext | None = None,
    party_id: uuid.UUID | None = None,
    assigned: Literal["me", "unassigned"] | None = None,
    q: Search = None,
    sort: DisputeSort = "created_desc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminDisputePage:
    return await dispute_service.list_disputes(
        db,
        me=ctx.user.id,
        status=status,
        active_only=active_only,
        overdue=overdue,
        context_type=context_type,
        party_id=party_id,
        assigned=assigned,
        q=(q.strip() or None) if q else None,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/disputes",
    response_model=AdminDisputeDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Record a dispute (support and above)",
    description=(
        "Each side is one user or one organization. With a context the parties must be "
        "its two sides (422 otherwise). Unknown parties or contexts are 422."
    ),
    responses={
        **_ERRORS,
        409: {"description": "SELF_ACTION (you or your organization is a party)"},
        422: {"description": "Validation error"},
    },
)
async def create_dispute(payload: DisputeCreate, ctx: Support, db: DB) -> AdminDisputeDetail:
    return await dispute_service.create_dispute(db, ctx, payload)


@router.get(
    "/disputes/{dispute_id}",
    response_model=AdminDisputeDetail,
    tags=TAG,
    summary="One dispute with its history (support and above)",
    responses=_ONE,
)
async def get_dispute(dispute_id: uuid.UUID, ctx: Support, db: DB) -> AdminDisputeDetail:
    return await dispute_service.get_dispute(db, dispute_id)


@router.patch(
    "/disputes/{dispute_id}",
    response_model=AdminDisputeDetail,
    tags=TAG,
    summary="Update a dispute (support; assigning others needs a manager)",
    responses=_WRITE,
)
async def update_dispute(
    dispute_id: uuid.UUID, payload: DisputeUpdate, ctx: Support, db: DB
) -> AdminDisputeDetail:
    return await dispute_service.update_dispute(db, ctx, dispute_id, payload)


@router.post(
    "/disputes/{dispute_id}/resolve",
    response_model=AdminDisputeDetail,
    tags=TAG,
    summary="Resolve a dispute (manager and above)",
    description="Records the outcome and resolution. Final; no money moves.",
    responses=_WRITE,
)
async def resolve_dispute(
    dispute_id: uuid.UUID, payload: DisputeResolve, ctx: Support, db: DB
) -> AdminDisputeDetail:
    return await dispute_service.resolve_dispute(db, ctx, dispute_id, payload)
