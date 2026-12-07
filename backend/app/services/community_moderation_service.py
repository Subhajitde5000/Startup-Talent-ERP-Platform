"""Community moderation (Step 10h): hide, remove, restore, reported queue.

- Actors: space moderators/hosts (and platform-admin role holders) of
  the space the content lives in; everyone else is a 403. Content the
  caller cannot even see (foreign lounge) stays a 404.
- ``hide`` is reversible and reason-free; ``remove`` always carries a
  reason stored on the post (``removed_reason``) so the author can read
  it (plan D5); for comments the reason lives in the audit row (the
  table has no reason column — approved deviation). ``restore`` brings
  either back to ``published``.
- Every action writes one audit row (category ``moderation``, actor
  role ``moderator``, source app ``web``) in the same transaction.
- The reported queue lists open user reports about posts/comments in
  the spaces the caller moderates, newest first, keyset-paginated.
  Anonymous authors stay masked here too (plan decision 1).
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import INVALID_STATE, conflict, forbidden, not_found
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunitySpace,
    PostStatus,
)
from app.models.moderation import CaseStatus, ModerationTarget, UserReport
from app.models.user import User, UserRole
from app.schemas.community import (
    CommentRead,
    PostRead,
    ReportedItemRead,
    ReportedPage,
    ReportedTargetRead,
)
from app.services import audit_service
from app.services import community_comment_service as comments
from app.services import community_post_service as posts
from app.services import community_space_service as spaces

EXCERPT_CHARS = 300


def _now() -> datetime:
    return datetime.now(UTC)


def _actor(user: User) -> audit_service.AuditActor:
    return audit_service.actor_for_moderator(user.id)


async def _moderated_post(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[CommunityPost, CommunitySpace]:
    """The post (any status except soft-deleted) in a space the caller
    moderates. Invisible space -> 404 before the 403."""
    settings = get_settings()
    await spaces.enforce_write_limits(user, "moderate", settings.COMMUNITY_MODERATION_LIMIT)
    row = (
        await db.execute(
            select(CommunityPost, CommunitySpace)
            .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
            .where(CommunityPost.id == post_id)
        )
    ).first()
    roles = await spaces.held_roles(db, user)
    if row is None or row[0].deleted_at is not None or not spaces.can_view(row[1], roles):
        raise not_found("Post not found.")
    post, space = row
    if not await spaces.can_moderate(db, space.id, user, roles):
        raise forbidden("Only space moderators can do this.")
    return post, space


async def _moderated_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID
) -> tuple[CommunityComment, CommunityPost, CommunitySpace]:
    settings = get_settings()
    await spaces.enforce_write_limits(user, "moderate", settings.COMMUNITY_MODERATION_LIMIT)
    row = (
        await db.execute(
            select(CommunityComment, CommunityPost, CommunitySpace)
            .join(CommunityPost, CommunityPost.id == CommunityComment.post_id)
            .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
            .where(CommunityComment.id == comment_id)
        )
    ).first()
    roles = await spaces.held_roles(db, user)
    if (
        row is None
        or row[0].deleted_at is not None
        or row[1].deleted_at is not None
        or not spaces.can_view(row[2], roles)
    ):
        raise not_found("Comment not found.")
    comment, post, space = row
    if not await spaces.can_moderate(db, space.id, user, roles):
        raise forbidden("Only space moderators can do this.")
    return comment, post, space


# ------------------------------------------------------------------- posts


async def _post_read(
    db: AsyncSession, user: User, post: CommunityPost, space: CommunitySpace
) -> PostRead:
    author = await posts.author_of(db, post)
    read = posts.build_post_read(post, space, author, user)
    read.removed_reason = post.removed_reason
    return read


async def set_post_status(
    db: AsyncSession,
    user: User,
    post_id: uuid.UUID,
    new_status: PostStatus,
    *,
    reason: str | None,
    action: AuditAction,
) -> PostRead:
    post, space = await _moderated_post(db, user, post_id)
    if post.status == new_status.value:
        raise conflict("The post is already in this state.", INVALID_STATE)
    if new_status == PostStatus.published and post.status not in (
        PostStatus.hidden.value,
        PostStatus.removed.value,
        PostStatus.flagged.value,
    ):
        raise conflict("Only hidden, removed or flagged posts can be restored.", INVALID_STATE)
    before = {"status": post.status, "removed_reason": post.removed_reason}
    post.status = new_status.value
    post.removed_reason = reason if new_status == PostStatus.removed else None
    post.updated_at = _now()
    await audit_service.record(
        db,
        _actor(user),
        action,
        target_type=AuditTargetType.community_post,
        target_id=post.id,
        reason=reason,
        before=before,
        after={"status": post.status, "removed_reason": post.removed_reason},
    )
    await db.commit()
    await db.refresh(post)
    return await _post_read(db, user, post, space)


async def hide_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    return await set_post_status(
        db, user, post_id, PostStatus.hidden, reason=None, action=AuditAction.community_post_hidden
    )


async def remove_post(db: AsyncSession, user: User, post_id: uuid.UUID, reason: str) -> PostRead:
    return await set_post_status(
        db,
        user,
        post_id,
        PostStatus.removed,
        reason=reason,
        action=AuditAction.community_post_removed,
    )


async def restore_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    return await set_post_status(
        db,
        user,
        post_id,
        PostStatus.published,
        reason=None,
        action=AuditAction.community_post_restored,
    )


# ---------------------------------------------------------------- comments


async def set_comment_status(
    db: AsyncSession,
    user: User,
    comment_id: uuid.UUID,
    new_status: PostStatus,
    *,
    reason: str | None,
    action: AuditAction,
) -> CommentRead:
    comment, _post, _space = await _moderated_comment(db, user, comment_id)
    if comment.status == new_status.value:
        raise conflict("The comment is already in this state.", INVALID_STATE)
    if new_status == PostStatus.published and comment.status not in (
        PostStatus.hidden.value,
        PostStatus.removed.value,
        PostStatus.flagged.value,
    ):
        raise conflict(
            "Only hidden, removed or flagged comments can be restored.", INVALID_STATE
        )
    before = {"status": comment.status}
    comment.status = new_status.value
    comment.updated_at = _now()
    await audit_service.record(
        db,
        _actor(user),
        action,
        target_type=AuditTargetType.community_comment,
        target_id=comment.id,
        reason=reason,
        before=before,
        after={"status": comment.status},
    )
    await db.commit()
    await db.refresh(comment)
    author = (
        await db.execute(select(User).where(User.id == comment.author_id))
    ).scalar_one_or_none()
    return comments.build_comment_read(comment, author, user)


async def hide_comment(db: AsyncSession, user: User, comment_id: uuid.UUID) -> CommentRead:
    return await set_comment_status(
        db,
        user,
        comment_id,
        PostStatus.hidden,
        reason=None,
        action=AuditAction.community_comment_hidden,
    )


async def remove_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, reason: str
) -> CommentRead:
    return await set_comment_status(
        db,
        user,
        comment_id,
        PostStatus.removed,
        reason=reason,
        action=AuditAction.community_comment_removed,
    )


async def restore_comment(db: AsyncSession, user: User, comment_id: uuid.UUID) -> CommentRead:
    return await set_comment_status(
        db,
        user,
        comment_id,
        PostStatus.published,
        reason=None,
        action=AuditAction.community_comment_restored,
    )


# ----------------------------------------------------------- reported queue


def _excerpt(text: str) -> str:
    text = " ".join(text.split())
    return text[:EXCERPT_CHARS]


_SCAN_CAP = 200


async def _reported_page(
    db: AsyncSession,
    space_ids: set[uuid.UUID] | None,
    *,
    cursor: str | None,
    limit: int,
) -> ReportedPage:
    """Open reports about posts/comments, newest first, keyset on the
    report ``(created_at, id)``. ``space_ids`` None = all spaces (admin
    console); otherwise only those spaces. Rows outside the scope are
    filtered after the keyset scan (bounded to ``_SCAN_CAP`` reports per
    page) — the cursor always advances, so no page repeats work."""
    query = (
        select(UserReport)
        .where(
            UserReport.status == CaseStatus.open.value,
            UserReport.target_type.in_(
                [ModerationTarget.post.value, ModerationTarget.comment.value]
            ),
        )
        .order_by(UserReport.created_at.desc(), UserReport.id.desc())
        .limit(_SCAN_CAP)
    )
    if cursor is not None:
        after_created, after_id = comments.decode_cursor(cursor)
        query = query.where(
            (UserReport.created_at < after_created)
            | ((UserReport.created_at == after_created) & (UserReport.id < after_id))
        )
    rows = list((await db.execute(query)).scalars().all())

    items: list[ReportedItemRead] = []
    last_included: UserReport | None = None
    scanned_all = len(rows) < _SCAN_CAP
    for report in rows:
        target = await _target_snapshot(db, report, space_ids)
        if target is None:
            continue
        items.append(
            ReportedItemRead(
                report_id=report.id,
                category=report.category,
                description=report.description,
                created_at=report.created_at,
                target=target,
            )
        )
        if len(items) <= limit:
            last_included = report
        if len(items) > limit:
            break

    has_more = len(items) > limit or (not scanned_all and len(items) <= limit)
    items = items[:limit]
    next_cursor = None
    if has_more:
        tail = last_included if last_included is not None else (rows[-1] if rows else None)
        if tail is not None:
            next_cursor = comments.encode_cursor(tail.created_at, tail.id)
    # Scan cap hit with everything filtered out: continue from the last
    # scanned report so the client can keep paging.
    if has_more and not items and rows:
        next_cursor = comments.encode_cursor(rows[-1].created_at, rows[-1].id)
    return ReportedPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def _target_snapshot(
    db: AsyncSession, report: UserReport, space_ids: set[uuid.UUID] | None
) -> ReportedTargetRead | None:
    """The reported post/comment, or None when it is outside the scope
    or soft-deleted meanwhile."""
    if report.target_type == ModerationTarget.post.value:
        post_row = (
            await db.execute(
                select(CommunityPost, CommunitySpace)
                .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
                .where(CommunityPost.id == report.target_id)
            )
        ).first()
        if post_row is None:
            return None
        post, space = post_row
        if post.deleted_at is not None or (space_ids is not None and space.id not in space_ids):
            return None
        author = None if post.is_anonymous else await posts.author_of(db, post)
        return ReportedTargetRead(
            target_type="post",
            target_id=post.id,
            space_id=space.id,
            space_slug=space.slug,
            post_id=post.id,
            title=post.title,
            excerpt=_excerpt(post.content),
            status=post.status,
            is_anonymous=post.is_anonymous,
            author=spaces.author_card(author) if author else None,
            author_role=None if post.is_anonymous else UserRole(post.author_role),
            created_at=post.created_at,
        )
    row = (
        await db.execute(
            select(CommunityComment, CommunityPost, CommunitySpace)
            .join(CommunityPost, CommunityPost.id == CommunityComment.post_id)
            .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
            .where(CommunityComment.id == report.target_id)
        )
    ).first()
    if row is None:
        return None
    comment, post, space = row
    if comment.deleted_at is not None or (space_ids is not None and space.id not in space_ids):
        return None
    author = None
    if not comment.is_anonymous and comment.author_id is not None:
        author = (
            await db.execute(select(User).where(User.id == comment.author_id))
        ).scalar_one_or_none()
    return ReportedTargetRead(
        target_type="comment",
        target_id=comment.id,
        space_id=space.id,
        space_slug=space.slug,
        post_id=post.id,
        title=post.title,
        excerpt=_excerpt(comment.body),
        status=comment.status,
        is_anonymous=comment.is_anonymous,
        author=spaces.author_card(author) if author else None,
        author_role=None if comment.is_anonymous else UserRole(comment.author_role),
        created_at=comment.created_at,
    )


async def list_reported(
    db: AsyncSession, user: User, *, cursor: str | None, limit: int
) -> ReportedPage:
    """The moderator queue: reports about content in the caller's spaces.
    403 for callers who moderate nothing."""
    moderated = await spaces.moderated_space_ids(db, user)
    if not moderated:
        raise forbidden("Only space moderators can see the reported queue.")
    return await _reported_page(db, moderated, cursor=cursor, limit=limit)


async def admin_list_reported(
    db: AsyncSession, *, cursor: str | None, limit: int
) -> ReportedPage:
    """The admin-console queue: every space (support level enforced in
    the router)."""
    return await _reported_page(db, None, cursor=cursor, limit=limit)
