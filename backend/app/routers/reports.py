"""User reports, reporter side (Step 15e): thin HTTP layer.

Any signed-in user may report a user, organization, job, review, or (10g)
a community post or comment they can see. The response is a receipt only: no case id, severity or admin notes.
Severity, status and the case link are set by the server; extra request
fields are a 422.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.moderation import ReportCreate, ReportPage, ReportReceipt
from app.services import moderation_service

router = APIRouter(tags=["reports"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.post(
    "/reports",
    response_model=ReportReceipt,
    status_code=status.HTTP_201_CREATED,
    summary="Report a user, organization, job, review, post or comment",
    description=(
        "404 when the target does not exist or you cannot see it. 409 `SELF_REPORT` for "
        "yourself or something you own; 409 `DUPLICATE_REPORT` while your earlier report "
        "about the same target is open. 422 `TARGET_NOT_SUPPORTED` for other target types."
    ),
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Target not found"},
        409: {"description": "SELF_REPORT or DUPLICATE_REPORT"},
        422: {"description": "TARGET_NOT_SUPPORTED or validation error"},
        429: {"description": "Too many reports"},
    },
)
async def submit_report(payload: ReportCreate, db: DB, user: Actor) -> ReportReceipt:
    return await moderation_service.submit_report(db, user, payload)


@router.get(
    "/reports/mine",
    response_model=ReportPage,
    summary="Your own reports (receipts only)",
    description=(
        "Newest first, keyset-paginated. The same receipt shape POST /reports returns: "
        "no case id, no admin notes."
    ),
    responses={
        401: {"description": "Not signed in"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_my_reports(
    db: DB,
    user: Actor,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> ReportPage:
    return await moderation_service.list_my_reports(db, user, cursor=cursor, limit=limit)
