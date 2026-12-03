"""Admin content and templates (Step 15p): announcements, AI rubrics and
document templates with versions.

- Read: analyst and above (``content.read``).
- Create, edit and add versions: support and above (``content.edit``)
  while the item is a draft or under review. Publishing, archiving and any
  change to a published item (fields or a new version) need a manager
  (``content.publish``; 403 otherwise). Archived is final (409
  ``INVALID_STATE``). No deletes.
- Status moves: draft -> under_review / published / archived;
  under_review -> draft / published / archived; published -> under_review /
  archived. Anything else is 409 ``INVALID_STATE``. Publishing sets
  ``published_at``; publishing and archiving are their own audit actions.
- Creating an item creates ``v1``. Each new version gets the next label
  (``v2``, ``v3``…) and becomes the current one; a body equal to the
  current one is 409. Versions are never changed or deleted.
- ``owner_id`` must be active support staff or above (422); it defaults to
  the creator. ``category`` is required for templates and not allowed for
  other types (422).
- Every write takes a reason and records one ``audit_events`` row
  (category ``admin_action``) in the same transaction; a write that changes
  nothing is 409 ``INVALID_STATE``. Bodies are logged as their length.
"""

import uuid
from typing import Any

from sqlalchemy import ColumnElement, String, cast, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, has_level
from app.core.exceptions import INVALID_STATE, conflict, forbidden, not_found
from app.models.admin import AdminPermissionLevel
from app.models.audit import AuditAction, AuditTargetType
from app.models.content import (
    CONTENT_PREFIX,
    ContentAudience,
    ContentItem,
    ContentStatus,
    ContentType,
    ContentVersion,
    TemplateCategory,
    audiences_list,
    audiences_value,
)
from app.schemas.content import (
    ContentItemCounts,
    ContentItemCreate,
    ContentItemDetail,
    ContentItemPage,
    ContentItemRead,
    ContentItemUpdate,
    ContentTypeCounts,
    ContentVersionCreate,
    ContentVersionRead,
    ContentVersionSummary,
    TemplateCategoryCounts,
)
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services.admin_staff_service import write_guard
from app.services.reference_numbers import new_reference

PERM_EDIT = "content.edit"
PERM_PUBLISH = "content.publish"

S = ContentStatus
_MOVES: dict[str, set[str]] = {
    S.draft: {S.under_review, S.published, S.archived},
    S.under_review: {S.draft, S.published, S.archived},
    S.published: {S.under_review, S.archived},
    S.archived: set(),
}
# Statuses only managers may set (as a change).
_MANAGER_TARGETS = frozenset({S.published, S.archived})

_FIELDS = ("title", "category", "audiences", "tags", "owner_id", "status", "published_at")


def _state(row: ContentItem) -> dict[str, Any]:
    state = cs._state(row, _FIELDS)
    state["audiences"] = [a.value for a in audiences_list(row.audiences)]
    state["tags"] = list(row.tags or [])
    state["description_length"] = len(row.description) if row.description else 0
    return state


def _manager_needed(ctx: AdminContext, needed: bool) -> None:
    if needed and not has_level(ctx.member, AdminPermissionLevel.manager):
        raise forbidden(
            "Only managers can publish or archive content, or change published content."
        )


