"""Admin audit log router (Step 15b): thin HTTP layer, logic in services.

Under ``/api/v1/admin`` like the 15a router (same host enforcement). There
is no endpoint that writes an audit event directly: rows come only from
``audit_service.record()`` inside the action they describe.

Permission levels (plan section 4):
- own entries (``/me/audit-events``): any admin level;
- search, detail, summary, integrity history, incremental check, request
  and list exports: manager and above;
- full integrity check, approve/deny an export: super_admin (never your own
  export);
- download: only the admin who requested the export.
"""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import (
    AdminContext,
    CurrentAdmin,
    enforce_admin_host,
    require_admin_level,
)
from app.core.config import get_settings
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.audit import (
    AuditAction,
    AuditCategory,
    AuditOutcome,
    AuditTargetType,
    ExportStatus,
)
from app.schemas.admin import AdminReasonRequest
from app.schemas.audit import (
    AuditEventDetail,
    AuditEventPage,
    AuditExportApprove,
    AuditExportCreate,
    AuditExportDownload,
    AuditExportPage,
    AuditExportRead,
    AuditIntegrityCheckCreate,
    AuditIntegrityCheckPage,
    AuditIntegrityCheckRead,
    AuditSummary,
)
from app.services import audit_export_service, audit_service

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
SuperAdmin = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.super_admin))]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
From = Annotated[datetime | None, Query(alias="from", description="Inclusive start (ISO 8601)")]
To = Annotated[datetime | None, Query(alias="to", description="Exclusive end (ISO 8601)")]
Search = Annotated[
    str | None,
    Query(max_length=100, description="Matches action, reason or request id"),
]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}


# ----------------------------------------------------------------- events


