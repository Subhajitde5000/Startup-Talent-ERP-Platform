"""Community feed tabs and trending tags (Step 10e).

``GET /community/feed`` lists posts the caller may read, newest first, as an
opaque keyset cursor. One endpoint serves every view of the frontend:

- ``tab``: ``for_you`` (every space you can enter), ``following`` (spaces
  you joined), ``unanswered`` (questions with no reply and no accepted
  answer, not your own) and ``top_week`` (the last seven days by
  ``2 x helpful votes + comments``; its cursor carries the score).
- ``space``: one space. Its ``for_you`` first page also returns up to
  ``COMMUNITY_PIN_LIMIT`` pinned posts in ``pinned``, and ``items`` leaves
  them out so nothing shows twice. Archived spaces are readable this way.
- ``tag`` (case-insensitive) and ``post_type`` narrow any tab.

Visibility (plan E2): published and flagged posts that are not deleted, in
spaces the caller can enter (a lounge they cannot enter is a 404 when named,
and silently absent otherwise). Without ``space``, archived spaces are left
out of every tab (they cannot take replies or votes). There is no
personalisation, caching or ranking beyond these rules (not in this step).

The visibility and "unanswered" predicates are written as the same literal
SQL as the partial indexes in migration 0075, so PostgreSQL can use them
whatever the plan cache does with bound parameters.
"""

import uuid
from collections import Counter, defaultdict
from datetime import timedelta
from typing import Literal

from sqlalchemy import Select, exists, func, literal_column, select, text, type_coerce
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import (
    decode_cursor,
    decode_scored_cursor,
    encode_scored_cursor,
    keyset_filter,
    keyset_order,
    page_of,
    scored_keyset_filter,
)
from app.core.exceptions import validation_error
from app.models.community import (
    UNANSWERED_SQL,
    VISIBLE_POST_SQL,
    CommunityPost,
    CommunitySpace,
    CommunitySpaceMember,
    PostType,
)
from app.models.user import User
from app.schemas.community import TAG_PATTERN, FeedPage, TrendingTag, TrendingTags
from app.services import community_access as access
from app.services.community_post_service import build_posts

FeedTab = Literal["for_you", "following", "unanswered", "top_week"]
TOP_WINDOW = timedelta(days=7)
TRENDING_WINDOW = timedelta(days=7)

_VISIBLE = text(VISIBLE_POST_SQL)
_UNANSWERED = text(UNANSWERED_SQL)


def _score() -> object:
    return CommunityPost.helpful_votes * 2 + CommunityPost.comment_count


def tag_key(raw: str) -> str:
    """Normalise a ``tag`` query value the way post tags are stored."""
    tag = raw.strip().lstrip("#").strip()
    if not TAG_PATTERN.match(tag):
        msg = "A tag is 1-30 letters, digits or _ + . - and starts with a letter or digit."
        raise validation_error(
            msg, details=[{"loc": ["query", "tag"], "msg": msg, "type": "value_error"}]
        )
    return tag.lower()


def _has_tag(db: AsyncSession, key: str) -> object:
    if db.get_bind().dialect.name == "postgresql":
        # ``@>`` uses community_posts_tag_keys_idx (GIN, jsonb_path_ops).
        return type_coerce(CommunityPost.tag_keys, JSONB).contains([key])
    each = func.json_each(CommunityPost.tag_keys).table_valued("value")
    return exists(select(1).select_from(each).where(each.c.value == key))


async def _space_by_slug(db: AsyncSession, slug: str, who: access.Viewer) -> CommunitySpace:
    space = await db.scalar(select(CommunitySpace).where(CommunitySpace.slug == slug))
    return access.require_access(space, who)


async def _scope(
    db: AsyncSession, who: access.Viewer, tab: FeedTab, space: CommunitySpace | None
) -> list[uuid.UUID]:
    """Space ids the tab reads from (may be empty)."""
    if space is not None:
        ids = [space.id]
    else:
        rows = (await db.execute(select(CommunitySpace))).scalars().all()
        ids = [s.id for s in rows if not s.is_archived and access.can_enter(s, who.roles)]
    if tab == "following" and ids:
        joined = set(
            (
                await db.execute(
                    select(CommunitySpaceMember.space_id).where(
                        CommunitySpaceMember.user_id == who.id,
                        CommunitySpaceMember.space_id.in_(ids),
                    )
                )
            ).scalars()
        )
        ids = [i for i in ids if i in joined]
    return ids


def feed_query(
    db: AsyncSession,
    who: access.Viewer,
    *,
    tab: FeedTab,
    space_ids: list[uuid.UUID],
    exclude_pinned: bool,
    tag: str | None,
    post_type: PostType | None,
    cursor: str | None,
    limit: int,
) -> Select[CommunityPost]:
    """The page query (public so the load test can EXPLAIN it)."""
    stmt = select(CommunityPost).where(_VISIBLE)
    stmt = stmt.where(
        CommunityPost.space_id == space_ids[0]
        if len(space_ids) == 1
        else CommunityPost.space_id.in_(space_ids)
    )
    if exclude_pinned:
        stmt = stmt.where(CommunityPost.pinned_at.is_(None))
    if tag is not None:
        stmt = stmt.where(_has_tag(db, tag))  # type: ignore[arg-type]
    if post_type is not None:
        stmt = stmt.where(CommunityPost.post_type == post_type)
    if tab == "unanswered":
        stmt = stmt.where(_UNANSWERED, CommunityPost.author_id != who.id)
    if tab == "top_week":
        score = _score()
        stmt = stmt.where(
            CommunityPost.created_at >= access.now() - TOP_WINDOW,
            scored_keyset_filter(
                score, CommunityPost.created_at, CommunityPost.id, decode_scored_cursor(cursor)
            ),
        ).order_by(
            score.desc(),  # type: ignore[attr-defined]
            CommunityPost.created_at.desc(),
            CommunityPost.id.desc(),
        )
    else:
        stmt = stmt.where(
            keyset_filter(
                CommunityPost.created_at, CommunityPost.id, decode_cursor(cursor), descending=True
            )
        ).order_by(*keyset_order(CommunityPost.created_at, CommunityPost.id, descending=True))
    return stmt.limit(limit + 1)


