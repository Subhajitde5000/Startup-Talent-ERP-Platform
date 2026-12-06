"""Step 10f: polls.

Covers: 401, creating a poll through POST /posts (options trimmed and kept
in order, server-owned counts, the closing window by the server clock,
duplicate / too few / too many / blank / long options, poll object vs post
type, spaces that do not take polls, mass assignment), voting (final: same
option is a no-op, another is 409; hidden counts until you vote or the poll
closes; the total always shown; the author may vote), refusals (unverified,
locked, archived, closed by hand or by time, hidden poll, rate limit),
IDOR (an option of another poll, a poll in a lounge you cannot enter, a
post that is not a poll), closing (author, space staff, not others;
idempotent), options cannot be edited, the bootstrap flag that enables
polls on existing spaces (audited, idempotent), and on PostgreSQL the
database guards (cross-poll vote, poll_closes_at check) and vote races.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.community import (
    CommunityPollOption,
    CommunityPollVote,
    CommunityPost,
    CommunitySpace,
    PostStatus,
)
from app.models.user import UserRole
from app.services.community_space_service import enable_post_type
from app.tests.community_helpers import (
    POSTS,
    C,
    make_post,
    make_staff,
    member,
    post_body,
    spaces,
)
from app.tests.conftest import TEST_DATABASE_URL

on_pg = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="needs real concurrency (PostgreSQL)"
)

OPTIONS = ["Bootstrapped", "Angel round", "Seed VC"]


def closes(**delta: float) -> str:
    return (datetime.now(UTC) + timedelta(**(delta or {"days": 2}))).isoformat()


def poll_body(space: CommunitySpace, **overrides: Any) -> dict[str, Any]:
    poll = {"options": list(OPTIONS), "closes_at": closes()}
    poll.update(overrides.pop("poll", {}))
    title = f"How did you fund year one? {uuid.uuid4().hex[:6]}"
    return post_body(space, post_type="poll", title=title, poll=poll, **overrides)


async def make_poll(
    client: AsyncClient, headers: dict[str, str], space: CommunitySpace, **overrides: Any
) -> dict[str, Any]:
    resp = await client.post(POSTS, json=poll_body(space, **overrides), headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def vote_url(post_id: str) -> str:
    return f"{POSTS}/{post_id}/poll/vote"


def close_url(post_id: str) -> str:
    return f"{POSTS}/{post_id}/poll/close"


async def vote(client: AsyncClient, headers: dict[str, str], post: dict[str, Any], i: int) -> Any:
    option = post["poll"]["options"][i]["id"]
    return await client.put(vote_url(post["id"]), json={"option_id": option}, headers=headers)


async def test_requires_auth(client: AsyncClient) -> None:
    pid = uuid.uuid4()
    assert (await client.put(vote_url(str(pid)), json={"option_id": str(pid)})).status_code == 401
    assert (await client.post(close_url(str(pid)))).status_code == 401


async def test_create_poll(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    body = poll_body(sp["ask-community"], poll={"options": ["  Bootstrapped ", "Angel round"]})
    resp = await client.post(POSTS, json=body, headers=f)
    assert resp.status_code == 201, resp.text
    post = resp.json()
    poll = post["poll"]
    assert post["post_type"] == "poll"
    assert [o["label"] for o in poll["options"]] == ["Bootstrapped", "Angel round"]
    assert all(o["vote_count"] is None for o in poll["options"])
    assert poll["total_votes"] == 0 and poll["my_option_id"] is None
    assert poll["is_closed"] is False and poll["results_visible"] is False
    assert poll["can_vote"] is True and poll["can_close"] is True

    # Other posts carry no poll; the feed and GET show the same block.
    plain = await make_post(client, f, sp["ask-community"])
    assert plain["poll"] is None
    got = (await client.get(f"{POSTS}/{post['id']}", headers=f)).json()
    assert got["poll"] == poll
    feed = (await client.get(f"{C}/feed", params={"post_type": "poll"}, headers=f)).json()
    assert [p["id"] for p in feed["items"]] == [post["id"]]
    assert feed["items"][0]["poll"]["options"][0]["label"] == "Bootstrapped"

    rows = (
        await db_session.execute(
            select(CommunityPollOption.position, CommunityPollOption.vote_count)
            .where(CommunityPollOption.post_id == uuid.UUID(post["id"]))
            .order_by(CommunityPollOption.position)
        )
    ).all()
    assert [tuple(r) for r in rows] == [(0, 0), (1, 0)]


async def test_create_validation(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 50)
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    space = sp["ask-community"]
    bad: list[dict[str, Any]] = [
        post_body(space, post_type="poll"),  # no poll object
        post_body(space, poll={"options": OPTIONS, "closes_at": closes()}),  # not a poll post
        poll_body(space, poll={"options": ["Only one"]}),
        poll_body(space, poll={"options": [f"Option {i}" for i in range(7)]}),
        poll_body(space, poll={"options": ["Yes", " yes "]}),
        poll_body(space, poll={"options": ["Yes", "   "]}),
        poll_body(space, poll={"options": ["Yes", "x" * 121]}),
        poll_body(space, poll={"closes_at": "2026-12-01T10:00:00"}),  # no time zone
        poll_body(space, poll={"closes_at": "soon"}),
        poll_body(space, poll={"vote_count": 5}),  # server-owned
        poll_body(space, poll={"options": "Yes,No"}),
    ]
    for body in bad:
        resp = await client.post(POSTS, json=body, headers=f)
        assert resp.status_code == 422, body
    for when in (closes(minutes=30), closes(days=31), closes(hours=-1)):
        resp = await client.post(POSTS, json=poll_body(space, poll={"closes_at": when}), headers=f)
        assert resp.status_code == 422
        err = resp.json()["error"]
        assert err["code"] == "INVALID_CLOSE_TIME"
        assert err["details"][0]["loc"] == ["body", "poll", "closes_at"]
    # Edges of the window are accepted; six options are fine.
    six = [f"Option {i}" for i in range(6)]
    await make_poll(client, f, space, poll={"closes_at": closes(hours=1, minutes=1)})
    await make_poll(client, f, space, poll={"options": six, "closes_at": closes(days=29.9)})
    # Left out (or null), the poll closes 7 days after posting.
    for poll in ({"options": OPTIONS}, {"options": OPTIONS, "closes_at": None}):
        body = poll_body(space)
        body["poll"] = poll
        resp = await client.post(POSTS, json=body, headers=f)
        assert resp.status_code == 201, resp.text
        left = datetime.fromisoformat(resp.json()["poll"]["closes_at"]) - datetime.now(UTC)
        assert timedelta(days=6, hours=23) < left <= timedelta(days=7)

    refused = await client.post(POSTS, json=poll_body(sp["wins-milestones"]), headers=f)
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "POST_TYPE_NOT_ALLOWED"


async def test_vote_flow(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    _, v = await member(db_session, client, "voter@example.com")
    _, w = await member(db_session, client, "watcher@example.com")
    post = await make_poll(client, f, sp["ask-community"])
    second = post["poll"]["options"][1]["id"]

    resp = await vote(client, v, post, 1)
    assert resp.status_code == 200, resp.text
    poll = resp.json()
    assert poll["my_option_id"] == second and poll["results_visible"] is True
    assert [o["vote_count"] for o in poll["options"]] == [0, 1, 0]
    assert poll["total_votes"] == 1 and poll["can_vote"] is False and poll["can_close"] is False

    again = await vote(client, v, post, 1)
    assert again.status_code == 200 and again.json()["total_votes"] == 1
    change = await vote(client, v, post, 0)
    assert change.status_code == 409 and change.json()["error"]["code"] == "ALREADY_VOTED"

    seen = (await client.get(f"{POSTS}/{post['id']}", headers=w)).json()["poll"]
    assert seen["total_votes"] == 1 and seen["results_visible"] is False
    assert all(o["vote_count"] is None for o in seen["options"])

    mine = await vote(client, f, post, 0)  # the author may vote
    assert mine.status_code == 200
    assert [o["vote_count"] for o in mine.json()["options"]] == [1, 1, 0]

    extra = await client.put(
        vote_url(post["id"]), json={"option_id": second, "user_id": str(uuid.uuid4())}, headers=w
    )
    assert extra.status_code == 422
    assert (await client.put(vote_url(post["id"]), json={}, headers=w)).status_code == 422
    count = await db_session.scalar(
        select(func.count()).where(CommunityPollVote.post_id == uuid.UUID(post["id"]))
    )
    assert count == 2


async def test_idor(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    _, seeker = await member(db_session, client, "seeker@example.com", roles=(UserRole.jobseeker,))
    a = await make_poll(client, f, sp["ask-community"])
    b = await make_poll(client, f, sp["product-tech"])
    lounge = await make_poll(client, f, sp["founders-lounge"])
    plain = await make_post(client, f, sp["ask-community"])

    other = b["poll"]["options"][0]["id"]
    resp = await client.put(vote_url(a["id"]), json={"option_id": other}, headers=seeker)
    assert resp.status_code == 404 and resp.json()["error"]["code"] == "POLL_OPTION_NOT_FOUND"
    resp = await client.put(
        vote_url(a["id"]), json={"option_id": str(uuid.uuid4())}, headers=seeker
    )
    assert resp.status_code == 404
    hidden = await vote(client, seeker, lounge, 0)
    assert hidden.status_code == 404 and hidden.json()["error"]["code"] == "POST_NOT_FOUND"
    assert (await client.post(close_url(lounge["id"]), headers=seeker)).status_code == 404
    resp = await client.put(vote_url(plain["id"]), json={"option_id": other}, headers=seeker)
    assert resp.status_code == 404 and resp.json()["error"]["code"] == "POLL_NOT_FOUND"
    assert (await client.post(close_url(plain["id"]), headers=f)).status_code == 404
    resp = await client.put(vote_url(str(uuid.uuid4())), json={"option_id": other}, headers=seeker)
    assert resp.status_code == 404
    total = await db_session.scalar(select(func.count()).select_from(CommunityPollVote))
    assert total == 0


async def test_vote_refusals(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 50)
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    unverified, u = await member(db_session, client, "unv@example.com")
    _, v = await member(db_session, client, "voter@example.com")
    unverified.email_verified_at = None
    await db_session.commit()
    space = sp["ask-community"]

    post = await make_poll(client, f, space)
    assert (await vote(client, u, post, 0)).status_code == 403

    pid = uuid.UUID(post["id"])
    await db_session.execute(
        update(CommunityPost).where(CommunityPost.id == pid).values(locked_at=datetime.now(UTC))
    )
    await db_session.commit()
    locked = await vote(client, v, post, 0)
    assert locked.status_code == 409 and locked.json()["error"]["code"] == "POST_LOCKED"
    assert (await client.get(f"{POSTS}/{post['id']}", headers=v)).json()["poll"][
        "can_vote"
    ] is False

    timed = await make_poll(client, f, space)
    await vote(client, f, timed, 2)
    await db_session.execute(
        update(CommunityPost)
        .where(CommunityPost.id == uuid.UUID(timed["id"]))
        .values(poll_closes_at=datetime.now(UTC) - timedelta(seconds=1))
    )
    await db_session.commit()
    closed = await vote(client, v, timed, 0)
    assert closed.status_code == 409 and closed.json()["error"]["code"] == "POLL_CLOSED"
    after = (await client.get(f"{POSTS}/{timed['id']}", headers=v)).json()["poll"]
    assert after["is_closed"] is True and after["results_visible"] is True
    assert [o["vote_count"] for o in after["options"]] == [0, 0, 1]

    hidden = await make_poll(client, f, space)
    await db_session.execute(
        update(CommunityPost)
        .where(CommunityPost.id == uuid.UUID(hidden["id"]))
        .values(status=PostStatus.hidden)
    )
    await db_session.commit()
    assert (await vote(client, v, hidden, 0)).status_code == 404  # others cannot see it
    own = await vote(client, f, hidden, 0)
    assert own.status_code == 409 and own.json()["error"]["code"] == "POLL_CLOSED"

    archived = await make_poll(client, f, sp["tools-stack"])
    await db_session.execute(
        update(CommunitySpace)
        .where(CommunitySpace.id == sp["tools-stack"].id)
        .values(is_archived=True)
    )
    await db_session.commit()
    resp = await vote(client, v, archived, 0)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SPACE_ARCHIVED"
    resp = await client.post(close_url(archived["id"]), headers=f)
    assert resp.status_code == 409

    monkeypatch.setattr(settings, "COMMUNITY_REACTION_LIMIT", 1)
    p1, p2 = await make_poll(client, f, space), await make_poll(client, f, space)
    assert (await vote(client, v, p1, 0)).status_code == 200
    assert (await vote(client, v, p2, 0)).status_code == 429


async def test_close(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    space = sp["ask-community"]
    _, f = await member(db_session, client, "founder@example.com")
    mod, m = await member(db_session, client, "mod@example.com")
    _, other = await member(db_session, client, "other@example.com")
    await make_staff(db_session, space, mod)
    post = await make_poll(client, f, space)
    await vote(client, other, post, 0)

    refused = await client.post(close_url(post["id"]), headers=other)
    assert refused.status_code == 403
    staff_view = (await client.get(f"{POSTS}/{post['id']}", headers=m)).json()["poll"]
    assert staff_view["can_close"] is True
    resp = await client.post(close_url(post["id"]), headers=m)
    assert resp.status_code == 200
    poll = resp.json()
    assert poll["is_closed"] is True and poll["results_visible"] is True
    assert poll["can_vote"] is False and poll["can_close"] is False
    assert [o["vote_count"] for o in poll["options"]] == [1, 0, 0]
    stamp = poll["closes_at"]
    again = await client.post(close_url(post["id"]), headers=f)
    assert again.status_code == 200 and again.json()["closes_at"] == stamp

    own = await make_poll(client, f, space)
    assert (await client.post(close_url(own["id"]), headers=f)).json()["is_closed"] is True


async def test_options_are_fixed(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    post = await make_poll(client, f, sp["ask-community"])
    url = f"{POSTS}/{post['id']}"
    for body in (
        {"poll": {"options": ["A", "B"], "closes_at": closes()}},
        {"post_type": "question"},
        {"poll_closes_at": closes(days=20)},
    ):
        assert (await client.patch(url, json=body, headers=f)).status_code == 422
    resp = await client.patch(url, json={"title": "How did you fund year one, really?"}, headers=f)
    assert resp.status_code == 200
    assert [o["label"] for o in resp.json()["poll"]["options"]] == OPTIONS
    assert resp.json()["poll"]["closes_at"] == post["poll"]["closes_at"]


async def test_enable_post_type(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    # A space created before 10f: no poll in its list.
    old = sp["ask-community"]
    before = [t for t in old.allowed_post_types if t != "poll"]
    await db_session.execute(
        update(CommunitySpace).where(CommunitySpace.id == old.id).values(allowed_post_types=before)
    )
    await db_session.commit()
    resp = await client.post(POSTS, json=poll_body(old), headers=f)
    assert resp.json()["error"]["code"] == "POST_TYPE_NOT_ALLOWED"

    assert await enable_post_type(db_session, "poll") == ["ask-community"]  # type: ignore[arg-type]
    assert await enable_post_type(db_session, "poll") == []  # type: ignore[arg-type]
    event = (
        (
            await db_session.execute(
                select(AuditEvent)
                .where(AuditEvent.target_id == old.id)
                .order_by(AuditEvent.id.desc())
            )
        )
        .scalars()
        .first()
    )
    assert event is not None and event.action == "community.space.updated"
    assert event.actor_id is None and event.source_app == "cli"
    wins = await db_session.get(CommunitySpace, sp["wins-milestones"].id)
    assert wins is not None and "poll" not in wins.allowed_post_types
    await make_poll(client, f, old)


# ------------------------------------------------------------------ PostgreSQL only


@on_pg
async def test_database_guards(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    a = await make_poll(client, f, sp["ask-community"])
    b = await make_poll(client, f, sp["product-tech"])
    plain = await make_post(client, f, sp["ask-community"])  # before rollback expires sp
    db_session.add(
        CommunityPollVote(
            post_id=uuid.UUID(a["id"]),
            user_id=founder.id,
            option_id=uuid.UUID(b["poll"]["options"][0]["id"]),
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()

    with pytest.raises(IntegrityError):  # poll_closes_at on a post that is not a poll
        await db_session.execute(
            update(CommunityPost)
            .where(CommunityPost.id == uuid.UUID(plain["id"]))
            .values(poll_closes_at=datetime.now(UTC))
        )
    await db_session.rollback()


@on_pg
async def test_vote_races(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    _, v = await member(db_session, client, "voter@example.com")
    people = [await member(db_session, client, f"p{i}@example.com") for i in range(8)]
    post = await make_poll(client, f, sp["ask-community"])
    options = [o["id"] for o in post["poll"]["options"]]
    url = vote_url(post["id"])

    # One member, many concurrent votes for different options: one counts.
    results = await asyncio.gather(
        *(client.put(url, json={"option_id": options[i % 3]}, headers=v) for i in range(9))
    )
    codes = sorted(r.status_code for r in results)
    assert set(codes) <= {200, 409} and 200 in codes
    # Many members at once.
    await asyncio.gather(
        *(client.put(url, json={"option_id": options[0]}, headers=h) for _, h in people)
    )

    pid = uuid.UUID(post["id"])
    votes = await db_session.scalar(select(func.count()).where(CommunityPollVote.post_id == pid))
    counted = await db_session.scalar(
        select(func.sum(CommunityPollOption.vote_count)).where(CommunityPollOption.post_id == pid)
    )
    assert votes == counted == 9
