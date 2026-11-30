"""Step 10c: comments, replies and accepted answers.

Rules (approved Step 10 plan, D7, D8, D11):

- A comment lives on a published post the caller can see (same 404 rules
  as posts). Writing needs the post writer rules
  (``community_post_service.require_writer``).
- One reply level: ``parent_id`` must be a live, top-level comment of the
  same post.
- Anonymous comments only where the space allows them; the author is stored
  and masked for every viewer, and never gets an expert label.
- The expert label is server-set when the comment is written: the author
  holds an active mentor role and a verified mentor profile. It is a
  snapshot, so later profile changes do not rewrite old answers.
- Every create and edit runs the rules scan, as posts do (block = 422 plus a
  ``block`` row; warning = published plus a ``flag`` row).
- Only the author edits or deletes. Delete is soft and the comment stays as
  a placeholder in its thread (no body, no author); replies stay readable.
- ``community_posts.comment_count`` counts live comments and replies and is
  changed only by atomic UPDATEs tied to a row that really changed, so
  retries and races cannot drift it.
- Acceptance (D11): only the post's author, only on questions, only a live
  top-level comment. ``accepted_comment_id`` is the single source of truth;
  deleting the accepted comment clears it.
- 10d: locked posts take no new comments or edits; muted / banned users
  cannot write; hidden / removed comments are placeholders for everyone but
  the space's moderators.
- Threads are keyset-paginated over top-level comments, oldest first; each
  top-level comment carries all of its replies, and the first page also
  returns the accepted answer so the client can show it even when it sits on
  a later page.
"""

import uuid
from datetime import UTC, datetime
from typing import Any, cast

from sqlalchemy import select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import decode_cursor, encode_cursor
from app.core.exceptions import AppException, conflict, forbidden, not_found
from app.models.community import (
    EXPERT_LABEL_MAX,
    CommunityComment,
    CommunityPost,
    CommunityPostType,
    CommunityReaction,
    CommunitySpace,
    ModerationTarget,
    PostStatus,
    ReactionKind,
)
from app.models.talent import MentorProfile
from app.models.user import User, UserRole
from app.schemas.community import (
    CommunityAcceptRequest,
    CommunityCommentCreate,
    CommunityCommentPage,
    CommunityCommentRead,
    CommunityCommentUpdate,
    CommunityPostRead,
)
from app.services import community_scan
from app.services.community_post_service import (
    field_error,
    get_post,
    issue_read,
    load_authors,
    rate_limit,
    record_flag,
    require_unlocked,
    scan_or_block,
    visible_post,
)
from app.services.community_space_service import (
    active_roles,
    can_post,
    membership,
    moderates,
    require_writer,
)

_CURSOR_KIND = "comments"


# ------------------------------------------------------------------ helpers


def _comment_not_found() -> Exception:
    return not_found("Comment not found.", code="COMMENT_NOT_FOUND")


async def visible_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, *, include_moderated: bool = False
) -> tuple[CommunityComment, CommunityPost, CommunitySpace]:
    """A live, published comment on a post the caller can see; else 404.
    With ``include_moderated``, hidden / removed comments (and comments on
    hidden / removed posts) are returned to the space's moderators (10d).
    Also used by 10c reactions."""
    comment = await db.get(CommunityComment, comment_id)
    if comment is None or comment.deleted_at is not None:
        raise _comment_not_found()
    try:
        post, space = await visible_post(
            db, user, comment.post_id, include_moderated=include_moderated
        )
    except AppException:
        raise _comment_not_found() from None
    if comment.status != PostStatus.published and not (
        include_moderated and await moderates(db, user, space)
    ):
        raise _comment_not_found()
    return comment, post, space


async def _expert_label(db: AsyncSession, user: User) -> str | None:
    if UserRole.mentor not in await active_roles(db, user.id):
        return None
    profile = await db.get(MentorProfile, user.id)
    if profile is None or not profile.is_verified:
        return None
    expertise = [e.strip() for e in (profile.expertise or []) if isinstance(e, str) and e.strip()]
    label = "Verified Mentor" + (f" • {expertise[0]}" if expertise else "")
    return label[:EXPERT_LABEL_MAX]


async def bump_comments(db: AsyncSession, post_id: uuid.UUID, delta: int) -> None:
    stmt = update(CommunityPost).where(CommunityPost.id == post_id)
    if delta < 0:
        stmt = stmt.where(CommunityPost.comment_count > 0)
    await db.execute(stmt.values(comment_count=CommunityPost.comment_count + delta))


