"""Step 10d: helpful votes, bookmarks and de-duplicated view counting.

Covers: 401 on every route, helpful votes on posts and comments (idempotent,
exact counters, own content refused, ``is_helpful_by_me``), unknown kinds,
locked posts, verified email, lounge isolation, private bookmarks (list
order, cursor, lost access, deleted posts), views (once per viewer and day,
author excluded, a new day counts again), the counters ignoring any body,
rate limits, my own stats (helpful votes received, accepted answers),
and races on PostgreSQL (one member hammering, many members
at once, concurrent views).
"""

import asyncio
import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunityPostView,
    CommunityReaction,
)
from app.models.user import UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.community_helpers import (
    COMMENTS,
    POSTS,
    C,
    make_comment,
    make_post,
    make_staff,
    member,
    spaces,
)
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.verification_helpers import fresh

_ID = uuid.uuid4()
ROUTES = [
    ("PUT", f"{POSTS}/{_ID}/reactions/helpful"),
    ("DELETE", f"{POSTS}/{_ID}/reactions/bookmark"),
    ("PUT", f"{COMMENTS}/{_ID}/reactions/helpful"),
    ("DELETE", f"{COMMENTS}/{_ID}/reactions/helpful"),
    ("GET", f"{C}/me/bookmarks"),
    ("POST", f"{POSTS}/{_ID}/views"),
    ("GET", f"{C}/me/stats"),
]

on_pg = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="needs real concurrency (PostgreSQL)"
)


@pytest.mark.parametrize(("method", "path"), ROUTES)
async def test_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str
) -> None:
    assert (await client.request(method, path)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.request(method, path, headers=admin.headers)).status_code == 401


async def _setup(client: AsyncClient, db: AsyncSession, space: str = "ask-community"):
    sp = await spaces(db)
    author, a = await member(db, client, "asha@example.com")
    _, r = await member(db, client, "ravi@example.com", (UserRole.mentor,))
    post = await make_post(client, a, sp[space])
    return sp, author, a, r, post


async def _count(db: AsyncSession, model: type, row_id: str, column: str) -> int:
    row = await fresh(db, model, uuid.UUID(row_id))
    return int(getattr(row, column))


async def test_helpful_on_posts(client: AsyncClient, db_session: AsyncSession) -> None:
    _, _, a, r, post = await _setup(client, db_session)
    url = f"{POSTS}/{post['id']}/reactions/helpful"

    on = await client.put(url, headers=r)
    assert on.status_code == 200
    assert on.json() == {
        "target_id": post["id"],
        "kind": "helpful",
        "active": True,
        "helpful_votes": 1,
    }
    # Idempotent; any body is ignored (counters never come from the client).
    again = await client.put(url, json={"helpful_votes": 500}, headers=r)
    assert again.json()["helpful_votes"] == 1
    assert (await client.get(f"{POSTS}/{post['id']}", headers=r)).json()["is_helpful_by_me"] is True
    assert (await client.get(f"{POSTS}/{post['id']}", headers=a)).json()[
        "is_helpful_by_me"
    ] is False

    own = await client.put(url, headers=a)
    assert own.status_code == 409 and own.json()["error"]["code"] == "OWN_CONTENT"

    off = await client.delete(url, headers=r)
    assert off.json()["active"] is False and off.json()["helpful_votes"] == 0
    assert (await client.delete(url, headers=r)).json()["helpful_votes"] == 0
    assert await _count(db_session, CommunityPost, post["id"], "helpful_votes") == 0

    assert (await client.put(f"{POSTS}/{post['id']}/reactions/like", headers=r)).status_code == 422
    assert (
        await client.put(f"{POSTS}/{uuid.uuid4()}/reactions/helpful", headers=r)
    ).status_code == 404


