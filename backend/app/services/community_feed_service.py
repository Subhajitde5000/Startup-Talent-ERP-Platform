"""Community feed and discovery (Step 10e).

- Cursor pagination only, never offset, no whole-table counts.
- Tabs (documented, plan D2):
  * ``for-you``   — newest posts across every space the caller's roles
                    may see (open spaces + their lounges).
  * ``following`` — newest posts in the spaces the caller joined.
  * ``unanswered``— questions with zero comments.
  * ``top``       — posts of the last 7 days ordered by the documented
                    score ``helpful_votes*3 + comment_count*2`` (keyset
                    on ``(score, created_at, id)``; the score of a row
                    can move between pages, which keyset tolerates).
- ``space={slug}`` narrows to one visible space; pinned posts come back
  in a separate small ``pinned`` array and stay out of the cursor stream
  (plan D6). ``tag=`` filters case-insensitively on the JSON tag text —
  portable across SQLite and PostgreSQL; the GIN index from 0075 serves
  the 13e search work.
- Trending tags (plan D2): tag counts over the newest visible posts of
  the last 7 days, scan bounded to ``_TRENDING_SCAN_CAP`` rows.
- The ``reported`` tab of the UI is the 10h moderation view, not here.
"""

import base64
import binascii
import uuid
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import cast

from sqlalchemy import ColumnElement, String, func, or_, select
from sqlalchemy import cast as sa_cast
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import not_found, validation_error
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityPost,
    CommunityPostParticipant,
    CommunityReaction,
    CommunitySpace,
    CommunitySpaceMember,
    PostType,
    ReactionKind,
)
from app.models.user import User
from app.schemas.community import (
    FeedPage,
    FeedTab,
    MyCommunityStatsOut,
    PostRead,
    TrendingTagRead,
    TrendingTagsOut,
    VoteKind,
)
from app.services import community_poll_service as polls
from app.services import community_space_service as spaces
from app.services.community_post_service import build_post_read

_VISIBLE = [s.value for s in VISIBLE_STATUSES]

TOP_WINDOW_DAYS = 7
TRENDING_WINDOW_DAYS = 7
_TRENDING_SCAN_CAP = 1_000
_PINNED_CAP = 5


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


# ----------------------------------------------------------------- cursors
# Two shapes: "<iso>|<id>" for the time-ordered tabs and
# "t|<score>|<iso>|<id>" for the top tab. Both urlsafe base64.


def _encode_time_cursor(created_at: datetime, row_id: uuid.UUID) -> str:
    raw = f"{_aware(created_at).isoformat()}|{row_id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def _decode_time_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        created_raw, id_raw = raw.split("|", 1)
        return datetime.fromisoformat(created_raw), uuid.UUID(id_raw)
    except (ValueError, binascii.Error):
        raise validation_error("Invalid cursor.") from None


def _encode_top_cursor(score: int, created_at: datetime, row_id: uuid.UUID) -> str:
    raw = f"t|{score}|{_aware(created_at).isoformat()}|{row_id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def _decode_top_cursor(cursor: str) -> tuple[int, datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        marker, score_raw, created_raw, id_raw = raw.split("|", 3)
        if marker != "t":
            raise ValueError
        return int(score_raw), datetime.fromisoformat(created_raw), uuid.UUID(id_raw)
    except (ValueError, binascii.Error):
        raise validation_error("Invalid cursor.") from None


# ----------------------------------------------------------------- scopes


async def _visible_space_map(db: AsyncSession, roles: set[str]) -> dict[uuid.UUID, CommunitySpace]:
    """Every space the caller's roles may see (spaces are few)."""
    rows = (await db.execute(select(CommunitySpace))).scalars().all()
    return {s.id: s for s in rows if spaces.can_view(s, roles)}


async def _joined_space_ids(db: AsyncSession, user: User) -> set[uuid.UUID]:
    rows = await db.execute(
        select(CommunitySpaceMember.space_id).where(CommunitySpaceMember.user_id == user.id)
    )
    return set(rows.scalars())