async def _reads(
    db: AsyncSession,
    viewer: User,
    comments: list[CommunityComment],
    post: CommunityPost,
    space: CommunitySpace,
) -> dict[uuid.UUID, CommunityCommentRead]:
    """Batch-build reads keyed by id: one query for authors, one for the
    viewer's helpful votes. Replies are attached by the caller."""
    if not comments:
        return {}
    authors = await load_authors(
        db,
        {
            c.author_id
            for c in comments
            if c.author_id and not c.is_anonymous and c.deleted_at is None
        },
    )
    helpful = set(
        (
            await db.execute(
                select(CommunityReaction.comment_id).where(
                    CommunityReaction.user_id == viewer.id,
                    CommunityReaction.kind == ReactionKind.helpful.value,
                    CommunityReaction.comment_id.in_([c.id for c in comments]),
                )
            )
        ).scalars()
    )
    writer = can_post(viewer, space, await membership(db, space.id, viewer.id)) and (
        post.locked_at is None
    )
    moderator = await moderates(db, viewer, space)
    out = {}
    for c in comments:
        # Deleted, and (for non-moderators) hidden / removed comments are
        # placeholders: no body, no author.
        deleted = c.deleted_at is not None
        masked = deleted or (c.status != PostStatus.published and not moderator)
        shown = not masked and not c.is_anonymous
        mine = c.author_id == viewer.id
        out[c.id] = CommunityCommentRead(
            id=c.id,
            post_id=c.post_id,
            parent_id=c.parent_id,
            body=None if masked else c.body,
            is_deleted=deleted,
            status=PostStatus(c.status),
            removed_reason=c.removed_reason if moderator else None,
            is_anonymous=c.is_anonymous,
            author=authors.get(c.author_id) if shown and c.author_id else None,
            is_expert=c.is_expert and shown,
            expert_label=c.expert_label if shown else None,
            helpful_votes=c.helpful_votes,
            is_accepted=post.accepted_comment_id == c.id,
            created_at=c.created_at,
            edited_at=c.edited_at,
            is_mine=mine,
            can_edit=mine and not masked and c.status == PostStatus.published and writer,
            viewer_helpful=c.id in helpful,
        )
    return out


async def comment_read(
    db: AsyncSession,
    viewer: User,
    comment: CommunityComment,
    post: CommunityPost,
    space: CommunitySpace,
    result: community_scan.ScanResult | None = None,
) -> CommunityCommentRead:
    read = (await _reads(db, viewer, [comment], post, space))[comment.id]
    if result is not None:
        read.moderation_warnings = [issue_read(i) for i in result.issues]
    return read


# ------------------------------------------------------------------ writes


async def create_comment(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityCommentCreate
) -> CommunityCommentRead:
    settings = get_settings()
    await rate_limit(
        user,
        "community_comment",
        settings.COMMUNITY_COMMENT_LIMIT,
        settings.COMMUNITY_COMMENT_WINDOW_SECONDS,
        "You are commenting too often. Please wait a little.",
    )
    post, space = await visible_post(db, user, post_id)
    await require_writer(db, user, space)
    require_unlocked(post)
    if payload.parent_id is not None:
        parent = await db.get(CommunityComment, payload.parent_id)
        if (
            parent is None
            or parent.post_id != post.id
            or parent.deleted_at is not None
            or parent.status != PostStatus.published
        ):
            raise field_error("parent_id", "Reply to a live comment on this post.")
        if parent.parent_id is not None:
            raise field_error("parent_id", "Replies cannot be nested; reply to the top comment.")
    if payload.is_anonymous and not space.anonymous_allowed:
        raise field_error("is_anonymous", "This space does not allow anonymous comments.")

    result = await scan_or_block(
        db, user, space, payload.body, target_type=ModerationTarget.comment
    )
    label = None if payload.is_anonymous else await _expert_label(db, user)
    comment = CommunityComment(
        post_id=post.id,
        parent_id=payload.parent_id,
        author_id=user.id,
        is_anonymous=payload.is_anonymous,
        body=payload.body,
        is_expert=label is not None,
        expert_label=label,
        status=PostStatus.published.value,
    )
    db.add(comment)
    await db.flush()
    await bump_comments(db, post.id, +1)
    record_flag(db, user, space.id, ModerationTarget.comment, comment.id, result)
    await db.commit()
    await db.refresh(comment)
    await db.refresh(post)
    return await comment_read(db, user, comment, post, space, result)