async def _items(db: AsyncSession, rows: list[ContentItem]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.owner_id for r in rows})
    return [
        {
            "id": r.id,
            "reference": r.reference,
            "content_type": r.content_type,
            "title": r.title,
            "description": r.description,
            "category": r.category,
            "audiences": audiences_list(r.audiences),
            "tags": list(r.tags or []),
            "status": r.status,
            "version": r.version,
            "owner": people.get(r.owner_id) if r.owner_id else None,
            "published_at": ms._opt_aware(r.published_at),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def list_items(
    db: AsyncSession,
    *,
    content_type: ContentType | None,
    status: ContentStatus | None,
    audience: ContentAudience | None,
    category: TemplateCategory | None,
    q: str | None,
    limit: int,
    offset: int,
) -> ContentItemPage:
    m = ContentItem
    conds: list[ColumnElement[bool]] = []
    if content_type is not None:
        conds.append(m.content_type == content_type)
    if status is not None:
        conds.append(m.status == status)
    if audience is not None:
        # Role names never contain one another, so a substring match on the
        # stored list is exact.
        conds.append(m.audiences.contains(audience.value))
    if category is not None:
        conds.append(m.category == category)
    # Tags are a JSON list; its text form is searched as a whole.
    match = cs._search(q, m.title, m.description, m.reference, cast(m.tags, String))
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.updated_at.desc(), m.id], limit, offset)

    scope = [m.content_type == content_type] if content_type is not None else []
    by_status = dict(
        (await db.execute(select(m.status, func.count()).where(*scope).group_by(m.status))).all()
    )
    by_type = dict(
        (await db.execute(select(m.content_type, func.count()).group_by(m.content_type))).all()
    )
    by_category = dict(
        (
            await db.execute(
                select(m.category, func.count())
                .where(m.content_type == ContentType.template)
                .group_by(m.category)
            )
        ).all()
    )
    return ContentItemPage(
        items=[ContentItemRead(**i) for i in await _items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=ContentItemCounts(**{s.value: int(by_status.get(s.value, 0)) for s in S}),
        by_type=ContentTypeCounts(**{t.value: int(by_type.get(t.value, 0)) for t in ContentType}),
        by_category=TemplateCategoryCounts(
            **{c.value: int(by_category.get(c.value, 0)) for c in TemplateCategory}
        ),
    )


async def _versions(db: AsyncSession, content_id: uuid.UUID) -> list[ContentVersion]:
    v = ContentVersion
    return list(
        (
            await db.execute(
                select(v)
                .where(v.content_id == content_id)
                .order_by(v.created_at.desc(), func.length(v.version).desc(), v.version.desc())
            )
        ).scalars()
    )


async def get_item(db: AsyncSession, item_id: uuid.UUID) -> ContentItemDetail:
    row = await cs._get(db, ContentItem, item_id, "Content item")
    item = (await _items(db, [row]))[0]
    versions = await _versions(db, row.id)
    people = await ms._people(db, {v.created_by for v in versions})
    current = next((v for v in versions if v.version == row.version), None)
    return ContentItemDetail(
        **item,
        body=current.body if current is not None else "",
        versions=[
            ContentVersionSummary(
                id=v.id,
                version=v.version,
                body_length=len(v.body),
                created_by=people.get(v.created_by) if v.created_by else None,
                created_at=ms._aware(v.created_at),
            )
            for v in versions
        ],
        history=await ms.target_history(db, AuditTargetType.content_item, row.id),
    )


async def get_version(
    db: AsyncSession, item_id: uuid.UUID, version_id: uuid.UUID
) -> ContentVersionRead:
    await cs._get(db, ContentItem, item_id, "Content item")
    version = await db.get(ContentVersion, version_id)
    # Another item's version is "not found" here, never served.
    if version is None or version.content_id != item_id:
        raise not_found("Version not found.")
    people = await ms._people(db, {version.created_by})
    return ContentVersionRead(
        id=version.id,
        content_id=version.content_id,
        version=version.version,
        body=version.body,
        created_by=people.get(version.created_by) if version.created_by else None,
        created_at=ms._aware(version.created_at),
    )


async def create_item(
    db: AsyncSession, ctx: AdminContext, payload: ContentItemCreate
) -> ContentItemDetail:
    await write_guard(ctx)
    owner = payload.owner_id or ctx.user.id
    if payload.owner_id is not None:
        await ms.check_assignee(db, payload.owner_id, "Content", field="owner_id")
    now = cs._now()
    content_type = ContentType(payload.content_type)
    row = ContentItem(
        id=uuid.uuid4(),
        reference=await new_reference(db, ContentItem.reference, CONTENT_PREFIX[content_type], now),
        content_type=content_type,
        title=payload.title,
        description=payload.description,
        category=payload.category,
        audiences=audiences_value(payload.audiences),
        tags=payload.tags,
        status=payload.status,
        version="v1",
        owner_id=owner,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    db.add(
        ContentVersion(
            id=uuid.uuid4(),
            content_id=row.id,
            version="v1",
            body=payload.body,
            created_by=ctx.user.id,
            created_at=now,
        )
    )
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.content_created,
        AuditTargetType.content_item,
        row,
        reason=payload.reason,
        before=None,
        after={
            **_state(row),
            "reference": row.reference,
            "content_type": row.content_type,
            "version": row.version,
            "body_length": len(payload.body),
        },
        permission=PERM_EDIT,
    )
    return await get_item(db, row.id)


async def update_item(
    db: AsyncSession, ctx: AdminContext, item_id: uuid.UUID, payload: ContentItemUpdate
) -> ContentItemDetail:
    await write_guard(ctx)
    row = await cs._locked(db, ContentItem, item_id, "Content item")
    current = ContentStatus(row.status)
    if current == S.archived:
        raise conflict("Archived content cannot be changed.", INVALID_STATE)
    given = payload.model_fields_set - {"reason"}
    # NOT_NULL: a given status is never None.
    target = payload.status if payload.status is not None else current
    if target != current and target not in _MOVES[current]:
        raise conflict(
            f"Content cannot move from {current.value} to {target.value}.", INVALID_STATE
        )
    needs_manager = current == S.published or (target != current and target in _MANAGER_TARGETS)
    _manager_needed(ctx, needs_manager)
    if "category" in given:
        is_template = row.content_type == ContentType.template
        if is_template and payload.category is None:
            raise cs._field_error(["category"], "A template needs a category.")
        if not is_template and payload.category is not None:
            raise cs._field_error(["category"], "Only templates have a category.")
    if "owner_id" in given and payload.owner_id is not None and payload.owner_id != row.owner_id:
        await ms.check_assignee(db, payload.owner_id, "Content", field="owner_id")

    before = _state(row)
    old_description = row.description
    for name in given - {"audiences"}:
        setattr(row, name, getattr(payload, name))
    if "audiences" in given and payload.audiences is not None:
        row.audiences = audiences_value(payload.audiences)
    publishing = target == S.published and current != S.published
    if publishing:
        row.published_at = cs._now()
    after = _state(row)
    if row.description != old_description:
        after["description_changed"] = True
    if publishing:
        action = AuditAction.content_published
    elif row.status == S.archived:
        action = AuditAction.content_archived
    else:
        action = AuditAction.content_updated
    await cs._write(
        db,
        ctx,
        action,
        AuditTargetType.content_item,
        row,
        reason=payload.reason,
        before=before,
        after=after,
        permission=PERM_PUBLISH if needs_manager else PERM_EDIT,
    )
    return await get_item(db, row.id)


async def add_version(
    db: AsyncSession, ctx: AdminContext, item_id: uuid.UUID, payload: ContentVersionCreate
) -> ContentItemDetail:
    await write_guard(ctx)
    row = await cs._locked(db, ContentItem, item_id, "Content item")
    if row.status == S.archived:
        raise conflict("Archived content cannot be changed.", INVALID_STATE)
    needs_manager = row.status == S.published
    _manager_needed(ctx, needs_manager)
    v = ContentVersion
    current_body = await db.scalar(
        select(v.body).where(v.content_id == row.id, v.version == row.version)
    )
    if current_body == payload.body:
        raise conflict("Nothing would change.", INVALID_STATE)
    count = await db.scalar(select(func.count()).select_from(v).where(v.content_id == row.id))
    label = f"v{int(count or 0) + 1}"
    now = cs._now()
    try:
        async with db.begin_nested():
            db.add(
                ContentVersion(
                    id=uuid.uuid4(),
                    content_id=row.id,
                    version=label,
                    body=payload.body,
                    created_by=ctx.user.id,
                    created_at=now,
                )
            )
            await db.flush()
    except IntegrityError:
        raise conflict(
            "Another version was added at the same time. Reload and try again.", INVALID_STATE
        ) from None
    old = row.version
    row.version = label
    await cs._write(
        db,
        ctx,
        AuditAction.content_version_added,
        AuditTargetType.content_item,
        row,
        reason=payload.reason,
        before={"version": old, "body_length": len(current_body or "")},
        after={"version": label, "body_length": len(payload.body)},
        permission=PERM_PUBLISH if needs_manager else PERM_EDIT,
    )
    return await get_item(db, row.id)
