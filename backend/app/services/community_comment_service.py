"""Community comments and the accepted answer (Step 10c).

Two levels (D10): a comment on a post, and replies to a top-level comment.
Replying to a reply is a 422 MAX_DEPTH. Reading follows the post: anyone who
can read the post can read its comments.

Server-controlled (never from the client):
- ``comment_count`` on the post: +1 on create, -1 on delete, atomic, in the
  same transaction;
- the accepted answer: only the post author or a space moderator / host
  sets it, only on a question, only a top-level comment by someone else, one
  per post (``community_posts.accepted_comment_id``; a new one replaces the
  old);
- the expert label, worked out on read from a current verification (D7).

Delete is soft. A deleted top-level comment that still has replies keeps
its place as ``is_deleted`` with no body or author, so the thread still
reads; otherwise it disappears.

Step 10g: a new comment, and an edit that changes the body, is scanned
first (``community_scan_service``): ``block`` is a 422 with nothing saved,
``flag`` publishes as ``flagged`` and opens a 15e content case.
"""

import uuid
from collections.abc import Sequence

from sqlalchemy import and_, exists, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.cursor import decode_cursor, encode_cursor, keyset_filter, keyset_order, page_of
from app.core.exceptions import (
    EDIT_WINDOW_CLOSED,
    MAX_DEPTH,
    NOT_A_QUESTION,
    OWN_ANSWER,
    AppException,
    conflict,
    forbidden,
)
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityPost,
    CommunitySpace,
    PostStatus,
    PostType,
    ReactionKind,
)
from app.models.moderation import ModerationTarget
from app.models.moderation_scan import ScanVerdict
from app.models.user import User
from app.schemas.community import (
    CommunityAcceptedAnswerSet,
    CommunityCommentCreate,
    CommunityCommentPage,
    CommunityCommentRead,
    CommunityCommentThread,
    CommunityCommentUpdate,
    CommunityReplyPage,
)
from app.services import community_access as access
from app.services import community_scan_service as scans
from app.services.auth_service import require_verified

REPLY_PREVIEW = 3


async def build_comments(
    db: AsyncSession,
    who: access.Viewer,
    comments: Sequence[CommunityComment],
    *,
    accepted_id: uuid.UUID | None,
    writable: bool,
) -> list[CommunityCommentRead]:
    """Read models for one page. ``writable`` = the post is unlocked and its
    space is not archived (``can_edit`` needs it)."""
    users = await access.users_by_id(db, (c.author_id for c in comments))
    labels = await access.expert_labels(
        db, ((c.author_id, c.author_role, c.is_anonymous) for c in comments)
    )
    mine = await access.my_reactions(db, who.id, comment_ids=(c.id for c in comments))
    out: list[CommunityCommentRead] = []
    for c in comments:
        deleted = c.deleted_at is not None
        is_mine = c.author_id == who.id
        out.append(
            CommunityCommentRead(
                id=c.id,
                post_id=c.post_id,
                parent_id=c.parent_id,
                body=None if deleted else c.body,
                is_deleted=deleted,
                is_anonymous=c.is_anonymous,
                author=None
                if deleted
                else access.public_author(users, c.author_id, c.author_role, c.is_anonymous),
                expert_label=None
                if deleted or c.author_id is None
                else labels.get((c.author_id, c.author_role)),
                is_mine=is_mine and not deleted,
                is_accepted=accepted_id == c.id,
                helpful_votes=c.helpful_votes,
                is_helpful_by_me=(ReactionKind.helpful, c.id) in mine,
                can_edit=is_mine
                and not deleted
                and writable
                and access.within_edit_window(c.created_at),
                created_at=c.created_at,
                edited_at=c.edited_at,
            )
        )
    return out


def _writable(post: CommunityPost, space: CommunitySpace) -> bool:
    return post.locked_at is None and not space.is_archived


def _visible_reply(parent_col: object) -> object:
    reply = aliased(CommunityComment)
    return exists().where(
        reply.parent_id == parent_col,
        reply.deleted_at.is_(None),
        reply.status.in_(VISIBLE_STATUSES),
    )


