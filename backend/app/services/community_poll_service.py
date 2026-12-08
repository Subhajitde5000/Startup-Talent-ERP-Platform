"""Community polls (Step 10f, plan D1).

- A poll is a post of type ``poll`` plus 2-6 options created atomically
  with it; options are immutable after creation.
- One vote per user per poll, final, enforced by the primary key
  ``(post_id, user_id)`` — a concurrent duplicate loses on the constraint
  and gets the same 409 ``ALREADY_VOTED`` as a plain re-vote.
- ``vote_count`` moves in the same transaction as the vote row; clients
  can never write it.
- Results stay hidden until the caller voted, the poll closed, or the
  caller is the author or a moderator of the space; before that every
  ``vote_count`` and the total are null.
- A locked post keeps accepting votes, like reactions (10b plan
  decision 11); a closed poll refuses them (409 ``POLL_CLOSED``).
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import (
    ALREADY_VOTED,
    POLL_CLOSED,
    conflict,
    not_found,
    validation_error,
)
from app.models.community import (
    CommunityPollOption,
    CommunityPollVote,
    CommunityPost,
    PostType,
)
from app.models.user import User
from app.schemas.community import PollCreate, PollOptionRead, PollRead
from app.services import community_space_service as spaces

# The service-side close-time rules (plan D1): default +7 days, cap +30.
DEFAULT_CLOSE_DAYS = 7
MAX_CLOSE_DAYS = 30


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def resolve_close_time(payload: PollCreate) -> datetime:
    """Validate the client's close time against the server clock."""
    now = _now()
    if payload.closes_at is None:
        return now + timedelta(days=DEFAULT_CLOSE_DAYS)
    closes_at = _aware(payload.closes_at)
    if closes_at <= now:
        raise validation_error("The poll close time must be in the future.")
    if closes_at > now + timedelta(days=MAX_CLOSE_DAYS):
        raise validation_error(f"The poll can stay open at most {MAX_CLOSE_DAYS} days.")
    return closes_at


def build_options(post_id: uuid.UUID, payload: PollCreate) -> list[CommunityPollOption]:
    """Rows for the freshly created poll post (caller adds and commits)."""
    return [
        CommunityPollOption(post_id=post_id, label=label, display_order=order)
        for order, label in enumerate(payload.options)
    ]


def _is_closed(post: CommunityPost) -> bool:
    return post.poll_closes_at is not None and _aware(post.poll_closes_at) <= _now()


async def poll_reads_for_posts(
    db: AsyncSession,
    user: User,
    rows: list[tuple[CommunityPost, uuid.UUID | None]],
) -> dict[uuid.UUID, PollRead]:
    """Batch-build ``PollRead`` for the poll posts among ``rows`` (post +
    the space id the caller moderates, or None). One query for options,
    one for the caller's votes, one for the caller's moderated spaces —
    regardless of page size."""
    poll_posts = [p for p, _ in rows if p.post_type == PostType.poll.value]
    if not poll_posts:
        return {}
    post_ids = [p.id for p in poll_posts]

    options = (
        (
            await db.execute(
                select(CommunityPollOption)
                .where(CommunityPollOption.post_id.in_(post_ids))
                .order_by(CommunityPollOption.display_order)
            )
        )
        .scalars()
        .all()
    )
    by_post: dict[uuid.UUID, list[CommunityPollOption]] = {}
    for option in options:
        by_post.setdefault(option.post_id, []).append(option)

    my_votes = {
        post_id: option_id
        for post_id, option_id in (
            await db.execute(
                select(CommunityPollVote.post_id, CommunityPollVote.option_id).where(
                    CommunityPollVote.user_id == user.id,
                    CommunityPollVote.post_id.in_(post_ids),
                )
            )
        ).all()
    }

    moderated = await spaces.moderated_space_ids(db, user)

    reads: dict[uuid.UUID, PollRead] = {}
    for post in poll_posts:
        closed = _is_closed(post)
        my_option = my_votes.get(post.id)
        visible = (
            closed
            or my_option is not None
            or post.author_id == user.id
            or post.space_id in moderated
        )
        opts = by_post.get(post.id, [])
        reads[post.id] = PollRead(
            post_id=post.id,
            closes_at=post.poll_closes_at,
            is_closed=closed,
            results_visible=visible,
            total_votes=sum(o.vote_count for o in opts) if visible else None,
            my_option_id=my_option,
            options=[
                PollOptionRead(
                    id=o.id,
                    label=o.label,
                    display_order=o.display_order,
                    vote_count=o.vote_count if visible else None,
                )
                for o in opts
            ],
        )
    return reads


async def poll_read_for_post(db: AsyncSession, user: User, post: CommunityPost) -> PollRead | None:
    if post.post_type != PostType.poll.value:
        return None
    reads = await poll_reads_for_posts(db, user, [(post, None)])
    return reads.get(post.id)


async def get_poll(db: AsyncSession, user: User, post_id: uuid.UUID) -> PollRead:
    from app.services import community_post_service as posts  # noqa: PLC0415

    roles = await spaces.held_roles(db, user)
    post, _ = await posts.visible_post_or_404(db, user, post_id, roles)
    if post.post_type != PostType.poll.value:
        raise not_found("This post has no poll.")
    read = await poll_read_for_post(db, user, post)
    assert read is not None  # noqa: S101 - poll type checked above
    return read


async def vote(
    db: AsyncSession, user: User, post_id: uuid.UUID, option_id: uuid.UUID
) -> PollRead:
    """Cast the caller's single, final vote. Returns the poll with the
    results now visible to the voter."""
    from app.services import community_post_service as posts  # noqa: PLC0415

    settings = get_settings()
    spaces.require_verified_email(user)
    await spaces.enforce_write_limits(user, "poll", settings.COMMUNITY_REACTION_LIMIT)

    roles = await spaces.held_roles(db, user)
    post, _ = await posts.visible_post_or_404(db, user, post_id, roles)
    if post.post_type != PostType.poll.value:
        raise not_found("This post has no poll.")
    if _is_closed(post):
        raise conflict("This poll is closed.", POLL_CLOSED)

    option = (
        await db.execute(
            select(CommunityPollOption).where(
                CommunityPollOption.id == option_id,
                CommunityPollOption.post_id == post.id,
            )
        )
    ).scalar_one_or_none()
    if option is None:
        # Also covers an option id of another poll (cross-post IDOR).
        raise not_found("Poll option not found.")

    existing = (
        await db.execute(
            select(CommunityPollVote.option_id).where(
                CommunityPollVote.post_id == post.id,
                CommunityPollVote.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise conflict("You already voted in this poll.", ALREADY_VOTED)

    db.add(CommunityPollVote(post_id=post.id, user_id=user.id, option_id=option.id))
    try:
        # Counter in the same transaction as the vote row.
        await db.execute(
            update(CommunityPollOption)
            .where(CommunityPollOption.id == option.id)
            .values(vote_count=CommunityPollOption.vote_count + 1)
        )
        await db.commit()
    except IntegrityError:
        # Concurrent duplicate: the PK (post_id, user_id) decided the race.
        await db.rollback()
        raise conflict("You already voted in this poll.", ALREADY_VOTED) from None

    await db.refresh(post)
    read = await poll_read_for_post(db, user, post)
    assert read is not None  # noqa: S101 - poll type checked above
    return read
