"""Community reactions, bookmarks and view counting (Step 10d).

Two kinds (D9): ``helpful`` (a public count on posts and comments) and
``bookmark`` (private, posts only). One per user, kind and target, enforced
by partial unique indexes. PUT adds and DELETE removes; both are
idempotent.

Counters are race-safe without locks: the insert is ``ON CONFLICT DO
NOTHING RETURNING id`` and the delete ``RETURNING id``, so only the request
that really changed a row moves ``helpful_votes`` (atomic ``UPDATE ...
SET n = n + 1`` in the same transaction). Two concurrent votes from one
member count once; votes from N members count N.

Helpful votes on your own content are refused (409 OWN_CONTENT). They also
need a verified email, an unlocked post and a live space. Bookmarks work on
any post you can read (they are private and change nothing others see).

Views (D12): ``POST /posts/{id}/views`` counts one view per signed-in
viewer, post and UTC day (unique index; a repeat is a silent no-op). The
author's own views are not counted. The log keeps viewer ids and dates
only; a 90-day purge is an open item for legal review.
"""

import uuid

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cursor import decode_cursor, keyset_filter, keyset_order, page_of
from app.core.exceptions import OWN_CONTENT, AppException, conflict
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityPost,
    CommunityPostView,
    CommunityReaction,
    ReactionKind,
)
from app.models.user import User
from app.schemas.community import MyCommunityStats, PostPage, ReactionState
from app.services import community_access as access
from app.services.auth_service import require_verified
from app.services.community_post_service import build_posts


def _own() -> AppException:
    return conflict("You cannot mark your own content as helpful.", OWN_CONTENT)


async def _bump(db: AsyncSession, model: type, target_id: uuid.UUID, delta: int) -> int:
    stmt = (
        update(model)
        .where(model.id == target_id)  # type: ignore[attr-defined]
        .values(helpful_votes=model.helpful_votes + delta)  # type: ignore[attr-defined]
        .returning(model.helpful_votes)  # type: ignore[attr-defined]
    )
    if delta < 0:
        stmt = stmt.where(model.helpful_votes > 0)  # type: ignore[attr-defined]
    new = (await db.execute(stmt)).scalar_one_or_none()
    if new is None:
        new = await db.scalar(
            select(model.helpful_votes).where(model.id == target_id)  # type: ignore[attr-defined]
        )
    return int(new or 0)


async def _toggle(
    db: AsyncSession,
    user: User,
    *,
    kind: ReactionKind,
    on: bool,
    post_id: uuid.UUID | None = None,
    comment_id: uuid.UUID | None = None,
) -> bool:
    """Insert or delete one reaction row; True when a row really changed."""
    if on:
        new = (
            await db.execute(
                access.insert_ignore(db, CommunityReaction)
                .values(
                    id=uuid.uuid4(),
                    user_id=user.id,
                    post_id=post_id,
                    comment_id=comment_id,
                    kind=kind.value,
                    created_at=access.now(),
                )
                .on_conflict_do_nothing()
                .returning(CommunityReaction.id)
            )
        ).scalar_one_or_none()
        return new is not None
    target = (
        CommunityReaction.post_id == post_id
        if post_id is not None
        else CommunityReaction.comment_id == comment_id
    )
    gone = (
        await db.execute(
            delete(CommunityReaction)
            .where(CommunityReaction.user_id == user.id, CommunityReaction.kind == kind, target)
            .returning(CommunityReaction.id)
        )
    ).scalar_one_or_none()
    return gone is not None


async def react_post(
    db: AsyncSession, user: User, post_id: uuid.UUID, kind: ReactionKind, *, on: bool
) -> ReactionState:
    await access.limit_reactions(user)
    who = await access.viewer(db, user)
    post, space = await access.load_visible_post(db, post_id, who)
    if kind == ReactionKind.helpful:
        await require_verified(user)
        await access.require_not_muted(db, user)  # bookmarks are private: allowed
        if post.status not in VISIBLE_STATUSES:
            raise access.post_not_found()
        access.require_open(space)
        access.require_unlocked(post)
        if post.author_id == user.id:
            raise _own()
    changed = await _toggle(db, user, kind=kind, on=on, post_id=post.id)
    votes: int | None = None
    if kind == ReactionKind.helpful:
        votes = (
            await _bump(db, CommunityPost, post.id, +1 if on else -1)
            if changed
            else post.helpful_votes
        )
    await db.commit()
    return ReactionState(target_id=post.id, kind=kind, active=on, helpful_votes=votes)


