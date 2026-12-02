"""Admin appeals router (Step 15f): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15e.

Permission levels (plan 15f, approved):
- list, read, record an appeal received by email, self-assign: support and
  above;
- assign to someone else, decide (uphold or overturn): manager and above
  (checked in the service, 403 below that). The manager who made the
  original decision cannot decide its appeal (409 ``SELF_ACTION``).

Every write needs a reason (optional for assignment) and is audited.
"""

import uuid
from enum import Enum
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.appeal import AppealOutcome
from app.models.moderation import CaseStatus
from app.models.profile import CasePriority
from app.schemas.appeal import AdminAppealDetail, AdminAppealPage, AdminAppealRecord, AppealDecide
from app.schemas.moderation import CaseAssign
from app.services import appeal_service
from app.services.appeal_service import AppealSort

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
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Appeal not found"}}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "SELF_ACTION or INVALID_STATE"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-appeals"]


@router.get(
    "/appeals",
    response_model=AdminAppealPage,
    tags=TAG,
    summary="Appeals queue (support and above)",
    description=(
        "Filters combine with AND. `pending_only` keeps open and in-review appeals. "
        "`q` matches the appellant name or email, the organization name, the subject "
        "label, or an exact appeal or case id. `counts` are registry-wide."
    ),
    responses=_ERRORS,
)
async def list_appeals(
    ctx: Support,
    db: DB,
    status: CaseStatus | None = None,
    pending_only: bool = False,
    outcome: AppealOutcome | None = None,
    priority: CasePriority | None = None,
    assigned: Literal["me", "unassigned"] | None = None,
    q: Search = None,
    sort: AppealSort = "created_desc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminAppealPage:
    return await appeal_service.list_appeals(
        db,
        me=ctx.user.id,
        status=status,
        pending_only=pending_only,
        outcome=outcome,
        priority=priority,
        assigned=assigned,
        q=(q.strip() or None) if q else None,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/appeals",
    response_model=AdminAppealDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Record an appeal received outside the product (support and above)",
    description=(
        "For a suspended user who cannot sign in, or an appeal sent by email. The "
        "appellant is the person or organization the decision was about. 404 for an "
        "unknown case; 409 `NOT_APPEALABLE`, `APPEAL_WINDOW_CLOSED`, `APPEAL_EXISTS` or "
        "`SELF_ACTION`."
    ),
    responses={
        **_ERRORS,
        404: {"description": "Case not found"},
        409: {"description": "NOT_APPEALABLE, APPEAL_WINDOW_CLOSED, APPEAL_EXISTS, SELF_ACTION"},
        422: {"description": "Validation error"},
    },
)
async def record_appeal(payload: AdminAppealRecord, ctx: Support, db: DB) -> AdminAppealDetail:
    return await appeal_service.record_appeal(db, ctx, payload)


@router.get(
    "/appeals/{appeal_id}",
    response_model=AdminAppealDetail,
    tags=TAG,
    summary="One appeal with the original decision (support and above)",
    responses=_ONE,
)
async def get_appeal(appeal_id: uuid.UUID, ctx: Support, db: DB) -> AdminAppealDetail:
    return await appeal_service.get_appeal(db, appeal_id)


@router.post(
    "/appeals/{appeal_id}/assign",
    response_model=AdminAppealDetail,
    tags=TAG,
    summary="Take, drop or assign an appeal (support self; manager anyone)",
    description="Assigning an open appeal moves it to in_review.",
    responses=_WRITE,
)
async def assign_appeal(
    appeal_id: uuid.UUID, payload: CaseAssign, ctx: Support, db: DB
) -> AdminAppealDetail:
    return await appeal_service.assign_appeal(db, ctx, appeal_id, payload)


@router.post(
    "/appeals/{appeal_id}/decide",
    response_model=AdminAppealDetail,
    tags=TAG,
    summary="Uphold or overturn the decision (manager and above)",
    description=(
        "`overturned` undoes what it can: restores a suspended account or organization, "
        "reopens a removed job, shows a removed review again; the result is in "
        "`reversal`. `decision_note` is shown to the appellant. No notification is sent."
    ),
    responses=_WRITE,
)
async def decide_appeal(
    appeal_id: uuid.UUID, payload: AppealDecide, ctx: Support, db: DB
) -> AdminAppealDetail:
    return await appeal_service.decide_appeal(db, ctx, appeal_id, payload)