async def list_comments(
    db: AsyncSession, user: User, post_id: uuid.UUID, *, cursor: str | None, limit: int
) -> CommunityCommentPage:
    """Top-level comments oldest first, each with its first replies."""
    who = await access.viewer(db, user)
    post, space = await access.load_visible_post(db, post_id, who)
    after = decode_cursor(cursor)
    stmt = (
        select(CommunityComment)
        .where(
            CommunityComment.post_id == post.id,
            CommunityComment.parent_id.is_(None),
            CommunityComment.status.in_(VISIBLE_STATUSES),
            (CommunityComment.deleted_at.is_(None)) | _visible_reply(CommunityComment.id),  # type: ignore[operator]
            keyset_filter(
                CommunityComment.created_at, CommunityComment.id, after, descending=False
            ),
        )
        .order_by(*keyset_order(CommunityComment.created_at, CommunityComment.id, descending=False))
        .limit(limit + 1)
    )
    rows = (await db.execute(stmt)).scalars().all()
    page, next_cursor = page_of(rows, limit, lambda c: (c.created_at, c.id))
    parent_ids = [c.id for c in page]

    # First replies of every comment on the page, one query (window function).
    previews: dict[uuid.UUID, list[CommunityComment]] = {pid: [] for pid in parent_ids}
    counts: dict[uuid.UUID, int] = {}
    if parent_ids:
        live = and_(
            CommunityComment.parent_id.in_(parent_ids),
            CommunityComment.deleted_at.is_(None),
            CommunityComment.status.in_(VISIBLE_STATUSES),
        )
        ranked = (
            select(
                CommunityComment.id,
                func.row_number()
                .over(
                    partition_by=CommunityComment.parent_id,
                    order_by=(CommunityComment.created_at, CommunityComment.id),
                )
                .label("rn"),
            )
            .where(live)
            .subquery()
        )
        reply_rows = (
            (
                await db.execute(
                    select(CommunityComment)
                    .join(ranked, ranked.c.id == CommunityComment.id)
                    .where(ranked.c.rn <= REPLY_PREVIEW)
                    .order_by(CommunityComment.created_at, CommunityComment.id)
                )
            )
            .scalars()
            .all()
        )
        for r in reply_rows:
            assert r.parent_id is not None
            previews[r.parent_id].append(r)
        counts = {
            pid: int(n)
            for pid, n in await db.execute(
                select(CommunityComment.parent_id, func.count())
                .where(live)
                .group_by(CommunityComment.parent_id)
            )
            if pid is not None
        }

    writable = _writable(post, space)
    flat = list(page) + [r for pid in parent_ids for r in previews[pid]]
    built = {
        c.id: c
        for c in await build_comments(
            db, who, flat, accepted_id=post.accepted_comment_id, writable=writable
        )
    }
    items: list[CommunityCommentThread] = []
    for c in page:
        replies = previews[c.id]
        total = counts.get(c.id, 0)
        items.append(
            CommunityCommentThread(
                **built[c.id].model_dump(),
                reply_count=total,
                replies=[built[r.id] for r in replies],
                replies_next_cursor=encode_cursor(replies[-1].created_at, replies[-1].id)
                if total > len(replies) and replies
                else None,
            )
        )
    return CommunityCommentPage(items=items, next_cursor=next_cursor)


