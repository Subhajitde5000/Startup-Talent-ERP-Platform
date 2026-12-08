"""Community comments (Step 10c).

- Nested comments with a service-enforced depth limit
  (``MAX_COMMENT_DEPTH`` = 3; the UI renders two levels today).
- The expert label is server-set at creation: the author posts as a
  ``mentor`` or ``investor`` role AND their account verification is
  ``verified`` (plan decision 7). Clients can never send it.
- Accepted answer: post author or a space moderator, ``question`` posts
  only, one per post (partial unique index backs the service check).
- ``comment_count`` moves in the same transaction as the comment.
- List: keyset cursor on ``(created_at, id)`` ascending, never offset.
"""

import base64
import binascii
import uuid
from datetime import UTC, datetime, timedelta
from typing import cast

from sqlalchemy import select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import (
    EDIT_WINDOW_EXPIRED,
    POST_LOCKED,
    AppException,
    conflict,
    forbidden,
    not_found,
    validation_error,
)
from app.models.community import (
    EXPERT_LABELS,
    MAX_COMMENT_DEPTH,
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityPost,
    CommunityReaction,
    CommunitySpace,
    PostStatus,
    PostType,
    ReactionKind,
)
from app.models.moderation import ModerationTarget, ScanVerdict
from app.models.user import ReviewState, User, UserRole
from app.schemas.community import (
    AcceptAnswer,
    CommentCreate,
    CommentPage,
    CommentRead,
    CommentUpdate,
    PostRead,
    VoteKind,
)
from app.services import community_post_service as posts
from app.services import community_space_service as spaces

_VISIBLE = [s.value for s in VISIBLE_STATUSES]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


# ----------------------------------------------------------------- cursors


def encode_cursor(created_at: datetime, row_id: uuid.UUID) -> str:
    raw = f"{_aware(created_at).isoformat()}|{row_id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        created_raw, id_raw = raw.split("|", 1)
        return datetime.fromisoformat(created_raw), uuid.UUID(id_raw)
    except (ValueError, binascii.Error):
        raise validation_error("Invalid cursor.") from None


# ----------------------------------------------------------------- helpers


def _can_edit(comment: CommunityComment, user: User) -> bool:
    window = timedelta(minutes=get_settings().COMMUNITY_EDIT_WINDOW_MINUTES)
    return (
        comment.author_id == user.id
        and comment.deleted_at is None
        and comment.status == "published"
        and _now() < _aware(comment.created_at) + window
    )


def build_comment_read(
    comment: CommunityComment,
    author: User | None,
    user: User,
    *,
    my_reactions: list[VoteKind] | None = None,
) -> CommentRead:
    anonymous = comment.is_anonymous
    return CommentRead(
        id=comment.id,
        post_id=comment.post_id,
        parent_id=comment.parent_id,
        status=comment.status,
        is_anonymous=anonymous,
        author=None if anonymous else spaces.author_card(author),
        author_role=None if anonymous else UserRole(comment.author_role),
        body=comment.body,
        helpful_votes=comment.helpful_votes,
        is_accepted=comment.is_accepted,
        expert_label=comment.expert_label,
        is_expert=comment.is_expert,
        created_at=comment.created_at,
        updated_at=comment.updated_at,
        can_edit=_can_edit(comment, user),
        my_reactions=my_reactions or [],
    )


async def visible_comment_or_404(
    db: AsyncSession, user: User, comment_id: uuid.UUID, roles: set[str]
) -> tuple[CommunityComment, CommunityPost, CommunitySpace]:
    row = (
        await db.execute(
            select(CommunityComment, CommunityPost, CommunitySpace)
            .join(CommunityPost, CommunityPost.id == CommunityComment.post_id)
            .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
            .where(CommunityComment.id == comment_id)
        )
    ).first()
    if row is None:
        raise not_found("Comment not found.")
    comment, post, space = row
    if (
        comment.deleted_at is not None
        or comment.status not in _VISIBLE
        or post.deleted_at is not None
        or post.status not in _VISIBLE
        or not spaces.can_view(space, roles)
    ):
        raise not_found("Comment not found.")
    return comment, post, space


async def _depth_of(db: AsyncSession, comment: CommunityComment) -> int:
    """1 for a top-level comment; follows ``parent_id`` upward."""
    depth = 1
    current = comment
    while current.parent_id is not None and depth <= MAX_COMMENT_DEPTH:
        current = (
            await db.execute(
                select(CommunityComment).where(CommunityComment.id == current.parent_id)
            )
        ).scalar_one()
        depth += 1
    return depth


# ------------------------------------------------------------------ writes


