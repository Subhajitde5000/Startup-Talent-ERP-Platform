"""Step 10f: community polls.

Covers: 401 on the vote route, creating a poll (options, default and custom
close time), validation (option count, case-insensitive duplicates, length,
close-time range and time zone, poll fields on other post types), mass
assignment (vote counts, voters, server fields), voting (final, idempotent
repeat, another option 409), hidden results until you vote or the poll
closes, cross-references (an option of another poll, a non-poll post, a
lounge post), closed / locked / archived polls, unverified and suspended
members, the question freezing once there are votes, and concurrent votes on
PostgreSQL (counted exactly once).
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityPost
from app.models.community_poll import CommunityPollOption, CommunityPollVote
from app.models.user import AccountStatus, UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.community_helpers import (
    POSTS,
    make_post,
    member,
    post_body,
    spaces,
)
from app.tests.conftest import TEST_DATABASE_URL

on_pg = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="needs real concurrency (PostgreSQL)"
)

OPTIONS = ["Razorpay", "Cashfree", "Stripe India"]


def poll_body(space, **overrides):
    body = post_body(
        space,
        post_type="poll",
        title=f"Which payment gateway do you use? {uuid.uuid4().hex[:6]}",
        content="Picking one for a B2B SaaS that bills in INR.",
        poll_options=list(OPTIONS),
    )
    body.update(overrides)
    return body


async def make_poll(client, headers, space, **overrides) -> dict:
    resp = await client.post(POSTS, json=poll_body(space, **overrides), headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def vote_url(post_id: str) -> str:
    return f"{POSTS}/{post_id}/poll/vote"


async def test_vote_needs_a_user_token(client: AsyncClient, db_session: AsyncSession) -> None:
    url = vote_url(str(uuid.uuid4()))
    body = {"option_id": str(uuid.uuid4())}
    assert (await client.put(url, json=body)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.put(url, json=body, headers=admin.headers)).status_code == 401


async def test_create_poll(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    before = datetime.now(UTC)
    poll = await make_poll(client, headers, sp["ask-community"])
    assert poll["post_type"] == "poll" and poll["status"] == "published"
    p = poll["poll"]
    assert [o["label"] for o in p["options"]] == OPTIONS
    assert [o["position"] for o in p["options"]] == [0, 1, 2]
    # Nobody voted yet: counts hidden, total shown.
    assert all(o["vote_count"] is None for o in p["options"])
    assert p["total_votes"] == 0 and p["my_option_id"] is None
    assert p["results_visible"] is False and p["is_closed"] is False
    closes = datetime.fromisoformat(p["closes_at"])
    assert timedelta(days=6, hours=23) < closes - before < timedelta(days=7, minutes=5)

    # Custom close time, 2 options; the detail and the feed return the poll.
    when = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    other = await make_poll(
        client, headers, sp["ask-community"], poll_options=["Yes", "No"], poll_closes_at=when
    )
    assert abs(
        datetime.fromisoformat(other["poll"]["closes_at"]) - datetime.fromisoformat(when)
    ) < timedelta(seconds=1)
    detail = (await client.get(f"{POSTS}/{other['id']}", headers=headers)).json()
    assert [o["label"] for o in detail["poll"]["options"]] == ["Yes", "No"]
    feed = (await client.get(POSTS, params={"post_type": "poll"}, headers=headers)).json()
    assert {i["id"] for i in feed["items"]} == {poll["id"], other["id"]}
    assert all(i["poll"] is not None for i in feed["items"])

    # Other post types carry no poll.
    question = await make_post(client, headers, sp["ask-community"])
    assert question["poll"] is None


async def test_poll_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    space = sp["ask-community"]
    soon = (datetime.now(UTC) + timedelta(minutes=30)).isoformat()
    far = (datetime.now(UTC) + timedelta(days=31)).isoformat()
    naive = (datetime.now(UTC) + timedelta(days=2)).replace(tzinfo=None).isoformat()
    bad = [
        poll_body(space, poll_options=None),
        poll_body(space, poll_options=["Only one"]),
        poll_body(space, poll_options=[f"Option {i}" for i in range(7)]),
        poll_body(space, poll_options=["Razorpay", "razorpay "]),
        poll_body(space, poll_options=["Razorpay", "   "]),
        poll_body(space, poll_options=["Razorpay", "x" * 121]),
        poll_body(space, poll_closes_at=soon),
        poll_body(space, poll_closes_at=far),
        poll_body(space, poll_closes_at=naive),
        post_body(space, poll_options=["Yes", "No"]),  # a question with options
        post_body(space, poll_closes_at=(datetime.now(UTC) + timedelta(days=2)).isoformat()),
    ]
    for body in bad:
        resp = await client.post(POSTS, json=body, headers=headers)
        assert resp.status_code == 422, (body, resp.text)
        assert resp.json()["error"]["code"] in ("VALIDATION_ERROR", "INVALID_INPUT")
    assert await db_session.scalar(select(func.count()).select_from(CommunityPost)) == 0


async def test_poll_mass_assignment(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    space = sp["ask-community"]
    for extra in (
        {"poll": {"options": [{"label": "Rigged", "vote_count": 999}]}},
        {"poll_options": [{"label": "Rigged", "vote_count": 999}, {"label": "B"}]},
        {"total_votes": 50},
        {"status": "published", "helpful_votes": 10},
    ):
        resp = await client.post(POSTS, json={**poll_body(space), **extra}, headers=headers)
        assert resp.status_code == 422, extra

    poll = await make_poll(client, headers, space)
    option = poll["poll"]["options"][0]["id"]
    vote_extras: tuple[dict[str, object], ...] = (
        {"user_id": str(uuid.uuid4())},
        {"vote_count": 100},
        {"post_id": str(uuid.uuid4())},
    )
    for extra in vote_extras:
        resp = await client.put(
            vote_url(poll["id"]), json={"option_id": option, **extra}, headers=headers
        )
        assert resp.status_code == 422, extra
    assert (await client.put(vote_url(poll["id"]), json={}, headers=headers)).status_code == 422
    assert (
        await client.put(vote_url(poll["id"]), json={"option_id": "nope"}, headers=headers)
    ).status_code == 422
    # Options cannot be edited through the post.
    resp = await client.patch(
        f"{POSTS}/{poll['id']}", json={"poll_options": ["A", "B"]}, headers=headers
    )
    assert resp.status_code == 422
    assert await db_session.scalar(select(func.count()).select_from(CommunityPollVote)) == 0


async def test_voting_is_final_and_results_hide_until_you_vote(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, voter = await member(db_session, client, "ravi@example.com", roles=(UserRole.mentor,))
    _, lurker = await member(db_session, client, "neha@example.com")
    poll = await make_poll(client, author, sp["ask-community"])
    first, second = (o["id"] for o in poll["poll"]["options"][:2])

    resp = await client.put(vote_url(poll["id"]), json={"option_id": first}, headers=voter)
    assert resp.status_code == 200, resp.text
    result = resp.json()
    assert result["my_option_id"] == first and result["results_visible"] is True
    assert [o["vote_count"] for o in result["options"]] == [1, 0, 0]
    assert result["total_votes"] == 1

    # Same option again: a no-op. Another option: refused, nothing changes.
    again = await client.put(vote_url(poll["id"]), json={"option_id": first}, headers=voter)
    assert again.status_code == 200 and again.json()["total_votes"] == 1
    change = await client.put(vote_url(poll["id"]), json={"option_id": second}, headers=voter)
    assert change.status_code == 409 and change.json()["error"]["code"] == "ALREADY_VOTED"

    # Someone who has not voted sees the total but not the split, nor voters.
    seen = (await client.get(f"{POSTS}/{poll['id']}", headers=lurker)).json()["poll"]
    assert seen["total_votes"] == 1 and seen["my_option_id"] is None
    assert all(o["vote_count"] is None for o in seen["options"])
    assert "voters" not in seen and "user_id" not in str(seen)

    # The author may vote too (and only then sees the split).
    mine = await client.put(vote_url(poll["id"]), json={"option_id": second}, headers=author)
    assert [o["vote_count"] for o in mine.json()["options"]] == [1, 1, 0]
    counts = (
        await db_session.execute(
            select(CommunityPollOption.vote_count)
            .where(CommunityPollOption.post_id == uuid.UUID(poll["id"]))
            .order_by(CommunityPollOption.position)
        )
    ).scalars()
    assert list(counts) == [1, 1, 0]


async def test_cross_references(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, voter = await member(db_session, client, "ravi@example.com")
    _, investor = await member(db_session, client, "inv@example.com", roles=(UserRole.investor,))
    poll = await make_poll(client, author, sp["ask-community"])
    other = await make_poll(client, author, sp["ask-community"])
    foreign = other["poll"]["options"][0]["id"]

    # An option of another poll, or no option at all: 422, nothing counted.
    for option in (foreign, str(uuid.uuid4())):
        resp = await client.put(vote_url(poll["id"]), json={"option_id": option}, headers=voter)
        assert resp.status_code == 422, resp.text
    assert await db_session.scalar(select(func.count()).select_from(CommunityPollVote)) == 0

    # Not a poll: 409. Unknown post: 404.
    question = await make_post(client, author, sp["ask-community"])
    resp = await client.put(vote_url(question["id"]), json={"option_id": foreign}, headers=voter)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "NOT_A_POLL"
    resp = await client.put(vote_url(str(uuid.uuid4())), json={"option_id": foreign}, headers=voter)
    assert resp.status_code == 404

    # A poll in a lounge I cannot enter: 404, like any of its posts.
    lounge = sp["investors-forum"]
    lounge.allowed_post_types = [*lounge.allowed_post_types, "poll"]
    await db_session.commit()
    hidden = await make_poll(client, investor, lounge, author_role="investor")
    option = hidden["poll"]["options"][0]["id"]
    resp = await client.put(vote_url(hidden["id"]), json={"option_id": option}, headers=voter)
    assert resp.status_code == 404
    assert (await client.get(f"{POSTS}/{hidden['id']}", headers=voter)).status_code == 404


async def test_closed_locked_archived(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, voter = await member(db_session, client, "ravi@example.com")
    poll = await make_poll(client, author, sp["ask-community"])
    option = poll["poll"]["options"][0]["id"]
    pid = uuid.UUID(poll["id"])

    await db_session.execute(
        update(CommunityPost).where(CommunityPost.id == pid).values(locked_at=datetime.now(UTC))
    )
    await db_session.commit()
    resp = await client.put(vote_url(poll["id"]), json={"option_id": option}, headers=voter)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "POST_LOCKED"

    await db_session.execute(
        update(CommunityPost).where(CommunityPost.id == pid).values(locked_at=None)
    )
    sp["ask-community"].is_archived = True
    await db_session.commit()
    resp = await client.put(vote_url(poll["id"]), json={"option_id": option}, headers=voter)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SPACE_ARCHIVED"

    sp["ask-community"].is_archived = False
    await db_session.execute(
        update(CommunityPost)
        .where(CommunityPost.id == pid)
        .values(poll_closes_at=datetime.now(UTC) - timedelta(minutes=1))
    )
    await db_session.commit()
    resp = await client.put(vote_url(poll["id"]), json={"option_id": option}, headers=voter)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "POLL_CLOSED"
    # Closed: everyone sees the results, without voting.
    seen = (await client.get(f"{POSTS}/{poll['id']}", headers=voter)).json()["poll"]
    assert seen["is_closed"] is True and seen["results_visible"] is True
    assert [o["vote_count"] for o in seen["options"]] == [0, 0, 0]


async def test_unverified_and_suspended_cannot_vote(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    poll = await make_poll(client, author, sp["ask-community"])
    body = {"option_id": poll["poll"]["options"][0]["id"]}

    unverified, headers = await member(db_session, client, "new@example.com")
    unverified.email_verified_at = None
    await db_session.commit()
    resp = await client.put(vote_url(poll["id"]), json=body, headers=headers)
    assert resp.status_code == 403 and resp.json()["error"]["code"] == "EMAIL_NOT_VERIFIED"

    sus, sus_headers = await member(db_session, client, "sus@example.com")
    sus.status = AccountStatus.suspended
    await db_session.commit()
    resp = await client.put(vote_url(poll["id"]), json=body, headers=sus_headers)
    assert resp.status_code in (401, 403)
    assert await db_session.scalar(select(func.count()).select_from(CommunityPollVote)) == 0


async def test_question_freezes_once_voted(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, voter = await member(db_session, client, "ravi@example.com")
    poll = await make_poll(client, author, sp["ask-community"])
    url = f"{POSTS}/{poll['id']}"
    # Before any vote the question can still be fixed.
    fixed = await client.patch(
        url, json={"title": "Which payment gateway, honestly?"}, headers=author
    )
    assert fixed.status_code == 200, fixed.text
    await client.put(
        vote_url(poll["id"]), json={"option_id": poll["poll"]["options"][0]["id"]}, headers=voter
    )
    resp = await client.patch(url, json={"title": "Something else entirely"}, headers=author)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "POLL_HAS_VOTES"
    # Same title (no change) and the description are still fine.
    same = await client.patch(
        url,
        json={"title": "Which payment gateway, honestly?", "content": "Context: B2B, INR."},
        headers=author,
    )
    assert same.status_code == 200 and same.json()["content"] == "Context: B2B, INR."


@on_pg
async def test_concurrent_votes(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, voter = await member(db_session, client, "ravi@example.com")
    poll = await make_poll(client, author, sp["ask-community"])
    ids = [o["id"] for o in poll["poll"]["options"]]
    url = vote_url(poll["id"])

    async def counts() -> list[int]:
        rows = await db_session.execute(
            select(CommunityPollOption.vote_count)
            .where(CommunityPollOption.post_id == uuid.UUID(poll["id"]))
            .order_by(CommunityPollOption.position)
            .execution_options(populate_existing=True)
        )
        return list(rows.scalars())

    # One member double-clicking the same option: counted once.
    results = await asyncio.gather(
        *(client.put(url, json={"option_id": ids[0]}, headers=voter) for _ in range(10))
    )
    assert all(r.status_code == 200 for r in results), [r.text for r in results]
    assert await counts() == [1, 0, 0]

    # One member racing different options: exactly one vote lands.
    _, racer = await member(db_session, client, "racer@example.com")
    results = await asyncio.gather(
        *(client.put(url, json={"option_id": ids[i % 3]}, headers=racer) for i in range(9))
    )
    assert {r.status_code for r in results} <= {200, 409}
    assert sum(await counts()) == 2
    racer_rows = await db_session.scalar(
        select(func.count()).where(CommunityPollVote.post_id == uuid.UUID(poll["id"]))
    )
    assert racer_rows == 2

    # Many members at once: counted exactly.
    people = [await member(db_session, client, f"p{i}@example.com") for i in range(8)]
    await asyncio.gather(
        *(
            client.put(url, json={"option_id": ids[n % 3]}, headers=h)
            for n, (_, h) in enumerate(people)
        )
    )
    final = await counts()
    assert sum(final) == 10
    rows = await db_session.execute(
        select(CommunityPollVote.option_id, func.count())
        .where(CommunityPollVote.post_id == uuid.UUID(poll["id"]))
        .group_by(CommunityPollVote.option_id)
    )
    by_option = {str(o): n for o, n in rows}
    assert [by_option.get(i, 0) for i in ids] == final
