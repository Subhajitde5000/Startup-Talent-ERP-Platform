"""Admin fraud detections and security alerts router (Step 15g, part 2).

Under ``/api/v1/admin`` with the same host enforcement as 15a-15f.

Permission levels (plan 15g, approved):
- fraud detections: list, read and review (confirm / false positive):
  support and above;
- security alerts: list: support and above; acknowledge, resolve or mark
  a false positive: manager and above (checked in the service).

Detections and alerts are produced by the system; nothing here creates
one. Every write needs a reason and is audited.
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.fraud import AlertStatus, AlertType, DetectionStatus, ThreatType
from app.models.moderation import SeverityLevel
from app.schemas.fraud import (
    AdminAlertItem,
    AdminAlertPage,
    AdminDetectionDetail,
    AdminDetectionPage,
    AlertUpdate,
    DetectionReview,
)
from app.services import fraud_service
from app.services.fraud_service import DetectionSort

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
_WRITE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    404: {"description": "Not found"},
    409: {"description": "SELF_ACTION or INVALID_STATE"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

FRAUD: list[str | Enum] = ["admin-fraud"]
ALERTS: list[str | Enum] = ["admin-security-alerts"]


@router.get(
    "/fraud-detections",
    response_model=AdminDetectionPage,
    tags=FRAUD,
    summary="Fraud detections (support and above)",
    description=(
        "Filters combine with AND. `open_only` keeps open and in-review detections. `q` "
        "matches the target label or an exact detection or target id. `counts` are "
        "registry-wide."
    ),
    responses=_ERRORS,
)
async def list_detections(
    ctx: Support,
    db: DB,
    status: DetectionStatus | None = None,
    open_only: bool = False,
    threat_type: ThreatType | None = None,
    min_score: Annotated[int | None, Query(ge=0, le=100)] = None,
    target_id: uuid.UUID | None = None,
    q: Search = None,
    sort: DetectionSort = "risk_desc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminDetectionPage:
    return await fraud_service.list_detections(
        db,
        status=status,
        open_only=open_only,
        threat_type=threat_type,
        min_score=min_score,
        target_id=target_id,
        q=(q.strip() or None) if q else None,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/fraud-detections/{detection_id}",
    response_model=AdminDetectionDetail,
    tags=FRAUD,
    summary="One fraud detection (support and above)",
    responses={**_ERRORS, 404: {"description": "Detection not found"}},
)
async def get_detection(detection_id: uuid.UUID, ctx: Support, db: DB) -> AdminDetectionDetail:
    return await fraud_service.get_detection(db, detection_id)


@router.post(
    "/fraud-detections/{detection_id}/review",
    response_model=AdminDetectionDetail,
    tags=FRAUD,
    summary="Confirm or dismiss a fraud detection (support and above)",
    description=(
        "`confirmed` on a user, organization, job or review opens or joins a moderation "
        "case of type `fraud` (`case_id`); enforcement is decided on that case."
    ),
    responses=_WRITE,
)
async def review_detection(
    detection_id: uuid.UUID, payload: DetectionReview, ctx: Support, db: DB
) -> AdminDetectionDetail:
    return await fraud_service.review_detection(db, ctx, detection_id, payload)


@router.get(
    "/security-alerts",
    response_model=AdminAlertPage,
    tags=ALERTS,
    summary="Security alerts (support and above)",
    description="`active_only` keeps open and acknowledged alerts. Newest activity first.",
    responses=_ERRORS,
)
async def list_alerts(
    ctx: Support,
    db: DB,
    status: AlertStatus | None = None,
    active_only: bool = False,
    severity: SeverityLevel | None = None,
    alert_type: AlertType | None = None,
    user_id: uuid.UUID | None = None,
    limit: Limit = 20,
    offset: Offset = 0,
) -> AdminAlertPage:
    return await fraud_service.list_alerts(
        db,
        status=status,
        active_only=active_only,
        severity=severity,
        alert_type=alert_type,
        user_id=user_id,
        limit=limit,
        offset=offset,
    )


@router.patch(
    "/security-alerts/{alert_id}",
    response_model=AdminAlertItem,
    tags=ALERTS,
    summary="Acknowledge, resolve or dismiss a security alert (manager and above)",
    responses=_WRITE,
)
async def update_alert(
    alert_id: uuid.UUID, payload: AlertUpdate, ctx: Support, db: DB
) -> AdminAlertItem:
    return await fraud_service.update_alert(db, ctx, alert_id, payload)
