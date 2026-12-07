"""Step 10e: feed tabs, tag filter, pinned posts and trending tags.

Covers: 401 (no token, admin token) on both routes; For You (every space I
can enter, lounges of other roles never shown, hidden / removed / draft /
deleted left out, flagged shown), Following (joined spaces only), Unanswered
(questions without an accepted answer, not locked), Top (last 7 days, most
helpful first, ranked cursor pages without repeats); the space, tag
(case-insensitive, leading ``#``) and type filters; pinned posts on the first
page of one space only; bad query values (422) and cursors that belong to
another tab; and trending tags (score, 7-day window, lounge isolation,
space filter, limit).
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityPost, CommunitySpace
from app.models.user import User, UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.community_helpers import POSTS, C, make_comment, member, spaces

TRENDING = f"{C}/tags/trending"


async def raw_post(
    db: AsyncSession,
    space: CommunitySpace,
    author: User,
    *,
    hours_ago: float = 1,
    **values: Any,
) -> CommunityPost:
    """Insert a post directly (no rate limits, no duplicate check)."""
    stamp = datetime.now(UTC) - timedelta(hours=hours_ago)
    post = CommunityPost(
        id=uuid.uuid4(),
        space_id=space.id,
        author_id=author.id,
        author_role=values.pop("author_role", "startup"),
        post_type=values.pop("post_type", "discussion"),
        title=values.pop("title", f"Post {uuid.uuid4().hex[:8]}"),
        content=values.pop("content", "Body text."),
        tags=values.pop("tags", []),
        status=values.pop("status", "published"),
        created_at=stamp,
        updated_at=stamp,
        **values,
    )
    db.add(post)
    await db.commit()
    return post


def ids(resp) -> list[str]:
    assert resp.status_code == 200, resp.text
    return [p["id"] for p in resp.json()["items"]]


@pytest.mark.parametrize("path", [POSTS, TRENDING])
async def test_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, path: str
) -> None:
    assert (await client.get(path)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.get(path, headers=admin.headers)).status_code == 401


async def test_for_you_and_following(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f_headers = await member(db_session, client, "asha@example.com")
    _, s_headers = await member(db_session, client, "ravi@example.com", roles=(UserRole.jobseeker,))
    a = await raw_post(db_session, sp["ask-community"], founder, hours_ago=5)
    lounge = await raw_post(db_session, sp["founders-lounge"], founder, hours_ago=4)
    b = await raw_post(db_session, sp["product-tech"], founder, hours_ago=3)
    flagged = await raw_post(db_session, sp["product-tech"], founder, hours_ago=2, status="flagged")
    for status in ("hidden", "removed", "draft"):
        await raw_post(db_session, sp["ask-community"], founder, status=status)
    await raw_post(db_session, sp["ask-community"], founder, deleted_at=datetime.now(UTC))

    expected = [str(flagged.id), str(b.id), str(lounge.id), str(a.id)]
    assert ids(await client.get(POSTS, headers=f_headers)) == expected
    assert ids(await client.get(POSTS, params={"tab": "for_you"}, headers=f_headers)) == expected
    # The founders' lounge never shows to a job seeker.
    assert ids(await client.get(POSTS, headers=s_headers)) == [
        str(flagged.id),
        str(b.id),
        str(a.id),
    ]

    # Following: only the spaces I joined (none yet = empty).
    following = {"tab": "following"}
    assert ids(await client.get(POSTS, params=following, headers=s_headers)) == []
    assert (
        await client.put(f"{C}/spaces/product-tech/membership", headers=s_headers)
    ).status_code == 200
    assert ids(await client.get(POSTS, params=following, headers=s_headers)) == [
        str(flagged.id),
        str(b.id),
    ]
    # Following + another space = nothing; following + the joined space = it.
    other = {**following, "space": "ask-community"}
    assert ids(await client.get(POSTS, params=other, headers=s_headers)) == []
    same = {**following, "space": "product-tech"}
    assert len(ids(await client.get(POSTS, params=same, headers=s_headers))) == 2

    # Cursor pages: every post once, in order.
    seen: list[str] = []
    cursor = None
    while True:
        params: dict[str, Any] = {"limit": 1}
        if cursor:
            params["cursor"] = cursor
        resp = await client.get(POSTS, params=params, headers=f_headers)
        seen += ids(resp)
        cursor = resp.json()["next_cursor"]
        if cursor is None:
            break
    assert seen == expected


async def test_unanswered(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, headers = await member(db_session, client, "asha@example.com")
    _, helper = await member(db_session, client, "ravi@example.com", roles=(UserRole.mentor,))
    open_q = await raw_post(db_session, sp["ask-community"], founder, post_type="question")
    answered = await raw_post(
        db_session, sp["ask-community"], founder, post_type="question", hours_ago=2
    )
    await raw_post(
        db_session,
        sp["ask-community"],
        founder,
        post_type="question",
        hours_ago=3,
        locked_at=datetime.now(UTC),
    )
    await raw_post(db_session, sp["ask-community"], founder, post_type="discussion")
    tab = {"tab": "unanswered"}
    assert ids(await client.get(POSTS, params=tab, headers=headers)) == [
        str(open_q.id),
        str(answered.id),
    ]
    answer = await make_comment(client, helper, str(answered.id))
    resp = await client.put(
        f"{POSTS}/{answered.id}/accepted-answer",
        json={"comment_id": answer["id"]},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    assert ids(await client.get(POSTS, params=tab, headers=headers)) == [str(open_q.id)]
    # The right-rail card asks for three.
    resp = await client.get(POSTS, params={**tab, "limit": 3}, headers=helper)
    assert ids(resp) == [str(open_q.id)]


async def test_top(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, headers = await member(db_session, client, "asha@example.com")
    space = sp["ask-community"]
    low = await raw_post(db_session, space, founder, helpful_votes=1, hours_ago=1)
    high = await raw_post(db_session, space, founder, helpful_votes=9, hours_ago=30)
    tie_new = await raw_post(db_session, space, founder, helpful_votes=4, hours_ago=2)
    tie_old = await raw_post(db_session, space, founder, helpful_votes=4, hours_ago=50)
    zero = await raw_post(db_session, space, founder, helpful_votes=0, hours_ago=3)
    await raw_post(db_session, space, founder, helpful_votes=99, hours_ago=24 * 8)  # too old
    expected = [str(p.id) for p in (high, tie_new, tie_old, low, zero)]
    assert ids(await client.get(POSTS, params={"tab": "top"}, headers=headers)) == expected

    seen: list[str] = []
    cursor = None
    while True:
        params: dict[str, Any] = {"tab": "top", "limit": 2}
        if cursor:
            params["cursor"] = cursor
        resp = await client.get(POSTS, params=params, headers=headers)
        seen += ids(resp)
        cursor = resp.json()["next_cursor"]
        if cursor is None:
            break
    assert seen == expected

    # A Top cursor on another tab, or a plain cursor on Top: 422.
    top_cursor = (
        await client.get(POSTS, params={"tab": "top", "limit": 1}, headers=headers)
    ).json()["next_cursor"]
    plain_cursor = (await client.get(POSTS, params={"limit": 1}, headers=headers)).json()[
        "next_cursor"
    ]
    assert (
        await client.get(POSTS, params={"cursor": top_cursor}, headers=headers)
    ).status_code == 422
    assert (
        await client.get(POSTS, params={"tab": "top", "cursor": plain_cursor}, headers=headers)
    ).status_code == 422


async def test_filters_and_pinned(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, headers = await member(db_session, client, "asha@example.com")
    _, seeker = await member(db_session, client, "ravi@example.com", roles=(UserRole.jobseeker,))
    space = sp["ask-community"]
    gst = await raw_post(db_session, space, founder, tags=["gst", "saas"], post_type="question")
    other = await raw_post(db_session, space, founder, tags=["hiring"], hours_ago=2)
    pin_old = await raw_post(
        db_session, space, founder, hours_ago=10, pinned_at=datetime.now(UTC) - timedelta(hours=1)
    )
    pin_new = await raw_post(db_session, space, founder, hours_ago=20, pinned_at=datetime.now(UTC))
    elsewhere = await raw_post(db_session, sp["product-tech"], founder, tags=["gst"])

    for tag in ("gst", "GST", "#gst"):
        resp = await client.get(POSTS, params={"tag": tag}, headers=headers)
        assert set(ids(resp)) == {str(gst.id), str(elsewhere.id)}, tag
    resp = await client.get(POSTS, params={"tag": "gs"}, headers=headers)
    assert ids(resp) == []  # exact tags, not prefixes
    resp = await client.get(POSTS, params={"post_type": "question"}, headers=headers)
    assert ids(resp) == [str(gst.id)]

    # One space: its pinned posts come first, once, on page 1 only.
    resp = await client.get(POSTS, params={"space": "ask-community", "limit": 1}, headers=headers)
    body = resp.json()
    assert [p["id"] for p in body["pinned"]] == [str(pin_new.id), str(pin_old.id)]
    assert all(p["pinned_at"] for p in body["pinned"])
    assert [p["id"] for p in body["items"]] == [str(gst.id)]
    page2 = await client.get(
        POSTS,
        params={"space": "ask-community", "limit": 5, "cursor": body["next_cursor"]},
        headers=headers,
    )
    assert page2.json()["pinned"] == [] and ids(page2) == [str(other.id)]
    # Without a space (or on another tab), pinned posts are ordinary items.
    resp = await client.get(POSTS, headers=headers)
    assert resp.json()["pinned"] == [] and str(pin_new.id) in ids(resp)

    # Unknown space and a lounge I cannot enter look the same: 404.
    for slug in ("no-such-space", "founders-lounge"):
        resp = await client.get(POSTS, params={"space": slug}, headers=seeker)
        assert resp.status_code == 404, slug
        resp = await client.get(TRENDING, params={"space": slug}, headers=seeker)
        assert resp.status_code == 404, slug

    for bad in (
        {"tab": "hot"},
        {"limit": 51},
        {"limit": 0},
        {"tag": "bad tag!"},
        {"tag": "x" * 40},
        {"post_type": "milestone"},
        {"cursor": "garbage"},
        {"cursor": "rgarbage", "tab": "top"},
    ):
        assert (await client.get(POSTS, params=bad, headers=headers)).status_code == 422, bad


async def test_trending_tags(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, headers = await member(db_session, client, "asha@example.com")
    _, seeker = await member(db_session, client, "ravi@example.com", roles=(UserRole.jobseeker,))
    space = sp["ask-community"]
    await raw_post(
        db_session, space, founder, tags=["gst", "saas"], helpful_votes=3, comment_count=2
    )
    await raw_post(db_session, space, founder, tags=["gst"])
    await raw_post(db_session, sp["product-tech"], founder, tags=["nextjs"], helpful_votes=1)
    await raw_post(db_session, sp["founders-lounge"], founder, tags=["esop"], helpful_votes=50)
    await raw_post(db_session, space, founder, tags=["old"], helpful_votes=90, hours_ago=24 * 8)
    await raw_post(db_session, space, founder, tags=["hidden"], helpful_votes=90, status="hidden")

    resp = await client.get(TRENDING, headers=seeker)
    assert resp.status_code == 200
    body = resp.json()
    assert body["window_days"] == 7
    # gst: 2 posts + 3 helpful + 2 comments = 7; saas: 1 + 3 + 2 = 6; nextjs: 1 + 1 = 2.
    assert body["items"] == [
        {"tag": "gst", "score": 7, "post_count": 2},
        {"tag": "saas", "score": 6, "post_count": 1},
        {"tag": "nextjs", "score": 2, "post_count": 1},
    ]
    # The founder also sees their lounge's tags.
    founder_tags = [t["tag"] for t in (await client.get(TRENDING, headers=headers)).json()["items"]]
    assert founder_tags[0] == "esop"
    resp = await client.get(TRENDING, params={"space": "product-tech"}, headers=seeker)
    assert [t["tag"] for t in resp.json()["items"]] == ["nextjs"]
    resp = await client.get(TRENDING, params={"limit": 1}, headers=seeker)
    assert [t["tag"] for t in resp.json()["items"]] == ["gst"]
    for bad in ({"limit": 0}, {"limit": 21}):
        assert (await client.get(TRENDING, params=bad, headers=seeker)).status_code == 422
