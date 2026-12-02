"""Verification requests, applicant side (Step 15d): thin HTTP layer.

- ``/users/me/verifications``: the signed-in user's own requests. No route
  takes another user's id.
- ``/organizations/{org_id}/verifications``: any active member may read;
  only owners and admins may submit. Non-members, suspended and deleted
  organizations get 404 (no existence oracle); lower roles get 403.

Status, risk, SLA, reviewer, expiry and the check list are set by the
server; extra request fields are a 422.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.verification import MyVerification, MyVerificationPage, VerificationCreate
from app.services import verification_service

router = APIRouter(tags=["verifications"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]
Limit = Annotated[int, Query(ge=1, le=50)]
Offset = Annotated[int, Query(ge=0)]

_ERRORS: dict[int | str, dict[str, str]] = {401: {"description": "Not signed in"}}
_ORG_ERRORS: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    404: {"description": "Organization not found, or you are not an active member"},
}
_SUBMIT_ERRORS: dict[int | str, dict[str, str]] = {
    409: {"description": "VERIFICATION_PENDING or ALREADY_VERIFIED"},
    422: {"description": "Type not available, or a document is missing or not usable"},
    429: {"description": "Too many requests"},
}


@router.get(
    "/users/me/verifications",
    response_model=MyVerificationPage,
    summary="My verification requests and the types I can ask for",
    responses=_ERRORS,
)
async def list_my_verifications(
    db: DB, user: Actor, limit: Limit = 20, offset: Offset = 0
) -> MyVerificationPage:
    return await verification_service.list_mine(db, user, limit=limit, offset=offset)


@router.post(
    "/users/me/verifications",
    response_model=MyVerification,
    status_code=status.HTTP_201_CREATED,
    summary="Ask for a verification of my own account",
    description=(
        "Attach one of your own ready, clean personal files for every document check "
        "of the type (see `options[].checks` on the list endpoint)."
    ),
    responses={**_ERRORS, **_SUBMIT_ERRORS},
)
async def submit_my_verification(
    payload: VerificationCreate, db: DB, user: Actor
) -> MyVerification:
    return await verification_service.submit_for_user(db, user, payload)


@router.get(
    "/organizations/{org_id}/verifications",
    response_model=MyVerificationPage,
    summary="An organization's verification requests (any active member)",
    responses=_ORG_ERRORS,
)
async def list_org_verifications(
    org_id: uuid.UUID, db: DB, user: Actor, limit: Limit = 20, offset: Offset = 0
) -> MyVerificationPage:
    return await verification_service.list_for_org(db, user, org_id, limit=limit, offset=offset)


@router.post(
    "/organizations/{org_id}/verifications",
    response_model=MyVerification,
    status_code=status.HTTP_201_CREATED,
    summary="Ask for a verification of an organization (owner or admin)",
    description="Evidence files must belong to the same organization, ready and clean.",
    responses={
        **_ORG_ERRORS,
        403: {"description": "Members and viewers cannot submit"},
        **_SUBMIT_ERRORS,
    },
)
async def submit_org_verification(
    org_id: uuid.UUID, payload: VerificationCreate, db: DB, user: Actor
) -> MyVerification:
    return await verification_service.submit_for_org(db, user, org_id, payload)
