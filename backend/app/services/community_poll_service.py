"""Community polls (Step 10f, plan D9).

- A poll is a post with ``post_type: poll``: the title is the question,
  2-6 options are created with it and never change. ``poll_closes_at``
  defaults to 7 days and must be 1 hour to 30 days away.
- One vote per member and poll, final (no change, no take-back). Voting
  needs what a helpful vote needs: a verified email, a readable published
  or flagged post, an open space and an unlocked post; a closed poll is 409
  ``POLL_CLOSED``. An option of another poll is a 422.
- Results: each option's ``vote_count`` is null until you voted or the poll
  closed (the author too; the author may vote). ``total_votes`` is always
  shown, like the vote total on the card. Who voted is never returned.
- Counting: the vote row is inserted with ``ON CONFLICT DO NOTHING
  RETURNING`` against the unique ``(post_id, user_id)`` index and only an
  inserted row moves ``vote_count`` (atomic ``+ 1`` in the same
  transaction), so concurrent double-clicks cannot double-count.
- Once a poll has votes, its title (the question) can no longer be edited
  (409 ``POLL_HAS_VOTES``); the description still can, within the edit
  window.
"""

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import (
    ALREADY_VOTED,
    INVALID_STATE,
    NOT_A_POLL,
    POLL_CLOSED,
    conflict,
)
from app.models.community import VISIBLE_STATUSES, CommunityPost, PostType
from app.models.community_poll import CommunityPollOption, CommunityPollVote
from app.models.user import User
from app.schemas.community import (
    CommunityPollOptionRead,
    CommunityPollRead,
    CommunityPollVoteCreate,
)
from app.services import community_access as access
from app.services.auth_service import require_verified

POLL_DEFAULT = timedelta(days=7)
POLL_MIN = timedelta(hours=1)
POLL_MAX = timedelta(days=30)


def close_time(requested: datetime | None, stamp: datetime) -> datetime:
    if requested is None:
        return stamp + POLL_DEFAULT
    if not stamp + POLL_MIN <= requested <= stamp + POLL_MAX:
        raise access.field_error(
            ["poll_closes_at"], "A poll closes between 1 hour and 30 days from now."
        )
    return requested


def add_options(db: AsyncSession, post: CommunityPost, labels: Sequence[str]) -> None:
    for position, label in enumerate(labels):
        db.add(
            CommunityPollOption(
                id=uuid.uuid4(),
                post_id=post.id,
                position=position,
                label=label,
                vote_count=0,
                created_at=post.created_at,
            )
        )


async def option_labels(db: AsyncSession, post_id: uuid.UUID) -> list[str]:
    rows = await db.execute(
        select(CommunityPollOption.label)
        .where(CommunityPollOption.post_id == post_id)
        .order_by(CommunityPollOption.position)
    )
    return list(rows.scalars())


async def has_votes(db: AsyncSession, post_id: uuid.UUID) -> bool:
    found = await db.scalar(
        select(CommunityPollVote.id).where(CommunityPollVote.post_id == post_id).limit(1)
    )
    return found is not None


def _is_closed(post: CommunityPost) -> bool:
    return post.poll_closes_at is not None and access.aware(post.poll_closes_at) <= access.now()


async def poll_reads(
    db: AsyncSession, viewer_id: uuid.UUID, posts: Sequence[CommunityPost]
) -> dict[uuid.UUID, CommunityPollRead]:
    """``{post id: poll}`` for the poll posts of one page (two queries)."""
    polls = [p for p in posts if p.post_type == PostType.poll and p.poll_closes_at is not None]
    if not polls:
        return {}
    ids = [p.id for p in polls]
    options: dict[uuid.UUID, list[CommunityPollOption]] = {i: [] for i in ids}
    for o in (
        await db.execute(
            select(CommunityPollOption)
            .where(CommunityPollOption.post_id.in_(ids))
            .order_by(CommunityPollOption.post_id, CommunityPollOption.position)
            .execution_options(populate_existing=True)
        )
    ).scalars():
        options[o.post_id].append(o)
    voted = await db.execute(
        select(CommunityPollVote.post_id, CommunityPollVote.option_id).where(
            CommunityPollVote.user_id == viewer_id, CommunityPollVote.post_id.in_(ids)
        )
    )
    mine: dict[uuid.UUID, uuid.UUID] = {post_id: option_id for post_id, option_id in voted}
    out: dict[uuid.UUID, CommunityPollRead] = {}
    for p in polls:
        closed = _is_closed(p)
        my_option = mine.get(p.id)
        visible = closed or my_option is not None
        opts = options[p.id]
        assert p.poll_closes_at is not None
        out[p.id] = CommunityPollRead(
            options=[
                CommunityPollOptionRead(
                    id=o.id,
                    label=o.label,
                    position=o.position,
                    vote_count=o.vote_count if visible else None,
                )
                for o in opts
            ],
            total_votes=sum(o.vote_count for o in opts),
            closes_at=p.poll_closes_at,
            is_closed=closed,
            results_visible=visible,
            my_option_id=my_option,
        )
    return out


async def vote(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityPollVoteCreate
) -> CommunityPollRead:
    await require_verified(user)
    who = await access.viewer(db, user)
    post, space = await access.load_visible_post(db, post_id, who)
    if post.post_type != PostType.poll:
        raise conflict("This post is not a poll.", NOT_A_POLL)
    if post.status not in VISIBLE_STATUSES:
        raise conflict("This poll is not open for votes.", INVALID_STATE)
    access.require_open(space)
    access.require_unlocked(post)
    if _is_closed(post):
        raise conflict("This poll has closed.", POLL_CLOSED)
    option = await db.scalar(
        select(CommunityPollOption.id).where(
            CommunityPollOption.id == payload.option_id, CommunityPollOption.post_id == post.id
        )
    )
    if option is None:
        raise access.field_error(["option_id"], "No such option in this poll.")
    await access.limit_reactions(user)
    inserted = (
        await db.execute(
            access.insert_ignore(db, CommunityPollVote)
            .values(
                id=uuid.uuid4(),
                post_id=post.id,
                option_id=option,
                user_id=user.id,
                created_at=access.now(),
            )
            .on_conflict_do_nothing()
            .returning(CommunityPollVote.id)
        )
    ).first()
    if inserted is None:
        current = await db.scalar(
            select(CommunityPollVote.option_id).where(
                CommunityPollVote.post_id == post.id, CommunityPollVote.user_id == user.id
            )
        )
        if current != option:
            raise conflict("You already voted in this poll. Votes are final.", ALREADY_VOTED)
    else:
        await db.execute(
            update(CommunityPollOption)
            .where(CommunityPollOption.id == option)
            .values(vote_count=CommunityPollOption.vote_count + 1)
        )
    await db.commit()
    return (await poll_reads(db, user.id, [post]))[post.id]
