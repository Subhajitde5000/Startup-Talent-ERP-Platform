"""Community reactions, bookmarks and views (Step 10d).

- One reaction per user, kind and target (two partial unique indexes).
  PUT is idempotent; a racing double-PUT loses the insert on the unique
  index and is treated as "already there", so a counter can never move
  twice for one user.
- ``helpful`` moves the target's ``helpful_votes`` in the same
  transaction; ``insightful``/``celebrate`` are stored without a counter
  (nothing in the UI shows their totals yet).
- Bookmarks are the ``bookmark`` reaction kind on posts (schema.sql),
  with their own endpoints and a keyset-paginated list.
- Views: one ``community_post_views`` row per signed-in viewer per post
  per ``COMMUNITY_VIEW_DEDUP_MINUTES``, plus a per-minute rate limit.
- Reactions on a locked post stay allowed (plan decision 11).
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityPost,
    CommunityPostView,
    CommunityReaction,
    CommunitySpace,
    PostType,
    ReactionKind,
)
from app.models.user import User, UserRole
from app.schemas.community import BookmarkPage, BookmarkRead, VoteKind
from app.services import community_comment_service as comments
from app.services import community_post_service as posts
from app.services import community_space_service as spaces
from app.services.community_comment_service import decode_cursor, encode_cursor

_VISIBLE = [s.value for s in VISIBLE_STATUSES]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def _reaction_guard(user: User) -> None:
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "reaction", get_settings().COMMUNITY_REACTION_LIMIT)


async def _insert_reaction(db: AsyncSession, reaction: CommunityReaction) -> bool:
    """True when the row is new; False when the unique index says the user
    already reacted (repeated PUT or a racing request)."""
    try:
        async with db.begin_nested():
            db.add(reaction)
            await db.flush()
        return True
    except IntegrityError:
        return False


async def _find_reaction(
    db: AsyncSession,
    user: User,
    kind: str,
    *,
    post_id: uuid.UUID | None = None,
    comment_id: uuid.UUID | None = None,
) -> CommunityReaction | None:
    target = (
        CommunityReaction.post_id == post_id
        if post_id is not None
        else CommunityReaction.comment_id == comment_id
    )
    return (
        await db.execute(
            select(CommunityReaction).where(
                CommunityReaction.user_id == user.id,
                CommunityReaction.kind == kind,
                target,
            )
        )
    ).scalar_one_or_none()


# ------------------------------------------------------------- post votes


async def add_post_reaction(
    db: AsyncSession, user: User, post_id: uuid.UUID, kind: VoteKind
) -> None:
    await _reaction_guard(user)
    roles = await spaces.held_roles(db, user)
    post, _ = await posts.visible_post_or_404(db, user, post_id, roles)
    created = await _insert_reaction(
        db, CommunityReaction(user_id=user.id, post_id=post.id, kind=kind)
    )
    if created and kind == ReactionKind.helpful.value:
        await posts.bump_helpful_votes(db, post.id, 1)
    await db.commit()


async def remove_post_reaction(
    db: AsyncSession, user: User, post_id: uuid.UUID, kind: VoteKind
) -> None:
    await _reaction_guard(user)
    roles = await spaces.held_roles(db, user)
    post, _ = await posts.visible_post_or_404(db, user, post_id, roles)
    row = await _find_reaction(db, user, kind, post_id=post.id)
    if row is not None:
        await db.delete(row)
        if kind == ReactionKind.helpful.value:
            await posts.bump_helpful_votes(db, post.id, -1)
    await db.commit()


# ---------------------------------------------------------- comment votes


async def add_comment_reaction(
    db: AsyncSession, user: User, comment_id: uuid.UUID, kind: VoteKind
) -> None:
    await _reaction_guard(user)
    roles = await spaces.held_roles(db, user)
    comment, _, _ = await comments.visible_comment_or_404(db, user, comment_id, roles)
    created = await _insert_reaction(
        db, CommunityReaction(user_id=user.id, comment_id=comment.id, kind=kind)
    )
    if created and kind == ReactionKind.helpful.value:
        await comments.bump_helpful_votes(db, comment.id, 1)
    await db.commit()


async def remove_comment_reaction(
    db: AsyncSession, user: User, comment_id: uuid.UUID, kind: VoteKind
) -> None:
    await _reaction_guard(user)
    roles = await spaces.held_roles(db, user)
    comment, _, _ = await comments.visible_comment_or_404(db, user, comment_id, roles)
    row = await _find_reaction(db, user, kind, comment_id=comment.id)
    if row is not None:
        await db.delete(row)
        if kind == ReactionKind.helpful.value:
            await comments.bump_helpful_votes(db, comment.id, -1)
    await db.commit()


# -------------------------------------------------------------- bookmarks


async def add_bookmark(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    await _reaction_guard(user)
    roles = await spaces.held_roles(db, user)
    post, _ = await posts.visible_post_or_404(db, user, post_id, roles)
    await _insert_reaction(
        db,
        CommunityReaction(user_id=user.id, post_id=post.id, kind=ReactionKind.bookmark.value),
    )
    await db.commit()


async def remove_bookmark(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    await _reaction_guard(user)
    roles = await spaces.held_roles(db, user)
    post, _ = await posts.visible_post_or_404(db, user, post_id, roles)
    row = await _find_reaction(db, user, ReactionKind.bookmark.value, post_id=post.id)
    if row is not None:
        await db.delete(row)
    await db.commit()


async def list_bookmarks(
    db: AsyncSession, user: User, *, limit: int, cursor: str | None
) -> BookmarkPage:
    """The caller's bookmarked posts, newest bookmark first. Posts that
    went invisible since (deleted, hidden, archived space, a lounge the
    caller's roles lost) are filtered out — access is re-checked per row."""
    roles = await spaces.held_roles(db, user)
    query = (
        select(CommunityReaction, CommunityPost, CommunitySpace, User)
        .join(CommunityPost, CommunityPost.id == CommunityReaction.post_id)
        .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
        .outerjoin(User, User.id == CommunityPost.author_id)
        .where(
            CommunityReaction.user_id == user.id,
            CommunityReaction.kind == ReactionKind.bookmark.value,
            CommunityPost.deleted_at.is_(None),
            CommunityPost.status.in_(_VISIBLE),
        )
        .order_by(CommunityReaction.created_at.desc(), CommunityReaction.id.desc())
        .limit(limit + 1)
    )
    if cursor is not None:
        before_created, before_id = decode_cursor(cursor)
        query = query.where(
            (CommunityReaction.created_at < before_created)
            | (
                (CommunityReaction.created_at == before_created)
                & (CommunityReaction.id < before_id)
            )
        )
    rows = (await db.execute(query)).all()
    has_more = len(rows) > limit
    rows = rows[:limit]
    items = []
    for reaction, post, space, author in rows:
        if not spaces.can_view(space, roles):
            continue
        anonymous = post.is_anonymous
        items.append(
            BookmarkRead(
                post_id=post.id,
                space_id=space.id,
                space_slug=space.slug,
                space_name=space.name,
                post_type=PostType(post.post_type),
                title=post.title,
                tags=list(post.tags or []),
                is_anonymous=anonymous,
                author=None if anonymous else spaces.author_card(author),
                author_role=None if anonymous else UserRole(post.author_role),
                helpful_votes=post.helpful_votes,
                comment_count=post.comment_count,
                post_created_at=post.created_at,
                bookmarked_at=reaction.created_at,
            )
        )
    next_cursor = None
    if has_more and rows:
        last = rows[-1][0]
        next_cursor = encode_cursor(last.created_at, last.id)
    return BookmarkPage(items=items, next_cursor=next_cursor, has_more=has_more)


# ------------------------------------------------------------------ views


async def record_view(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    """Deduplicated, throttled view logging; always returns silently when
    the view was already counted inside the dedup window."""
    await spaces.enforce_write_limits(user, "view", get_settings().COMMUNITY_VIEW_LIMIT)
    roles = await spaces.held_roles(db, user)
    post, _ = await posts.visible_post_or_404(db, user, post_id, roles)
    window = timedelta(minutes=get_settings().COMMUNITY_VIEW_DEDUP_MINUTES)
    last = (
        await db.execute(
            select(CommunityPostView.created_at)
            .where(
                CommunityPostView.post_id == post.id,
                CommunityPostView.viewer_id == user.id,
            )
            .order_by(CommunityPostView.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if last is not None and _now() - _aware(last) < window:
        return
    db.add(CommunityPostView(post_id=post.id, viewer_id=user.id))
    await db.commit()