async def feed(
    db: AsyncSession,
    user: User,
    *,
    tab: FeedTab,
    space_slug: str | None,
    tag: str | None,
    post_type: PostType | None,
    cursor: str | None,
    limit: int,
) -> FeedPage:
    who = await access.viewer(db, user)
    space = await _space_by_slug(db, space_slug, who) if space_slug else None
    key = tag_key(tag) if tag is not None else None
    split_pins = space is not None and tab == "for_you"
    # Validate the cursor even when the scope turns out empty.
    if tab == "top_week":
        decode_scored_cursor(cursor)
    else:
        decode_cursor(cursor)

    space_ids = await _scope(db, who, tab, space)
    if not space_ids:
        return FeedPage(items=[], next_cursor=None, pinned=[])

    rows = (
        (
            await db.execute(
                feed_query(
                    db,
                    who,
                    tab=tab,
                    space_ids=space_ids,
                    exclude_pinned=split_pins,
                    tag=key,
                    post_type=post_type,
                    cursor=cursor,
                    limit=limit,
                )
            )
        )
        .scalars()
        .all()
    )
    next_cursor: str | None
    if tab == "top_week":
        page = list(rows[:limit])
        last = page[-1] if page else None
        next_cursor = (
            encode_scored_cursor(
                2 * last.helpful_votes + last.comment_count, last.created_at, last.id
            )
            if len(rows) > limit and last is not None
            else None
        )
    else:
        page, next_cursor = page_of(rows, limit, lambda p: (p.created_at, p.id))

    pinned: list[CommunityPost] = []
    if split_pins and cursor is None and space is not None:
        stmt = (
            select(CommunityPost)
            .where(
                _VISIBLE, CommunityPost.space_id == space.id, CommunityPost.pinned_at.is_not(None)
            )
            .order_by(CommunityPost.pinned_at.desc(), CommunityPost.id.desc())
            .limit(get_settings().COMMUNITY_PIN_LIMIT)
        )
        if key is not None:
            stmt = stmt.where(_has_tag(db, key))  # type: ignore[arg-type]
        if post_type is not None:
            stmt = stmt.where(CommunityPost.post_type == post_type)
        pinned = list((await db.execute(stmt)).scalars().all())

    built = await build_posts(db, who, [*pinned, *page])
    return FeedPage(
        items=built[len(pinned) :], next_cursor=next_cursor, pinned=built[: len(pinned)]
    )


async def trending_tags(
    db: AsyncSession, user: User, *, space_slug: str | None, limit: int
) -> TrendingTags:
    """The most used tags of the last seven days on posts the caller can
    read. ``tag`` is the most common spelling; ties go to the alphabetically
    first key so the order is stable."""
    who = await access.viewer(db, user)
    space = await _space_by_slug(db, space_slug, who) if space_slug else None
    space_ids = await _scope(db, who, "for_you", space)
    days = TRENDING_WINDOW.days
    if not space_ids:
        return TrendingTags(items=[], window_days=days)
    since = access.now() - TRENDING_WINDOW
    in_scope = (
        _VISIBLE,
        CommunityPost.space_id.in_(space_ids),
        CommunityPost.created_at >= since,
    )

    if db.get_bind().dialect.name == "postgresql":
        tag = func.jsonb_array_elements_text(CommunityPost.tags).table_valued("value").alias("t")
        key = func.lower(tag.c.value)
        uses = func.count()
        rows = (
            await db.execute(
                select(
                    key.label("key"),
                    uses.label("uses"),
                    func.mode().within_group(tag.c.value).label("label"),
                )
                .select_from(CommunityPost)
                .join(tag, literal_column("true"))
                .where(*in_scope)
                .group_by(key)
                .order_by(uses.desc(), key)
                .limit(limit)
            )
        ).all()
        items = [TrendingTag(tag=r.label, key=r.key, post_count=r.uses) for r in rows]
        return TrendingTags(items=items, window_days=days)

    # SQLite (tests): count in Python.
    counts: Counter[str] = Counter()
    spellings: dict[str, Counter[str]] = defaultdict(Counter)
    for tags in (await db.execute(select(CommunityPost.tags).where(*in_scope))).scalars():
        for t in set(tags or []):
            counts[t.lower()] += 1
            spellings[t.lower()][t] += 1
    top = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:limit]
    items = [
        TrendingTag(
            tag=sorted(spellings[k].items(), key=lambda kv: (-kv[1], kv[0]))[0][0],
            key=k,
            post_count=n,
        )
        for k, n in top
    ]
    return TrendingTags(items=items, window_days=days)
