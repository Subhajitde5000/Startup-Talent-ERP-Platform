"""Step 10e: feed tabs, by space, by tag, trending tags, cursors.

Covers: tab semantics (for-you, following, unanswered, top with the
documented score), lounge scoping (IDOR), hidden/removed/deleted rows
left out, exact keyset pagination (no duplicate, no skip), the pinned
array in single-space view, the case-insensitive tag filter, trending
tag counts and scoping, bad input 422s, 401s — and the 100k-post
performance check at the bottom.
"""

import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityPost
from app.models.user import UserRole
from app.tests.community_helpers import COMMUNITY, make_comment, make_post, make_space
from app.tests.community_helpers import add_member as join_space
from app.tests.verification_helpers import make_user, user_headers

pytestmark = pytest.mark.asyncio

FEED = f"{COMMUNITY}/feed"
TRENDING = f"{COMMUNITY}/tags/trending"


async def _titles(client: AsyncClient, headers: dict[str, str], url: str) -> list[str]:
    resp = await client.get(url, headers=headers)
    assert resp.status_code == 200, resp.text
    return [p["title"] for p in resp.json()["items"]]


# ------------------------------------------------------------------ tabs


async def test_for_you_scopes_to_visible_spaces(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    open_space = await make_space(db_session, "open-space")
    my_lounge = await make_space(db_session, "founders-lounge", allowed_roles=(UserRole.startup,))
    other_lounge = await make_space(db_session, "talent-lounge", allowed_roles=(UserRole.jobseeker,))
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_post(db_session, open_space, founder, title="Open post")
    await make_post(db_session, my_lounge, founder, title="My lounge post")
    await make_post(db_session, other_lounge, founder, title="Foreign lounge post")
    await make_post(db_session, open_space, founder, title="Hidden one", status="hidden")
    await make_post(db_session, open_space, founder, title="Removed one", status="removed")
    await make_post(db_session, open_space, founder, title="Deleted one", deleted=True)
    flagged = await make_post(db_session, open_space, founder, title="Flagged stays", status="flagged")
    assert flagged is not None

    headers = await user_headers(client, "founder@test.in")
    titles = await _titles(client, headers, FEED)
    assert "Open post" in titles
    assert "My lounge post" in titles
    assert "Flagged stays" in titles  # flagged stays visible pending review
    assert "Foreign lounge post" not in titles  # IDOR: wrong-role lounge
    assert "Hidden one" not in titles
    assert "Removed one" not in titles
    assert "Deleted one" not in titles


async def test_following_tab_only_joined_spaces(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    joined = await make_space(db_session, "joined-space")
    not_joined = await make_space(db_session, "other-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.mentor,))
    reader = await make_user(db_session, "reader@test.in", roles=(UserRole.jobseeker,))
    await join_space(db_session, joined, reader)
    await make_post(db_session, joined, author, title="In my space", author_role=UserRole.mentor)
    await make_post(db_session, not_joined, author, title="Elsewhere", author_role=UserRole.mentor)

    headers = await user_headers(client, "reader@test.in")
    titles = await _titles(client, headers, f"{FEED}?tab=following")
    assert titles == ["In my space"]


async def test_unanswered_tab(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "ask-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    await make_post(db_session, space, author, title="Unanswered question")
    answered = await make_post(db_session, space, author, title="Answered question")
    answered.comment_count = 2
    await make_post(db_session, space, author, title="A discussion", post_type="discussion")
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    titles = await _titles(client, headers, f"{FEED}?tab=unanswered")
    assert titles == ["Unanswered question"]


async def test_top_tab_score_and_window(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "top-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))

    low = await make_post(db_session, space, author, title="Low score")
    low.helpful_votes = 1  # score 3
    mid = await make_post(db_session, space, author, title="Mid score")
    mid.comment_count = 5  # score 10
    high = await make_post(db_session, space, author, title="High score")
    high.helpful_votes = 10
    high.comment_count = 3  # score 36
    old = await make_post(db_session, space, author, title="Old hit")
    old.helpful_votes = 100
    old.created_at = datetime.now(UTC) - timedelta(days=9)  # outside the window
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    titles = await _titles(client, headers, f"{FEED}?tab=top")
    assert titles == ["High score", "Mid score", "Low score"]


# ---------------------------------------------------------------- cursors


async def test_keyset_pagination_no_dup_no_skip(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "page-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    base = datetime.now(UTC) - timedelta(hours=1)
    for i in range(7):
        post = await make_post(db_session, space, author, title=f"Post {i:02d}")
        post.created_at = base + timedelta(minutes=i)
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    seen: list[str] = []
    cursor = None
    pages = 0
    while True:
        url = f"{FEED}?limit=3" + (f"&cursor={cursor}" if cursor else "")
        resp = await client.get(url, headers=headers)
        assert resp.status_code == 200
        page = resp.json()
        seen.extend(p["title"] for p in page["items"])
        pages += 1
        if not page["has_more"]:
            break
        cursor = page["next_cursor"]
    assert pages == 3
    assert seen == [f"Post {i:02d}" for i in range(6, -1, -1)]
    assert len(set(seen)) == 7  # no duplicates across pages


async def test_top_tab_pagination(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "top-pages")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    for i in range(5):
        post = await make_post(db_session, space, author, title=f"Scored {i}")
        post.helpful_votes = i
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    resp = await client.get(f"{FEED}?tab=top&limit=2", headers=headers)
    page1 = resp.json()
    assert [p["title"] for p in page1["items"]] == ["Scored 4", "Scored 3"]
    resp = await client.get(f"{FEED}?tab=top&limit=2&cursor={page1['next_cursor']}", headers=headers)
    page2 = resp.json()
    assert [p["title"] for p in page2["items"]] == ["Scored 2", "Scored 1"]


async def test_bad_inputs(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_user(db_session, "reader@test.in")
    headers = await user_headers(client, "reader@test.in")
    resp = await client.get(f"{FEED}?tab=reported", headers=headers)
    assert resp.status_code == 422  # the reported view belongs to 10h moderation
    resp = await client.get(f"{FEED}?cursor=not-a-cursor", headers=headers)
    assert resp.status_code == 422
    resp = await client.get(f"{FEED}?limit=500", headers=headers)
    assert resp.status_code == 422


async def test_feed_requires_auth(client: AsyncClient) -> None:
    assert (await client.get(FEED)).status_code == 401
    assert (await client.get(TRENDING)).status_code == 401


# ------------------------------------------------------- space, tag, pinned


async def test_space_filter_with_pinned_array(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "one-space")
    other = await make_space(db_session, "two-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    await make_post(db_session, space, author, title="Normal post")
    pinned = await make_post(db_session, space, author, title="Pinned post")
    pinned.pinned_at = datetime.now(UTC)
    await make_post(db_session, other, author, title="Other space post")
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    resp = await client.get(f"{FEED}?space=one-space", headers=headers)
    page = resp.json()
    assert [p["title"] for p in page["pinned"]] == ["Pinned post"]
    # Pinned stays out of the stream; the other space's post never shows.
    assert [p["title"] for p in page["items"]] == ["Normal post"]

    # A lounge the caller may not see is a 404, not an empty list.
    lounge = await make_space(db_session, "secret-lounge", allowed_roles=(UserRole.investor,))
    assert lounge is not None
    resp = await client.get(f"{FEED}?space=secret-lounge", headers=headers)
    assert resp.status_code == 404


async def test_tag_filter_case_insensitive(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "tag-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    tagged = await make_post(db_session, space, author, title="GST thread")
    tagged.tags = ["GST", "SaaS"]
    await make_post(db_session, space, author, title="Untagged thread")
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    for needle in ("GST", "gst", "Gst"):
        titles = await _titles(client, headers, f"{FEED}?tag={needle}")
        assert titles == ["GST thread"], needle


# ---------------------------------------------------------------- trending


async def test_trending_tags_counts_and_scope(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "tag-space")
    lounge = await make_space(db_session, "investors-forum", allowed_roles=(UserRole.investor,))
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    investor = await make_user(db_session, "vc@test.in", roles=(UserRole.investor,))

    for i in range(3):
        post = await make_post(db_session, space, author, title=f"GST post {i}")
        post.tags = ["GST"] if i < 2 else ["gst", "Hiring"]
    old = await make_post(db_session, space, author, title="Old tagged")
    old.tags = ["Stale"]
    old.created_at = datetime.now(UTC) - timedelta(days=10)
    lounge_post = await make_post(
        db_session, lounge, investor, title="Lounge only", author_role=UserRole.investor
    )
    lounge_post.tags = ["Secret"]
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    resp = await client.get(TRENDING, headers=headers)
    assert resp.status_code == 200
    out = resp.json()
    counts = {t["tag"].casefold(): t["count"] for t in out["items"]}
    assert counts["gst"] == 3  # case-folded across posts
    assert counts["hiring"] == 1
    assert "stale" not in counts  # outside the window
    assert "secret" not in counts  # lounge the caller may not see
    assert out["window_days"] == 7


# --------------------------------------------------------------- my stats


async def test_my_stats_counts_visible_contributions_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "stats-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    other = await make_user(db_session, "other@test.in", roles=(UserRole.mentor,))

    post = await make_post(db_session, space, author, title="Counted post")
    post.helpful_votes = 4
    hidden = await make_post(db_session, space, author, title="Hidden post", status="hidden")
    hidden.helpful_votes = 50
    accepted = await make_comment(db_session, post, author, body="Accepted answer here.")
    accepted.is_accepted = True
    accepted.helpful_votes = 3
    removed = await make_comment(db_session, hidden, author, body="Removed answer.")
    removed.is_accepted = True
    removed.status = "removed"
    # Another member's contributions never leak into the caller's stats.
    other_post = await make_post(db_session, space, other, title="Other post")
    other_post.helpful_votes = 9
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")
    resp = await client.get(f"{COMMUNITY}/me/stats", headers=headers)
    assert resp.status_code == 200, resp.text
    out = resp.json()
    assert out["helpful_votes_received"] == 7  # 4 on the post + 3 on the comment
    assert out["accepted_answers"] == 1

    fresh = await make_user(db_session, "fresh@test.in", roles=(UserRole.jobseeker,))
    assert fresh is not None
    fresh_headers = await user_headers(client, "fresh@test.in")
    resp = await client.get(f"{COMMUNITY}/me/stats", headers=fresh_headers)
    assert resp.status_code == 200
    assert resp.json() == {"helpful_votes_received": 0, "accepted_answers": 0}


async def test_my_stats_requires_auth(client: AsyncClient) -> None:
    resp = await client.get(f"{COMMUNITY}/me/stats")
    assert resp.status_code == 401


# ------------------------------------------------------------- performance


async def test_feed_with_100k_posts_stays_fast(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """BUILD_PLAN 10e: cursor feed against 100,000 seeded posts. Bulk
    inserts via SQLAlchemy core; the assertion is a generous wall-clock
    bound plus exact keyset behavior on a later page."""
    space = await make_space(db_session, "big-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))

    base = datetime.now(UTC) - timedelta(days=6)
    total = 100_000
    chunk = 5_000
    rows = []
    for i in range(total):
        rows.append(
            {
                "id": uuid.uuid4(),
                "space_id": space.id,
                "author_id": author.id,
                "author_role": "startup",
                "is_anonymous": False,
                "post_type": "question" if i % 3 == 0 else "discussion",
                "title": f"Load test post {i:06d}",
                "content": "body",
                "tags": [],
                "status": "published",
                "helpful_votes": i % 50,
                "comment_count": i % 7,
                "created_at": base + timedelta(seconds=i * 5),
                "updated_at": base + timedelta(seconds=i * 5),
            }
        )
        if len(rows) == chunk:
            await db_session.execute(insert(CommunityPost), rows)
            rows = []
    if rows:
        await db_session.execute(insert(CommunityPost), rows)
    await db_session.commit()

    headers = await user_headers(client, "author@test.in")

    started = time.monotonic()
    resp = await client.get(f"{FEED}?limit=20", headers=headers)
    first_page = time.monotonic() - started
    assert resp.status_code == 200
    page = resp.json()
    assert len(page["items"]) == 20
    assert page["has_more"] is True
    assert page["items"][0]["title"] == "Load test post 099999"

    started = time.monotonic()
    resp = await client.get(f"{FEED}?limit=20&cursor={page['next_cursor']}", headers=headers)
    second_page = time.monotonic() - started
    assert resp.status_code == 200
    assert resp.json()["items"][0]["title"] == "Load test post 099979"

    started = time.monotonic()
    resp = await client.get(f"{FEED}?tab=top&limit=20", headers=headers)
    top_page = time.monotonic() - started
    assert resp.status_code == 200
    assert len(resp.json()["items"]) == 20

    # Generous bounds — the point is "keyset, not table scan per request".
    assert first_page < 3.0, f"first page took {first_page:.2f}s"
    assert second_page < 3.0, f"second page took {second_page:.2f}s"
    assert top_page < 3.0, f"top page took {top_page:.2f}s"
