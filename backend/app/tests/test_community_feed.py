"""Step 10e: feed tabs, space feeds with pinned posts, filters, trending tags.

Covers: 401, For You across enterable spaces (lounges hidden, named lounge
404), keyset paging without gaps or repeats (and tampered or cross-tab
cursors 422), Following (joined spaces only), Unanswered (questions with no
reply and no accepted answer, not your own), Top this week (score order,
7-day window, scored cursor), tag (case-insensitive, written by the API,
backfilled keys kept in sync on edit) and type filters, a space's pinned
posts (first page only, not repeated in items), which statuses show
(published and flagged; never hidden, removed or deleted), archived spaces
(left out unless named), trending tags (window, spelling, lounges, limit,
space), query validation, and on PostgreSQL a 100k-post load test that
EXPLAINs every tab (no sequential scan of community_posts) and times
first and deep pages.
"""

import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import event, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityPost, CommunitySpace, PostStatus
from app.models.user import User, UserRole
from app.tests.community_helpers import (
    POSTS,
    SPACES,
    C,
    make_comment,
    make_post,
    make_staff,
    member,
    spaces,
)
from app.tests.conftest import TEST_DATABASE_URL, test_engine

FEED = f"{C}/feed"
TRENDING = f"{C}/tags/trending"

on_pg = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="needs PostgreSQL (plans, volume)"
)


async def put(
    db: AsyncSession,
    space: CommunitySpace,
    author: User,
    *,
    minutes_ago: float = 0,
    post_type: str = "question",
    tags: list[str] | None = None,
    status: str = PostStatus.published,
    title: str | None = None,
    **values: Any,
) -> CommunityPost:
    """Insert a post directly (controlled time, counters and status)."""
    stamp = datetime.now(UTC) - timedelta(minutes=minutes_ago)
    tags = tags or []
    post = CommunityPost(
        id=uuid.uuid4(),
        space_id=space.id,
        author_id=author.id,
        author_role=UserRole.startup,
        is_anonymous=False,
        post_type=post_type,
        title=title or f"Post {uuid.uuid4().hex[:8]}",
        content="Body text.",
        tags=tags,
        tag_keys=[t.lower() for t in tags],
        status=status,
        created_at=stamp,
        updated_at=stamp,
        **values,
    )
    db.add(post)
    await db.commit()
    return post


def ids(page: dict[str, Any]) -> list[str]:
    return [p["id"] for p in page["items"]]


