"""Admin system status router (Step 15m): thin HTTP layer.

Under ``/api/v1/admin/system`` with the same host enforcement as 15a-15l.

Permission levels (plan 15m, approved): every GET analyst and above
(``system.read``); incidents, alerts and service health support and above
(``system.operate``); adding a service or changing its name, tier or owner
manager and above (``system.manage``). No deletes. Every write needs a
reason and is audited (category ``system``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.platform_config import PlatformTeam
from app.models.system_status import (
    AlertState,
    ServiceStatus,
    SystemIncidentState,
    SystemSeverity,
)
from app.schemas.system_status import (
    ServiceCreate,
    ServiceDetail,
    ServiceHealthUpdate,
    ServicePage,
    ServiceUpdate,
    SystemAlertCreate,
    SystemAlertDetail,
    SystemAlertPage,
    SystemAlertUpdate,
    SystemIncidentCreate,
    SystemIncidentDetail,
    SystemIncidentPage,
    SystemIncidentUpdate,
    SystemSummary,
)
from app.services import system_status_service as svc

router = APIRouter(prefix="/admin/system", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
RowId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]
TierQuery = Annotated[int | None, Query(ge=1, le=3)]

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

TAG: list[str | Enum] = ["admin-system"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


@router.get(
    "/summary",
    response_model=SystemSummary,
    tags=TAG,
    summary="System summary counts (analyst and above)",
    description="Overall status (worst tier-1 service), services by status, open incidents by "
    "severity (critical = SEV1, high = SEV2, medium = SEV3), firing and acknowledged alerts.",
    responses=_ERRORS,
)
async def get_summary(ctx: Analyst, db: DB) -> SystemSummary:
    return await svc.summary(db)


# ------------------------------------------------------------ services


@router.get(
    "/services",
    response_model=ServicePage,
    tags=TAG,
    summary="Services and SLOs (analyst and above)",
    description="By tier, then name. `q` matches key, name or an exact id.",
    responses=_ERRORS,
)
async def list_services(
    ctx: Analyst,
    db: DB,
    status: ServiceStatus | None = None,
    tier: TierQuery = None,
    owner: PlatformTeam | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> ServicePage:
    return await svc.list_services(
        db, status=status, tier=tier, owner=owner, q=_q(q), limit=limit, offset=offset
    )


@router.post(
    "/services",
    response_model=ServiceDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a service (manager and above)",
    responses={**_CREATE, 409: {"description": "KEY_TAKEN (the key is already used)"}},
)
async def create_service(payload: ServiceCreate, ctx: Manager, db: DB) -> ServiceDetail:
    return await svc.create_service(db, ctx, payload)


@router.get(
    "/services/{service_id}",
    response_model=ServiceDetail,
    tags=TAG,
    summary="One service with history (analyst and above)",
    responses=_ONE,
)
async def get_service(service_id: RowId, ctx: Analyst, db: DB) -> ServiceDetail:
    return await svc.get_service(db, service_id)


@router.patch(
    "/services/{service_id}",
    response_model=ServiceDetail,
    tags=TAG,
    summary="Change a service's name, tier or owner (manager and above)",
    description="The key cannot change. Status and figures: PATCH .../health.",
    responses=_WRITE,
)
async def update_service(
    service_id: RowId, payload: ServiceUpdate, ctx: Manager, db: DB
) -> ServiceDetail:
    return await svc.update_service(db, ctx, service_id, payload)


@router.patch(
    "/services/{service_id}/health",
    response_model=ServiceDetail,
    tags=TAG,
    summary="Record a service's status and figures (support and above)",
    description="Null clears a figure. `checked_at` becomes now.",
    responses=_WRITE,
)
async def record_health(
    service_id: RowId, payload: ServiceHealthUpdate, ctx: Support, db: DB
) -> ServiceDetail:
    return await svc.record_health(db, ctx, service_id, payload)


# ------------------------------------------------------------ incidents


@router.get(
    "/incidents",
    response_model=SystemIncidentPage,
    tags=TAG,
    summary="System incidents (analyst and above)",
    description="Newest started first. `q` matches reference, title, affected or an exact id.",
    responses=_ERRORS,
)
async def list_incidents(
    ctx: Analyst,
    db: DB,
    state: SystemIncidentState | None = None,
    severity: SystemSeverity | None = None,
    open: bool = False,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> SystemIncidentPage:
    return await svc.list_incidents(
        db,
        state=state,
        severity=severity,
        open_only=open,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/incidents",
    response_model=SystemIncidentDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Open a system incident (support and above)",
    responses=_CREATE,
)
async def open_incident(
    payload: SystemIncidentCreate, ctx: Support, db: DB
) -> SystemIncidentDetail:
    return await svc.open_incident(db, ctx, payload)


@router.get(
    "/incidents/{incident_id}",
    response_model=SystemIncidentDetail,
    tags=TAG,
    summary="One system incident with history (analyst and above)",
    responses=_ONE,
)
async def get_incident(incident_id: RowId, ctx: Analyst, db: DB) -> SystemIncidentDetail:
    return await svc.get_incident(db, incident_id)


@router.patch(
    "/incidents/{incident_id}",
    response_model=SystemIncidentDetail,
    tags=TAG,
    summary="Update or resolve a system incident (support and above)",
    description="Any move between the unresolved states; `resolved` is final.",
    responses=_WRITE,
)
async def update_incident(
    incident_id: RowId, payload: SystemIncidentUpdate, ctx: Support, db: DB
) -> SystemIncidentDetail:
    return await svc.update_incident(db, ctx, incident_id, payload)


# ------------------------------------------------------------ alerts


@router.get(
    "/alerts",
    response_model=SystemAlertPage,
    tags=TAG,
    summary="Alerts (analyst and above)",
    description="Newest started first. `q` matches the rule or an exact id.",
    responses=_ERRORS,
)
async def list_alerts(
    ctx: Analyst,
    db: DB,
    state: AlertState | None = None,
    severity: SystemSeverity | None = None,
    service_id: uuid.UUID | None = None,
    incident_id: uuid.UUID | None = None,
    open: bool = False,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> SystemAlertPage:
    return await svc.list_alerts(
        db,
        state=state,
        severity=severity,
        service_id=service_id,
        incident_id=incident_id,
        open_only=open,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/alerts",
    response_model=SystemAlertDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Raise an alert (support and above)",
    responses=_CREATE,
)
async def raise_alert(payload: SystemAlertCreate, ctx: Support, db: DB) -> SystemAlertDetail:
    return await svc.raise_alert(db, ctx, payload)


@router.get(
    "/alerts/{alert_id}",
    response_model=SystemAlertDetail,
    tags=TAG,
    summary="One alert with history (analyst and above)",
    responses=_ONE,
)
async def get_alert(alert_id: RowId, ctx: Analyst, db: DB) -> SystemAlertDetail:
    return await svc.get_alert(db, alert_id)


@router.patch(
    "/alerts/{alert_id}",
    response_model=SystemAlertDetail,
    tags=TAG,
    summary="Acknowledge, resolve, link or edit an alert (support and above)",
    description="firing -> acknowledged -> resolved (or firing -> resolved); resolved is final. "
    "`incident_id` null unlinks.",
    responses=_WRITE,
)
async def update_alert(
    alert_id: RowId, payload: SystemAlertUpdate, ctx: Support, db: DB
) -> SystemAlertDetail:
    return await svc.update_alert(db, ctx, alert_id, payload)
