"""Admin compliance registers router (Step 15j): thin HTTP layer.

Under ``/api/v1/admin/compliance`` with the same host enforcement as
15a-15i.

Permission levels (plan 15j, approved): every GET analyst and above
(``compliance.read``); every POST / PATCH manager and above
(``compliance.manage``). Deciding a DPIA is a PATCH to a decided status
and is refused for its author (409 ``SELF_ACTION``). No deletes. Every
write needs a reason and is audited (category ``configuration``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.compliance import DpiaStatus, LegalBasis, ProcessingStatus, VendorStatus
from app.models.verification import RiskTier
from app.schemas.compliance import (
    DpiaCreate,
    DpiaDetail,
    DpiaPage,
    DpiaUpdate,
    ProcessingRecordCreate,
    ProcessingRecordDetail,
    ProcessingRecordPage,
    ProcessingRecordUpdate,
    TermsState,
    VendorCreate,
    VendorDetail,
    VendorPage,
    VendorUpdate,
)
from app.services import compliance_service as svc

router = APIRouter(prefix="/admin/compliance", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
RowId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Not found"}}
_CREATE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "INVALID_STATE (nothing changed / not allowed in this state)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-compliance"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


# ------------------------------------------------------------ processing records


@router.get(
    "/processing-records",
    response_model=ProcessingRecordPage,
    tags=TAG,
    summary="Processing records (analyst and above)",
    description="`q` matches activity, purpose, recipients or an exact id. `counts` are by status.",
    responses=_ERRORS,
)
async def list_processing_records(
    ctx: Analyst,
    db: DB,
    status: ProcessingStatus | None = None,
    legal_basis: LegalBasis | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> ProcessingRecordPage:
    return await svc.list_processing(
        db, status=status, legal_basis=legal_basis, q=_q(q), limit=limit, offset=offset
    )


@router.post(
    "/processing-records",
    response_model=ProcessingRecordDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a processing record (manager and above)",
    responses=_CREATE,
)
async def create_processing_record(
    payload: ProcessingRecordCreate, ctx: Manager, db: DB
) -> ProcessingRecordDetail:
    return await svc.create_processing(db, ctx, payload)


@router.get(
    "/processing-records/{record_id}",
    response_model=ProcessingRecordDetail,
    tags=TAG,
    summary="One processing record with history (analyst and above)",
    responses=_ONE,
)
async def get_processing_record(record_id: RowId, ctx: Analyst, db: DB) -> ProcessingRecordDetail:
    return await svc.get_processing(db, record_id)


@router.patch(
    "/processing-records/{record_id}",
    response_model=ProcessingRecordDetail,
    tags=TAG,
    summary="Edit or retire a processing record (manager and above)",
    responses=_WRITE,
)
async def update_processing_record(
    record_id: RowId, payload: ProcessingRecordUpdate, ctx: Manager, db: DB
) -> ProcessingRecordDetail:
    return await svc.update_processing(db, ctx, record_id, payload)


# ------------------------------------------------------------ vendors


@router.get(
    "/vendors",
    response_model=VendorPage,
    tags=TAG,
    summary="Vendors (analyst and above)",
    description=(
        f"`terms_state`: expiring = terms end within {svc.TERMS_WARNING_DAYS} days. `q` "
        "matches vendor, service, region or an exact id. Counts of expiring / expired terms "
        "and high risk leave out terminated vendors."
    ),
    responses=_ERRORS,
)
async def list_vendors(
    ctx: Analyst,
    db: DB,
    status: VendorStatus | None = None,
    risk_tier: RiskTier | None = None,
    terms_state: TermsState | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> VendorPage:
    return await svc.list_vendors(
        db,
        status=status,
        risk_tier=risk_tier,
        terms_state=terms_state,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/vendors",
    response_model=VendorDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a vendor (manager and above)",
    responses=_CREATE,
)
async def create_vendor(payload: VendorCreate, ctx: Manager, db: DB) -> VendorDetail:
    return await svc.create_vendor(db, ctx, payload)


@router.get(
    "/vendors/{vendor_id}",
    response_model=VendorDetail,
    tags=TAG,
    summary="One vendor with history (analyst and above)",
    responses=_ONE,
)
async def get_vendor(vendor_id: RowId, ctx: Analyst, db: DB) -> VendorDetail:
    return await svc.get_vendor(db, vendor_id)


@router.patch(
    "/vendors/{vendor_id}",
    response_model=VendorDetail,
    tags=TAG,
    summary="Edit or terminate a vendor (manager and above)",
    responses=_WRITE,
)
async def update_vendor(
    vendor_id: RowId, payload: VendorUpdate, ctx: Manager, db: DB
) -> VendorDetail:
    return await svc.update_vendor(db, ctx, vendor_id, payload)


# ------------------------------------------------------------ DPIAs


@router.get(
    "/dpias",
    response_model=DpiaPage,
    tags=TAG,
    summary="DPIAs (analyst and above)",
    description=(
        "`review_overdue` keeps decided assessments whose next review date has passed. "
        "`q` matches the system name or an exact id. Newest change first."
    ),
    responses=_ERRORS,
)
async def list_dpias(
    ctx: Analyst,
    db: DB,
    status: DpiaStatus | None = None,
    risk_level: RiskTier | None = None,
    review_overdue: bool = False,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> DpiaPage:
    return await svc.list_dpias(
        db,
        status=status,
        risk_level=risk_level,
        review_overdue=review_overdue,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/dpias",
    response_model=DpiaDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Write a DPIA (manager and above)",
    description=(
        "Status draft or in_review. You are recorded as the author. `reviewer_id` must be "
        "active support staff or above (422 otherwise)."
    ),
    responses=_CREATE,
)
async def create_dpia(payload: DpiaCreate, ctx: Manager, db: DB) -> DpiaDetail:
    return await svc.create_dpia(db, ctx, payload)


@router.get(
    "/dpias/{dpia_id}",
    response_model=DpiaDetail,
    tags=TAG,
    summary="One DPIA with history (analyst and above)",
    responses=_ONE,
)
async def get_dpia(dpia_id: RowId, ctx: Analyst, db: DB) -> DpiaDetail:
    return await svc.get_dpia(db, dpia_id)


@router.patch(
    "/dpias/{dpia_id}",
    response_model=DpiaDetail,
    tags=TAG,
    summary="Edit, send to review, decide or reopen a DPIA (manager and above)",
    description=(
        "Decide by setting `status` to approved, approved_with_conditions (needs "
        "`conditions`) or rejected: only from in_review, never by the author (409 "
        "`SELF_ACTION`); approving needs a `residual_risk`. The decider becomes the "
        "reviewer. A decided DPIA only takes `reviewer_id` / `next_review_on`, or "
        "`status: in_review` to reopen it."
    ),
    responses={**_WRITE, 409: {"description": "SELF_ACTION or INVALID_STATE"}},
)
async def update_dpia(dpia_id: RowId, payload: DpiaUpdate, ctx: Manager, db: DB) -> DpiaDetail:
    return await svc.update_dpia(db, ctx, dpia_id, payload)
