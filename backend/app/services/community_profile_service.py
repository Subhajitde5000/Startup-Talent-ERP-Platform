"""Community user profiles: posts, followers and following.

- The profile card is public to any signed-in member; management
  actions (remove a follower) work only on the caller's own edges.
- Anonymity is preserved end to end: another member's profile lists
  only visible, NON-anonymous posts in spaces the viewer's roles may
  see. The owner sees every non-deleted post of their own, including
  anonymous ones (``build_post_read`` still nulls the author card, so
  no response shape differs).
- Follow edges are idempotent: the (follower, followee) pair is the
  primary key, a concurrent double-follow surfaces as ``IntegrityError``
  and is treated as already-followed.
- Counts come from ``COUNT`` over the covering indexes — nothing is
  denormalized, so nothing can drift.
- Cursor pagination only (keyset ``created_at DESC, id DESC``), same
  urlsafe-base64 ``"<iso>|<uuid>"`` shape as the feed.
"""

import base64
import binascii
import uuid
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import Select, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import conflict, not_found, validation_error
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityFollow,
    CommunityPost,
    CommunitySpace,
    PostStatus,
)
from app.models.user import User
from app.schemas.community import (
    CommunityProfileRead,
    FollowPage,
    FollowRead,
    ProfilePostPage,
)
from app.services import community_space_service as spaces
from app.services.community_feed_service import build_post_items
from app.services.community_space_service import enforce_write_limits, require_verified_email

_VISIBLE = [s.value for s in VISIBLE_STATUSES]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


# ----------------------------------------------------------------- cursors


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


# ----------------------------------------------------------------- lookups


