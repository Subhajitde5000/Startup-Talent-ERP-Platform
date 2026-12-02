"""Admin consent notices router (Step 15i): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15h.

Permission levels (plan 15i, approved): list and read analyst and above
(``consent.read``); draft, edit, publish, retire and mark audited manager
and above (``consent.manage``). No deletes: retire instead. Every write
needs a reason and is audited (category ``configuration``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.consent import ConsentStatus
from app.schemas.consent import (
    KEY_PATTERN,
    LANGUAGE_PATTERN,
    AdminConsentRecordDetail,
    AdminConsentRecordPage,
    ConsentRecordCreate,
    ConsentRecordUpdate,
)
from app.services import consent_service

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
RecordId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Notice not found"}}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "INVALID_STATE or VERSION_EXISTS"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-consents"]


@router.get(
    "/consents",
    response_model=AdminConsentRecordPage,
    tags=TAG,
    summary="Consent notices (analyst and above)",
    description=(
        "Every version, grouped by key and language, newest first. `stats` come from each "
        "user's latest decision on that version."
    ),
    responses=_ERRORS,
)
async def list_consents(
    ctx: Analyst,
    db: DB,
    status: ConsentStatus | None = None,
    key: Annotated[str | None, Query(pattern=KEY_PATTERN)] = None,
    language: Annotated[str | None, Query(pattern=LANGUAGE_PATTERN)] = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> AdminConsentRecordPage:
    return await consent_service.list_records(
        db, status=status, key=key, language=language, limit=limit, offset=offset
    )


@router.post(
    "/consents",
    response_model=AdminConsentRecordDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Draft a consent notice version (manager and above)",
    description=(
        "Starts as a draft. 409 `VERSION_EXISTS` when the key already has that version in "
        "that language."
    ),
    responses={**_ERRORS, 409: {"description": "VERSION_EXISTS"}, 422: {"description": "Bad"}},
)
async def create_consent(
    payload: ConsentRecordCreate, ctx: Manager, db: DB
) -> AdminConsentRecordDetail:
    return await consent_service.create_record(db, ctx, payload)


@router.get(
    "/consents/{record_id}",
    response_model=AdminConsentRecordDetail,
    tags=TAG,
    summary="One consent notice version (analyst and above)",
    responses=_ONE,
)
async def get_consent(record_id: RecordId, ctx: Analyst, db: DB) -> AdminConsentRecordDetail:
    return await consent_service.get_record(db, record_id)


@router.patch(
    "/consents/{record_id}",
    response_model=AdminConsentRecordDetail,
    tags=TAG,
    summary="Edit, publish, retire or mark audited (manager and above)",
    description=(
        "Only drafts can be edited. `status: active` publishes (needs a body) and retires "
        "the active version with the same key and language. `mark_audited: true` stamps "
        "`last_audited_at` (active only). Retired is final."
    ),
    responses=_WRITE,
)
async def update_consent(
    record_id: RecordId, payload: ConsentRecordUpdate, ctx: Manager, db: DB
) -> AdminConsentRecordDetail:
    return await consent_service.update_record(db, ctx, record_id, payload)
