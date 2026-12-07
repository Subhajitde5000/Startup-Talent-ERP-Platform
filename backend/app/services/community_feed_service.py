"""Community feed and discovery (Step 10e, plan D2-D8).

One list, four tabs, always limited to published and flagged posts in the
spaces the caller can enter (a lounge stays invisible to outsiders):

- ``for_you`` (D2): every space you can enter, newest first. There is no
  ranking engine, so nothing pretends to be personal.
- ``following``: only the spaces you joined, newest first.
- ``unanswered`` (D3): questions without an accepted answer that are not
  locked, newest first. The right rail's "questions to help with" card
  uses this tab with ``limit=3`` (D8).
- ``top``: posts from the last 7 days, most helpful votes first, then
  newest. Its cursor carries the vote count (see ``app/core/cursor.py``).

Filters: ``space`` (slug; 404 for an unknown space or a lounge you cannot
enter), ``tag`` (exact, lower-case; D6) and ``post_type``. With ``space``
set on the ``for_you`` tab, the space's pinned posts come back once in
``pinned`` on the first page and are left out of ``items`` (D5).

Every list is keyset-paginated (never offset) and nothing counts the whole
table. ``community_posts_recent_idx``, ``community_posts_feed_idx``,
``community_posts_unanswered_idx`` and the GIN tag index serve these
queries; ``test_community_feed_perf.py`` times them on 100k posts.

Trending tags (D7): over posts created in the last 7 days that you can
see, a tag's score is ``posts + helpful votes + comments`` of those posts.
Computed live, no cache.
"""

import uuid
from collections.abc import Sequence
from datetime import timedelta

from sqlalchemy import ColumnElement, func, literal, select, true, type_coerce
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import (
    decode_cursor,
    decode_ranked_cursor,
    keyset_filter,
    keyset_order,
    page_of,
    ranked_filter,
    ranked_page_of,
)
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityPost,
    CommunitySpace,
    CommunitySpaceMember,
    PostType,
)
from app.models.user import User
from app.schemas.community import (
    CommunityFeedPage,
    CommunityFeedTab,
    CommunityTrendingTag,
    CommunityTrendingTags,
)
from app.services import community_access as access
from app.services.community_post_service import build_posts

TOP_WINDOW = timedelta(days=7)
TRENDING_WINDOW_DAYS = 7


def _const(value: str) -> ColumnElement[str]:
    """A constant rendered into the SQL text, not sent as a parameter, so
    PostgreSQL can match the partial indexes (``status IN ('published',
    'flagged')``, ``post_type = 'question'``) even with a generic plan of a
    reused prepared statement."""
    return literal(value, literal_execute=True)


def _visible() -> list[ColumnElement[bool]]:
    return [
        CommunityPost.status.in_([_const(str(s)) for s in VISIBLE_STATUSES]),
        CommunityPost.deleted_at.is_(None),
    ]


def _is_pg(db: AsyncSession) -> bool:
    return db.get_bind().dialect.name == "postgresql"


def has_tag(db: AsyncSession, tag: str) -> ColumnElement[bool]:
    """``tags`` contains ``tag`` (stored lower-case). PostgreSQL uses
    ``@>`` (GIN index); SQLite, which runs the tests, ``json_each``."""
    if _is_pg(db):
        return type_coerce(CommunityPost.tags, JSONB).contains([tag])
    elems = func.json_each(CommunityPost.tags).table_valued("value")
    return select(literal(1)).select_from(elems).where(elems.c.value == tag).exists()


async def _scope(
    db: AsyncSession, who: access.Viewer, space_slug: str | None
) -> tuple[list[uuid.UUID], CommunitySpace | None]:
    if space_slug is None:
        return await access.enterable_space_ids(db, who), None
    space = await db.scalar(select(CommunitySpace).where(CommunitySpace.slug == space_slug))
    space = access.require_access(space, who)
    return [space.id], space


async def _joined(db: AsyncSession, user_id: uuid.UUID) -> set[uuid.UUID]:
    rows = await db.execute(
        select(CommunitySpaceMember.space_id).where(CommunitySpaceMember.user_id == user_id)
    )
    return set(rows.scalars())


def normalise_tag(tag: str | None) -> str | None:
    if tag is None:
        return None
    return tag.strip().lstrip("#").strip().lower() or None


