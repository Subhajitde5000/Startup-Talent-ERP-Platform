"""Admin compliance operations router (Step 15k): thin HTTP layer.

Under ``/api/v1/admin/compliance`` (next to the 15j registers) with the
same host enforcement as 15a-15j.

Permission levels (plan 15k, approved): every GET analyst and above
(``compliance.read``); logging an incident support and above
(``compliance.incidents.report``); every other POST / PATCH manager and
above (``compliance.manage``). No deletes. Every write needs a reason and
is audited (incidents ``security``, legal holds ``admin_action``,
trainings and calendar ``configuration``).
"""

import uuid
from datetime import date
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.compliance_ops import (
    CalendarItemType,
    CalendarStatus,
    HoldRequester,
    HoldStatus,
    HoldTargetType,
    IncidentStatus,
    IncidentType,
    TrainingStatus,
)
from app.models.moderation import SeverityLevel
from app.schemas.admin import AdminReasonRequest
from app.schemas.compliance_ops import (
    CalendarItemCreate,
    CalendarItemRead,
    CalendarItemUpdate,
    CalendarPage,
    ClockState,
    ComplianceOverview,
    IncidentCreate,
    IncidentDetail,
    IncidentPage,
    IncidentUpdate,
    LegalHoldCreate,
    LegalHoldDetail,
    LegalHoldPage,
    TrainingCreate,
    TrainingPage,
    TrainingRead,
    TrainingUpdate,
)
from app.services import compliance_ops_service as svc