def _tag_filter(tag: str) -> ColumnElement[bool]:
    """Case-insensitive containment on the JSON text. Tags are validated
    to ``[A-Za-z0-9_-]{1,30}`` at write time, so the quoted form below
    cannot be confused by escapes."""
    needle = f'%"{tag.casefold()}"%'
    return func.lower(sa_cast(CommunityPost.tags, String)).like(needle)


def _search_filter(query_text: str) -> ColumnElement[bool]:
    term = f"%{query_text.strip().casefold()}%"
    return or_(
        func.lower(CommunityPost.title).like(term),
        func.lower(CommunityPost.content).like(term),
        func.lower(sa_cast(CommunityPost.tags, String)).like(term),
    )


# ----------------------------------------------------------------- viewer batch


async def _viewer_state_many(
    db: AsyncSession, user: User, post_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[list[VoteKind], bool]]:
    """One query for the caller's reactions over a page of posts."""
    state: dict[uuid.UUID, tuple[list[VoteKind], bool]] = {pid: ([], False) for pid in post_ids}
    if not post_ids:
        return state
    rows = await db.execute(
        select(CommunityReaction.post_id, CommunityReaction.kind).where(
            CommunityReaction.user_id == user.id,
            CommunityReaction.post_id.in_(post_ids),
        )
    )
    for post_id, kind in rows.all():
        if post_id is None:  # comment reactions carry no post_id
            continue
        votes, bookmarked = state[post_id]
        if kind == ReactionKind.bookmark.value:
            state[post_id] = (votes, True)
        else:
            votes.append(cast("VoteKind", kind))
    return state


async def _authors_many(
    db: AsyncSession, posts_page: list[CommunityPost]
) -> dict[uuid.UUID, User]:
    wanted = {p.author_id for p in posts_page if p.author_id is not None and not p.is_anonymous}
    if not wanted:
        return {}
    rows = await db.execute(select(User).where(User.id.in_(wanted)))
    return {u.id: u for u in rows.scalars()}


async def _participation_many(
    db: AsyncSession, user: User, post_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[int, bool]]:
    """Batch participant counts + caller membership for a page of posts."""
    counts: dict[uuid.UUID, int] = dict.fromkeys(post_ids, 0)
    if not post_ids:
        return {}
    count_rows = await db.execute(
        select(CommunityPostParticipant.post_id, func.count())
        .where(CommunityPostParticipant.post_id.in_(post_ids))
        .group_by(CommunityPostParticipant.post_id)
    )
    for post_id, cnt in count_rows.all():
        counts[post_id] = int(cnt or 0)
    joined_rows = await db.execute(
        select(CommunityPostParticipant.post_id).where(
            CommunityPostParticipant.user_id == user.id,
            CommunityPostParticipant.post_id.in_(post_ids),
        )
    )
    joined = set(joined_rows.scalars())
    return {pid: (counts[pid], pid in joined) for pid in post_ids}


# Public: the profile service (community_profile_service) reuses this batch
# builder for a member's post list.
async def build_post_items(
    db: AsyncSession,
    user: User,
    posts_page: list[CommunityPost],
    space_map: dict[uuid.UUID, CommunitySpace],
) -> list[PostRead]:
    post_ids = [p.id for p in posts_page]
    authors = await _authors_many(db, posts_page)
    viewer = await _viewer_state_many(db, user, post_ids)
    participants = await _participation_many(db, user, post_ids)
    poll_reads = await polls.poll_reads_for_posts(db, user, [(p, None) for p in posts_page])
    items: list[PostRead] = []
    for post in posts_page:
        my_reactions, bookmarked = viewer[post.id]
        part_count, is_joined = participants[post.id]
        items.append(
            build_post_read(
                post,
                space_map[post.space_id],
                authors.get(post.author_id) if post.author_id else None,
                user,
                my_reactions=my_reactions,
                is_bookmarked=bookmarked,
                participant_count=part_count,
                is_joined=is_joined,
                poll=poll_reads.get(post.id),
            )
        )
    await spaces.enrich_author_cards(db, [item.author for item in items])
    return items


