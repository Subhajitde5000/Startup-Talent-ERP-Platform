"""Community polls (Step 10f; GAP tables approved in the 10e-10h plan).

A poll is a post of type ``poll`` created through ``POST /community/posts``
with a ``poll`` object: two to six distinct options and a closing time 1 hour
to 30 days ahead. The options never change after posting (plan F6); the
title, text and tags stay editable like any post.

Voting (``PUT /posts/{id}/poll/vote``) needs a verified email and counts
against the reaction rate limit. A vote is final (plan F3): voting again for
the same option is a no-op, a different option is 409 ``ALREADY_VOTED``.
The author may vote. Votes are refused when the poll has closed, the post is
locked or the space is archived. An option of another poll is a 404 (the
database also refuses it: a composite foreign key ties the option to the
post).

Results (plan F4): per-option counts are hidden (null) until the caller has
voted or the poll has closed, so early totals do not steer voters; the total
number of votes is always shown. Who voted for what is never shown.

Closing early (``POST /posts/{id}/poll/close``) is for the author and the
space's moderators and hosts; it moves ``poll_closes_at`` to now.
"""

import uuid
from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import (
    ALREADY_VOTED,
    INVALID_CLOSE_TIME,
    POLL_CLOSED,
    POLL_NOT_FOUND,
    POLL_OPTION_NOT_FOUND,
    conflict,
    forbidden,
    not_found,
)
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityPollOption,
    CommunityPollVote,
    CommunityPost,
    CommunitySpace,
    PostType,
)
from app.models.user import User
from app.schemas.community import PollCreate, PollOptionRead, PollRead
from app.services import audit_service
from app.services import community_access as access
from app.services.auth_service import require_verified

MIN_OPEN = timedelta(hours=1)
MAX_OPEN = timedelta(days=30)
DEFAULT_OPEN = timedelta(days=7)


def check_close_time(closes_at: datetime | None) -> datetime:
    """The poll's close time; ``None`` means the default (7 days from now)."""
    stamp = access.now()
    if closes_at is None:
        return stamp + DEFAULT_OPEN
    when = access.aware(closes_at)
    if when < stamp + MIN_OPEN or when > stamp + MAX_OPEN:
        raise access.field_error(
            ["poll", "closes_at"],
            "A poll closes between 1 hour and 30 days from now.",
            INVALID_CLOSE_TIME,
        )
    return when


def add_options(db: AsyncSession, post: CommunityPost, poll: PollCreate) -> None:
    """Stage the options of a new poll post (the caller commits)."""
    for position, label in enumerate(poll.options):
        db.add(
            CommunityPollOption(
                id=uuid.uuid4(),
                post_id=post.id,
                position=position,
                label=label,
                vote_count=0,
                created_at=post.created_at,
                updated_at=post.created_at,
            )
        )


def is_closed(post: CommunityPost) -> bool:
    return post.poll_closes_at is not None and access.aware(post.poll_closes_at) <= access.now()


async def poll_reads(
    db: AsyncSession,
    who: access.Viewer,
    posts: Sequence[CommunityPost],
    spaces: dict[uuid.UUID, CommunitySpace],
    staff_in: set[uuid.UUID],
) -> dict[uuid.UUID, PollRead]:
    """Poll read models for the poll posts of one page (two queries)."""
    polls = [p for p in posts if p.post_type == PostType.poll]
    if not polls:
        return {}
    ids = [p.id for p in polls]
    options: dict[uuid.UUID, list[CommunityPollOption]] = defaultdict(list)
    for o in (
        await db.execute(
            select(CommunityPollOption)
            .where(CommunityPollOption.post_id.in_(ids))
            .order_by(CommunityPollOption.post_id, CommunityPollOption.position)
            .execution_options(populate_existing=True)
        )
    ).scalars():
        options[o.post_id].append(o)
    mine = {
        r.post_id: r.option_id
        for r in await db.execute(
            select(CommunityPollVote.post_id, CommunityPollVote.option_id).where(
                CommunityPollVote.user_id == who.id, CommunityPollVote.post_id.in_(ids)
            )
        )
    }

    out: dict[uuid.UUID, PollRead] = {}
    for p in polls:
        assert p.poll_closes_at is not None
        space = spaces[p.space_id]
        closed = is_closed(p)
        voted = mine.get(p.id)
        visible = closed or voted is not None
        writable = p.status in VISIBLE_STATUSES and p.locked_at is None and not space.is_archived
        out[p.id] = PollRead(
            options=[
                PollOptionRead(id=o.id, label=o.label, vote_count=o.vote_count if visible else None)
                for o in options[p.id]
            ],
            total_votes=sum(o.vote_count for o in options[p.id]),
            closes_at=access.aware(p.poll_closes_at),
            is_closed=closed,
            results_visible=visible,
            my_option_id=voted,
            can_vote=writable and not closed and voted is None,
            can_close=writable and not closed and (p.author_id == who.id or space.id in staff_in),
        )
    return out