async def get(client: AsyncClient, headers: dict[str, str], **params: Any) -> dict[str, Any]:
    resp = await client.get(FEED, params=params, headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def walk(client: AsyncClient, headers: dict[str, str], **params: Any) -> list[str]:
    """Every id of a tab, page by page."""
    out: list[str] = []
    cursor = None
    for _ in range(100):
        page = await get(client, headers, **params, **({"cursor": cursor} if cursor else {}))
        out += ids(page)
        cursor = page["next_cursor"]
        if cursor is None:
            return out
    raise AssertionError("cursor never ended")


async def test_requires_auth(client: AsyncClient) -> None:
    assert (await client.get(FEED)).status_code == 401
    assert (await client.get(TRENDING)).status_code == 401


async def test_for_you_lounges_and_paging(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    _, seeker = await member(db_session, client, "seeker@example.com", roles=(UserRole.jobseeker,))
    open_posts = [
        await put(db_session, sp["ask-community"], founder, minutes_ago=m) for m in (5, 4, 3, 2, 1)
    ]
    lounge = await put(db_session, sp["founders-lounge"], founder, minutes_ago=0.5)

    # Same timestamp on two posts: the id breaks the tie, nothing is lost.
    tie = open_posts[0].created_at
    twin = await put(db_session, sp["product-tech"], founder)
    await db_session.execute(
        update(CommunityPost).where(CommunityPost.id == twin.id).values(created_at=tie)
    )
    await db_session.commit()

    everything = await walk(client, seeker, limit=2)
    expected = {str(p.id) for p in open_posts} | {str(twin.id)}
    assert set(everything) == expected and len(everything) == len(expected)
    assert everything[0] == str(open_posts[-1].id)  # newest first
    assert str(lounge.id) not in everything

    mine = await walk(client, f, limit=50)
    assert mine[0] == str(lounge.id)

    hidden = await client.get(FEED, params={"space": "founders-lounge"}, headers=seeker)
    assert hidden.status_code == 404 and hidden.json()["error"]["code"] == "SPACE_NOT_FOUND"
    assert (await client.get(FEED, params={"space": "nope"}, headers=seeker)).status_code == 404
    inside = await get(client, f, space="founders-lounge")
    assert ids(inside) == [str(lounge.id)]

    page = await get(client, seeker, limit=1)
    assert page["items"][0]["space"]["slug"] in {"ask-community", "product-tech"}
    assert page["items"][0]["is_mine"] is False and page["pinned"] == []


async def test_cursor_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    for m in (3, 2, 1):
        await put(db_session, sp["ask-community"], founder, minutes_ago=m)
    plain = (await get(client, f, limit=1))["next_cursor"]
    scored = (await get(client, f, tab="top_week", limit=1))["next_cursor"]
    assert plain and scored and plain != scored
    for params in (
        {"cursor": "not-a-cursor"},
        {"cursor": scored},
        {"tab": "top_week", "cursor": plain},
        {"tab": "following", "cursor": scored},  # checked even when the scope is empty
        {"cursor": "x" * 201},
    ):
        resp = await client.get(FEED, params=params, headers=f)
        assert resp.status_code == 422, params
    for params in (
        {"tab": "latest"},
        {"limit": 0},
        {"limit": 51},
        {"post_type": "milestone"},
        {"tag": "bad tag"},
        {"tag": "x" * 32},
        {"space": ""},
    ):
        resp = await client.get(FEED, params=params, headers=f)
        assert resp.status_code == 422, params
    loc = (await client.get(FEED, params={"tag": "!!"}, headers=f)).json()["error"]["details"]
    assert loc[0]["loc"] == ["query", "tag"]


async def test_following(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    _, reader = await member(db_session, client, "reader@example.com")
    a = await put(db_session, sp["ask-community"], founder, minutes_ago=2)
    b = await put(db_session, sp["product-tech"], founder, minutes_ago=1)

    assert (await get(client, reader, tab="following"))["items"] == []
    resp = await client.put(f"{SPACES}/product-tech/membership", headers=reader)
    assert resp.status_code == 200
    assert ids(await get(client, reader, tab="following")) == [str(b.id)]
    # A named space you have not joined is empty on this tab.
    assert ids(await get(client, reader, tab="following", space="ask-community")) == []
    assert ids(await get(client, reader, tab="for_you")) == [str(b.id), str(a.id)]


async def test_unanswered(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    other, o = await member(db_session, client, "other@example.com")
    space = sp["ask-community"]
    open_q = await put(db_session, space, founder, minutes_ago=5)
    await put(db_session, space, founder, minutes_ago=4, post_type="discussion")
    replied = await make_post(client, f, space)
    await make_comment(client, o, replied["id"])
    own = await put(db_session, space, other, minutes_ago=3)

    seen = ids(await get(client, o, tab="unanswered"))
    assert seen == [str(open_q.id)]  # not the discussion, the replied one, or my own
    founder_view = ids(await get(client, f, tab="unanswered"))
    assert founder_view == [str(own.id)]
    assert (await get(client, o, tab="unanswered", post_type="discussion"))["items"] == []


async def test_top_week(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    space = sp["ask-community"]
    low = await put(db_session, space, founder, minutes_ago=1, helpful_votes=1)
    high = await put(db_session, space, founder, minutes_ago=60, helpful_votes=3, comment_count=1)
    mid_old = await put(db_session, space, founder, minutes_ago=50, comment_count=4)
    mid_new = await put(db_session, space, founder, minutes_ago=40, helpful_votes=2)
    await put(db_session, space, founder, minutes_ago=8 * 24 * 60, helpful_votes=50)

    expected = [high, mid_new, mid_old, low]  # 7, 4 (newer), 4, 2
    order = await walk(client, f, tab="top_week", limit=1)
    assert order == [str(p.id) for p in expected]


async def test_tags_and_types(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, f = await member(db_session, client, "founder@example.com")
    space = sp["ask-community"]
    gst = await make_post(client, f, space, tags=["GST", "Exports"])
    other = await make_post(client, f, space, tags=["hiring"], post_type="discussion")

    for tag in ("gst", "GST", "#Gst"):
        assert ids(await get(client, f, tag=tag)) == [gst["id"]]
    assert ids(await get(client, f, post_type="discussion")) == [other["id"]]
    assert (await get(client, f, tag="gst", post_type="discussion"))["items"] == []

    # Editing tags keeps the filter in step.
    resp = await client.patch(f"{POSTS}/{gst['id']}", json={"tags": ["Payroll"]}, headers=f)
    assert resp.status_code == 200
    assert (await get(client, f, tag="gst"))["items"] == []
    assert ids(await get(client, f, tag="PAYROLL")) == [gst["id"]]

    # tag_keys is server-owned.
    resp = await client.post(
        POSTS, json={"space_id": str(space.id), "title": "Hello there", "content": "x",
                     "tag_keys": ["gst"]}, headers=f,
    )  # fmt: skip
    assert resp.status_code == 422


async def test_space_pins(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    mod, m = await member(db_session, client, "mod@example.com")
    space = sp["ask-community"]
    await make_staff(db_session, space, mod)
    posts = [await put(db_session, space, mod, minutes_ago=10 - i) for i in range(5)]
    for p in posts[:2]:
        assert (await client.put(f"{POSTS}/{p.id}/pin", headers=m)).status_code == 200

    first = await get(client, m, space="ask-community", limit=2)
    assert {p["id"] for p in first["pinned"]} == {str(p.id) for p in posts[:2]}
    rest = await walk(client, m, space="ask-community", limit=2)
    assert rest == [str(p.id) for p in reversed(posts[2:])]
    second = await get(client, m, space="ask-community", limit=2, cursor=first["next_cursor"])
    assert second["pinned"] == []
    # Other tabs, and the cross-space feed, list pinned posts as normal items.
    everywhere = await walk(client, m, limit=50)
    assert len(everywhere) == 5
    top = await get(client, m, space="ask-community", tab="top_week", limit=50)
    assert top["pinned"] == [] and len(top["items"]) == 5
    # Filters apply to pinned posts too.
    assert (await get(client, m, space="ask-community", post_type="poll"))["pinned"] == []


async def test_statuses_and_archived(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    space = sp["ask-community"]
    flagged = await put(db_session, space, founder, status=PostStatus.flagged, minutes_ago=4)
    published = await put(db_session, space, founder, minutes_ago=3)
    await put(db_session, space, founder, status=PostStatus.hidden, minutes_ago=2)
    await put(db_session, space, founder, status=PostStatus.removed, minutes_ago=1)
    await put(db_session, space, founder, deleted_at=datetime.now(UTC))
    assert ids(await get(client, f)) == [str(published.id), str(flagged.id)]

    old = await put(db_session, sp["tools-stack"], founder, tags=["Notion"])
    await db_session.execute(
        update(CommunitySpace).where(CommunitySpace.id == old.space_id).values(is_archived=True)
    )
    await db_session.commit()
    assert str(old.id) not in ids(await get(client, f))
    assert ids(await get(client, f, space="tools-stack")) == [str(old.id)]
    tags = (await client.get(TRENDING, headers=f)).json()["items"]
    assert "notion" not in {t["key"] for t in tags}


async def test_trending(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    _, seeker = await member(db_session, client, "seeker@example.com", roles=(UserRole.jobseeker,))
    ask, tech = sp["ask-community"], sp["product-tech"]
    for tags in (["GST", "SaaS"], ["gst"], ["GST", "Hiring"], ["saas"]):
        await put(db_session, ask, founder, tags=tags)
    await put(db_session, tech, founder, tags=["Rust"])
    await put(db_session, ask, founder, tags=["hidden"], status=PostStatus.hidden)
    await put(db_session, ask, founder, tags=["Old"], minutes_ago=8 * 24 * 60)
    for _ in range(5):
        await put(db_session, sp["founders-lounge"], founder, tags=["ESOP"])

    resp = await client.get(TRENDING, headers=seeker)
    assert resp.status_code == 200 and resp.json()["window_days"] == 7
    items = resp.json()["items"]
    assert [(t["tag"], t["post_count"]) for t in items] == [
        ("GST", 3),
        ("SaaS", 2),
        ("Hiring", 1),
        ("Rust", 1),
    ]
    assert items[0]["key"] == "gst"
    founder_view = (await client.get(TRENDING, headers=f)).json()["items"]
    assert founder_view[0] == {"tag": "ESOP", "key": "esop", "post_count": 5}
    one = (await client.get(TRENDING, params={"space": "product-tech"}, headers=seeker)).json()
    assert [t["tag"] for t in one["items"]] == ["Rust"]
    two = (await client.get(TRENDING, params={"limit": 2}, headers=seeker)).json()
    assert len(two["items"]) == 2
    lounge = await client.get(TRENDING, params={"space": "founders-lounge"}, headers=seeker)
    assert lounge.status_code == 404
    assert (await client.get(TRENDING, params={"limit": 21}, headers=seeker)).status_code == 422


# ------------------------------------------------------------------ load (PostgreSQL)

LOAD_POSTS = 100_000


@on_pg
async def test_feed_at_volume(client: AsyncClient, db_session: AsyncSession) -> None:
    """100k posts over a year in four spaces; every tab must use an index
    (no sequential scan of community_posts) and answer quickly, first page
    and deep page alike."""
    sp = await spaces(db_session)
    founder, f = await member(db_session, client, "founder@example.com")
    _, reader = await member(db_session, client, "reader@example.com")
    await client.put(f"{SPACES}/product-tech/membership", headers=reader)
    space_ids = [
        sp[s].id for s in ("ask-community", "product-tech", "hiring-careers", "tools-stack")
    ]
    await db_session.execute(
        text(
            """
            INSERT INTO community_posts (
                id, space_id, author_id, author_role, is_anonymous, post_type, title, content,
                tags, tag_keys, status, helpful_votes, comment_count, view_count,
                created_at, updated_at)
            SELECT gen_random_uuid(),
                   (CAST(:spaces AS uuid[]))[1 + i % 4],
                   CAST(:author AS uuid), 'startup', false,
                   CASE WHEN i % 3 = 0 THEN 'question' ELSE 'discussion' END,
                   'Load post ' || i, 'Body',
                   CASE WHEN i % 50 = 0 THEN '["GST"]'::jsonb ELSE '["misc"]'::jsonb END,
                   CASE WHEN i % 50 = 0 THEN '["gst"]'::jsonb ELSE '["misc"]'::jsonb END,
                   CASE WHEN i % 97 = 0 THEN 'hidden' ELSE 'published' END,
                   i % 7, CASE WHEN i % 5 = 0 THEN 0 ELSE i % 4 END, 0,
                   now() - (i * interval '315 seconds'),
                   now() - (i * interval '315 seconds')
            FROM generate_series(1, :n) AS i
            """
        ),
        {"spaces": space_ids, "author": founder.id, "n": LOAD_POSTS},
    )
    await db_session.commit()
    async with test_engine.connect() as conn:
        await conn.execute(text("ANALYZE community_posts"))
        await conn.commit()

    captured: list[tuple[str, Any]] = []

    def capture(conn, cursor, statement, parameters, context, executemany) -> None:  # noqa: ANN001
        if "FROM community_posts" in statement and "LIMIT" in statement:
            captured.append((statement, parameters))

    cases: list[dict[str, Any]] = [
        {"tab": "for_you"},
        {"tab": "following"},
        {"tab": "unanswered"},
        {"tab": "top_week"},
        {"tab": "for_you", "tag": "gst"},
        {"tab": "for_you", "space": "hiring-careers"},
        {"tab": "for_you", "post_type": "question"},
    ]
    timings: dict[str, tuple[float, float]] = {}
    used: dict[str, str] = {}
    for params in cases:
        label = ",".join(f"{k}={v}" for k, v in params.items())
        started = time.perf_counter()
        page = await get(client, reader, limit=20, **params)
        first = time.perf_counter() - started
        assert len(page["items"]) == 20, label
        cursor = page["next_cursor"]
        for _ in range(9):  # ten pages deep
            page = await get(client, reader, limit=20, cursor=cursor, **params)
            cursor = page["next_cursor"]
        captured.clear()
        event.listen(test_engine.sync_engine, "before_cursor_execute", capture)
        try:
            started = time.perf_counter()
            await get(client, reader, limit=20, cursor=cursor, **params)
            deep = time.perf_counter() - started
        finally:
            event.remove(test_engine.sync_engine, "before_cursor_execute", capture)
        timings[label] = (first, deep)
        assert captured, label
        statement, parameters = captured[0]
        async with test_engine.connect() as conn:
            plan = "\n".join(
                r[0] for r in (await conn.exec_driver_sql("EXPLAIN " + statement, parameters)).all()
            )
        assert "Seq Scan on community_posts" not in plan, f"{label}\n{plan}"
        used[label] = ", ".join(
            sorted({w for w in plan.replace("(", " ").split() if w.startswith("community_posts_")})
        )
        assert first < 2.0 and deep < 2.0, (label, first, deep)

    print("\nfeed timings at 100k posts (first page, page 11), seconds:")
    for label, (first, deep) in timings.items():
        print(f"  {label:<36} {first:.3f}  {deep:.3f}  {used[label]}")
