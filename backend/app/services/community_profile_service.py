"""Community user profiles: public profile card and member posts.

- The profile card is public to any signed-in member.
- Anonymity is preserved end to end: another member's profile lists
  only visible, NON-anonymous posts in spaces the viewer's roles may
  see. The owner sees every non-deleted post of their own, including
  anonymous ones (``build_post_read`` still nulls the author card, so
  no response shape differs).
- Cursor pagination only (keyset ``created_at DESC, id DESC``), same
  urlsafe-base64 ``"<iso>|<uuid>"`` shape as the feed.
"""

import base64
import binascii
import uuid
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import not_found, validation_error
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityPost,
    CommunitySpace,
    PostStatus,
)
from app.models.user import User
from app.schemas.community import (
    CommunityProfileRead,
    ProfilePostPage,
)
from app.services import community_space_service as spaces
from app.services.community_feed_service import build_post_items

_VISIBLE = [s.value for s in VISIBLE_STATUSES]


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _encode_cursor(created_at: datetime, row_id: uuid.UUID) -> str:
    raw = f"{_aware(created_at).isoformat()}|{row_id}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        created_raw, id_raw = raw.split("|", 1)
        return datetime.fromisoformat(created_raw), uuid.UUID(id_raw)
    except (ValueError, binascii.Error):
        raise validation_error("Invalid cursor.") from None


async def _member_or_404(db: AsyncSession, user_id: uuid.UUID) -> User:
    member = (
        await db.execute(select(User).where(User.id == user_id, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if member is None:
        raise not_found("Member not found.")
    return member


async def _count(db: AsyncSession, query: Select[tuple[int]]) -> int:
    return int((await db.execute(query)).scalar_one() or 0)


async def _post_count_for(db: AsyncSession, viewer: User, member: User) -> int:
    base = (
        select(func.count())
        .select_from(CommunityPost)
        .where(
            CommunityPost.author_id == member.id,
            CommunityPost.deleted_at.is_(None),
            CommunityPost.status != PostStatus.draft.value,
        )
    )
    if viewer.id == member.id:
        return await _count(db, base)
    roles = await spaces.held_roles(db, viewer)
    space_rows = (await db.execute(select(CommunitySpace))).scalars().all()
    visible_ids = [s.id for s in space_rows if spaces.can_view(s, roles)]
    if not visible_ids:
        return 0
    return await _count(
        db,
        base.where(
            CommunityPost.is_anonymous.is_(False),
            CommunityPost.status.in_(_VISIBLE),
            CommunityPost.space_id.in_(visible_ids),
        ),
    )


async def _profile_read(db: AsyncSession, viewer: User, member: User) -> CommunityProfileRead:
    card = spaces.author_card(member)
    if card is None:  # pragma: no cover - _member_or_404 already filtered
        raise not_found("Member not found.")
    return CommunityProfileRead(
        user=card,
        joined_at=member.created_at,
        post_count=await _post_count_for(db, viewer, member),
        is_me=viewer.id == member.id,
    )


async def get_profile(db: AsyncSession, viewer: User, user_id: uuid.UUID) -> CommunityProfileRead:
    member = await _member_or_404(db, user_id)
    return await _profile_read(db, viewer, member)


async def list_posts(
    db: AsyncSession,
    viewer: User,
    user_id: uuid.UUID,
    *,
    limit: int,
    cursor: str | None,
    status: Literal["published", "draft"] | None = None,
) -> ProfilePostPage:
    member = await _member_or_404(db, user_id)
    own = viewer.id == member.id
    if status == "draft" and not own:
        return ProfilePostPage(items=[], next_cursor=None, has_more=False)

    conditions = [
        CommunityPost.author_id == member.id,
        CommunityPost.deleted_at.is_(None),
    ]
    roles = await spaces.held_roles(db, viewer)
    space_rows = (await db.execute(select(CommunitySpace))).scalars().all()
    if own:
        space_map = {s.id: s for s in space_rows}
        if status == "draft":
            conditions.append(CommunityPost.status == PostStatus.draft.value)
        else:
            conditions.append(CommunityPost.status != PostStatus.draft.value)
    else:
        space_map = {s.id: s for s in space_rows if spaces.can_view(s, roles)}
        if not space_map:
            return ProfilePostPage(items=[], next_cursor=None, has_more=False)
        conditions.extend(
            [
                CommunityPost.is_anonymous.is_(False),
                CommunityPost.status.in_(_VISIBLE),
                CommunityPost.space_id.in_(list(space_map)),
            ]
        )

    query = (
        select(CommunityPost)
        .where(*conditions)
        .order_by(CommunityPost.created_at.desc(), CommunityPost.id.desc())
        .limit(limit + 1)
    )
    if cursor is not None:
        after_created, after_id = _decode_cursor(cursor)
        query = query.where(
            (CommunityPost.created_at < after_created)
            | ((CommunityPost.created_at == after_created) & (CommunityPost.id < after_id))
        )

    rows = list((await db.execute(query)).scalars().all())
    has_more = len(rows) > limit
    page = rows[:limit]
    items = await build_post_items(db, viewer, page, space_map)
    next_cursor = _encode_cursor(page[-1].created_at, page[-1].id) if has_more and page else None
    return ProfilePostPage(items=items, next_cursor=next_cursor, has_more=has_more)