async def create_comment(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommentCreate
) -> CommentRead:
    settings = get_settings()
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "comment", settings.COMMUNITY_COMMENT_LIMIT)
    await spaces.enforce_daily_limit(user, "comment", settings.COMMUNITY_COMMENT_DAY_LIMIT)

    roles = await spaces.held_roles(db, user)
    post, space = await posts.visible_post_or_404(db, user, post_id, roles)
    if post.locked_at is not None:
        raise conflict("This post is locked.", POST_LOCKED)
    if payload.author_role.value not in roles:
        raise forbidden("You do not hold this role.")
    allowed_roles = set(space.allowed_roles or [])
    if allowed_roles and payload.author_role.value not in allowed_roles:
        raise forbidden("This role may not comment in this space.")
    if payload.is_anonymous and not space.anonymous_allowed:
        raise AppException(
            "ANONYMOUS_NOT_ALLOWED",
            "This space does not allow anonymous comments.",
            422,
        )

    parent_author_id: uuid.UUID | None = None
    if payload.parent_id is not None:
        parent = (
            await db.execute(
                select(CommunityComment).where(CommunityComment.id == payload.parent_id)
            )
        ).scalar_one_or_none()
        if (
            parent is None
            or parent.post_id != post.id
            or parent.deleted_at is not None
            or parent.status not in _VISIBLE
        ):
            raise AppException(
                "PARENT_COMMENT_INVALID",
                "The parent comment does not belong to this post.",
                422,
            )
        if await _depth_of(db, parent) >= MAX_COMMENT_DEPTH:
            raise AppException(
                "COMMENT_DEPTH_EXCEEDED",
                f"Comments can be nested at most {MAX_COMMENT_DEPTH} levels deep.",
                422,
            )
        parent_author_id = parent.author_id

    # Server-set expert label (never from the client).
    expert_label = None
    if user.verification == ReviewState.verified:
        expert_label = EXPERT_LABELS.get(payload.author_role)

    from app.services import community_scan_service as scans  # noqa: PLC0415

    # 10g: scan before the insert. On block the scan row (rule ids + risk
    # only) is committed as evidence and the comment is never created.
    comment_id = uuid.uuid4()
    outcome = await scans.enforce_on_publish(
        db, ModerationTarget.comment, comment_id, None, payload.body
    )

    comment = CommunityComment(
        id=comment_id,
        post_id=post.id,
        parent_id=payload.parent_id,
        author_id=user.id,
        author_role=payload.author_role.value,
        is_anonymous=payload.is_anonymous,
        body=payload.body,
        expert_label=expert_label,
        is_expert=expert_label is not None,
        status=PostStatus.flagged if outcome.verdict == ScanVerdict.flag else PostStatus.published,
    )
    db.add(comment)
    await posts.bump_comment_count(db, post.id, 1)
    from app.services import community_notification_service as notifs  # noqa: PLC0415

    await notifs.notify_on_comment(
        db, comment, post, user, parent_author_id=parent_author_id
    )
    await db.commit()
    await db.refresh(comment)
    return build_comment_read(comment, user, user)


async def list_comments(
    db: AsyncSession,
    user: User,
    post_id: uuid.UUID,
    *,
    limit: int,
    cursor: str | None,
) -> CommentPage:
    """Flat page, oldest first (the client builds the tree from
    ``parent_id``). Keyset cursor; deleted/hidden comments are left out."""
    roles = await spaces.held_roles(db, user)
    await posts.visible_post_or_404(db, user, post_id, roles)
    query = (
        select(CommunityComment, User)
        .outerjoin(User, User.id == CommunityComment.author_id)
        .where(
            CommunityComment.post_id == post_id,
            CommunityComment.deleted_at.is_(None),
            CommunityComment.status.in_(_VISIBLE),
        )
        .order_by(CommunityComment.created_at, CommunityComment.id)
        .limit(limit + 1)
    )
    if cursor is not None:
        after_created, after_id = decode_cursor(cursor)
        query = query.where(
            tuple_(CommunityComment.created_at, CommunityComment.id) > (after_created, after_id)
        )
    rows = (await db.execute(query)).all()
    has_more = len(rows) > limit
    rows = rows[:limit]

    reactions: dict[uuid.UUID, list[VoteKind]] = {}
    if rows:
        ids = [comment.id for comment, _ in rows]
        for comment_id, kind in (
            await db.execute(
                select(CommunityReaction.comment_id, CommunityReaction.kind).where(
                    CommunityReaction.user_id == user.id,
                    CommunityReaction.comment_id.in_(ids),
                    CommunityReaction.kind != ReactionKind.bookmark.value,
                )
            )
        ).all():
            if comment_id is not None:  # the query already excludes bookmarks
                reactions.setdefault(comment_id, []).append(cast(VoteKind, kind))

    items = [
        build_comment_read(comment, author, user, my_reactions=reactions.get(comment.id))
        for comment, author in rows
    ]
    next_cursor = None
    if has_more and rows:
        last = rows[-1][0]
        next_cursor = encode_cursor(last.created_at, last.id)
    return CommentPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def update_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, payload: CommentUpdate
) -> CommentRead:
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "comment", get_settings().COMMUNITY_COMMENT_LIMIT)
    roles = await spaces.held_roles(db, user)
    comment, post, _ = await visible_comment_or_404(db, user, comment_id, roles)
    if comment.author_id != user.id:
        raise forbidden("Only the author can edit this comment.")
    if post.locked_at is not None:
        raise conflict("This post is locked.", POST_LOCKED)
    if not _can_edit(comment, user):
        raise AppException(
            EDIT_WINDOW_EXPIRED,
            "The edit window for this comment has passed.",
            403,
        )
    # 10g: edits are scanned like publishes (window-bypass prevention).
    from app.services import community_scan_service as scans  # noqa: PLC0415

    outcome = await scans.enforce_on_publish(
        db, ModerationTarget.comment, comment.id, None, payload.body
    )
    if outcome.verdict == ScanVerdict.flag:
        comment.status = PostStatus.flagged.value
    comment.body = payload.body
    comment.updated_at = _now()
    await db.commit()
    await db.refresh(comment)
    return build_comment_read(comment, user, user)