async def update_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, payload: CommunityCommentUpdate
) -> CommunityCommentRead:
    settings = get_settings()
    await rate_limit(
        user,
        "community_comment_edit",
        settings.COMMUNITY_EDIT_LIMIT,
        settings.COMMUNITY_EDIT_WINDOW_SECONDS,
        "Too many edits. Please wait a little.",
    )
    comment, post, space = await visible_comment(db, user, comment_id)
    if comment.author_id != user.id:
        raise forbidden("Only the author can edit this comment.")
    await require_writer(db, user, space)
    require_unlocked(post)
    result = await scan_or_block(
        db, user, space, payload.body, target_type=ModerationTarget.comment
    )
    comment.body = payload.body
    comment.edited_at = datetime.now(UTC)
    record_flag(db, user, space.id, ModerationTarget.comment, comment.id, result)
    await db.commit()
    await db.refresh(comment)
    return await comment_read(db, user, comment, post, space, result)


async def delete_comment(db: AsyncSession, user: User, comment_id: uuid.UUID) -> None:
    """Author soft delete. The placeholder keeps its replies readable."""
    comment, post, _space = await visible_comment(db, user, comment_id)
    if comment.author_id != user.id:
        raise forbidden("Only the author can delete this comment.")
    result = await db.execute(
        update(CommunityComment)
        .where(CommunityComment.id == comment.id, CommunityComment.deleted_at.is_(None))
        .values(deleted_at=datetime.now(UTC))
    )
    if cast(Any, result).rowcount == 1:
        await bump_comments(db, post.id, -1)
        await db.execute(
            update(CommunityPost)
            .where(CommunityPost.id == post.id, CommunityPost.accepted_comment_id == comment.id)
            .values(accepted_comment_id=None)
        )
    await db.commit()


async def accept(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityAcceptRequest
) -> CommunityPostRead:
    """Mark the accepted answer (replaces any earlier one). Idempotent."""
    post, space = await visible_post(db, user, post_id)
    if post.author_id != user.id:
        raise forbidden("Only the question's author can accept an answer.")
    if post.post_type != CommunityPostType.question:
        raise conflict("Only questions have accepted answers.", code="NOT_A_QUESTION")
    await require_writer(db, user, space)
    comment = await db.get(CommunityComment, payload.comment_id)
    if (
        comment is None
        or comment.post_id != post.id
        or comment.parent_id is not None
        or comment.deleted_at is not None
        or comment.status != PostStatus.published
    ):
        raise field_error("comment_id", "Choose a live top-level comment on this question.")
    if post.accepted_comment_id != comment.id:
        post.accepted_comment_id = comment.id
        await db.commit()
    return await get_post(db, user, post.id)


async def unaccept(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    post, space = await visible_post(db, user, post_id)
    if post.author_id != user.id:
        raise forbidden("Only the question's author can change the accepted answer.")
    await require_writer(db, user, space)
    if post.accepted_comment_id is not None:
        post.accepted_comment_id = None
        await db.commit()


# ------------------------------------------------------------------ reads


async def list_comments(
    db: AsyncSession, user: User, post_id: uuid.UUID, *, cursor: str | None, limit: int
) -> CommunityCommentPage:
    # Moderators can read the thread of a hidden / removed post (10d).
    post, space = await visible_post(db, user, post_id, include_moderated=True)
    C = CommunityComment
    # Every status: hidden / removed comments render as placeholders for
    # non-moderators, so their replies stay in place.
    stmt = select(C).where(C.post_id == post.id, C.parent_id.is_(None))
    if cursor is not None:
        after = decode_cursor(cursor, _CURSOR_KIND, ("datetime", "uuid"))
        stmt = stmt.where(tuple_(C.created_at, C.id) > tuple(after))
    top = list((await db.execute(stmt.order_by(C.created_at, C.id).limit(limit + 1))).scalars())
    more = len(top) > limit
    top = top[:limit]

    replies: list[CommunityComment] = []
    if top:
        replies = list(
            (
                await db.execute(
                    select(C)
                    .where(C.parent_id.in_([c.id for c in top]))
                    .order_by(C.created_at, C.id)
                )
            ).scalars()
        )
    accepted: CommunityComment | None = None
    if cursor is None and post.accepted_comment_id is not None:
        accepted = next((c for c in top if c.id == post.accepted_comment_id), None)
        if accepted is None:
            accepted = await db.get(C, post.accepted_comment_id)

    everything = top + replies + ([accepted] if accepted and accepted not in top else [])
    reads = await _reads(db, user, everything, post, space)
    for r in replies:
        parent = reads[cast(uuid.UUID, r.parent_id)]
        parent.replies.append(reads[r.id])
        if r.deleted_at is None and r.status == PostStatus.published:
            parent.reply_count += 1

    next_cursor = None
    if more and top:
        last = top[-1]
        next_cursor = encode_cursor(_CURSOR_KIND, [last.created_at, last.id])
    return CommunityCommentPage(
        items=[reads[c.id] for c in top],
        next_cursor=next_cursor,
        accepted=reads[accepted.id] if accepted is not None else None,
    )
