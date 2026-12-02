"""Admin verifications router (Step 15d): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15c.

Permission levels (plan 15d, approved):
- queue totals: analyst and above;
- list, detail, evidence download, record a check result: support and above;
- approve, reject, revoke: manager and above.

Every write needs a reason and is audited (``audit_service.record_admin``);
evidence downloads are audited as sensitive access.
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.verification import RiskTier, VerificationStatus, VerificationType
from app.schemas.file import FileDownloadRead
from app.schemas.verification import (
    AdminVerificationDetail,
    AdminVerificationPage,
    AdminVerificationSummary,
    VerificationCategory,
    VerificationCheckUpdate,
    VerificationDecision,
    VerificationRejection,
)
from app.services import verification_service
from app.services.storage_service import Storage, get_storage

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Store = Annotated[Storage, Depends(get_storage)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    404: {"description": "Verification (or check) not found"},
}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "SELF_ACTION, INVALID_STATE or CHECKS_INCOMPLETE"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}


@router.get(
    "/verifications",
    response_model=AdminVerificationPage,
    tags=["admin-verifications"],
    summary="Verification queue (support and above)",
    description=(
        "Filters combine with AND. `expiring_within_days` keeps current verifications "
        "that expire within that many days. `q` matches the applicant name or an exact "
        "verification, user or organization id."
    ),
    responses=_ERRORS,
)
async def list_verifications(
    ctx: Support,
    db: DB,
    status: VerificationStatus | None = None,
    verification_type: VerificationType | None = None,
    subject_kind: Literal["user", "organization"] | None = None,
    category: VerificationCategory | None = None,
    risk: RiskTier | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    sla_breached: bool | None = None,
    expiring_within_days: Annotated[int | None, Query(ge=1, le=90)] = None,
    sort: Literal["submitted_desc", "sla_asc", "expires_asc"] = "submitted_desc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminVerificationPage:
    return await verification_service.list_verifications(
        db,
        status=status,
        verification_type=verification_type,
        subject_kind=subject_kind,
        category=category,
        risk=risk,
        q=(q.strip() or None) if q else None,
        sla_breached=sla_breached,
        expiring_within_days=expiring_within_days,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/verifications/summary",
    response_model=AdminVerificationSummary,
    tags=["admin-verifications"],
    summary="Verification queue totals (analyst and above)",
    responses=_ERRORS,
)
async def verifications_summary(ctx: Analyst, db: DB) -> AdminVerificationSummary:
    return await verification_service.summary(db)


@router.get(
    "/verifications/{verification_id}",
    response_model=AdminVerificationDetail,
    tags=["admin-verifications"],
    summary="One verification request with its checks, subject and recent history",
    responses=_ONE,
)
async def get_verification(
    verification_id: uuid.UUID, ctx: Support, db: DB
) -> AdminVerificationDetail:
    return await verification_service.get_verification(db, verification_id)


@router.get(
    "/verifications/{verification_id}/checks/{check_id}/evidence",
    response_model=FileDownloadRead,
    tags=["admin-verifications"],
    summary="Short-lived download link for a check's evidence file (audited)",
    description=(
        "404 `EVIDENCE_DELETED` when the applicant deleted the file; "
        "409 `FILE_NOT_READY` while it is not clean."
    ),
    responses={**_ONE, 409: {"description": "FILE_NOT_READY"}},
)
async def check_evidence(
    verification_id: uuid.UUID, check_id: uuid.UUID, ctx: Support, db: DB, storage: Store
) -> FileDownloadRead:
    return await verification_service.evidence_download(db, ctx, storage, verification_id, check_id)


@router.patch(
    "/verifications/{verification_id}/checks/{check_id}",
    response_model=AdminVerificationDetail,
    tags=["admin-verifications"],
    summary="Record one check result (support and above)",
    description="Only while the request is pending. Risk is recomputed.",
    responses=_WRITE,
)
async def update_check(
    verification_id: uuid.UUID,
    check_id: uuid.UUID,
    payload: VerificationCheckUpdate,
    ctx: Support,
    db: DB,
) -> AdminVerificationDetail:
    return await verification_service.update_check(db, ctx, verification_id, check_id, payload)


@router.post(
    "/verifications/{verification_id}/approve",
    response_model=AdminVerificationDetail,
    tags=["admin-verifications"],
    summary="Approve a pending request (manager and above)",
    description="Every check must be passed or skipped. The applicant is emailed.",
    responses=_WRITE,
)
async def approve(
    verification_id: uuid.UUID,
    payload: VerificationDecision,
    ctx: Manager,
    db: DB,
    background_tasks: BackgroundTasks,
) -> AdminVerificationDetail:
    return await verification_service.approve(db, ctx, verification_id, payload, background_tasks)


@router.post(
    "/verifications/{verification_id}/reject",
    response_model=AdminVerificationDetail,
    tags=["admin-verifications"],
    summary="Reject a pending request (manager and above)",
    description=(
        "Also used for “request changes”: put what to fix in `applicant_message`; "
        "the applicant can send a new request. The applicant is emailed."
    ),
    responses=_WRITE,
)
async def reject(
    verification_id: uuid.UUID,
    payload: VerificationRejection,
    ctx: Manager,
    db: DB,
    background_tasks: BackgroundTasks,
) -> AdminVerificationDetail:
    return await verification_service.reject(db, ctx, verification_id, payload, background_tasks)


@router.post(
    "/verifications/{verification_id}/revoke",
    response_model=AdminVerificationDetail,
    tags=["admin-verifications"],
    summary="Revoke a current verification (manager and above)",
    responses=_WRITE,
)
async def revoke(
    verification_id: uuid.UUID,
    payload: VerificationRejection,
    ctx: Manager,
    db: DB,
    background_tasks: BackgroundTasks,
) -> AdminVerificationDetail:
    return await verification_service.revoke(db, ctx, verification_id, payload, background_tasks)