async def test_helpful_on_comments(client: AsyncClient, db_session: AsyncSession) -> None:
    _, _, a, r, post = await _setup(client, db_session)
    comment = await make_comment(client, r, post["id"])
    url = f"{COMMENTS}/{comment['id']}/reactions/helpful"

    assert (await client.put(url, headers=a)).json()["helpful_votes"] == 1
    assert (await client.put(url, headers=a)).json()["helpful_votes"] == 1
    listing = (await client.get(f"{POSTS}/{post['id']}/comments", headers=a)).json()["items"]
    assert listing[0]["helpful_votes"] == 1 and listing[0]["is_helpful_by_me"] is True
    own = await client.put(url, headers=r)
    assert own.status_code == 409 and own.json()["error"]["code"] == "OWN_CONTENT"
    assert (await client.delete(url, headers=a)).json()["helpful_votes"] == 0

    await client.delete(f"{COMMENTS}/{comment['id']}", headers=r)
    assert (await client.put(url, headers=a)).status_code == 404
    # No bookmark kind on comments.
    assert (
        await client.put(f"{COMMENTS}/{comment['id']}/reactions/bookmark", headers=a)
    ).status_code in (404, 405)


async def test_locked_unverified_and_lounges(client: AsyncClient, db_session: AsyncSession) -> None:
    sp, _, a, r, post = await _setup(client, db_session)
    mod, m = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, sp["ask-community"], mod)
    comment = await make_comment(client, r, post["id"])
    await client.put(f"{POSTS}/{post['id']}/lock", headers=m)
    for url in (
        f"{POSTS}/{post['id']}/reactions/helpful",
        f"{COMMENTS}/{comment['id']}/reactions/helpful",
    ):
        resp = await client.put(url, headers=m)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "POST_LOCKED"
    # Bookmarks are private and still allowed on a locked post.
    assert (
        await client.put(f"{POSTS}/{post['id']}/reactions/bookmark", headers=m)
    ).status_code == 200
    await client.delete(f"{POSTS}/{post['id']}/lock", headers=m)

    unverified, u = await member(db_session, client, "unv@example.com")
    unverified.email_verified_at = None
    await db_session.commit()
    resp = await client.put(f"{POSTS}/{post['id']}/reactions/helpful", headers=u)
    assert resp.status_code == 403
    assert (
        await client.put(f"{POSTS}/{post['id']}/reactions/bookmark", headers=u)
    ).status_code == 200

    lounge_post = await make_post(client, a, sp["founders-lounge"])
    for url in (
        f"{POSTS}/{lounge_post['id']}/reactions/helpful",
        f"{POSTS}/{lounge_post['id']}/reactions/bookmark",
        f"{POSTS}/{lounge_post['id']}/views",
    ):
        method = "POST" if url.endswith("views") else "PUT"
        assert (await client.request(method, url, headers=r)).status_code == 404


async def test_bookmarks_are_private_and_listed(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 50)
    sp, author, a, r, first = await _setup(client, db_session)
    posts = [first] + [await make_post(client, a, sp["ask-community"]) for _ in range(3)]
    lounge = await make_post(client, a, sp["founders-lounge"])
    for p in posts:
        resp = await client.put(f"{POSTS}/{p['id']}/reactions/bookmark", headers=r)
        assert resp.json() == {
            "target_id": p["id"],
            "kind": "bookmark",
            "active": True,
            "helpful_votes": None,
        }
    # Own posts can be bookmarked (only helpful votes are refused).
    assert (
        await client.put(f"{POSTS}/{lounge['id']}/reactions/bookmark", headers=a)
    ).status_code == 200

    # Re-saving does not move it; the order is by save time, newest first.
    await client.put(f"{POSTS}/{posts[0]['id']}/reactions/bookmark", headers=r)
    page1 = (await client.get(f"{C}/me/bookmarks?limit=3", headers=r)).json()
    page2 = (
        await client.get(
            f"{C}/me/bookmarks", params={"limit": 3, "cursor": page1["next_cursor"]}, headers=r
        )
    ).json()
    ids = [p["id"] for p in page1["items"] + page2["items"]]
    assert ids == [p["id"] for p in reversed(posts)]
    assert all(p["is_bookmarked_by_me"] for p in page1["items"])
    # Private: the author does not see Ravi's bookmark.
    seen = (await client.get(f"{POSTS}/{posts[0]['id']}", headers=a)).json()
    assert seen["is_bookmarked_by_me"] is False and "bookmark" not in str(seen.get("helpful_votes"))

    # Deleted posts leave the list.
    await client.delete(f"{POSTS}/{posts[1]['id']}", headers=a)
    left = (await client.get(f"{C}/me/bookmarks", headers=r)).json()["items"]
    assert posts[1]["id"] not in [p["id"] for p in left] and len(left) == 3

    removed = await client.delete(f"{POSTS}/{posts[0]['id']}/reactions/bookmark", headers=r)
    assert removed.json()["active"] is False
    assert len((await client.get(f"{C}/me/bookmarks", headers=r)).json()["items"]) == 2