async def _load_poll(
    db: AsyncSession, who: access.Viewer, post_id: uuid.UUID
) -> tuple[CommunityPost, CommunitySpace]:
    post, space = await access.load_visible_post(db, post_id, who)
    if post.post_type != PostType.poll:
        raise not_found("This post is not a poll.", POLL_NOT_FOUND)
    return post, space


async def _read(db: AsyncSession, who: access.Viewer, post: CommunityPost) -> PollRead:
    space = await db.get(CommunitySpace, post.space_id)
    assert space is not None
    role = await access.space_role(db, space.id, who.id)
    staff = {space.id} if access.is_space_staff(role) else set()
    return (await poll_reads(db, who, [post], {space.id: space}, staff))[post.id]


async def vote(db: AsyncSession, user: User, post_id: uuid.UUID, option_id: uuid.UUID) -> PollRead:
    await require_verified(user)
    await access.require_not_muted(db, user)
    who = await access.viewer(db, user)
    post, space = await _load_poll(db, who, post_id)
    if post.status not in VISIBLE_STATUSES:
        # The author can still read their own hidden poll but not vote on it.
        raise conflict("This poll is not open for votes.", POLL_CLOSED)
    access.require_open(space)
    access.require_unlocked(post)
    if is_closed(post):
        raise conflict("This poll has closed.", POLL_CLOSED)
    option = await db.scalar(
        select(CommunityPollOption.id).where(
            CommunityPollOption.id == option_id, CommunityPollOption.post_id == post.id
        )
    )
    if option is None:
        raise not_found("Option not found.", POLL_OPTION_NOT_FOUND)
    await access.limit_reactions(user)

    inserted = await db.scalar(
        access.insert_ignore(db, CommunityPollVote)
        .values(post_id=post.id, user_id=user.id, option_id=option_id, created_at=access.now())
        .on_conflict_do_nothing()
        .returning(CommunityPollVote.post_id)
    )
    if inserted is not None:
        await db.execute(
            update(CommunityPollOption)
            .where(CommunityPollOption.id == option_id)
            .values(vote_count=CommunityPollOption.vote_count + 1)
        )
        await db.commit()
    else:
        existing = await db.scalar(
            select(CommunityPollVote.option_id).where(
                CommunityPollVote.post_id == post.id, CommunityPollVote.user_id == user.id
            )
        )
        if existing != option_id:
            raise conflict("You already voted in this poll. Votes are final.", ALREADY_VOTED)
    return await _read(db, who, post)


async def close(db: AsyncSession, user: User, post_id: uuid.UUID) -> PollRead:
    """Close a poll now. Idempotent once closed. A space moderator or host
    closing someone else's poll is audited as the member (10h)."""
    await require_verified(user)
    await access.require_not_muted(db, user)
    who = await access.viewer(db, user)
    post, space = await _load_poll(db, who, post_id)
    if post.author_id != user.id and not access.is_space_staff(
        await access.space_role(db, space.id, user.id)
    ):
        raise forbidden("Only the author or a space moderator can close this poll.")
    access.require_open(space)
    if not is_closed(post):
        stamp = access.now()
        before = post.poll_closes_at
        closed = await db.execute(
            update(CommunityPost)
            .where(CommunityPost.id == post.id, CommunityPost.poll_closes_at > stamp)
            .values(poll_closes_at=stamp, updated_at=stamp)
            # Reloaded below; skip in-Python evaluation (naive SQLite times).
            .execution_options(synchronize_session=False)
        )
        if closed.rowcount and post.author_id != user.id:  # type: ignore[attr-defined]
            await audit_service.record(
                db,
                audit_service.actor_for_member_app(user.id),
                AuditAction.community_poll_closed,
                permission="community.space_staff",
                target_type=AuditTargetType.community_post,
                target_id=post.id,
                target_field="poll_closes_at",
                before={"poll_closes_at": before},
                after={"poll_closes_at": stamp},
            )
        await db.commit()
        post, _ = await _load_poll(db, who, post_id)
    return await _read(db, who, post)
