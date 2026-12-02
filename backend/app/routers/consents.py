"""Consent decisions, user side (Step 15i): thin layer.

Signed-in users see the active notices and their latest decision on each,
and accept or withdraw. Each change is a new append-only row; IP and user
agent come from the request, never the body.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.consent import LANGUAGE_PATTERN, ConsentDecision, MyConsentItem, MyConsentList
from app.services import consent_service

router = APIRouter(prefix="/consents", tags=["consents"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]

_AUTH: dict[int | str, dict[str, str]] = {401: {"description": "Not signed in"}}


@router.get(
    "",
    response_model=MyConsentList,
    summary="Active consent notices and my decisions",
    description="`decision` is null when you have not decided on that exact version yet.",
    responses=_AUTH,
)
async def list_my_consents(
    db: DB,
    user: Actor,
    language: Annotated[str | None, Query(pattern=LANGUAGE_PATTERN)] = None,
) -> MyConsentList:
    return await consent_service.list_mine(db, user, language=language)


@router.post(
    "/{consent_id}",
    response_model=MyConsentItem,
    summary="Accept or withdraw a consent",
    description=(
        "Only an active notice can be decided (404 otherwise). Repeating your current "
        "decision changes nothing. Rate limited (429)."
    ),
    responses={
        **_AUTH,
        404: {"description": "Notice not found or not active"},
        422: {"description": "Validation error"},
        429: {"description": "Too many changes"},
    },
)
async def decide_consent(
    consent_id: Annotated[uuid.UUID, Path()],
    payload: ConsentDecision,
    request: Request,
    db: DB,
    user: Actor,
) -> MyConsentItem:
    return await consent_service.decide(db, user, consent_id, payload, request)
