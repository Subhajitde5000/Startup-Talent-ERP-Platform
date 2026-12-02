"""Help articles (Step 15h).

- Public (no sign-in, plan H9): published articles whose audience is not
  ``admin``. Drafts, archived articles and internal runbooks are 404 by
  slug, so the public route cannot be used to discover them.
- Admin: analysts and above read every article (``help.read``); managers
  write, publish and archive (``help.manage``). A published article needs a
  body (422). Slugs are unique (409 ``SLUG_TAKEN``).
- Every admin write records one ``audit_events`` row (category
  ``admin_action``) in the same transaction; reads are not audited.
"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, conflict, not_found, validation_error
from app.models.audit import AuditAction, AuditTargetType
from app.models.support import INTERNAL_AUDIENCE, HelpArticle, HelpArticleStatus
from app.models.user import UserRole
from app.schemas.help import (
    AdminHelpArticleCounts,
    AdminHelpArticleDetail,
    AdminHelpArticleListItem,
    AdminHelpArticlePage,
    HelpArticleCreate,
    HelpArticleListItem,
    HelpArticlePage,
    HelpArticleRead,
    HelpArticleUpdate,
)
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard

ms = moderation_service

PERM_READ = "help.read"
PERM_MANAGE = "help.manage"
SLUG_TAKEN = "SLUG_TAKEN"


def _now() -> datetime:
    return datetime.now(UTC)


def _field_error(loc: list[str | int], message: str) -> Exception:
    return validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )


def _public_conds() -> list[ColumnElement[bool]]:
    return [
        HelpArticle.status == HelpArticleStatus.published,
        or_(HelpArticle.audience.is_(None), HelpArticle.audience != INTERNAL_AUDIENCE),
    ]


def _search(q: str | None) -> ColumnElement[bool] | None:
    if not q:
        return None
    like = ms._like(q)
    return or_(
        func.lower(HelpArticle.title).like(like, escape="\\"),
        func.lower(func.coalesce(HelpArticle.summary, "")).like(like, escape="\\"),
    )


def _item(a: HelpArticle) -> dict[str, Any]:
    return {
        "id": a.id,
        "slug": a.slug,
        "title": a.title,
        "topic": a.topic,
        "audience": UserRole(a.audience) if a.audience else None,
        "summary": a.summary,
        "updated_at": ms._aware(a.updated_at),
    }


# ------------------------------------------------------------------ public


async def list_public(
    db: AsyncSession,
    *,
    q: str | None,
    topic: str | None,
    audience: UserRole | None,
    limit: int,
    offset: int,
) -> HelpArticlePage:
    """``audience`` keeps articles for that role plus those for everyone."""
    conds = _public_conds()
    if topic:
        conds.append(HelpArticle.topic == topic)
    if audience is not None:
        if audience == INTERNAL_AUDIENCE:
            return HelpArticlePage(items=[], total=0, limit=limit, offset=offset)
        conds.append(or_(HelpArticle.audience.is_(None), HelpArticle.audience == audience))
    text_match = _search(q)
    if text_match is not None:
        conds.append(text_match)
    total = await db.scalar(select(func.count()).select_from(HelpArticle).where(*conds))
    rows = (
        await db.execute(
            select(HelpArticle)
            .where(*conds)
            .order_by(HelpArticle.title, HelpArticle.id)
            .limit(limit)
            .offset(offset)
        )
    ).scalars()
    return HelpArticlePage(
        items=[HelpArticleListItem(**_item(a)) for a in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def get_public(db: AsyncSession, slug: str) -> HelpArticleRead:
    found = (
        await db.execute(
            select(HelpArticle).where(HelpArticle.slug == slug.lower(), *_public_conds())
        )
    ).scalar_one_or_none()
    if found is None:
        raise not_found("Article not found.")
    return HelpArticleRead(**_item(found), body=found.body)


# ------------------------------------------------------------------ admin reads


async def _admin_items(db: AsyncSession, rows: list[HelpArticle]) -> list[dict[str, Any]]:
    people = await ms._people(db, {a.updated_by for a in rows})
    return [
        {
            **_item(a),
            "status": HelpArticleStatus(a.status),
            "internal": a.audience == INTERNAL_AUDIENCE,
            "updated_by": people.get(a.updated_by) if a.updated_by else None,
            "created_at": ms._aware(a.created_at),
        }
        for a in rows
    ]


async def _counts(db: AsyncSession) -> AdminHelpArticleCounts:
    def _count(cond: ColumnElement[bool] | None = None) -> Any:
        query = select(func.count()).select_from(HelpArticle)
        if cond is not None:
            query = query.where(cond)
        return query.scalar_subquery()

    row = (
        await db.execute(
            select(
                _count(),
                _count(HelpArticle.status == HelpArticleStatus.published),
                _count(HelpArticle.status == HelpArticleStatus.draft),
                _count(HelpArticle.status == HelpArticleStatus.archived),
                _count(HelpArticle.audience == INTERNAL_AUDIENCE),
            )
        )
    ).one()
    topic_rows = await db.execute(
        select(HelpArticle.topic, func.count())
        .where(
            HelpArticle.topic.is_not(None),
            HelpArticle.status != HelpArticleStatus.archived,
        )
        .group_by(HelpArticle.topic)
    )
    return AdminHelpArticleCounts(
        total=row[0],
        published=row[1],
        draft=row[2],
        archived=row[3],
        internal=row[4],
        by_topic={str(topic): int(n) for topic, n in topic_rows.all()},
    )


async def list_admin(
    db: AsyncSession,
    *,
    status: HelpArticleStatus | None,
    internal: bool | None,
    audience: UserRole | None,
    topic: str | None,
    q: str | None,
    limit: int,
    offset: int,
) -> AdminHelpArticlePage:
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(HelpArticle.status == status)
    if internal is True:
        conds.append(HelpArticle.audience == INTERNAL_AUDIENCE)
    elif internal is False:
        conds.append(or_(HelpArticle.audience.is_(None), HelpArticle.audience != INTERNAL_AUDIENCE))
    if audience is not None:
        conds.append(HelpArticle.audience == audience)
    if topic:
        conds.append(HelpArticle.topic == topic)
    text_match = _search(q)
    if text_match is not None:
        conds.append(text_match)
    total = await db.scalar(select(func.count()).select_from(HelpArticle).where(*conds))
    rows = list(
        (
            await db.execute(
                select(HelpArticle)
                .where(*conds)
                .order_by(HelpArticle.updated_at.desc(), HelpArticle.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    return AdminHelpArticlePage(
        items=[AdminHelpArticleListItem(**i) for i in await _admin_items(db, rows)],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        counts=await _counts(db),
    )


async def _article_or_404(
    db: AsyncSession, article_id: uuid.UUID, *, lock: bool = False
) -> HelpArticle:
    query = (
        select(HelpArticle)
        .where(HelpArticle.id == article_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Article not found.")
    return found


async def get_admin(db: AsyncSession, article_id: uuid.UUID) -> AdminHelpArticleDetail:
    a = await _article_or_404(db, article_id)
    return AdminHelpArticleDetail(**(await _admin_items(db, [a]))[0], body=a.body)


# ------------------------------------------------------------------ admin writes


def _state(a: HelpArticle) -> dict[str, Any]:
    # The body can be long: the audit row keeps its length, not its text.
    return {
        "slug": a.slug,
        "title": a.title,
        "topic": a.topic,
        "audience": a.audience,
        "summary": a.summary,
        "body_length": len(a.body) if a.body else 0,
        "status": a.status,
    }


async def _slug_free(db: AsyncSession, slug: str, *, except_id: uuid.UUID | None = None) -> None:
    query = select(HelpArticle.id).where(HelpArticle.slug == slug)
    if except_id is not None:
        query = query.where(HelpArticle.id != except_id)
    if await db.scalar(query) is not None:
        raise conflict("Another article already uses this slug.", SLUG_TAKEN)


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    a: HelpArticle,
    *,
    reason: str,
    field: str | None,
    before: dict[str, Any] | None,
    after: dict[str, Any],
) -> None:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=PERM_MANAGE,
        target_type=AuditTargetType.help_article,
        target_id=a.id,
        target_field=field,
        reason=reason,
        before=audit_service.snapshot(before) if before is not None else None,
        after=audit_service.snapshot(after),
    )


def _require_body(a: HelpArticle) -> None:
    if a.status == HelpArticleStatus.published and not a.body:
        raise _field_error(["body"], "A published article needs a body.")


async def create_article(
    db: AsyncSession, ctx: AdminContext, payload: HelpArticleCreate
) -> AdminHelpArticleDetail:
    await write_guard(ctx)
    await _slug_free(db, payload.slug)
    now = _now()
    a = HelpArticle(
        id=uuid.uuid4(),
        slug=payload.slug,
        title=payload.title,
        topic=payload.topic,
        audience=payload.audience,
        summary=payload.summary,
        body=payload.body,
        status=payload.status,
        updated_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    _require_body(a)
    db.add(a)
    await db.flush()
    await _audit(
        db,
        ctx,
        AuditAction.help_article_created,
        a,
        reason=payload.reason,
        field=None,
        before=None,
        after=_state(a),
    )
    await db.commit()
    return await get_admin(db, a.id)


async def update_article(
    db: AsyncSession, ctx: AdminContext, article_id: uuid.UUID, payload: HelpArticleUpdate
) -> AdminHelpArticleDetail:
    await write_guard(ctx)
    a = await _article_or_404(db, article_id, lock=True)
    given = payload.model_fields_set - {"reason"}
    before = _state(a)
    old_body = a.body
    if "slug" in given and payload.slug is not None and payload.slug != a.slug:
        await _slug_free(db, payload.slug, except_id=a.id)
        a.slug = payload.slug
    if "title" in given and payload.title is not None:
        a.title = payload.title
    for name in ("topic", "audience", "summary", "body"):
        if name in given:
            setattr(a, name, getattr(payload, name))
    if "status" in given and payload.status is not None:
        a.status = payload.status
    _require_body(a)
    after = _state(a)
    changed = {k for k in after if after[k] != before[k]}
    if a.body != old_body:
        changed.add("body_length")
    if not changed:
        raise conflict("Nothing would change.", INVALID_STATE)
    a.updated_by = ctx.user.id
    a.updated_at = _now()
    await _audit(
        db,
        ctx,
        AuditAction.help_article_updated,
        a,
        reason=payload.reason,
        field=",".join(sorted(changed)),
        before={k: before[k] for k in sorted(changed)},
        after={k: after[k] for k in sorted(changed)},
    )
    await db.commit()
    return await get_admin(db, a.id)