async def _member_or_404(db: AsyncSession, user_id: uuid.UUID) -> User:
    member = (
        await db.execute(select(User).where(User.id == user_id, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if member is None:
        raise not_found("Member not found.")
    return member


async def _edge_exists(db: AsyncSession, follower_id: uuid.UUID, followee_id: uuid.UUID) -> bool:
    row = await db.execute(
        select(CommunityFollow.created_at).where(
            CommunityFollow.follower_id == follower_id,
            CommunityFollow.followee_id == followee_id,
        )
    )
    return row.scalar_one_or_none() is not None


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


# ----------------------------------------------------------------- profile


async def _profile_read(db: AsyncSession, viewer: User, member: User) -> CommunityProfileRead:
    card = spaces.author_card(member)
    if card is None:  # pragma: no cover - _member_or_404 already filtered
        raise not_found("Member not found.")
    follower_count = await _count(
        db,
        select(func.count())
        .select_from(CommunityFollow)
        .where(CommunityFollow.followee_id == member.id),
    )
    following_count = await _count(
        db,
        select(func.count())
        .select_from(CommunityFollow)
        .where(CommunityFollow.follower_id == member.id),
    )
    is_me = viewer.id == member.id
    return CommunityProfileRead(
        user=card,
        joined_at=member.created_at,
        post_count=await _post_count_for(db, viewer, member),
        follower_count=follower_count,
        following_count=following_count,
        is_me=is_me,
        is_following=False if is_me else await _edge_exists(db, viewer.id, member.id),
        follows_me=False if is_me else await _edge_exists(db, member.id, viewer.id),
    )


async def get_profile(db: AsyncSession, viewer: User, user_id: uuid.UUID) -> CommunityProfileRead:
    member = await _member_or_404(db, user_id)
    return await _profile_read(db, viewer, member)


# ------------------------------------------------------------------- posts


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
        # The owner manages every post they wrote, wherever it lives.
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


# ----------------------------------------------------------------- follows


async def follow(db: AsyncSession, viewer: User, user_id: uuid.UUID) -> CommunityProfileRead:
    """Idempotent PUT. Self-follows are a 409, unknown members a 404."""
    require_verified_email(viewer)
    await enforce_write_limits(viewer, "follow", get_settings().COMMUNITY_FOLLOW_LIMIT)
    member = await _member_or_404(db, user_id)
    if member.id == viewer.id:
        raise conflict("You cannot follow yourself.", "SELF_ACTION")
    if not await _edge_exists(db, viewer.id, member.id):
        db.add(CommunityFollow(follower_id=viewer.id, followee_id=member.id))
        try:
            await db.commit()
        except IntegrityError:
            # Concurrent double-follow: the PK already holds the edge.
            await db.rollback()
    return await _profile_read(db, viewer, member)


async def unfollow(db: AsyncSession, viewer: User, user_id: uuid.UUID) -> CommunityProfileRead:
    """Idempotent DELETE."""
    require_verified_email(viewer)
    await enforce_write_limits(viewer, "follow", get_settings().COMMUNITY_FOLLOW_LIMIT)
    member = await _member_or_404(db, user_id)
    if member.id == viewer.id:
        raise conflict("You cannot follow yourself.", "SELF_ACTION")
    edge = (
        await db.execute(
            select(CommunityFollow).where(
                CommunityFollow.follower_id == viewer.id,
                CommunityFollow.followee_id == member.id,
            )
        )
    ).scalar_one_or_none()
    if edge is not None:
        await db.delete(edge)
        await db.commit()
    return await _profile_read(db, viewer, member)


async def remove_follower(db: AsyncSession, viewer: User, follower_id: uuid.UUID) -> None:
    """Drop the ``follower -> viewer`` edge. Idempotent; owners only
    (the route is fixed to ``/me``, so the edge always targets the caller)."""
    require_verified_email(viewer)
    await enforce_write_limits(viewer, "follow", get_settings().COMMUNITY_FOLLOW_LIMIT)
    edge = (
        await db.execute(
            select(CommunityFollow).where(
                CommunityFollow.follower_id == follower_id,
                CommunityFollow.followee_id == viewer.id,
            )
        )
    ).scalar_one_or_none()
    if edge is not None:
        await db.delete(edge)
        await db.commit()


# ------------------------------------------------------------------- lists


async def _follow_page(
    db: AsyncSession,
    viewer: User,
    member: User,
    *,
    direction: str,
    limit: int,
    cursor: str | None,
) -> FollowPage:
    """Shared pager. ``direction="followers"`` lists who follows ``member``;
    ``"following"`` lists who ``member`` follows. Deleted accounts drop out."""
    if direction == "followers":
        fixed, listed = CommunityFollow.followee_id, CommunityFollow.follower_id
    else:
        fixed, listed = CommunityFollow.follower_id, CommunityFollow.followee_id

    query = (
        select(CommunityFollow.created_at, User)
        .join(User, User.id == listed)
        .where(fixed == member.id, User.deleted_at.is_(None))
        .order_by(CommunityFollow.created_at.desc(), listed.desc())
        .limit(limit + 1)
    )
    if cursor is not None:
        after_created, after_id = _decode_cursor(cursor)
        query = query.where(
            (CommunityFollow.created_at < after_created)
            | ((CommunityFollow.created_at == after_created) & (listed < after_id))
        )

    rows = (await db.execute(query)).all()
    has_more = len(rows) > limit
    page = rows[:limit]

    # The viewer's own follow state over the listed users, one query.
    listed_ids = [user.id for _, user in page]
    viewer_follows: set[uuid.UUID] = set()
    if listed_ids:
        out = await db.execute(
            select(CommunityFollow.followee_id).where(
                CommunityFollow.follower_id == viewer.id,
                CommunityFollow.followee_id.in_(listed_ids),
            )
        )
        viewer_follows = set(out.scalars())

    items: list[FollowRead] = []
    for created_at, user in page:
        card = spaces.author_card(user)
        if card is None:  # pragma: no cover - deleted users filtered above
            continue
        items.append(
            FollowRead(
                user=card,
                followed_at=created_at,
                is_following=user.id in viewer_follows,
                is_me=user.id == viewer.id,
            )
        )

    next_cursor = _encode_cursor(page[-1][0], page[-1][1].id) if has_more and page else None
    return FollowPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def list_followers(
    db: AsyncSession, viewer: User, user_id: uuid.UUID, *, limit: int, cursor: str | None
) -> FollowPage:
    member = await _member_or_404(db, user_id)
    return await _follow_page(db, viewer, member, direction="followers", limit=limit, cursor=cursor)


async def list_following(
    db: AsyncSession, viewer: User, user_id: uuid.UUID, *, limit: int, cursor: str | None
) -> FollowPage:
    member = await _member_or_404(db, user_id)
    return await _follow_page(db, viewer, member, direction="following", limit=limit, cursor=cursor)
