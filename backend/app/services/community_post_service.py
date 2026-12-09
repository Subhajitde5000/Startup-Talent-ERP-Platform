"""Community posts (Step 10b).

- Create: the caller writes as an ``author_role`` they actually hold (and
  that the space allows), with a post type the space allows. ``poll``
  arrived with 10f (options required, created atomically); ``ama`` waits
  for 10i, ``announcement`` is reserved — those two are a 422 today.
  Anonymous only where the space permits it; the author is stored anyway
  and hidden from every response (plan decision 1). Posts publish
  immediately; the 10g pre-publication scan slots into this path later.
- Edit: author only, inside the edit window, published posts only, not
  while locked. Soft delete: author only.
- Pin and lock: space moderators/hosts or a platform-admin-role user. A
  locked post refuses new comments and author edits; reactions stay
  allowed (plan decision 11). Hide/remove/restore are 10h.
- Abuse limits: per-minute + per-day budgets, duplicate-title detection
  (409 ``DUPLICATE_POST``), link/mention caps in the schema layer.
"""

import base64
import binascii
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import (
    DUPLICATE_POST,
    EDIT_WINDOW_EXPIRED,
    POST_LOCKED,
    AppException,
    conflict,
    forbidden,
    not_found,
    validation_error,
)
from app.models.community import (
    CREATABLE_POST_TYPES,
    VISIBLE_STATUSES,
    CommunityPost,
    CommunityPostParticipant,
    CommunityReaction,
    CommunitySpace,
    PostStatus,
    PostType,
    ReactionKind,
)
from app.models.moderation import ModerationTarget, ScanVerdict
from app.models.user import User, UserRole
from app.schemas.community import (
    ParticipantPage,
    ParticipantRead,
    PollRead,
    PostCreate,
    PostRead,
    PostUpdate,
    VoteKind,
)
from app.services import community_space_service as spaces

_VISIBLE = [s.value for s in VISIBLE_STATUSES]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _edit_deadline(post: CommunityPost) -> datetime:
    window = timedelta(minutes=get_settings().COMMUNITY_EDIT_WINDOW_MINUTES)
    return _aware(post.created_at) + window


def _can_edit(post: CommunityPost, user: User) -> bool:
    if post.author_id != user.id or post.deleted_at is not None or post.locked_at is not None:
        return False
    if post.status == PostStatus.draft.value:
        return True
    return post.status == PostStatus.published.value and _now() < _edit_deadline(post)