async def list_feed(
    db: AsyncSession,
    user: User,
    *,
    tab: CommunityFeedTab,
    space_slug: str | None,
    tag: str | None,
    post_type: PostType | None,
    cursor: str | None,
    limit: int,
) -> CommunityFeedPage:
    who = await access.viewer(db, user)
    space_ids, space = await _scope(db, who, space_slug)
    if tab == CommunityFeedTab.following:
        joined = await _joined(db, user.id)
        space_ids = [s for s in space_ids if s in joined]
    if not space_ids:
        return CommunityFeedPage(items=[], next_cursor=None)

    conds: list[ColumnElement[bool]] = [CommunityPost.space_id.in_(space_ids), *_visible()]
    if post_type is not None:
        conds.append(CommunityPost.post_type == post_type)
    wanted_tag = normalise_tag(tag)
    if wanted_tag is not None:
        conds.append(has_tag(db, wanted_tag))
    if tab == CommunityFeedTab.unanswered:
        conds += [
            CommunityPost.post_type == _const(PostType.question.value),
            CommunityPost.accepted_comment_id.is_(None),
            CommunityPost.locked_at.is_(None),
        ]

    pinned_rows: Sequence[CommunityPost] = []
    if space is not None and tab == CommunityFeedTab.for_you:
        if not cursor:
            pinned_rows = (
                (
                    await db.execute(
                        select(CommunityPost)
                        .where(*conds, CommunityPost.pinned_at.is_not(None))
                        .order_by(CommunityPost.pinned_at.desc(), CommunityPost.id.desc())
                        .limit(get_settings().COMMUNITY_PIN_LIMIT)
                    )
                )
                .scalars()
                .all()
            )
        conds.append(CommunityPost.pinned_at.is_(None))

    if tab == CommunityFeedTab.top:
        after_ranked = decode_ranked_cursor(cursor)
        conds += [
            CommunityPost.created_at >= access.now() - TOP_WINDOW,
            ranked_filter(
                CommunityPost.helpful_votes,
                CommunityPost.created_at,
                CommunityPost.id,
                after_ranked,
            ),
        ]
        rows = (
            (
                await db.execute(
                    select(CommunityPost)
                    .where(*conds)
                    .order_by(
                        CommunityPost.helpful_votes.desc(),
                        CommunityPost.created_at.desc(),
                        CommunityPost.id.desc(),
                    )
                    .limit(limit + 1)
                )
            )
            .scalars()
            .all()
        )
        page, next_cursor = ranked_page_of(
            rows, limit, lambda p: (p.helpful_votes, p.created_at, p.id)
        )
    else:
        after = decode_cursor(cursor)
        conds.append(
            keyset_filter(CommunityPost.created_at, CommunityPost.id, after, descending=True)
        )
        rows = (
            (
                await db.execute(
                    select(CommunityPost)
                    .where(*conds)
                    .order_by(
                        *keyset_order(CommunityPost.created_at, CommunityPost.id, descending=True)
                    )
                    .limit(limit + 1)
                )
            )
            .scalars()
            .all()
        )
        page, next_cursor = page_of(rows, limit, lambda p: (p.created_at, p.id))

    reads = await build_posts(db, who, [*pinned_rows, *page])
    return CommunityFeedPage(
        pinned=reads[: len(pinned_rows)],
        items=reads[len(pinned_rows) :],
        next_cursor=next_cursor,
    )


async def trending_tags(
    db: AsyncSession, user: User, *, space_slug: str | None, limit: int
) -> CommunityTrendingTags:
    who = await access.viewer(db, user)
    space_ids, _ = await _scope(db, who, space_slug)
    if not space_ids:
        return CommunityTrendingTags(items=[], window_days=TRENDING_WINDOW_DAYS)
    fn = func.jsonb_array_elements_text if _is_pg(db) else func.json_each
    elems = fn(CommunityPost.tags).table_valued("value")
    tag_col = elems.c.value
    score = func.sum(1 + CommunityPost.helpful_votes + CommunityPost.comment_count)
    posts = func.count(CommunityPost.id)
    rows = await db.execute(
        select(tag_col, score, posts)
        .select_from(CommunityPost)
        .join(elems, true())
        .where(
            CommunityPost.space_id.in_(space_ids),
            *_visible(),
            CommunityPost.created_at >= access.now() - timedelta(days=TRENDING_WINDOW_DAYS),
        )
        .group_by(tag_col)
        .order_by(score.desc(), posts.desc(), tag_col)
        .limit(limit)
    )
    return CommunityTrendingTags(
        items=[
            CommunityTrendingTag(tag=str(t), score=int(sc or 0), post_count=int(n or 0))
            for t, sc, n in rows
        ],
        window_days=TRENDING_WINDOW_DAYS,
    )
