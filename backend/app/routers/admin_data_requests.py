"""Admin data requests router (Step 15i): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15h.

Permission levels (plan 15i, approved):
- list, read, record a rights request, work it (status, priority, scope,
  subject) and take or release it: support and above
  (``data_requests.manage``);
- record an authority request, change a deadline, assign someone else and
  close: manager and above (``data_requests.decide``, checked in the
  service, 403 below that).

Closing records a decision; nothing is exported or erased. Every write
needs a reason and is audited.
"""

import uuid
from enum import Enum
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.profile import DataRequestStatus, DataRequestType
from app.schemas.data_request import (
    AdminDataRequestDetail,
    AdminDataRequestPage,
    DataRequestClose,
    DataRequestCreate,
    DataRequestUpdate,
    RequestKind,
)
from app.services import data_request_service
from app.services.data_request_service import DataRequestSort

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
RequestId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Request not found"}}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "SELF_ACTION or INVALID_STATE"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-data-requests"]


@router.get(
    "/data-requests",
    response_model=AdminDataRequestPage,
    tags=TAG,
    summary="Data requests (support and above)",
    description=(
        "Filters combine with AND. `open_only` keeps received, verifying and in-progress "
        "requests; `overdue` keeps open ones past their deadline. `kind` is `rights` "
        "(from the person) or `authority` (police, regulator, court). `q` matches the "
        "subject label, the linked account's email, the authority, or an exact id. "
        "`counts` are queue-wide."
    ),
    responses=_ERRORS,
)
async def list_data_requests(
    ctx: Support,
    db: DB,
    status: DataRequestStatus | None = None,
    open_only: bool = False,
    overdue: bool = False,
    request_type: DataRequestType | None = None,
    kind: RequestKind | None = None,
    assigned: Literal["me", "unassigned"] | None = None,
    data_subject_id: uuid.UUID | None = None,
    q: Search = None,
    sort: DataRequestSort = "due_asc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminDataRequestPage:
    return await data_request_service.list_requests(
        db,
        me=ctx.user.id,
        status=status,
        open_only=open_only,
        overdue=overdue,
        request_type=request_type,
        kind=kind,
        assigned=assigned,
        data_subject_id=data_subject_id,
        q=(q.strip() or None) if q else None,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/data-requests",
    response_model=AdminDataRequestDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Record a data request (support and above; authority requests manager)",
    description=(
        "For a request received outside the product. Rights requests are due "
        "`DATA_REQUEST_DUE_DAYS` after receipt (server-set; sending `due_at` is a 422). "
        "Authority requests (`law_enforcement`, `regulatory_inquiry`, `legal_process`) "
        "need a manager, `authority` and the `due_at` from the notice. Unknown "
        "`data_subject_id` is 422."
    ),
    responses={
        **_ERRORS,
        409: {"description": "SELF_ACTION (the request is about you)"},
        422: {"description": "Validation error"},
    },
)
async def create_data_request(
    payload: DataRequestCreate, ctx: Support, db: DB
) -> AdminDataRequestDetail:
    return await data_request_service.create_request(db, ctx, payload)


@router.get(
    "/data-requests/{request_id}",
    response_model=AdminDataRequestDetail,
    tags=TAG,
    summary="One data request with record inventory and history (support and above)",
    description=(
        "`inventory` counts what the platform holds about the linked account, by area "
        "(null when no account is linked). `history` is every audited change, newest first."
    ),
    responses=_ONE,
)
async def get_data_request(request_id: RequestId, ctx: Support, db: DB) -> AdminDataRequestDetail:
    return await data_request_service.get_request(db, request_id)


@router.patch(
    "/data-requests/{request_id}",
    response_model=AdminDataRequestDetail,
    tags=TAG,
    summary="Work a data request (support and above)",
    description=(
        "Status moves between received, verifying and in_progress (close with "
        "`/close`). Moving to in_progress snapshots `records_identified`. "
        "`assignee_id` takes or releases it yourself; assigning someone else, taking over "
        "a colleague's request or changing `due_at` needs a manager (403). Closed requests "
        "are final (409)."
    ),
    responses=_WRITE,
)
async def update_data_request(
    request_id: RequestId, payload: DataRequestUpdate, ctx: Support, db: DB
) -> AdminDataRequestDetail:
    return await data_request_service.update_request(db, ctx, request_id, payload)


@router.post(
    "/data-requests/{request_id}/close",
    response_model=AdminDataRequestDetail,
    tags=TAG,
    summary="Close a data request (manager and above)",
    description=(
        "`outcome` is fulfilled, rejected or expired; rejected and expired need a `note`. "
        "Records the decision and snapshots `records_identified`; nothing is exported or "
        "erased here."
    ),
    responses=_WRITE,
)
async def close_data_request(
    request_id: RequestId, payload: DataRequestClose, ctx: Manager, db: DB
) -> AdminDataRequestDetail:
    return await data_request_service.close_request(db, ctx, request_id, payload)
