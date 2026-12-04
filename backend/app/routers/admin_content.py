"""Admin content and templates router (Step 15p): thin HTTP layer.

Under ``/api/v1/admin/content`` with the same host enforcement as 15a-15o.
The templates pages use the same routes with ``type=template``.

Permission levels (plan 15p, approved): every GET analyst and above
(``content.read``); create, edit and add versions support and above
(``content.edit``) while an item is a draft or under review; publishing,
archiving and changing a published item manager and above
(``content.publish``, checked in the service). No deletes: archive. Every
write needs a reason and is audited (category ``admin_action``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.content import ContentAudience, ContentStatus, ContentType, TemplateCategory
from app.schemas.content import (
    ContentItemCreate,
    ContentItemDetail,
    ContentItemPage,
    ContentItemUpdate,
    ContentVersionCreate,
    ContentVersionRead,
)
from app.services import content_service as svc

router = APIRouter(prefix="/admin/content", dependencies=[Depends(enforce_admin_host)])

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

TAG: list[str | Enum] = ["admin-content"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


@router.get(
    "",
    response_model=ContentItemPage,
    tags=TAG,
    summary="Announcements, rubrics and templates (analyst and above)",
    description="Recently changed first. `q` matches title, description, reference, tags or "
    "an exact id. `counts` are per status over the requested type; `by_type` over everything; "
    "`by_category` counts all templates per category.",
    responses=_ERRORS,
)
async def list_items(
    ctx: Analyst,
    db: DB,
    content_type: Annotated[ContentType | None, Query(alias="type")] = None,
    status: ContentStatus | None = None,
    audience: ContentAudience | None = None,
    category: TemplateCategory | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> ContentItemPage:
    return await svc.list_items(
        db,
        content_type=content_type,
        status=status,
        audience=audience,
        category=category,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "",
    response_model=ContentItemDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create content with its first version (support and above)",
    description="Starts as `draft` or `under_review`; a manager publishes it.",
    responses=_CREATE,
)
async def create_item(payload: ContentItemCreate, ctx: Support, db: DB) -> ContentItemDetail:
    return await svc.create_item(db, ctx, payload)


@router.get(
    "/{item_id}",
    response_model=ContentItemDetail,
    tags=TAG,
    summary="One item with its current body, versions and history (analyst and above)",
    responses=_ONE,
)
async def get_item(item_id: RowId, ctx: Analyst, db: DB) -> ContentItemDetail:
    return await svc.get_item(db, item_id)


@router.patch(
    "/{item_id}",
    response_model=ContentItemDetail,
    tags=TAG,
    summary="Change, publish or archive an item (support and above)",
    description="Publishing, archiving or changing a published item needs a manager (403). "
    "Archiving is final. The type cannot change; the body changes through a new version.",
    responses=_WRITE,
)
async def update_item(
    item_id: RowId, payload: ContentItemUpdate, ctx: Support, db: DB
) -> ContentItemDetail:
    return await svc.update_item(db, ctx, item_id, payload)


@router.post(
    "/{item_id}/versions",
    response_model=ContentItemDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a version (support and above; manager for published items)",
    description="The server assigns the next label and makes it current.",
    responses=_WRITE,
)
async def add_version(
    item_id: RowId, payload: ContentVersionCreate, ctx: Support, db: DB
) -> ContentItemDetail:
    return await svc.add_version(db, ctx, item_id, payload)


@router.get(
    "/{item_id}/versions/{version_id}",
    response_model=ContentVersionRead,
    tags=TAG,
    summary="One version's body (analyst and above)",
    description="404 if the version belongs to another item.",
    responses=_ONE,
)
async def get_version(
    item_id: RowId, version_id: RowId, ctx: Analyst, db: DB
) -> ContentVersionRead:
    return await svc.get_version(db, item_id, version_id)