async def _viewer_state(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[list[VoteKind], bool]:
    kinds = [
        kind
        for kind in (
            await db.execute(
                select(CommunityReaction.kind).where(
                    CommunityReaction.user_id == user.id,
                    CommunityReaction.post_id == post_id,
                )
            )
        ).scalars()
    ]
    votes = [k for k in kinds if k != ReactionKind.bookmark.value]
    return votes, ReactionKind.bookmark.value in kinds  # type: ignore[return-value]


async def _participation_state(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[int, bool]:
    count = int(
        (
            await db.execute(
                select(func.count())
                .select_from(CommunityPostParticipant)
                .where(CommunityPostParticipant.post_id == post_id)
            )
        ).scalar_one()
        or 0
    )
    joined = (
        await db.execute(
            select(CommunityPostParticipant.created_at).where(
                CommunityPostParticipant.post_id == post_id,
                CommunityPostParticipant.user_id == user.id,
            )
        )
    ).scalar_one_or_none() is not None
    return count, joined


def build_post_read(
    post: CommunityPost,
    space: CommunitySpace,
    author: User | None,
    user: User,
    *,
    my_reactions: list[VoteKind] | None = None,
    is_bookmarked: bool = False,
    participant_count: int = 0,
    is_joined: bool = False,
    poll: PollRead | None = None,
) -> PostRead:
    """Anonymous posts carry neither the author card nor the author role
    (the role could narrow the author down inside a small lounge)."""
    anonymous = post.is_anonymous
    return PostRead(
        id=post.id,
        space_id=space.id,
        space_slug=space.slug,
        space_name=space.name,
        post_type=PostType(post.post_type),
        title=post.title,
        content=post.content,
        tags=list(post.tags or []),
        stage_badge=post.stage_badge,  # type: ignore[arg-type]
        status=post.status,
        is_anonymous=anonymous,
        author=None if anonymous else spaces.author_card(author),
        author_role=None if anonymous else UserRole(post.author_role),
        helpful_votes=post.helpful_votes,
        comment_count=post.comment_count,
        accepted_comment_id=post.accepted_comment_id,
        is_pinned=post.pinned_at is not None,
        is_locked=post.locked_at is not None,
        created_at=post.created_at,
        updated_at=post.updated_at,
        can_edit=_can_edit(post, user),
        my_reactions=my_reactions or [],
        is_bookmarked=is_bookmarked,
        participant_count=participant_count,
        is_joined=is_joined,
        poll=poll,
    )


async def visible_post_or_404(
    db: AsyncSession, user: User, post_id: uuid.UUID, roles: set[str]
) -> tuple[CommunityPost, CommunitySpace]:
    """The post exists, is not soft-deleted, its status is visible to
    plain members, and the caller's roles may see its space — else 404.
    The 10h moderator views come later."""
    row = (
        await db.execute(
            select(CommunityPost, CommunitySpace)
            .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
            .where(CommunityPost.id == post_id)
        )
    ).first()
    if row is None:
        raise not_found("Post not found.")
    post, space = row
    if (
        post.deleted_at is not None
        or post.status not in _VISIBLE
        or not spaces.can_view(space, roles)
    ):
        raise not_found("Post not found.")
    return post, space


async def _author_post_or_404(
    db: AsyncSession, user: User, post_id: uuid.UUID, roles: set[str]
) -> tuple[CommunityPost, CommunitySpace]:
    """Load a non-deleted post for an author action (including own drafts)."""
    row = (
        await db.execute(
            select(CommunityPost, CommunitySpace)
            .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
            .where(CommunityPost.id == post_id)
        )
    ).first()
    if (
        row is not None
        and row[0].author_id == user.id
        and row[0].deleted_at is None
        and row[0].status == PostStatus.draft.value
        and spaces.can_view(row[1], roles)
    ):
        return row[0], row[1]
    return await visible_post_or_404(db, user, post_id, roles)


async def author_of(db: AsyncSession, post: CommunityPost) -> User | None:
    if post.author_id is None:
        return None
    return (await db.execute(select(User).where(User.id == post.author_id))).scalar_one_or_none()


async def create_post(db: AsyncSession, user: User, payload: PostCreate) -> PostRead:
    settings = get_settings()
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "post", settings.COMMUNITY_POST_LIMIT)
    await spaces.enforce_daily_limit(user, "post", settings.COMMUNITY_POST_DAY_LIMIT)

    roles = await spaces.held_roles(db, user)
    space = await spaces.visible_space_by_id(db, payload.space_id, roles)

    if payload.author_role.value not in roles:
        raise forbidden("You do not hold this role.")
    allowed_roles = set(space.allowed_roles or [])
    if allowed_roles and payload.author_role.value not in allowed_roles:
        raise forbidden("This role may not post in this space.")
    if payload.post_type not in CREATABLE_POST_TYPES:
        raise AppException(
            "POST_TYPE_NOT_AVAILABLE",
            "This post type is not available yet.",
            422,
        )
    if payload.post_type.value not in (space.allowed_post_types or []):
        raise AppException(
            "POST_TYPE_NOT_ALLOWED",
            "This space does not allow this post type.",
            422,
        )
    if payload.is_anonymous and not space.anonymous_allowed:
        raise AppException(
            "ANONYMOUS_NOT_ALLOWED",
            "This space does not allow anonymous posts.",
            422,
        )
    if payload.stage_badge is not None and payload.author_role != UserRole.startup:
        raise AppException(
            "STAGE_BADGE_NOT_ALLOWED",
            "Only startup authors can carry a stage badge.",
            422,
        )

    from app.services import community_poll_service as polls  # noqa: PLC0415
    from app.services import community_scan_service as scans  # noqa: PLC0415

    post_id = uuid.uuid4()
    if payload.is_draft:
        initial_status = PostStatus.draft.value
    else:
        cutoff = _now() - timedelta(seconds=settings.COMMUNITY_DUPLICATE_WINDOW_SECONDS)
        recent_titles = (
            await db.execute(
                select(CommunityPost.title)
                .where(
                    CommunityPost.author_id == user.id,
                    CommunityPost.deleted_at.is_(None),
                    CommunityPost.status != PostStatus.draft.value,
                    CommunityPost.created_at >= cutoff,
                )
                .order_by(CommunityPost.created_at.desc())
                .limit(20)
            )
        ).scalars()
        normalized = payload.title.casefold()
        if any(title.casefold() == normalized for title in recent_titles):
            raise conflict("You just posted something with the same title.", DUPLICATE_POST)

        # 10g: scan before the insert. On block the scan row (rule ids + risk
        # only) is committed as evidence and the post is never created.
        outcome = await scans.enforce_on_publish(
            db, ModerationTarget.post, post_id, payload.title, payload.content
        )
        initial_status = (
            PostStatus.flagged.value if outcome.verdict == ScanVerdict.flag else PostStatus.published.value
        )

    post = CommunityPost(
        id=post_id,
        space_id=space.id,
        author_id=user.id,
        author_role=payload.author_role.value,
        is_anonymous=payload.is_anonymous,
        post_type=payload.post_type.value,
        title=payload.title,
        content=payload.content,
        tags=payload.tags,
        stage_badge=payload.stage_badge.value if payload.stage_badge else None,
        status=initial_status,
    )
    # 10f: options live and die with the post, created in one transaction.
    if payload.post_type == PostType.poll and payload.poll is not None:
        post.poll_closes_at = polls.resolve_close_time(payload.poll)
    db.add(post)
    await db.flush()
    if payload.post_type == PostType.poll and payload.poll is not None:
        for option in polls.build_options(post.id, payload.poll):
            db.add(option)
    await db.commit()
    await db.refresh(post)
    poll_read = await polls.poll_read_for_post(db, user, post)
    return build_post_read(post, space, user, user, poll=poll_read)


async def get_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    from app.services import community_poll_service as polls  # noqa: PLC0415

    roles = await spaces.held_roles(db, user)
    # 10h (plan D5): the author still sees their own hidden/removed post,
    # with the status and the removal reason. Everyone else gets the 404.
    row = (
        await db.execute(
            select(CommunityPost, CommunitySpace)
            .join(CommunitySpace, CommunitySpace.id == CommunityPost.space_id)
            .where(CommunityPost.id == post_id)
        )
    ).first()
    if (
        row is not None
        and row[0].author_id == user.id
        and row[0].deleted_at is None
        and row[0].status
        in (PostStatus.draft.value, PostStatus.hidden.value, PostStatus.removed.value)
        and spaces.can_view(row[1], roles)
    ):
        post, space = row
        author = await author_of(db, post)
        read = build_post_read(post, space, author, user)
        read.removed_reason = post.removed_reason
        return read

    post, space = await visible_post_or_404(db, user, post_id, roles)
    my_reactions, bookmarked = await _viewer_state(db, user, post.id)
    participant_count, is_joined = await _participation_state(db, user, post.id)
    author = await author_of(db, post)
    poll_read = await polls.poll_read_for_post(db, user, post)
    read = build_post_read(
        post,
        space,
        author,
        user,
        my_reactions=my_reactions,
        is_bookmarked=bookmarked,
        participant_count=participant_count,
        is_joined=is_joined,
        poll=poll_read,
    )
    await spaces.enrich_author_cards(db, [read.author])
    return read


async def update_post(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: PostUpdate
) -> PostRead:
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "post", get_settings().COMMUNITY_POST_LIMIT)
    roles = await spaces.held_roles(db, user)
    post, space = await _author_post_or_404(db, user, post_id, roles)
    if post.author_id != user.id:
        raise forbidden("Only the author can edit this post.")
    if post.locked_at is not None:
        raise conflict("This post is locked.", POST_LOCKED)
    is_draft = post.status == PostStatus.draft.value
    if not is_draft and post.status != PostStatus.published.value:
        raise conflict("This post cannot be edited while it is under review.", "INVALID_STATE")
    if not is_draft and _now() >= _edit_deadline(post):
        raise AppException(
            EDIT_WINDOW_EXPIRED,
            "The edit window for this post has passed.",
            403,
        )
    data = payload.model_dump(exclude_unset=True)
    # 10g: published edits are scanned like publishes; drafts are scanned on publish.
    if not is_draft and ("title" in data or "content" in data):
        from app.services import community_scan_service as scans  # noqa: PLC0415

        outcome = await scans.enforce_on_publish(
            db,
            ModerationTarget.post,
            post.id,
            data.get("title", post.title),
            data.get("content", post.content),
        )
        if outcome.verdict == ScanVerdict.flag:
            post.status = PostStatus.flagged.value
    if "title" in data:
        post.title = data["title"]
    if "content" in data:
        post.content = data["content"]
    if "tags" in data:
        post.tags = data["tags"]
    if "stage_badge" in data:
        badge = data["stage_badge"]
        if badge is not None and post.author_role != UserRole.startup.value:
            raise AppException(
                "STAGE_BADGE_NOT_ALLOWED",
                "Only startup authors can carry a stage badge.",
                422,
            )
        post.stage_badge = badge.value if badge is not None else None
    post.updated_at = _now()
    await db.commit()
    await db.refresh(post)
    my_reactions, bookmarked = await _viewer_state(db, user, post.id)
    return build_post_read(
        post, space, user, user, my_reactions=my_reactions, is_bookmarked=bookmarked
    )


