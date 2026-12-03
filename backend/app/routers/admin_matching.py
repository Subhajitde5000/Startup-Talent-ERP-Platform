"""Admin matching router (Step 15n): thin HTTP layer.

Under ``/api/v1/admin/matching`` with the same host enforcement as 15a-15m.

Permission levels (plan 15n, approved): every GET analyst and above
(``matching.read``); every write manager and above (``matching.manage``).
No deletes: pause a rule. Every write needs a reason and is audited
(category ``configuration``). A registry only: no ranking code reads these
rows yet.
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.matching import (
    FairnessStatus,
    MatchingRuleKind,
    MatchingRuleStatus,
    MatchingSurface,
)
from app.models.platform_config import KEY_PATTERN
from app.schemas.matching import (
    FairnessMetricCreate,
    FairnessMetricPage,
    FairnessMetricRead,
    MatchingCalibration,
    MatchingCalibrationResult,
    MatchingRuleCreate,
    MatchingRuleDetail,
    MatchingRulePage,
    MatchingRuleUpdate,
)
from app.services import matching_service as svc

router = APIRouter(prefix="/admin/matching", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
RowId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]
MetricKey = Annotated[str | None, Query(min_length=2, max_length=63, pattern=KEY_PATTERN)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Not found"}}
_CREATE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    409: {"description": "KEY_TAKEN (the key is already used)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "INVALID_STATE (nothing changed)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-matching"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


# ------------------------------------------------------------ rules


@router.get(
    "/rules",
    response_model=MatchingRulePage,
    tags=TAG,
    summary="Matching rules (analyst and above)",
    description="By surface, then key. `q` matches key, name, description or an exact id. "
    "`counts` are per status over all rules.",
    responses=_ERRORS,
)
async def list_rules(
    ctx: Analyst,
    db: DB,
    surface: MatchingSurface | None = None,
    status: MatchingRuleStatus | None = None,
    kind: MatchingRuleKind | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> MatchingRulePage:
    return await svc.list_rules(
        db, surface=surface, status=status, kind=kind, q=_q(q), limit=limit, offset=offset
    )


@router.post(
    "/rules",
    response_model=MatchingRuleDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a matching rule (manager and above)",
    responses=_CREATE,
)
async def create_rule(payload: MatchingRuleCreate, ctx: Manager, db: DB) -> MatchingRuleDetail:
    return await svc.create_rule(db, ctx, payload)


@router.post(
    "/rules/calibrate",
    response_model=MatchingCalibrationResult,
    tags=TAG,
    summary="Set several rule weights at once (manager and above)",
    description="All or nothing. One audit row per rule whose weight changes; 409 if none "
    "changes; 422 if a rule id is unknown.",
    responses=_WRITE,
)
async def calibrate(
    payload: MatchingCalibration, ctx: Manager, db: DB
) -> MatchingCalibrationResult:
    return await svc.calibrate(db, ctx, payload)


@router.get(
    "/rules/{rule_id}",
    response_model=MatchingRuleDetail,
    tags=TAG,
    summary="One matching rule with history (analyst and above)",
    responses=_ONE,
)
async def get_rule(rule_id: RowId, ctx: Analyst, db: DB) -> MatchingRuleDetail:
    return await svc.get_rule(db, rule_id)


@router.patch(
    "/rules/{rule_id}",
    response_model=MatchingRuleDetail,
    tags=TAG,
    summary="Change or pause a matching rule (manager and above)",
    description="The key cannot change.",
    responses=_WRITE,
)
async def update_rule(
    rule_id: RowId, payload: MatchingRuleUpdate, ctx: Manager, db: DB
) -> MatchingRuleDetail:
    return await svc.update_rule(db, ctx, rule_id, payload)


# ------------------------------------------------------------ fairness metrics


@router.get(
    "/fairness-metrics",
    response_model=FairnessMetricPage,
    tags=TAG,
    summary="Fairness measurements (analyst and above)",
    description="`items`: newest first, paged. `latest`: the newest measurement of each "
    "metric under the same filters.",
    responses=_ERRORS,
)
async def list_metrics(
    ctx: Analyst,
    db: DB,
    metric_key: MetricKey = None,
    surface: MatchingSurface | None = None,
    status: FairnessStatus | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> FairnessMetricPage:
    return await svc.list_metrics(
        db, metric_key=metric_key, surface=surface, status=status, limit=limit, offset=offset
    )


@router.post(
    "/fairness-metrics",
    response_model=FairnessMetricRead,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Record a fairness measurement (manager and above)",
    description="Append-only. `measured_at` defaults to now and cannot be in the future.",
    responses=_CREATE,
)
async def record_metric(payload: FairnessMetricCreate, ctx: Manager, db: DB) -> FairnessMetricRead:
    return await svc.record_metric(db, ctx, payload)
