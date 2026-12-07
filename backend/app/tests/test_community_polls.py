"""Step 10f: polls (plan D1).

Covers: poll creation with options (atomic, ordered), the poll-body/type
pairing rules, close-time validation, hidden results before voting with
visibility for the author, voting (single, final, counted once), the
pre-inserted-row race branch, closed polls, cross-poll option ids
(IDOR), lounge 404s, mass-assignment and 401s.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import (
    CommunityPollOption,
    CommunityPollVote,
    CommunityPost,
)
from app.models.user import UserRole
from app.tests.community_helpers import POSTS, make_space
from app.tests.verification_helpers import make_user, user_headers

pytestmark = pytest.mark.asyncio


async def _create_poll(
    client: AsyncClient,
    headers: dict[str, str],
    space_id,
    *,
    title: str = "Which payment gateway is most reliable?",
    options: list[str] | None = None,
    closes_at: str | None = None,
) -> dict:
    poll: dict = {"options": options or ["Razorpay", "Cashfree", "Stripe India"]}
    if closes_at is not None:
        poll["closes_at"] = closes_at
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space_id),
            "author_role": "startup",
            "post_type": "poll",
            "title": title,
            "content": "Vote below and share your operational experience.",
            "poll": poll,
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


# ----------------------------------------------------------------- create


async def test_create_poll_post(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    body = await _create_poll(client, headers, space.id)
    poll = body["poll"]
    assert poll is not None
    assert [o["label"] for o in poll["options"]] == ["Razorpay", "Cashfree", "Stripe India"]
    assert [o["display_order"] for o in poll["options"]] == [0, 1, 2]
    assert poll["is_closed"] is False
    assert poll["closes_at"] is not None
    # The author always sees the counts (plan D1).
    assert poll["results_visible"] is True
    assert poll["total_votes"] == 0

    rows = (
        (
            await db_session.execute(
                select(CommunityPollOption).where(
                    CommunityPollOption.post_id == uuid.UUID(body["id"])
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 3


async def test_poll_body_and_type_must_match(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    base = {
        "space_id": str(space.id),
        "author_role": "startup",
        "title": "A poll with problems somewhere",
        "content": "Body.",
    }
    # Poll type without options.
    resp = await client.post(POSTS, json={**base, "post_type": "poll"}, headers=headers)
    assert resp.status_code == 422
    # Non-poll type with a poll body.
    resp = await client.post(
        POSTS,
        json={**base, "post_type": "question", "poll": {"options": ["A", "B"]}},
        headers=headers,
    )
    assert resp.status_code == 422


async def test_poll_option_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    async def attempt(options: list[str]) -> int:
        resp = await client.post(
            POSTS,
            json={
                "space_id": str(space.id),
                "author_role": "startup",
                "post_type": "poll",
                "title": "Option rule attempt",
                "content": "Body.",
                "poll": {"options": options},
            },
            headers=headers,
        )
        return resp.status_code

    assert await attempt(["only-one"]) == 422
    assert await attempt([f"opt{i}" for i in range(7)]) == 422
    assert await attempt(["same", "Same"]) == 422  # case-insensitive duplicate
    assert await attempt(["ok", "x" * 141]) == 422


async def test_poll_close_time_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    past = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    far = (datetime.now(UTC) + timedelta(days=45)).isoformat()
    good = (datetime.now(UTC) + timedelta(days=3)).isoformat()

    for bad in (past, far):
        resp = await client.post(
            POSTS,
            json={
                "space_id": str(space.id),
                "author_role": "startup",
                "post_type": "poll",
                "title": "Close time attempt",
                "content": "Body.",
                "poll": {"options": ["A", "B"], "closes_at": bad},
            },
            headers=headers,
        )
        assert resp.status_code == 422, bad

    body = await _create_poll(
        client, headers, space.id, title="Good close time", closes_at=good
    )
    assert body["poll"]["is_closed"] is False


# ------------------------------------------------------------ visibility


async def test_results_hidden_until_voted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "voter@test.in", roles=(UserRole.jobseeker,))
    founder = await user_headers(client, "founder@test.in")
    voter = await user_headers(client, "voter@test.in")

    body = await _create_poll(client, headers=founder, space_id=space.id)
    post_id = body["id"]

    # Before voting: labels yes, counts no.
    resp = await client.get(f"{POSTS}/{post_id}/poll", headers=voter)
    assert resp.status_code == 200
    poll = resp.json()
    assert poll["results_visible"] is False
    assert poll["total_votes"] is None
    assert all(o["vote_count"] is None for o in poll["options"])
    assert poll["my_option_id"] is None

    # The embedded poll on the post read hides them too.
    resp = await client.get(f"{POSTS}/{post_id}", headers=voter)
    assert resp.json()["poll"]["total_votes"] is None

    # After voting: counts visible, my vote marked.
    option_id = poll["options"][0]["id"]
    resp = await client.put(
        f"{POSTS}/{post_id}/poll/vote", json={"option_id": option_id}, headers=voter
    )
    assert resp.status_code == 200, resp.text
    poll = resp.json()
    assert poll["results_visible"] is True
    assert poll["my_option_id"] == option_id
    assert poll["total_votes"] == 1
    assert poll["options"][0]["vote_count"] == 1


async def test_closed_poll_shows_results_to_everyone(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "reader@test.in", roles=(UserRole.jobseeker,))
    founder = await user_headers(client, "founder@test.in")
    reader = await user_headers(client, "reader@test.in")

    body = await _create_poll(client, headers=founder, space_id=space.id)
    post = (
        await db_session.execute(
            select(CommunityPost).where(CommunityPost.id == uuid.UUID(body["id"]))
        )
    ).scalar_one()
    post.poll_closes_at = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()

    resp = await client.get(f"{POSTS}/{body['id']}/poll", headers=reader)
    poll = resp.json()
    assert poll["is_closed"] is True
    assert poll["results_visible"] is True
    assert poll["total_votes"] == 0


# ---------------------------------------------------------------- voting


async def test_vote_once_final(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "voter@test.in", roles=(UserRole.mentor,))
    founder = await user_headers(client, "founder@test.in")
    voter = await user_headers(client, "voter@test.in")

    body = await _create_poll(client, headers=founder, space_id=space.id)
    post_id = body["id"]
    options = body["poll"]["options"]

    resp = await client.put(
        f"{POSTS}/{post_id}/poll/vote", json={"option_id": options[1]["id"]}, headers=voter
    )
    assert resp.status_code == 200

    # A second vote — same or different option — is refused.
    for option in (options[1], options[2]):
        resp = await client.put(
            f"{POSTS}/{post_id}/poll/vote", json={"option_id": option["id"]}, headers=voter
        )
        assert resp.status_code == 409
        assert resp.json()["error"]["code"] == "ALREADY_VOTED"

    # The counter moved exactly once.
    count = (
        await db_session.execute(
            select(CommunityPollOption.vote_count).where(
                CommunityPollOption.id == uuid.UUID(options[1]["id"])
            )
        )
    ).scalar_one()
    assert count == 1


async def test_vote_race_loser_gets_409(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """The PK decides a concurrent duplicate: pre-insert the winning row,
    then drive the service down the IntegrityError branch."""
    space = await make_space(db_session, "tools-stack")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    voter = await make_user(db_session, "voter@test.in", roles=(UserRole.mentor,))
    founder_headers = await user_headers(client, "founder@test.in")
    voter_headers = await user_headers(client, "voter@test.in")
    assert founder is not None

    body = await _create_poll(client, headers=founder_headers, space_id=space.id)
    post_id = uuid.UUID(body["id"])
    option_id = uuid.UUID(body["poll"]["options"][0]["id"])

    db_session.add(
        CommunityPollVote(post_id=post_id, user_id=voter.id, option_id=option_id)
    )
    await db_session.commit()

    resp = await client.put(
        f"{POSTS}/{post_id}/poll/vote",
        json={"option_id": str(option_id)},
        headers=voter_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "ALREADY_VOTED"

    count = (
        await db_session.execute(
            select(CommunityPollOption.vote_count).where(CommunityPollOption.id == option_id)
        )
    ).scalar_one()
    assert count == 0  # the pre-inserted row never moved the counter


async def test_vote_on_closed_poll(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "late@test.in", roles=(UserRole.jobseeker,))
    founder = await user_headers(client, "founder@test.in")
    late = await user_headers(client, "late@test.in")

    body = await _create_poll(client, headers=founder, space_id=space.id)
    post = (
        await db_session.execute(
            select(CommunityPost).where(CommunityPost.id == uuid.UUID(body["id"]))
        )
    ).scalar_one()
    post.poll_closes_at = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()

    resp = await client.put(
        f"{POSTS}/{body['id']}/poll/vote",
        json={"option_id": body["poll"]["options"][0]["id"]},
        headers=late,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "POLL_CLOSED"


async def test_cross_poll_option_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "voter@test.in", roles=(UserRole.mentor,))
    founder = await user_headers(client, "founder@test.in")
    voter = await user_headers(client, "voter@test.in")

    poll_a = await _create_poll(client, headers=founder, space_id=space.id, title="Poll A")
    poll_b = await _create_poll(client, headers=founder, space_id=space.id, title="Poll B")

    # An option id of poll B against poll A: 404, nothing counted.
    resp = await client.put(
        f"{POSTS}/{poll_a['id']}/poll/vote",
        json={"option_id": poll_b["poll"]["options"][0]["id"]},
        headers=voter,
    )
    assert resp.status_code == 404
    votes = (
        (await db_session.execute(select(CommunityPollVote))).scalars().all()
    )
    assert votes == []


async def test_poll_on_non_poll_post(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "question",
            "title": "Just a question, no poll",
            "content": "Body.",
        },
        headers=headers,
    )
    post_id = resp.json()["id"]

    resp = await client.get(f"{POSTS}/{post_id}/poll", headers=headers)
    assert resp.status_code == 404
    resp = await client.put(
        f"{POSTS}/{post_id}/poll/vote",
        json={"option_id": str(uuid.uuid4())},
        headers=headers,
    )
    assert resp.status_code == 404


# ------------------------------------------------------------ authz/IDOR


async def test_lounge_poll_hidden_from_wrong_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    lounge = await make_space(db_session, "founders-lounge", allowed_roles=(UserRole.startup,))
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "jobseeker@test.in", roles=(UserRole.jobseeker,))
    founder = await user_headers(client, "founder@test.in")
    outsider = await user_headers(client, "jobseeker@test.in")

    body = await _create_poll(client, headers=founder, space_id=lounge.id)
    post_id = body["id"]
    option_id = body["poll"]["options"][0]["id"]

    resp = await client.get(f"{POSTS}/{post_id}/poll", headers=outsider)
    assert resp.status_code == 404
    resp = await client.put(
        f"{POSTS}/{post_id}/poll/vote", json={"option_id": option_id}, headers=outsider
    )
    assert resp.status_code == 404


async def test_poll_requires_auth(client: AsyncClient, db_session: AsyncSession) -> None:
    resp = await client.get(f"{POSTS}/{uuid.uuid4()}/poll")
    assert resp.status_code == 401
    resp = await client.put(
        f"{POSTS}/{uuid.uuid4()}/poll/vote", json={"option_id": str(uuid.uuid4())}
    )
    assert resp.status_code == 401


async def test_vote_mass_assignment_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "tools-stack")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")
    body = await _create_poll(client, headers=headers, space_id=space.id)

    resp = await client.put(
        f"{POSTS}/{body['id']}/poll/vote",
        json={"option_id": body["poll"]["options"][0]["id"], "vote_count": 999},
        headers=headers,
    )
    assert resp.status_code == 422

    # Poll creation cannot smuggle counters or close the server clock.
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "poll",
            "title": "Smuggling attempt",
            "content": "Body.",
            "poll": {"options": ["A", "B"], "vote_count": 10},
        },
        headers=headers,
    )
    assert resp.status_code == 422
