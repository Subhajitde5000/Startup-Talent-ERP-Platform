"""Admin help articles router (Step 15h): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15g.

Permission levels (plan 15h, approved):
- list and read every article, drafts and internal runbooks: analyst and
  above (``help.read``);
- create, edit, publish and archive: manager and above (``help.manage``).

Every write needs a reason and is audited (the body's length, not its text).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.support import HelpArticleStatus
from app.models.user import UserRole
from app.schemas.help import (
    TOPIC_MAX,
    TOPIC_PATTERN,
    AdminHelpArticleDetail,
    AdminHelpArticlePage,
    HelpArticleCreate,
    HelpArticleUpdate,
)
from app.services import help_service

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Article not found"}}

TAG: list[str | Enum] = ["admin-help"]


@router.get(
    "/help/articles",
    response_model=AdminHelpArticlePage,
    tags=TAG,
    summary="Every help article and runbook (analyst and above)",
    description=(
        "`internal=true` keeps staff runbooks (audience `admin`), `internal=false` the "
        "user-facing articles. `q` matches the title or summary. `counts` are library-wide."
    ),
    responses=_ERRORS,
)
async def list_articles(
    ctx: Analyst,
    db: DB,
    status: HelpArticleStatus | None = None,
    internal: bool | None = None,
    audience: UserRole | None = None,
    topic: Annotated[str | None, Query(max_length=TOPIC_MAX, pattern=TOPIC_PATTERN)] = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AdminHelpArticlePage:
    return await help_service.list_admin(
        db,
        status=status,
        internal=internal,
        audience=audience,
        topic=topic,
        q=(q.strip() or None) if q else None,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/help/articles/{article_id}",
    response_model=AdminHelpArticleDetail,
    tags=TAG,
    summary="One help article (analyst and above)",
    responses=_ONE,
)
async def get_article(article_id: uuid.UUID, ctx: Analyst, db: DB) -> AdminHelpArticleDetail:
    return await help_service.get_admin(db, article_id)


@router.post(
    "/help/articles",
    response_model=AdminHelpArticleDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Write a help article or runbook (manager and above)",
    description=(
        "`audience: admin` makes it an internal runbook, never served publicly. A "
        "published article needs a body. 409 `SLUG_TAKEN`."
    ),
    responses={
        **_ERRORS,
        409: {"description": "SLUG_TAKEN"},
        422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
    },
)
async def create_article(
    payload: HelpArticleCreate, ctx: Manager, db: DB
) -> AdminHelpArticleDetail:
    return await help_service.create_article(db, ctx, payload)


@router.patch(
    "/help/articles/{article_id}",
    response_model=AdminHelpArticleDetail,
    tags=TAG,
    summary="Edit, publish or archive a help article (manager and above)",
    responses={
        **_ONE,
        409: {"description": "SLUG_TAKEN or INVALID_STATE (nothing would change)"},
        422: {"description": "Validation error"},
    },
)
async def update_article(
    article_id: uuid.UUID, payload: HelpArticleUpdate, ctx: Manager, db: DB
) -> AdminHelpArticleDetail:
    return await help_service.update_article(db, ctx, article_id, payload)
