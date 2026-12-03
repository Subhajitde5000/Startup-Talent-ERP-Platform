"""Admin opportunities router (Step 15n): thin HTTP layer.

Under ``/api/v1/admin/opportunities`` with the same host enforcement as
15a-15m.

Permission levels (plan 15n, approved): every GET analyst and above
(``opportunities.read``); create and edit support and above
(``opportunities.edit``) while a listing is a draft or under review; making
it live, pausing, archiving or editing a live listing manager and above
(``opportunities.publish``, checked in the service). No deletes: archive.
Every write needs a reason and is audited (category ``admin_action``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.opportunities import OpportunityCategory, OpportunityStatus, VerificationSource
from app.models.startup import StartupStage
from app.schemas.opportunities import (
    OpportunityCreate,
    OpportunityDetail,
    OpportunityPage,
    OpportunityUpdate,
)
from app.services import opportunities_service as svc

router = APIRouter(prefix="/admin/opportunities", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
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

TAG: list[str | Enum] = ["admin-opportunities"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


@router.get(
    "",
    response_model=OpportunityPage,
    tags=TAG,
    summary="Opportunities (analyst and above)",
    description="Newest first. `q` matches name, provider, reference or an exact id. "
    "`expired` filters on the deadline having passed. `counts` are per status over all "
    "listings, plus `expired` = active listings past their deadline.",
    responses=_ERRORS,
)
async def list_opportunities(
    ctx: Analyst,
    db: DB,
    status: OpportunityStatus | None = None,
    category: OpportunityCategory | None = None,
    verification_source: VerificationSource | None = None,
    stage: StartupStage | None = None,
    expired: bool | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> OpportunityPage:
    return await svc.list_opportunities(
        db,
        status=status,
        category=category,
        verification_source=verification_source,
        stage=stage,
        expired=expired,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "",
    response_model=OpportunityDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create an opportunity (support and above)",
    description="Starts as `draft` or `under_review`; a manager makes it live.",
    responses=_CREATE,
)
async def create_opportunity(payload: OpportunityCreate, ctx: Support, db: DB) -> OpportunityDetail:
    return await svc.create_opportunity(db, ctx, payload)


@router.get(
    "/{opportunity_id}",
    response_model=OpportunityDetail,
    tags=TAG,
    summary="One opportunity with history (analyst and above)",
    responses=_ONE,
)
async def get_opportunity(opportunity_id: RowId, ctx: Analyst, db: DB) -> OpportunityDetail:
    return await svc.get_opportunity(db, opportunity_id)


@router.patch(
    "/{opportunity_id}",
    response_model=OpportunityDetail,
    tags=TAG,
    summary="Change, publish, pause or archive an opportunity (support and above)",
    description="Support may edit drafts and listings under review. Moving to `active`, "
    "`paused` or `archived`, or changing an active or paused listing, needs a manager "
    "(403). Archiving is final.",
    responses=_WRITE,
)
async def update_opportunity(
    opportunity_id: RowId, payload: OpportunityUpdate, ctx: Support, db: DB
) -> OpportunityDetail:
    return await svc.update_opportunity(db, ctx, opportunity_id, payload)
