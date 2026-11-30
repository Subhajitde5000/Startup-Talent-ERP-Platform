"""Step 10c: helpful votes and bookmarks (D12).

- ``helpful`` works on posts and comments. It is public and counted
  (``helpful_votes``), so it follows the writer rules (active account,
  verified email, live space) and nobody can mark their own content.
- ``bookmark`` works on posts only and is private: no public counter, and
  only space access is needed (archived spaces can still be bookmarked).
- PUT turns a reaction on and DELETE turns it off; both are idempotent. The
  counter moves only when a row was really inserted or deleted, by an atomic
  UPDATE in the same transaction, so double clicks and races cannot drift
  it (the unique indexes settle concurrent inserts).
- Targets follow the read rules: anything the caller cannot see is a 404.
- "My bookmarks" is keyset-paginated, newest bookmark first, and leaves out
  posts that were deleted, moderated or whose space the caller can no
  longer see.
"""

import uuid
from typing import Any, cast

from sqlalchemy import delete, select, tuple_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import decode_cursor, encode_cursor
from app.core.exceptions import forbidden
from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunityReaction,
    CommunitySpace,
    PostStatus,
    ReactionKind,
)
from app.models.user import User
from app.schemas.community import CommunityFeedPage, CommunityReactionRead
from app.services.community_comment_service import visible_comment
from app.services.community_post_service import post_reads, rate_limit, visible_post
from app.services.community_space_service import active_roles, can_access, require_writer

_BOOKMARKS = "bookmarks"


async def _limit(user: User) -> None:
    settings = get_settings()
    await rate_limit(
        user,
        "community_reaction",
        settings.COMMUNITY_REACTION_LIMIT,
        settings.COMMUNITY_REACTION_WINDOW_SECONDS,
        "Too many reactions. Please slow down.",
    )


async def _toggle(
    db: AsyncSession,
    user: User,
    kind: ReactionKind,
    on: bool,
    *,
    post_id: uuid.UUID | None = None,
    comment_id: uuid.UUID | None = None,
) -> bool:
    """Insert or delete the caller's row; True when a row really changed."""
    if on:
        db.add(
            CommunityReaction(
                user_id=user.id, post_id=post_id, comment_id=comment_id, kind=kind.value
            )
        )
        try:
            await db.flush()
        except IntegrityError:
            # Already on (or a concurrent request won the insert).
            await db.rollback()
            await db.refresh(user)
            return False
        return True
    target = (
        CommunityReaction.post_id == post_id
        if post_id is not None
        else CommunityReaction.comment_id == comment_id
    )
    result = await db.execute(
        delete(CommunityReaction).where(
            CommunityReaction.user_id == user.id, CommunityReaction.kind == kind.value, target
        )
    )
    return cast(Any, result).rowcount == 1


async def react_post(
    db: AsyncSession, user: User, post_id: uuid.UUID, kind: ReactionKind, on: bool
) -> CommunityReactionRead:
    await _limit(user)
    post, space = await visible_post(db, user, post_id)
    if kind == ReactionKind.helpful:
        await require_writer(db, user, space)
        if post.author_id == user.id:
            raise forbidden("You cannot mark your own post as helpful.")
    # Ids are captured first: a rollback inside _toggle expires loaded rows.
    pid = post.id
    changed = await _toggle(db, user, kind, on, post_id=pid)
    if changed and kind == ReactionKind.helpful:
        stmt = update(CommunityPost).where(CommunityPost.id == pid)
        if not on:
            stmt = stmt.where(CommunityPost.helpful_votes > 0)
        await db.execute(stmt.values(helpful_votes=CommunityPost.helpful_votes + (1 if on else -1)))
    await db.commit()
    votes = None
    if kind == ReactionKind.helpful:
        await db.refresh(post)
        votes = post.helpful_votes
    return CommunityReactionRead(
        target_type="post", target_id=pid, kind=kind, reacted=on, helpful_votes=votes
    )


async def react_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, on: bool
) -> CommunityReactionRead:
    await _limit(user)
    comment, _post, space = await visible_comment(db, user, comment_id)
    await require_writer(db, user, space)
    if comment.author_id == user.id:
        raise forbidden("You cannot mark your own comment as helpful.")
    cid = comment.id
    changed = await _toggle(db, user, ReactionKind.helpful, on, comment_id=cid)
    if changed:
        stmt = update(CommunityComment).where(CommunityComment.id == cid)
        if not on:
            stmt = stmt.where(CommunityComment.helpful_votes > 0)
        await db.execute(
            stmt.values(helpful_votes=CommunityComment.helpful_votes + (1 if on else -1))
        )
    await db.commit()
    await db.refresh(comment)
    return CommunityReactionRead(
        target_type="comment",
        target_id=cid,
        kind=ReactionKind.helpful,
        reacted=on,
        helpful_votes=comment.helpful_votes,
    )


async def bookmarks(
    db: AsyncSession, user: User, *, cursor: str | None, limit: int
) -> CommunityFeedPage:
    roles = await active_roles(db, user.id)
    spaces = {
        s.id: s
        for s in (await db.execute(select(CommunitySpace))).scalars()
        if can_access(s, roles)
    }
    if not spaces:
        return CommunityFeedPage(items=[], next_cursor=None)
    R, P = CommunityReaction, CommunityPost
    stmt = (
        select(R.created_at, R.id, P)
        .join(P, P.id == R.post_id)
        .where(
            R.user_id == user.id,
            R.kind == ReactionKind.bookmark.value,
            P.space_id.in_(list(spaces)),
            P.status == PostStatus.published.value,
            P.deleted_at.is_(None),
        )
    )
    if cursor is not None:
        after = decode_cursor(cursor, _BOOKMARKS, ("datetime", "uuid"))
        stmt = stmt.where(tuple_(R.created_at, R.id) < tuple(after))
    rows = (
        await db.execute(stmt.order_by(R.created_at.desc(), R.id.desc()).limit(limit + 1))
    ).all()
    more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = None
    if more and rows:
        next_cursor = encode_cursor(_BOOKMARKS, [rows[-1][0], rows[-1][1]])
    posts = [row[2] for row in rows]
    return CommunityFeedPage(
        items=await post_reads(db, user, posts, spaces), next_cursor=next_cursor
    )