# ------------------------------------------------------------------- feed


async def get_feed(
    db: AsyncSession,
    user: User,
    *,
    tab: FeedTab,
    space_slug: str | None,
    tag: str | None,
    q: str | None = None,
    limit: int,
    cursor: str | None,
) -> FeedPage:
    # Validate the cursor up front so a garbage cursor is a 422 even
    # when the scope turns out empty.
    top_after: tuple[int, datetime, uuid.UUID] | None = None
    time_after: tuple[datetime, uuid.UUID] | None = None
    if cursor is not None:
        if tab == "top":
            top_after = _decode_top_cursor(cursor)
        else:
            time_after = _decode_time_cursor(cursor)

    roles = await spaces.held_roles(db, user)
    space_map = await _visible_space_map(db, roles)

    scope_ids = set(space_map)
    if space_slug is not None:
        wanted = next((s for s in space_map.values() if s.slug == space_slug), None)
        if wanted is None:
            raise not_found("Space not found.")
        scope_ids = {wanted.id}
    if tab == "following":
        scope_ids &= await _joined_space_ids(db, user)

    if not scope_ids:
        return FeedPage(items=[], next_cursor=None, has_more=False, pinned=[])

    conditions: list[ColumnElement[bool]] = [
        CommunityPost.space_id.in_(scope_ids),
        CommunityPost.deleted_at.is_(None),
        CommunityPost.status.in_(_VISIBLE),
    ]
    if tag is not None:
        conditions.append(_tag_filter(tag))
    if q is not None and q.strip():
        conditions.append(_search_filter(q))
    if tab == "unanswered":
        conditions.append(CommunityPost.post_type == PostType.question.value)
        conditions.append(CommunityPost.comment_count == 0)
    if tab == "joined":
        conditions.append(CommunityPost.post_type == PostType.discussion.value)
        conditions.append(
            CommunityPost.id.in_(
                select(CommunityPostParticipant.post_id).where(
                    CommunityPostParticipant.user_id == user.id
                )
            )
        )

    # Pinned posts: separate array in single-space view only (plan D6).
    pinned_items: list[PostRead] = []
    if space_slug is not None and cursor is None:
        pinned_rows = (
            (
                await db.execute(
                    select(CommunityPost)
                    .where(*conditions, CommunityPost.pinned_at.is_not(None))
                    .order_by(CommunityPost.pinned_at.desc())
                    .limit(_PINNED_CAP)
                )
            )
            .scalars()
            .all()
        )
        pinned_items = await build_post_items(db, user, list(pinned_rows), space_map)
    if space_slug is not None:
        conditions.append(CommunityPost.pinned_at.is_(None))

    if tab == "top":
        window_start = _now() - timedelta(days=TOP_WINDOW_DAYS)
        conditions.append(CommunityPost.created_at >= window_start)
        score = CommunityPost.helpful_votes * 3 + CommunityPost.comment_count * 2
        top_query = (
            select(CommunityPost, score.label("score"))
            .where(*conditions)
            .order_by(score.desc(), CommunityPost.created_at.desc(), CommunityPost.id.desc())
            .limit(limit + 1)
        )
        if top_after is not None:
            after_score, after_created, after_id = top_after
            top_query = top_query.where(
                (score < after_score)
                | (
                    (score == after_score)
                    & (
                        (CommunityPost.created_at < after_created)
                        | (
                            (CommunityPost.created_at == after_created)
                            & (CommunityPost.id < after_id)
                        )
                    )
                )
            )
        rows = (await db.execute(top_query)).all()
        has_more = len(rows) > limit
        rows = rows[:limit]
        posts_page = [post for post, _ in rows]
        next_cursor = None
        if has_more and rows:
            last_post, last_score = rows[-1]
            next_cursor = _encode_top_cursor(int(last_score), last_post.created_at, last_post.id)
    else:
        query = (
            select(CommunityPost)
            .where(*conditions)
            .order_by(CommunityPost.created_at.desc(), CommunityPost.id.desc())
            .limit(limit + 1)
        )
        if time_after is not None:
            after_created, after_id = time_after
            query = query.where(
                (CommunityPost.created_at < after_created)
                | (
                    (CommunityPost.created_at == after_created)
                    & (CommunityPost.id < after_id)
                )
            )
        posts_page = list((await db.execute(query)).scalars().all())
        has_more = len(posts_page) > limit
        posts_page = posts_page[:limit]
        next_cursor = None
        if has_more and posts_page:
            last = posts_page[-1]
            next_cursor = _encode_time_cursor(last.created_at, last.id)

    items = await build_post_items(db, user, posts_page, space_map)
    return FeedPage(items=items, next_cursor=next_cursor, has_more=has_more, pinned=pinned_items)