async def publish_draft(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    """Publish one of the caller's draft posts after duplicate & safety checks."""
    settings = get_settings()
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "post", settings.COMMUNITY_POST_LIMIT)
    await spaces.enforce_daily_limit(user, "post", settings.COMMUNITY_POST_DAY_LIMIT)

    roles = await spaces.held_roles(db, user)
    post, space = await _author_post_or_404(db, user, post_id, roles)
    if post.author_id != user.id:
        raise forbidden("Only the author can publish this post.")
    if post.status != PostStatus.draft.value:
        raise conflict("Only draft posts can be published.", "INVALID_STATE")
    if post.author_role not in roles:
        raise forbidden("You do not hold this role.")
    allowed_roles = set(space.allowed_roles or [])
    if allowed_roles and post.author_role not in allowed_roles:
        raise forbidden("This role may not post in this space.")
    if post.post_type not in (space.allowed_post_types or []):
        raise AppException(
            "POST_TYPE_NOT_ALLOWED",
            "This space does not allow this post type.",
            422,
        )

    cutoff = _now() - timedelta(seconds=settings.COMMUNITY_DUPLICATE_WINDOW_SECONDS)
    recent_titles = (
        await db.execute(
            select(CommunityPost.title)
            .where(
                CommunityPost.author_id == user.id,
                CommunityPost.id != post.id,
                CommunityPost.deleted_at.is_(None),
                CommunityPost.status != PostStatus.draft.value,
                CommunityPost.created_at >= cutoff,
            )
            .order_by(CommunityPost.created_at.desc())
            .limit(20)
        )
    ).scalars()
    normalized = post.title.casefold()
    if any(title.casefold() == normalized for title in recent_titles):
        raise conflict("You just posted something with the same title.", DUPLICATE_POST)

    from app.services import community_poll_service as polls  # noqa: PLC0415
    from app.services import community_scan_service as scans  # noqa: PLC0415

    outcome = await scans.enforce_on_publish(
        db, ModerationTarget.post, post.id, post.title, post.content
    )
    now = _now()
    post.status = (
        PostStatus.flagged.value if outcome.verdict == ScanVerdict.flag else PostStatus.published.value
    )
    post.created_at = now
    post.updated_at = now
    await db.commit()
    await db.refresh(post)
    poll_read = await polls.poll_read_for_post(db, user, post)
    return build_post_read(post, space, user, user, poll=poll_read)