async def delete_comment(db: AsyncSession, user: User, comment_id: uuid.UUID) -> None:
    """Author-only soft delete. An accepted answer loses its acceptance;
    the comment count moves in the same transaction."""
    roles = await spaces.held_roles(db, user)
    comment, post, _ = await visible_comment_or_404(db, user, comment_id, roles)
    if comment.author_id != user.id:
        raise forbidden("Only the author can delete this comment.")
    comment.deleted_at = _now()
    if comment.is_accepted:
        comment.is_accepted = False
        post.accepted_comment_id = None
    await posts.bump_comment_count(db, post.id, -1)
    await db.commit()


async def bump_helpful_votes(db: AsyncSession, comment_id: uuid.UUID, delta: int) -> None:
    """Counter move inside the caller's transaction (no commit here)."""
    stmt = (
        update(CommunityComment)
        .where(CommunityComment.id == comment_id)
        .values(helpful_votes=CommunityComment.helpful_votes + delta)
    )
    if delta < 0:
        stmt = stmt.where(CommunityComment.helpful_votes >= -delta)
    await db.execute(stmt)


# ---------------------------------------------------------- accepted answer


async def _acceptance_rights(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[CommunityPost, CommunitySpace, set[str]]:
    roles = await spaces.held_roles(db, user)
    post, space = await posts.visible_post_or_404(db, user, post_id, roles)
    if post.post_type != PostType.question.value:
        raise conflict("Only questions can have an accepted answer.", "INVALID_STATE")
    if post.author_id != user.id and not await spaces.can_moderate(db, space.id, user, roles):
        raise forbidden("Only the post author or a space moderator can do this.")
    return post, space, roles


async def accept_answer(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: AcceptAnswer
) -> PostRead:
    post, space, roles = await _acceptance_rights(db, user, post_id)
    comment, comment_post, _ = await visible_comment_or_404(db, user, payload.comment_id, roles)
    if comment_post.id != post.id:
        raise AppException(
            "PARENT_COMMENT_INVALID",
            "The comment does not belong to this post.",
            422,
        )
    if post.accepted_comment_id is not None and post.accepted_comment_id != comment.id:
        previous = (
            await db.execute(
                select(CommunityComment).where(CommunityComment.id == post.accepted_comment_id)
            )
        ).scalar_one_or_none()
        if previous is not None:
            previous.is_accepted = False
        await db.flush()
    comment.is_accepted = True
    post.accepted_comment_id = comment.id
    from app.services import community_notification_service as notifs  # noqa: PLC0415

    await notifs.notify_on_accepted_answer(db, comment, post, user)
    await db.commit()
    await db.refresh(post)
    author = await posts.author_of(db, post)
    return posts.build_post_read(post, space, author, user)


async def unaccept_answer(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    post, space, _ = await _acceptance_rights(db, user, post_id)
    if post.accepted_comment_id is not None:
        current = (
            await db.execute(
                select(CommunityComment).where(CommunityComment.id == post.accepted_comment_id)
            )
        ).scalar_one_or_none()
        if current is not None:
            current.is_accepted = False
        post.accepted_comment_id = None
        await db.commit()
        await db.refresh(post)
    author = await posts.author_of(db, post)
    return posts.build_post_read(post, space, author, user)
