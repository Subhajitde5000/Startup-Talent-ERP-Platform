"""User reports, reporter side (Step 15e): thin HTTP layer.

Any signed-in user may report a user, organization, job or review they can
see. The response is a receipt only: no case id, severity or admin notes.
Severity, status and the case link are set by the server; extra request
fields are a 422.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.moderation import ReportCreate, ReportReceipt
from app.services import moderation_service

router = APIRouter(tags=["reports"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.post(
    "/reports",
    response_model=ReportReceipt,
    status_code=status.HTTP_201_CREATED,
    summary="Report a user, organization, job or review",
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