async def _comment(db: AsyncSession, comment_id: uuid.UUID) -> CommunityComment:
    c = (
        await db.execute(
            select(CommunityComment)
            .where(CommunityComment.id == comment_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if c is None:
        raise access.comment_not_found()
    return c


async def _visible_comment(
    db: AsyncSession, comment_id: uuid.UUID, who: access.Viewer
) -> tuple[CommunityComment, CommunityPost, CommunitySpace]:
    c = await _comment(db, comment_id)
    if c.deleted_at is not None or c.status not in VISIBLE_STATUSES:
        raise access.comment_not_found()
    try:
        post, space = await access.load_visible_post(db, c.post_id, who)
    except AppException as exc:  # the post is gone or out of reach: so is the comment
        raise access.comment_not_found() from exc
    return c, post, space


async def list_replies(
    db: AsyncSession, user: User, comment_id: uuid.UUID, *, cursor: str | None, limit: int
) -> CommunityReplyPage:
    who = await access.viewer(db, user)
    parent = await _comment(db, comment_id)
    if parent.parent_id is not None or parent.status not in VISIBLE_STATUSES:
        raise access.comment_not_found()
    try:
        post, space = await access.load_visible_post(db, parent.post_id, who)
    except AppException as exc:
        raise access.comment_not_found() from exc
    after = decode_cursor(cursor)
    rows = (
        (
            await db.execute(
                select(CommunityComment)
                .where(
                    CommunityComment.parent_id == parent.id,
                    CommunityComment.deleted_at.is_(None),
                    CommunityComment.status.in_(VISIBLE_STATUSES),
                    keyset_filter(
                        CommunityComment.created_at, CommunityComment.id, after, descending=False
                    ),
                )
                .order_by(
                    *keyset_order(
                        CommunityComment.created_at, CommunityComment.id, descending=False
                    )
                )
                .limit(limit + 1)
            )
        )
        .scalars()
        .all()
    )
    page, next_cursor = page_of(rows, limit, lambda c: (c.created_at, c.id))
    items = await build_comments(
        db, who, page, accepted_id=post.accepted_comment_id, writable=_writable(post, space)
    )
    return CommunityReplyPage(items=items, next_cursor=next_cursor)


async def _bump_comments(db: AsyncSession, post_id: uuid.UUID, delta: int) -> None:
    stmt = (
        update(CommunityPost)
        .where(CommunityPost.id == post_id)
        .values(comment_count=CommunityPost.comment_count + delta)
    )
    if delta < 0:
        stmt = stmt.where(CommunityPost.comment_count > 0)
    await db.execute(stmt)


async def create_comment(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityCommentCreate
) -> CommunityCommentRead:
    await require_verified(user)
    who = await access.viewer(db, user)
    post, space = await access.load_visible_post(db, post_id, who)
    if post.status not in VISIBLE_STATUSES:
        raise conflict("This post is not open for comments.", "INVALID_STATE")
    access.require_open(space)
    access.require_unlocked(post)
    if payload.parent_id is not None:
        parent = await db.get(CommunityComment, payload.parent_id)
        if (
            parent is None
            or parent.post_id != post.id
            or parent.deleted_at is not None
            or parent.status not in VISIBLE_STATUSES
        ):
            raise access.field_error(["parent_id"], "No such comment on this post.")
        if parent.parent_id is not None:
            raise access.field_error(
                ["parent_id"], "Replies can only go two levels deep.", MAX_DEPTH
            )
    access.require_anonymous_ok(space, payload.is_anonymous)
    role = access.resolve_author_role(space, who, payload.author_role)
    access.check_links({"body": payload.body}, access.MAX_LINKS_COMMENT)
    await access.limit_comments(user)
    # 10g: scan before saving (block = 422 and nothing saved).
    outcome = await scans.scan(db, ModerationTarget.comment, [payload.body])
    if outcome.verdict == ScanVerdict.block:
        raise await scans.refuse(db, outcome, ModerationTarget.comment, None, user.id)
    stamp = access.now()
    comment = CommunityComment(
        id=uuid.uuid4(),
        post_id=post.id,
        parent_id=payload.parent_id,
        author_id=user.id,
        author_role=role,
        is_anonymous=payload.is_anonymous,
        body=payload.body,
        helpful_votes=0,
        status=PostStatus.flagged if outcome.verdict == ScanVerdict.flag else PostStatus.published,
        created_at=stamp,
        updated_at=stamp,
    )
    db.add(comment)
    await db.flush()
    await _bump_comments(db, post.id, +1)
    scans.record(db, outcome, ModerationTarget.comment, comment.id, user.id, stamp)
    if outcome.verdict == ScanVerdict.flag:
        await scans.open_flag_case(db, ModerationTarget.comment, comment.id, outcome)
    await db.commit()
    return (
        await build_comments(
            db, who, [comment], accepted_id=post.accepted_comment_id, writable=True
        )
    )[0]


async def _own_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID
) -> tuple[access.Viewer, CommunityComment, CommunityPost, CommunitySpace]:
    who = await access.viewer(db, user)
    c, post, space = await _visible_comment(db, comment_id, who)
    if c.author_id != user.id:
        raise forbidden("Only the author can change this comment.")
    return who, c, post, space


async def update_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, payload: CommunityCommentUpdate
) -> CommunityCommentRead:
    who, c, post, space = await _own_comment(db, user, comment_id)
    access.require_open(space)
    access.require_unlocked(post)
    if not access.within_edit_window(c.created_at):
        raise conflict("The edit window for this comment has closed.", EDIT_WINDOW_CLOSED)
    access.check_links({"body": payload.body}, access.MAX_LINKS_COMMENT)
    if payload.body != c.body:
        outcome = await scans.scan(db, ModerationTarget.comment, [payload.body])
        if outcome.verdict == ScanVerdict.block:
            raise await scans.refuse(db, outcome, ModerationTarget.comment, c.id, user.id)
        stamp = access.now()
        c.body = payload.body
        c.edited_at = stamp
        c.updated_at = stamp
        scans.record(db, outcome, ModerationTarget.comment, c.id, user.id, stamp)
        if outcome.verdict == ScanVerdict.flag:
            c.status = PostStatus.flagged  # D15: never cleared by an edit
            await db.flush()
            await scans.open_flag_case(db, ModerationTarget.comment, c.id, outcome)
        await db.commit()
    return (
        await build_comments(db, who, [c], accepted_id=post.accepted_comment_id, writable=True)
    )[0]


async def delete_comment(db: AsyncSession, user: User, comment_id: uuid.UUID) -> None:
    """The author's soft delete. Allowed when the post is locked or the
    space archived (taking your own words down is always possible)."""
    _, c, post, _ = await _own_comment(db, user, comment_id)
    stamp = access.now()
    c.deleted_at = stamp
    c.updated_at = stamp
    await _bump_comments(db, post.id, -1)
    await db.execute(
        update(CommunityPost)
        .where(CommunityPost.id == post.id, CommunityPost.accepted_comment_id == c.id)
        .values(accepted_comment_id=None)
    )
    await db.commit()


# ------------------------------------------------------------------ accepted answer


async def _answer_target(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[access.Viewer, CommunityPost, CommunitySpace]:
    who = await access.viewer(db, user)
    post, space = await access.load_visible_post(db, post_id, who, lock=True)
    staff = access.is_space_staff(await access.space_role(db, space.id, user.id))
    if post.author_id != user.id and not staff:
        raise forbidden("Only the post author or a space moderator can choose the answer.")
    if post.post_type != PostType.question:
        raise conflict("Only questions have an accepted answer.", NOT_A_QUESTION)
    access.require_open(space)
    access.require_unlocked(post)
    return who, post, space


async def set_accepted(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityAcceptedAnswerSet
) -> uuid.UUID:
    _, post, _ = await _answer_target(db, user, post_id)
    c = await db.get(CommunityComment, payload.comment_id)
    if (
        c is None
        or c.post_id != post.id
        or c.deleted_at is not None
        or c.status not in VISIBLE_STATUSES
    ):
        raise access.field_error(["comment_id"], "No such comment on this post.")
    if c.parent_id is not None:
        raise access.field_error(
            ["comment_id"], "Only a top-level comment can be the accepted answer.", MAX_DEPTH
        )
    if c.author_id is not None and c.author_id in (post.author_id, user.id):
        raise conflict("You cannot accept your own comment.", OWN_ANSWER)
    if post.accepted_comment_id != c.id:
        post.accepted_comment_id = c.id
        await db.commit()
    return post.id


async def clear_accepted(db: AsyncSession, user: User, post_id: uuid.UUID) -> uuid.UUID:
    _, post, _ = await _answer_target(db, user, post_id)
    if post.accepted_comment_id is not None:
        post.accepted_comment_id = None
        await db.commit()
    return post.id