async def react_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, *, on: bool
) -> ReactionState:
    await access.limit_reactions(user)
    await require_verified(user)
    await access.require_not_muted(db, user)
    who = await access.viewer(db, user)
    c = await db.get(CommunityComment, comment_id)
    if c is None or c.deleted_at is not None or c.status not in VISIBLE_STATUSES:
        raise access.comment_not_found()
    try:
        post, space = await access.load_visible_post(db, c.post_id, who)
    except AppException as exc:
        raise access.comment_not_found() from exc
    access.require_open(space)
    access.require_unlocked(post)
    if c.author_id == user.id:
        raise _own()
    changed = await _toggle(db, user, kind=ReactionKind.helpful, on=on, comment_id=c.id)
    votes = (
        await _bump(db, CommunityComment, c.id, +1 if on else -1) if changed else c.helpful_votes
    )
    await db.commit()
    return ReactionState(target_id=c.id, kind=ReactionKind.helpful, active=on, helpful_votes=votes)


async def my_bookmarks(db: AsyncSession, user: User, *, cursor: str | None, limit: int) -> PostPage:
    """Bookmarked posts I can still read, most recently saved first. The
    cursor is on the bookmark's time, not the post's."""
    who = await access.viewer(db, user)
    space_ids = await access.enterable_space_ids(db, who)
    after = decode_cursor(cursor)
    rows = (
        await db.execute(
            select(CommunityReaction, CommunityPost)
            .join(CommunityPost, CommunityPost.id == CommunityReaction.post_id)
            .where(
                CommunityReaction.user_id == user.id,
                CommunityReaction.kind == ReactionKind.bookmark,
                CommunityPost.deleted_at.is_(None),
                CommunityPost.space_id.in_(space_ids),
                CommunityPost.status.in_(VISIBLE_STATUSES) | (CommunityPost.author_id == user.id),
                keyset_filter(
                    CommunityReaction.created_at, CommunityReaction.id, after, descending=True
                ),
            )
            .order_by(
                *keyset_order(CommunityReaction.created_at, CommunityReaction.id, descending=True)
            )
            .limit(limit + 1)
        )
    ).all()
    page, next_cursor = page_of(rows, limit, lambda r: (r[0].created_at, r[0].id))
    items = await build_posts(db, who, [post for _, post in page])
    return PostPage(items=items, next_cursor=next_cursor)


async def record_view(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    await access.limit_views(user)
    who = await access.viewer(db, user)
    post, _ = await access.load_visible_post(db, post_id, who)
    if post.author_id == user.id:
        return
    stamp = access.now()
    new = (
        await db.execute(
            access.insert_ignore(db, CommunityPostView)
            .values(post_id=post.id, viewer_id=user.id, view_date=stamp.date(), created_at=stamp)
            .on_conflict_do_nothing()
            .returning(CommunityPostView.id)
        )
    ).scalar_one_or_none()
    if new is not None:
        await db.execute(
            update(CommunityPost)
            .where(CommunityPost.id == post.id)
            .values(view_count=CommunityPost.view_count + 1)
        )
    await db.commit()


async def my_stats(db: AsyncSession, user: User) -> MyCommunityStats:
    """Two indexed aggregates over my own rows (author indexes on both tables)."""
    post_votes = await db.scalar(
        select(func.coalesce(func.sum(CommunityPost.helpful_votes), 0)).where(
            CommunityPost.author_id == user.id, CommunityPost.deleted_at.is_(None)
        )
    )
    comment_votes = await db.scalar(
        select(func.coalesce(func.sum(CommunityComment.helpful_votes), 0)).where(
            CommunityComment.author_id == user.id, CommunityComment.deleted_at.is_(None)
        )
    )
    accepted = await db.scalar(
        select(func.count())
        .select_from(CommunityPost)
        .join(CommunityComment, CommunityComment.id == CommunityPost.accepted_comment_id)
        .where(
            CommunityComment.author_id == user.id,
            CommunityComment.deleted_at.is_(None),
            CommunityPost.deleted_at.is_(None),
        )
    )
    return MyCommunityStats(
        helpful_votes_received=int(post_votes or 0) + int(comment_votes or 0),
        accepted_answers=int(accepted or 0),
    )
