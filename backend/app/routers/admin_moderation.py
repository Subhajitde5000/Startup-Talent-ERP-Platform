"""Admin moderation router (Step 15e): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15d.

Permission levels (plan 15e, approved):
- queue totals: analyst and above;
- cases and reports (read), open a case, update, self-assign, escalate,
  dismiss a report, resolve as dismissed or warned: support and above;
- resolve as removed or suspended, assign to someone else, change or
  resolve an escalated case: manager and above (checked in the service,
  403 below that).

Every write needs a reason (optional for assignment) and is audited
(``audit_service.record_admin``).
"""

import uuid
from enum import Enum
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.moderation import (
    CaseSource,
    CaseStatus,
    CaseType,
    ModerationTarget,
    ReportCategory,
    SeverityLevel,
)
from app.models.profile import CasePriority
from app.schemas.admin import AdminReasonRequest
from app.schemas.moderation import (
    AdminCaseDetail,
    AdminCasePage,
    AdminModerationSummary,
    AdminReportDetail,
    AdminReportPage,
    CaseAssign,
    CaseCreate,
    CaseResolve,
    CaseUpdate,
    SlaState,
)
from app.services import moderation_service
from app.services.moderation_service import CaseSort, ReportSort

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_CASE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Case not found"}}
_CASE_WRITE: dict[int | str, dict[str, str]] = {
    **_CASE,
    409: {"description": "SELF_ACTION, INVALID_STATE or UNSUPPORTED_ACTION (or ADMIN_ACCOUNT)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}
_REPORT: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Report not found"}}

TAG: list[str | Enum] = ["admin-moderation"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


@router.get(
    "/moderation/summary",
    response_model=AdminModerationSummary,
    tags=TAG,
    summary="Moderation queue totals (analyst and above)",
    description="Counts only: no subjects, reporters or descriptions.",
    responses=_ERRORS,
)
async def moderation_summary(ctx: Analyst, db: DB) -> AdminModerationSummary:
    return await moderation_service.summary(db)


@router.get(
    "/moderation/cases",
    response_model=AdminCasePage,
    tags=TAG,
    summary="Moderation queue (support and above)",
    description=(
        "Filters combine with AND. `active_only` keeps open, triaged, in review, awaiting "
        "info and escalated cases. `assigned=me|unassigned`; `sla=ok|at_risk|breached` "
        "(active cases only). `q` matches the subject label or an exact case or subject id."
    ),
    responses=_ERRORS,
)
async def list_cases(
    ctx: Support,
    db: DB,
    status: CaseStatus | None = None,
    active_only: bool = False,
    severity: SeverityLevel | None = None,
    priority: CasePriority | None = None,
    case_type: CaseType | None = None,
    source: CaseSource | None = None,
    subject_type: ModerationTarget | None = None,
    assigned: Literal["me", "unassigned"] | None = None,
    assignee_id: uuid.UUID | None = None,
    sla: SlaState | None = None,
    q: Search = None,
    sort: CaseSort = "created_desc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminCasePage:
    return await moderation_service.list_cases(
        db,
        ctx,
        status=status,
        active_only=active_only,
        severity=severity,
        priority=priority,
        case_type=case_type,
        source=source,
        subject_type=subject_type,
        assigned=assigned,
        assignee_id=assignee_id,
        sla=sla,
        q=_q(q),
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/moderation/cases",
    response_model=AdminCaseDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Open a staff case about a user, organization, job or review (support and above)",
    description="409 `CASE_EXISTS` while an active staff case about the same subject exists.",
    responses={
        **_ERRORS,
        404: {"description": "Subject not found"},
        409: {"description": "CASE_EXISTS or SELF_ACTION"},
        422: {"description": "TARGET_NOT_SUPPORTED or validation error"},
    },
)
async def open_case(payload: CaseCreate, ctx: Support, db: DB) -> AdminCaseDetail:
    return await moderation_service.open_case(db, ctx, payload)


@router.get(
    "/moderation/cases/{case_id}",
    response_model=AdminCaseDetail,
    tags=TAG,
    summary="One case with its subject, reports and history",
    responses=_CASE,
)
async def get_case(case_id: uuid.UUID, ctx: Support, db: DB) -> AdminCaseDetail:
    return await moderation_service.get_case(db, case_id)


@router.patch(
    "/moderation/cases/{case_id}",
    response_model=AdminCaseDetail,
    tags=TAG,
    summary="Change priority, severity or triage status (support and above)",
    description="Active cases only; escalated cases need a manager.",
    responses=_CASE_WRITE,
)
async def update_case(
    case_id: uuid.UUID, payload: CaseUpdate, ctx: Support, db: DB
) -> AdminCaseDetail:
    return await moderation_service.update_case(db, ctx, case_id, payload)


@router.post(
    "/moderation/cases/{case_id}/assign",
    response_model=AdminCaseDetail,
    tags=TAG,
    summary="Assign or unassign a case",
    description=(
        "Support staff may take an unassigned case or drop their own; assigning someone "
        "else or taking over a colleague's case needs a manager. The assignee must be "
        "active support staff or above."
    ),
    responses=_CASE_WRITE,
)
async def assign_case(
    case_id: uuid.UUID, payload: CaseAssign, ctx: Support, db: DB
) -> AdminCaseDetail:
    return await moderation_service.assign_case(db, ctx, case_id, payload)


@router.post(
    "/moderation/cases/{case_id}/escalate",
    response_model=AdminCaseDetail,
    tags=TAG,
    summary="Escalate a case to managers (support and above)",
    description="Raises the priority one step and pulls the SLA in if that is sooner.",
    responses=_CASE_WRITE,
)
async def escalate_case(
    case_id: uuid.UUID, payload: AdminReasonRequest, ctx: Support, db: DB
) -> AdminCaseDetail:
    return await moderation_service.escalate_case(db, ctx, case_id, payload)


@router.post(
    "/moderation/cases/{case_id}/resolve",
    response_model=AdminCaseDetail,
    tags=TAG,
    summary="Resolve a case",
    description=(
        "`dismissed` and `warned` (support; recorded only, no notice is sent). "
        "`suspended` (users, organizations) and `removed` (jobs are closed, reviews hidden) "
        "need a manager. The case's open reports are resolved with it."
    ),
    responses=_CASE_WRITE,
)
async def resolve_case(
    case_id: uuid.UUID, payload: CaseResolve, ctx: Support, db: DB
) -> AdminCaseDetail:
    return await moderation_service.resolve_case(db, ctx, case_id, payload)


@router.get(
    "/reports",
    response_model=AdminReportPage,
    tags=TAG,
    summary="User reports (support and above)",
    description=(
        "Filters combine with AND. `q` matches the subject label, the reporter's email, the "
        "description, or an exact report or target id."
    ),
    responses=_ERRORS,
)
async def list_reports(
    ctx: Support,
    db: DB,
    status: CaseStatus | None = None,
    category: ReportCategory | None = None,
    severity: SeverityLevel | None = None,
    target_type: ModerationTarget | None = None,
    case_id: uuid.UUID | None = None,
    q: Search = None,
    sort: ReportSort = "created_desc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminReportPage:
    return await moderation_service.list_reports(
        db,
        status=status,
        category=category,
        severity=severity,
        target_type=target_type,
        case_id=case_id,
        q=_q(q),
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/reports/{report_id}",
    response_model=AdminReportDetail,
    tags=TAG,
    summary="One user report with its case",
    responses=_REPORT,
)
async def get_report(report_id: uuid.UUID, ctx: Support, db: DB) -> AdminReportDetail:
    return await moderation_service.get_report(db, report_id)


@router.post(
    "/reports/{report_id}/dismiss",
    response_model=AdminReportDetail,
    tags=TAG,
    summary="Dismiss one report (support and above)",
    description="Closes this report only and lowers the case's report count; the case stays.",
    responses={
        **_REPORT,
        409: {"description": "SELF_ACTION or INVALID_STATE"},
        422: {"description": "Validation error"},
    },
)
async def dismiss_report(
    report_id: uuid.UUID, payload: AdminReasonRequest, ctx: Support, db: DB
) -> AdminReportDetail:
    return await moderation_service.dismiss_report(db, ctx, report_id, payload)