# -------------------------------------------------------------- trending


async def trending_tags(db: AsyncSession, user: User, *, limit: int) -> TrendingTagsOut:
    """Tag counts over the newest visible posts of the trending window.
    The scan is bounded (newest ``_TRENDING_SCAN_CAP`` rows) so a huge
    week can never turn this into a full-table pass."""
    roles = await spaces.held_roles(db, user)
    space_map = await _visible_space_map(db, roles)
    if not space_map:
        return TrendingTagsOut(items=[], window_days=TRENDING_WINDOW_DAYS)

    window_start = _now() - timedelta(days=TRENDING_WINDOW_DAYS)
    rows = (
        await db.execute(
            select(CommunityPost.tags)
            .where(
                CommunityPost.space_id.in_(set(space_map)),
                CommunityPost.deleted_at.is_(None),
                CommunityPost.status.in_(_VISIBLE),
                CommunityPost.created_at >= window_start,
            )
            .order_by(CommunityPost.created_at.desc())
            .limit(_TRENDING_SCAN_CAP)
        )
    ).scalars()

    counts: Counter[str] = Counter()
    display: dict[str, str] = {}
    for tags in rows:
        for raw in tags or []:
            key = str(raw).casefold()
            counts[key] += 1
            display.setdefault(key, str(raw))
    items = [
        TrendingTagRead(tag=display[key], count=count)
        for key, count in counts.most_common(limit)
    ]
    return TrendingTagsOut(items=items, window_days=TRENDING_WINDOW_DAYS)


# ------------------------------------------------------------ 10e my stats


async def my_stats(db: AsyncSession, user: User) -> MyCommunityStatsOut:
    """Contribution counters for the sidebar persona card.

    - ``helpful_votes_received``: sum of the denormalized ``helpful_votes``
      counters over the caller's visible posts and comments.
    - ``accepted_answers``: the caller's visible comments marked accepted.

    Hidden/removed/soft-deleted content never counts, matching what other
    members can actually see.
    """
    post_votes = await db.scalar(
        select(func.coalesce(func.sum(CommunityPost.helpful_votes), 0)).where(
            CommunityPost.author_id == user.id,
            CommunityPost.deleted_at.is_(None),
            CommunityPost.status.in_(_VISIBLE),
        )
    )
    comment_votes = await db.scalar(
        select(func.coalesce(func.sum(CommunityComment.helpful_votes), 0)).where(
            CommunityComment.author_id == user.id,
            CommunityComment.deleted_at.is_(None),
            CommunityComment.status.in_(_VISIBLE),
        )
    )
    accepted = await db.scalar(
        select(func.count())
        .select_from(CommunityComment)
        .where(
            CommunityComment.author_id == user.id,
            CommunityComment.is_accepted.is_(True),
            CommunityComment.deleted_at.is_(None),
            CommunityComment.status.in_(_VISIBLE),
        )
    )
    return MyCommunityStatsOut(
        helpful_votes_received=int(post_votes or 0) + int(comment_votes or 0),
        accepted_answers=int(accepted or 0),
    )
