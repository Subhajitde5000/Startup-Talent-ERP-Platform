"""Moderation decisions and appeals, appellant side (Step 15f): thin layer.

``GET /moderation/decisions`` lists resolved decisions that changed
something about me (my account, a review I wrote) or, with
``organization_id``, about an organization I own or administer (its
profile and jobs). ``POST /appeals`` appeals one of them, once, within the
appeal window. Outcome, status and the decision copy are set by the
server; extra request fields are a 422.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.appeal import AppealCreate, MyAppeal, MyDecisionPage
from app.services import appeal_service

router = APIRouter(tags=["appeals"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.get(
    "/moderation/decisions",
    response_model=MyDecisionPage,
    summary="Moderation decisions about me or my organization",
    description=(
        "Without `organization_id`: decisions about my account and reviews I wrote. With "
        "it: decisions about that organization and its jobs (owners and admins only; 404 "
        "for non-members, 403 for members and viewers), plus `active_disputes`. Dismissed "
        "reports are never listed. Who reported and staff notes are never shown."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Organization member below admin"},
        404: {"description": "Organization not found"},
    },
)
async def list_decisions(
    db: DB,
    user: Actor,
    organization_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> MyDecisionPage:
    return await appeal_service.list_decisions(
        db, user, organization_id=organization_id, limit=limit, offset=offset
    )


@router.post(
    "/appeals",
    response_model=MyAppeal,
    status_code=status.HTTP_201_CREATED,
    summary="Appeal a moderation decision",
    description=(
        "404 when the decision does not exist or is not about you or your organization. "
        "409 `NOT_APPEALABLE` (dismissed or not resolved), `APPEAL_WINDOW_CLOSED` or "
        "`APPEAL_EXISTS` (one appeal per decision)."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Organization member below admin"},
        404: {"description": "Decision not found"},
        409: {"description": "NOT_APPEALABLE, APPEAL_WINDOW_CLOSED or APPEAL_EXISTS"},
        422: {"description": "Validation error (reason 20-4000 characters, no extra fields)"},
        429: {"description": "Too many appeals"},
    },
)
async def submit_appeal(payload: AppealCreate, db: DB, user: Actor) -> MyAppeal:
    return await appeal_service.submit_appeal(db, user, payload)