async def join_discussion(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    """Idempotent join for a visible discussion post."""
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "follow", get_settings().COMMUNITY_FOLLOW_LIMIT)
    roles = await spaces.held_roles(db, user)
    post, _ = await visible_post_or_404(db, user, post_id, roles)
    if post.post_type != PostType.discussion.value:
        raise AppException(
            "INVALID_POST_TYPE",
            "Only discussion posts can be joined as a topic room.",
            422,
        )
    exists = (
        await db.execute(
            select(CommunityPostParticipant.created_at).where(
                CommunityPostParticipant.post_id == post.id,
                CommunityPostParticipant.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if exists is None:
        db.add(CommunityPostParticipant(post_id=post.id, user_id=user.id))
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
    return await get_post(db, user, post.id)


async def leave_discussion(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    """Idempotent leave for a visible discussion post."""
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "follow", get_settings().COMMUNITY_FOLLOW_LIMIT)
    roles = await spaces.held_roles(db, user)
    post, _ = await visible_post_or_404(db, user, post_id, roles)
    row = (
        await db.execute(
            select(CommunityPostParticipant).where(
                CommunityPostParticipant.post_id == post.id,
                CommunityPostParticipant.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if row is not None:
        await db.delete(row)
        await db.commit()
    return await get_post(db, user, post.id)


async def list_participants(
    db: AsyncSession,
    user: User,
    post_id: uuid.UUID,
    *,
    limit: int,
    cursor: str | None,
) -> ParticipantPage:
    roles = await spaces.held_roles(db, user)
    post, _ = await visible_post_or_404(db, user, post_id, roles)
    after: tuple[datetime, uuid.UUID] | None = None
    if cursor is not None:
        try:
            raw = base64.urlsafe_b64decode(cursor.encode()).decode()
            created_raw, id_raw = raw.split("|", 1)
            after = (datetime.fromisoformat(created_raw), uuid.UUID(id_raw))
        except (ValueError, binascii.Error):
            raise validation_error("Invalid cursor.") from None

    query = (
        select(CommunityPostParticipant.created_at, User)
        .join(User, User.id == CommunityPostParticipant.user_id)
        .where(CommunityPostParticipant.post_id == post.id, User.deleted_at.is_(None))
        .order_by(
            CommunityPostParticipant.created_at.desc(),
            CommunityPostParticipant.user_id.desc(),
        )
        .limit(limit + 1)
    )
    if after is not None:
        after_created, after_id = after
        query = query.where(
            (CommunityPostParticipant.created_at < after_created)
            | (
                (CommunityPostParticipant.created_at == after_created)
                & (CommunityPostParticipant.user_id < after_id)
            )
        )
    rows = (await db.execute(query)).all()
    has_more = len(rows) > limit
    page = rows[:limit]
    items: list[ParticipantRead] = []
    for joined_at, member in page:
        card = spaces.author_card(member)
        if card is not None:
            items.append(ParticipantRead(user=card, joined_at=joined_at))
    next_cursor = None
    if has_more and page:
        raw = f"{_aware(page[-1][0]).isoformat()}|{page[-1][1].id}"
        next_cursor = base64.urlsafe_b64encode(raw.encode()).decode()
    return ParticipantPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def delete_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    """Author-only soft delete (moderator removal with a reason is 10h)."""
    roles = await spaces.held_roles(db, user)
    post, _ = await _author_post_or_404(db, user, post_id, roles)
    if post.author_id != user.id:
        raise forbidden("Only the author can delete this post.")
    post.deleted_at = _now()
    await db.commit()


async def _moderated_post(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[CommunityPost, CommunitySpace]:
    roles = await spaces.held_roles(db, user)
    post, space = await visible_post_or_404(db, user, post_id, roles)
    if not await spaces.can_moderate(db, space.id, user, roles):
        raise forbidden("Only space moderators can do this.")
    return post, space


async def set_pinned(db: AsyncSession, user: User, post_id: uuid.UUID, pinned: bool) -> PostRead:
    from app.models.audit import AuditAction, AuditTargetType  # noqa: PLC0415
    from app.services import audit_service  # noqa: PLC0415

    post, space = await _moderated_post(db, user, post_id)
    before = post.pinned_at is not None
    if pinned and post.pinned_at is None:
        post.pinned_at = _now()
    elif not pinned:
        post.pinned_at = None
    if before != pinned:
        # 10h retrofit: moderator actions land in the audit chain.
        await audit_service.record(
            db,
            audit_service.actor_for_moderator(user.id),
            AuditAction.community_post_pinned if pinned else AuditAction.community_post_unpinned,
            target_type=AuditTargetType.community_post,
            target_id=post.id,
            before={"is_pinned": before},
            after={"is_pinned": pinned},
        )
    await db.commit()
    await db.refresh(post)
    author = await author_of(db, post)
    return build_post_read(post, space, author, user)


async def set_locked(db: AsyncSession, user: User, post_id: uuid.UUID, locked: bool) -> PostRead:
    from app.models.audit import AuditAction, AuditTargetType  # noqa: PLC0415
    from app.services import audit_service  # noqa: PLC0415

    post, space = await _moderated_post(db, user, post_id)
    before = post.locked_at is not None
    if locked and post.locked_at is None:
        post.locked_at = _now()
    elif not locked:
        post.locked_at = None
    if before != locked:
        await audit_service.record(
            db,
            audit_service.actor_for_moderator(user.id),
            AuditAction.community_post_locked if locked else AuditAction.community_post_unlocked,
            target_type=AuditTargetType.community_post,
            target_id=post.id,
            before={"is_locked": before},
            after={"is_locked": locked},
        )
    await db.commit()
    await db.refresh(post)
    author = await author_of(db, post)
    return build_post_read(post, space, author, user)


async def bump_comment_count(db: AsyncSession, post_id: uuid.UUID, delta: int) -> None:
    """Counter move inside the caller's transaction (no commit here)."""
    stmt = (
        update(CommunityPost)
        .where(CommunityPost.id == post_id)
        .values(comment_count=CommunityPost.comment_count + delta)
    )
    if delta < 0:
        stmt = stmt.where(CommunityPost.comment_count >= -delta)
    await db.execute(stmt)


async def bump_helpful_votes(db: AsyncSession, post_id: uuid.UUID, delta: int) -> None:
    stmt = (
        update(CommunityPost)
        .where(CommunityPost.id == post_id)
        .values(helpful_votes=CommunityPost.helpful_votes + delta)
    )
    if delta < 0:
        stmt = stmt.where(CommunityPost.helpful_votes >= -delta)
    await db.execute(stmt)