@router.get(
    "/audit/events",
    response_model=AuditEventPage,
    tags=["admin-audit"],
    summary="Search the audit log (manager and above)",
    description="Newest first. The window defaults to the last 30 days and can be at most "
    "AUDIT_SEARCH_MAX_DAYS (366) wide. IP, device and before/after snapshots are only on "
    "the detail endpoint.",
    responses=_ERRORS,
)
async def list_events(
    ctx: Manager,
    db: DB,
    start: From = None,
    end: To = None,
    category: AuditCategory | None = None,
    outcome: AuditOutcome | None = None,
    action: AuditAction | None = None,
    actor_id: uuid.UUID | None = None,
    target_type: AuditTargetType | None = None,
    target_id: uuid.UUID | None = None,
    org_id: uuid.UUID | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> AuditEventPage:
    f = audit_service.make_filter(
        start=start,
        end=end,
        max_days=get_settings().AUDIT_SEARCH_MAX_DAYS,
        category=category,
        outcome=outcome,
        action=action,
        actor_id=actor_id,
        target_type=target_type,
        target_id=target_id,
        org_id=org_id,
        q=q,
    )
    return await audit_service.list_events(db, ctx, f, limit=limit, offset=offset)


@router.get(
    "/audit/events/{event_id}",
    response_model=AuditEventDetail,
    tags=["admin-audit"],
    summary="One audit event with before/after, IP, device and hashes (manager and above)",
    responses={**_ERRORS, 404: {"description": "No such event"}},
)
async def get_event(
    event_id: Annotated[int, Path(ge=1, le=2**63 - 1)], ctx: Manager, db: DB
) -> AuditEventDetail:
    return await audit_service.get_event(db, ctx, event_id)


@router.get(
    "/me/audit-events",
    response_model=AuditEventPage,
    tags=["admin-me"],
    summary="Your own actions in the audit log (any admin level)",
    description="Always limited to the signed-in admin; there is no actor filter.",
    responses=_ERRORS,
)
async def list_my_events(
    ctx: CurrentAdmin,
    db: DB,
    start: From = None,
    end: To = None,
    category: AuditCategory | None = None,
    outcome: AuditOutcome | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> AuditEventPage:
    f = audit_service.make_filter(
        start=start,
        end=end,
        max_days=get_settings().AUDIT_SEARCH_MAX_DAYS,
        category=category,
        outcome=outcome,
        actor_id=ctx.user.id,
    )
    return await audit_service.list_events(db, ctx, f, limit=limit, offset=offset)


@router.get(
    "/audit/summary",
    response_model=AuditSummary,
    tags=["admin-audit"],
    summary="Audit KPIs for the last 24 hours and the latest integrity result",
    responses=_ERRORS,
)
async def get_summary(ctx: Manager, db: DB) -> AuditSummary:
    return await audit_service.summary(db, ctx)


# ----------------------------------------------------------------- integrity


@router.post(
    "/audit/integrity-checks",
    response_model=AuditIntegrityCheckRead,
    status_code=201,
    tags=["admin-audit"],
    summary="Verify the audit hash chain",
    description="``incremental`` (manager and above) continues from the last ok check; "
    "``full`` (super admin) re-verifies every row from the start. Status ``gaps`` = ids "
    "missing, ``failed`` = a row or link does not match its hash.",
    responses=_ERRORS,
)
async def run_integrity_check(
    payload: AuditIntegrityCheckCreate, ctx: Manager, db: DB
) -> AuditIntegrityCheckRead:
    return await audit_service.start_integrity_check(db, ctx, payload.mode)


@router.get(
    "/audit/integrity-checks",
    response_model=AuditIntegrityCheckPage,
    tags=["admin-audit"],
    summary="Integrity check history (manager and above)",
    responses=_ERRORS,
)
async def list_integrity_checks(
    ctx: Manager, db: DB, limit: Limit = 20, offset: Offset = 0
) -> AuditIntegrityCheckPage:
    return await audit_service.list_integrity_checks(db, ctx, limit=limit, offset=offset)


# ----------------------------------------------------------------- exports


@router.post(
    "/audit/exports",
    response_model=AuditExportRead,
    status_code=201,
    tags=["admin-audit"],
    summary="Request a CSV export of the audit log (manager and above)",
    description="Needs approval by a different super admin. ``scope.from``/``scope.to`` "
    "are required, at most AUDIT_EXPORT_MAX_DAYS (92) apart, and the scope may match at "
    "most AUDIT_EXPORT_MAX_ROWS (50,000) rows.",
    responses=_ERRORS,
)
async def request_export(payload: AuditExportCreate, ctx: Manager, db: DB) -> AuditExportRead:
    return await audit_export_service.request_export(db, ctx, payload)


@router.get(
    "/audit/exports",
    response_model=AuditExportPage,
    tags=["admin-audit"],
    summary="List audit export requests (manager and above)",
    responses=_ERRORS,
)
async def list_exports(
    ctx: Manager,
    db: DB,
    status: ExportStatus | None = None,
    mine: bool = False,
    limit: Limit = 20,
    offset: Offset = 0,
) -> AuditExportPage:
    return await audit_export_service.list_exports(
        db, ctx, status=status, mine=mine, limit=limit, offset=offset
    )


@router.post(
    "/audit/exports/{export_id}/approve",
    response_model=AuditExportRead,
    tags=["admin-audit"],
    summary="Approve an export request and generate the CSV (super admin)",
    responses={
        **_ERRORS,
        404: {"description": "No such export request"},
        409: {"description": "SELF_ACTION or EXPORT_NOT_PENDING"},
    },
)
async def approve_export(
    export_id: uuid.UUID, payload: AuditExportApprove, ctx: SuperAdmin, db: DB
) -> AuditExportRead:
    return await audit_export_service.approve(db, ctx, export_id, payload)


@router.post(
    "/audit/exports/{export_id}/deny",
    response_model=AuditExportRead,
    tags=["admin-audit"],
    summary="Deny an export request (super admin, reason required)",
    responses={
        **_ERRORS,
        404: {"description": "No such export request"},
        409: {"description": "SELF_ACTION or EXPORT_NOT_PENDING"},
    },
)
async def deny_export(
    export_id: uuid.UUID, payload: AdminReasonRequest, ctx: SuperAdmin, db: DB
) -> AuditExportRead:
    return await audit_export_service.deny(db, ctx, export_id, payload)


@router.get(
    "/audit/exports/{export_id}/download",
    response_model=AuditExportDownload,
    tags=["admin-audit"],
    summary="Short-lived download link for your own ready export",
    description="Only the requester may download. 404 for anyone else's export, 409 "
    "EXPORT_NOT_READY before it is ready, 410 EXPORT_EXPIRED after expiry. Audited.",
    responses={
        **_ERRORS,
        404: {"description": "No such export request (or not yours)"},
        409: {"description": "EXPORT_NOT_READY"},
        410: {"description": "EXPORT_EXPIRED"},
    },
)
async def download_export(export_id: uuid.UUID, ctx: Manager, db: DB) -> AuditExportDownload:
    return await audit_export_service.download(db, ctx, export_id)
