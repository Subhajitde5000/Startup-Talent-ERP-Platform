"""Community in-app notifications (replies, accepted answers, discussion rooms)."""

import base64
import binascii
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import not_found, validation_error
from app.models.community import (
    CommunityComment,
    CommunityNotification,
    CommunityPost,
    CommunityPostParticipant,
    PostType,
)
from app.models.user import User
from app.schemas.community import CommunityNotificationPage, CommunityNotificationRead


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _clip(text: str, limit: int = 120) -> str:
    cleaned = " ".join((text or "").split())
    return cleaned if len(cleaned) <= limit else f"{cleaned[: limit - 1]}…"


async def notify_on_comment(
    db: AsyncSession,
    comment: CommunityComment,
    post: CommunityPost,
    actor: User,
    *,
    parent_author_id: uuid.UUID | None = None,
) -> None:
    """Create notifications for post author, parent comment author, and joined discussion peers."""
    actor_label = "Someone" if comment.is_anonymous else actor.display_name
    seen: set[uuid.UUID] = {actor.id}
    rows: list[CommunityNotification] = []

    if post.author_id is not None and post.author_id not in seen:
        seen.add(post.author_id)
        rows.append(
            CommunityNotification(
                user_id=post.author_id,
                actor_id=None if comment.is_anonymous else actor.id,
                post_id=post.id,
                comment_id=comment.id,
                kind="post_reply",
                title=f"{actor_label} replied to your post",
                body=_clip(post.title, 140),
            )
        )

    if parent_author_id is not None and parent_author_id not in seen:
        seen.add(parent_author_id)
        rows.append(
            CommunityNotification(
                user_id=parent_author_id,
                actor_id=None if comment.is_anonymous else actor.id,
                post_id=post.id,
                comment_id=comment.id,
                kind="comment_reply",
                title=f"{actor_label} replied to your comment",
                body=_clip(comment.body, 140),
            )
        )

    if post.post_type == PostType.discussion.value:
        participant_ids = (
            await db.execute(
                select(CommunityPostParticipant.user_id).where(
                    CommunityPostParticipant.post_id == post.id
                )
            )
        ).scalars()
        for uid in participant_ids:
            if uid in seen:
                continue
            seen.add(uid)
            rows.append(
                CommunityNotification(
                    user_id=uid,
                    actor_id=None if comment.is_anonymous else actor.id,
                    post_id=post.id,
                    comment_id=comment.id,
                    kind="discussion_message",
                    title=f"New reply in {_clip(post.title, 80)}",
                    body=f"{actor_label}: {_clip(comment.body, 110)}",
                )
            )

    for row in rows:
        db.add(row)


async def notify_on_accepted_answer(
    db: AsyncSession,
    comment: CommunityComment,
    post: CommunityPost,
    actor: User,
) -> None:
    if comment.author_id is None or comment.author_id == actor.id:
        return
    db.add(
        CommunityNotification(
            user_id=comment.author_id,
            actor_id=actor.id,
            post_id=post.id,
            comment_id=comment.id,
            kind="accepted_answer",
            title="Your answer was marked as Accepted",
            body=_clip(post.title, 140),
        )
    )


def _read(n: CommunityNotification) -> CommunityNotificationRead:
    return CommunityNotificationRead(
        id=n.id,
        post_id=n.post_id,
        comment_id=n.comment_id,
        kind=n.kind,
        title=n.title,
        body=n.body,
        unread=n.read_at is None,
        created_at=n.created_at,
    )


async def list_notifications(
    db: AsyncSession, user: User, *, limit: int, cursor: str | None
) -> CommunityNotificationPage:
    after: tuple[datetime, uuid.UUID] | None = None
    if cursor is not None:
        try:
            raw = base64.urlsafe_b64decode(cursor.encode()).decode()
            created_raw, id_raw = raw.split("|", 1)
            after = (datetime.fromisoformat(created_raw), uuid.UUID(id_raw))
        except (ValueError, binascii.Error):
            raise validation_error("Invalid cursor.") from None

    query = (
        select(CommunityNotification)
        .where(CommunityNotification.user_id == user.id)
        .order_by(CommunityNotification.created_at.desc(), CommunityNotification.id.desc())
        .limit(limit + 1)
    )
    if after is not None:
        after_created, after_id = after
        query = query.where(
            (CommunityNotification.created_at < after_created)
            | (
                (CommunityNotification.created_at == after_created)
                & (CommunityNotification.id < after_id)
            )
        )
    rows = list((await db.execute(query)).scalars().all())
    has_more = len(rows) > limit
    page = rows[:limit]
    unread_count = int(
        (
            await db.execute(
                select(func.count())
                .select_from(CommunityNotification)
                .where(
                    CommunityNotification.user_id == user.id,
                    CommunityNotification.read_at.is_(None),
                )
            )
        ).scalar_one()
        or 0
    )
    next_cursor = None
    if has_more and page:
        raw = f"{_aware(page[-1].created_at).isoformat()}|{page[-1].id}"
        next_cursor = base64.urlsafe_b64encode(raw.encode()).decode()
    return CommunityNotificationPage(
        items=[_read(n) for n in page],
        unread_count=unread_count,
        next_cursor=next_cursor,
        has_more=has_more,
    )


async def mark_read(
    db: AsyncSession, user: User, notification_id: uuid.UUID
) -> CommunityNotificationRead:
    row = (
        await db.execute(
            select(CommunityNotification).where(
                CommunityNotification.id == notification_id,
                CommunityNotification.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Notification not found.")
    if row.read_at is None:
        row.read_at = _now()
        await db.commit()
        await db.refresh(row)
    return _read(row)


async def mark_all_read(db: AsyncSession, user: User) -> int:
    res = await db.execute(
        update(CommunityNotification)
        .where(
            CommunityNotification.user_id == user.id,
            CommunityNotification.read_at.is_(None),
        )
        .values(read_at=_now())
    )
    await db.commit()
    return int(res.rowcount or 0)  # type: ignore[attr-defined]
