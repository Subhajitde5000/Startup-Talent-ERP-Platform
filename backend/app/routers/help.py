"""Public help centre (Step 15h): thin layer, no sign-in (plan H9).

Only published articles whose audience is not ``admin`` (internal staff
runbooks) are served; anything else is 404 by slug.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.user import UserRole
from app.schemas.help import TOPIC_MAX, TOPIC_PATTERN, HelpArticlePage, HelpArticleRead
from app.services import help_service

router = APIRouter(prefix="/help", tags=["help"])

DB = Annotated[AsyncSession, Depends(get_db)]


@router.get(
    "/articles",
    response_model=HelpArticlePage,
    summary="Published help articles",
    description=(
        "`q` matches the title or summary. `audience` keeps articles for that role plus "
        "those for everyone. The body is only in the single-article response."
    ),
    responses={422: {"description": "Validation error"}},
)
async def list_articles(
    db: DB,
    q: Annotated[str | None, Query(max_length=100)] = None,
    topic: Annotated[str | None, Query(max_length=TOPIC_MAX, pattern=TOPIC_PATTERN)] = None,
    audience: UserRole | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> HelpArticlePage:
    return await help_service.list_public(
        db,
        q=(q.strip() or None) if q else None,
        topic=topic,
        audience=audience,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/articles/{slug}",
    response_model=HelpArticleRead,
    summary="One published help article",
    responses={404: {"description": "Not found, not published or internal"}},
)
async def get_article(db: DB, slug: Annotated[str, Path(max_length=120)]) -> HelpArticleRead:
    return await help_service.get_public(db, slug)