router = APIRouter(prefix="/admin/compliance", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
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


# ------------------------------------------------------------ overview


@router.get(
    "/overview",
    response_model=ComplianceOverview,
    tags=TAG,
    summary="Compliance summary counts (analyst and above)",
    description=(
        "Open incidents and regulator clocks, active legal holds, calendar items overdue or "
        f"due within {svc.CALENDAR_WINDOW_DAYS} days, trainings below "
        f"{svc.TRAINING_TARGET_PCT}% or past renewal, and the 15j register warnings."
    ),
    responses=_ERRORS,
)
async def get_overview(ctx: Analyst, db: DB) -> ComplianceOverview:
    return await svc.overview(db)


# ------------------------------------------------------------ incidents


@router.get(
    "/incidents",
    response_model=IncidentPage,
    tags=TAG,
    summary="Compliance incidents (analyst and above)",
    description=(
        "Newest first by aware_at. `q` matches reference, summary or an exact id. "
        f"`clock_state` due_soon = under {svc.DUE_SOON_HOURS} hours to the regulator deadline."
    ),
    responses=_ERRORS,
)
async def list_incidents(
    ctx: Analyst,
    db: DB,
    status: IncidentStatus | None = None,
    severity: SeverityLevel | None = None,
    incident_type: IncidentType | None = None,
    clock_state: ClockState | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> IncidentPage:
    return await svc.list_incidents(
        db,
        status=status,
        severity=severity,
        incident_type=incident_type,
        clock_state=clock_state,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/incidents",
    response_model=IncidentDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Log an incident (support and above)",
    responses=_CREATE,
)
async def create_incident(payload: IncidentCreate, ctx: Support, db: DB) -> IncidentDetail:
    return await svc.create_incident(db, ctx, payload)


@router.get(
    "/incidents/{incident_id}",
    response_model=IncidentDetail,
    tags=TAG,
    summary="One incident with history (analyst and above)",
    responses=_ONE,
)
async def get_incident(incident_id: RowId, ctx: Analyst, db: DB) -> IncidentDetail:
    return await svc.get_incident(db, incident_id)


@router.patch(
    "/incidents/{incident_id}",
    response_model=IncidentDetail,
    tags=TAG,
    summary="Update, notify or close an incident (manager and above)",
    responses={
        **_WRITE,
        409: {
            "description": (
                "INVALID_STATE (closed, not an allowed move, nothing changed) or "
                "NOTIFICATION_MISSING (closing before the regulator notification is recorded)"
            )
        },
    },
)
async def update_incident(
    incident_id: RowId, payload: IncidentUpdate, ctx: Manager, db: DB
) -> IncidentDetail:
    return await svc.update_incident(db, ctx, incident_id, payload)


# ------------------------------------------------------------ legal holds


@router.get(
    "/legal-holds",
    response_model=LegalHoldPage,
    tags=TAG,
    summary="Legal holds (analyst and above)",
    description="Newest first. `q` matches reference, scope, hold reason or an exact id.",
    responses=_ERRORS,
)
async def list_holds(
    ctx: Analyst,
    db: DB,
    status: HoldStatus | None = None,
    target_type: HoldTargetType | None = None,
    target_id: uuid.UUID | None = None,
    requested_by: HoldRequester | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> LegalHoldPage:
    return await svc.list_holds(
        db,
        status=status,
        target_type=target_type,
        target_id=target_id,
        requested_by=requested_by,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/legal-holds",
    response_model=LegalHoldDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Place a legal hold (manager and above)",
    responses=_CREATE,
)
async def place_hold(payload: LegalHoldCreate, ctx: Manager, db: DB) -> LegalHoldDetail:
    return await svc.place_hold(db, ctx, payload)


@router.get(
    "/legal-holds/{hold_id}",
    response_model=LegalHoldDetail,
    tags=TAG,
    summary="One legal hold with history (analyst and above)",
    responses=_ONE,
)
async def get_hold(hold_id: RowId, ctx: Analyst, db: DB) -> LegalHoldDetail:
    return await svc.get_hold(db, hold_id)


@router.post(
    "/legal-holds/{hold_id}/release",
    response_model=LegalHoldDetail,
    tags=TAG,
    summary="Release a legal hold (manager and above)",
    responses=_WRITE,
)
async def release_hold(
    hold_id: RowId, payload: AdminReasonRequest, ctx: Manager, db: DB
) -> LegalHoldDetail:
    return await svc.release_hold(db, ctx, hold_id, payload)


# ------------------------------------------------------------ trainings


@router.get(
    "/trainings",
    response_model=TrainingPage,
    tags=TAG,
    summary="Policies and trainings (analyst and above)",
    description=f"`below_target` = active with completion under {svc.TRAINING_TARGET_PCT}%.",
    responses=_ERRORS,
)
async def list_trainings(
    ctx: Analyst,
    db: DB,
    status: TrainingStatus | None = None,
    renewal_overdue: bool = False,
    below_target: bool = False,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> TrainingPage:
    return await svc.list_trainings(
        db,
        status=status,
        renewal_overdue=renewal_overdue,
        below_target=below_target,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/trainings",
    response_model=TrainingRead,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a policy or training (manager and above)",
    responses=_CREATE,
)
async def create_training(payload: TrainingCreate, ctx: Manager, db: DB) -> TrainingRead:
    return await svc.create_training(db, ctx, payload)


@router.patch(
    "/trainings/{training_id}",
    response_model=TrainingRead,
    tags=TAG,
    summary="Edit or retire a policy or training (manager and above)",
    responses=_WRITE,
)
async def update_training(
    training_id: RowId, payload: TrainingUpdate, ctx: Manager, db: DB
) -> TrainingRead:
    return await svc.update_training(db, ctx, training_id, payload)


# ------------------------------------------------------------ calendar


@router.get(
    "/calendar",
    response_model=CalendarPage,
    tags=TAG,
    summary="Compliance calendar (analyst and above)",
    description="Soonest first. `due_from` / `due_to` are inclusive dates.",
    responses={**_ERRORS, 422: {"description": "due_to before due_from"}},
)
async def list_calendar(
    ctx: Analyst,
    db: DB,
    status: CalendarStatus | None = None,
    item_type: CalendarItemType | None = None,
    owner_id: uuid.UUID | None = None,
    overdue: bool = False,
    due_from: date | None = None,
    due_to: date | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> CalendarPage:
    return await svc.list_calendar(
        db,
        status=status,
        item_type=item_type,
        owner_id=owner_id,
        overdue=overdue,
        due_from=due_from,
        due_to=due_to,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/calendar",
    response_model=CalendarItemRead,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a calendar item (manager and above)",
    responses=_CREATE,
)
async def create_calendar_item(
    payload: CalendarItemCreate, ctx: Manager, db: DB
) -> CalendarItemRead:
    return await svc.create_calendar_item(db, ctx, payload)


@router.patch(
    "/calendar/{item_id}",
    response_model=CalendarItemRead,
    tags=TAG,
    summary="Edit, complete, waive or reopen a calendar item (manager and above)",
    responses=_WRITE,
)
async def update_calendar_item(
    item_id: RowId, payload: CalendarItemUpdate, ctx: Manager, db: DB
) -> CalendarItemRead:
    return await svc.update_calendar_item(db, ctx, item_id, payload)