async def test_bookmark_disappears_when_access_is_lost(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    from datetime import UTC, datetime

    from app.models.user import UserRoleRow

    sp = await spaces(db_session)
    _, founder = await member(db_session, client, "f@example.com")
    dual, d = await member(db_session, client, "d@example.com", (UserRole.mentor, UserRole.startup))
    post = await make_post(client, founder, sp["founders-lounge"])
    await client.put(f"{POSTS}/{post['id']}/reactions/bookmark", headers=d)
    assert len((await client.get(f"{C}/me/bookmarks", headers=d)).json()["items"]) == 1

    await db_session.execute(
        update(UserRoleRow)
        .where(UserRoleRow.user_id == dual.id, UserRoleRow.role == UserRole.startup)
        .values(revoked_at=datetime.now(UTC))
    )
    await db_session.commit()
    assert (await client.get(f"{C}/me/bookmarks", headers=d)).json()["items"] == []


async def test_views_count_once_per_day(client: AsyncClient, db_session: AsyncSession) -> None:
    _, author, a, r, post = await _setup(client, db_session)
    url = f"{POSTS}/{post['id']}/views"
    assert (await client.post(url, headers=r)).status_code == 204
    assert (await client.post(url, headers=r)).status_code == 204
    assert (await client.post(url, headers=a)).status_code == 204  # the author: not counted
    assert await _count(db_session, CommunityPost, post["id"], "view_count") == 1
    _, o = await member(db_session, client, "o@example.com")
    await client.post(url, headers=o)
    assert await _count(db_session, CommunityPost, post["id"], "view_count") == 2

    # The next day counts again (move the logged views back a day).
    await db_session.execute(
        update(CommunityPostView).values(view_date=CommunityPostView.view_date - timedelta(days=1))
    )
    await db_session.commit()
    await client.post(url, headers=r)
    assert await _count(db_session, CommunityPost, post["id"], "view_count") == 3
    assert (await client.get(f"{POSTS}/{post['id']}", headers=r)).json()["view_count"] == 3
    logged = await db_session.scalar(
        select(func.count()).where(CommunityPostView.post_id == uuid.UUID(post["id"]))
    )
    assert logged == 3
    assert (await client.post(f"{POSTS}/{uuid.uuid4()}/views", headers=r)).status_code == 404


async def test_my_stats(client: AsyncClient, db_session: AsyncSession) -> None:
    sp, author, a, r, post = await _setup(client, db_session)
    _, o = await member(db_session, client, "omar@example.com", (UserRole.investor,))
    empty = await client.get(f"{C}/me/stats", headers=r)
    assert empty.status_code == 200
    assert empty.json() == {"helpful_votes_received": 0, "accepted_answers": 0}

    answer = await make_comment(client, r, post["id"])
    dropped = await make_comment(client, r, post["id"], body="A second thought")
    for headers in (r, o):
        await client.put(f"{POSTS}/{post['id']}/reactions/helpful", headers=headers)
    for target in (answer, dropped):
        await client.put(f"{COMMENTS}/{target['id']}/reactions/helpful", headers=a)
    await client.put(f"{COMMENTS}/{answer['id']}/reactions/helpful", headers=o)
    await client.put(f"{POSTS}/{post['id']}/reactions/bookmark", headers=o)
    accepted = await client.put(
        f"{POSTS}/{post['id']}/accepted-answer", json={"comment_id": answer["id"]}, headers=a
    )
    assert accepted.status_code == 200
    assert (await client.delete(f"{COMMENTS}/{dropped['id']}", headers=r)).status_code == 204

    # An anonymous post still counts: only its author sees these totals.
    hidden = await make_post(client, r, sp["hiring-careers"], is_anonymous=True)
    await client.put(f"{POSTS}/{hidden['id']}/reactions/helpful", headers=o)

    mine = (await client.get(f"{C}/me/stats", headers=r)).json()
    assert mine == {"helpful_votes_received": 3, "accepted_answers": 1}
    theirs = (await client.get(f"{C}/me/stats", headers=a)).json()
    assert theirs == {"helpful_votes_received": 2, "accepted_answers": 0}

    # The answer's post is deleted: its acceptance and votes stop counting
    # for the author of the post, but the comment keeps its own votes.
    assert (await client.delete(f"{POSTS}/{post['id']}", headers=a)).status_code == 204
    assert (await client.get(f"{C}/me/stats", headers=a)).json()["helpful_votes_received"] == 0
    after = (await client.get(f"{C}/me/stats", headers=r)).json()
    assert after == {"helpful_votes_received": 3, "accepted_answers": 0}


async def test_rate_limits(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    _, _, a, r, post = await _setup(client, db_session)
    monkeypatch.setattr(settings, "COMMUNITY_REACTION_LIMIT", 2)
    monkeypatch.setattr(settings, "COMMUNITY_VIEW_LIMIT", 1)
    url = f"{POSTS}/{post['id']}/reactions/helpful"
    assert (await client.put(url, headers=r)).status_code == 200
    assert (await client.delete(url, headers=r)).status_code == 200
    assert (await client.put(url, headers=r)).status_code == 429
    assert (await client.post(f"{POSTS}/{post['id']}/views", headers=r)).status_code == 204
    assert (await client.post(f"{POSTS}/{post['id']}/views", headers=r)).status_code == 429


@on_pg
async def test_concurrent_reactions_and_views(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, _, a, r, post = await _setup(client, db_session)
    url = f"{POSTS}/{post['id']}/reactions/helpful"
    # One member hammering: counted once.
    results = await asyncio.gather(*(client.put(url, headers=r) for _ in range(10)))
    assert all(x.status_code == 200 for x in results)
    assert await _count(db_session, CommunityPost, post["id"], "helpful_votes") == 1
    # Many members at once: counted exactly.
    people = [await member(db_session, client, f"p{i}@example.com") for i in range(8)]
    await asyncio.gather(*(client.put(url, headers=h) for _, h in people))
    assert await _count(db_session, CommunityPost, post["id"], "helpful_votes") == 9
    rows = await db_session.scalar(
        select(func.count()).where(CommunityReaction.post_id == uuid.UUID(post["id"]))
    )
    assert rows == 9
    # Concurrent un-votes never go below the real number.
    await asyncio.gather(*(client.delete(url, headers=r) for _ in range(6)))
    assert await _count(db_session, CommunityPost, post["id"], "helpful_votes") == 8

    comment = await make_comment(client, r, post["id"])
    curl = f"{COMMENTS}/{comment['id']}/reactions/helpful"
    await asyncio.gather(*(client.put(curl, headers=h) for _, h in people))
    assert await _count(db_session, CommunityComment, comment["id"], "helpful_votes") == 8

    views = f"{POSTS}/{post['id']}/views"
    await asyncio.gather(*(client.post(views, headers=r) for _ in range(10)))
    assert await _count(db_session, CommunityPost, post["id"], "view_count") == 1
