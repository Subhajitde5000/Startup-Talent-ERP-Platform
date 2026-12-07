"""Step 10e: feed performance on 100k posts (PostgreSQL only).

Inserts 100,000 posts over ~35 days in the default spaces, runs ANALYZE,
then calls every feed shape through the API. For each it prints the time
and checks the query plan of the SQL the API really ran (captured from the
engine and re-run with ``EXPLAIN``): no sequential scan of
``community_posts`` and the expected index in use. Each request is repeated
so asyncpg's reused prepared statements (generic plans) are covered too.

Run: FORMA_TEST_DATABASE_URL=postgresql+asyncpg://... pytest -s
app/tests/test_community_feed_perf.py
"""

import json
import time
from collections.abc import Iterator
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import UserRole
from app.tests.admin_helpers import clock  # noqa: F401  (autouse fixture)
from app.tests.community_helpers import POSTS, C, member, spaces
from app.tests.conftest import TEST_DATABASE_URL, test_engine

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="PostgreSQL performance test"
)

N_POSTS = 100_000
REPEAT = 7  # > 5: PostgreSQL may switch a prepared statement to a generic plan
MAX_MS = 1500  # generous ceiling per request; the printed numbers are the result


def _walk(plan: dict[str, Any]) -> Iterator[dict[str, Any]]:
    yield plan
    for child in plan.get("Plans", []):
        yield from _walk(child)


class Capture:
    def __init__(self) -> None:
        self.statements: list[tuple[str, Any]] = []
        self.on = False

    def __call__(self, conn, cursor, statement, parameters, context, executemany) -> None:  # noqa: ANN001
        if (
            self.on
            and "FROM community_posts" in statement
            and statement.lstrip().startswith("SELECT")
        ):
            self.statements.append((statement, parameters))


async def _plans(statements: list[tuple[str, Any]]) -> list[dict[str, Any]]:
    out = []
    async with test_engine.connect() as conn:
        for sql, params in statements:
            raw = await conn.exec_driver_sql(f"EXPLAIN (FORMAT JSON) {sql}", params)
            plan = raw.scalar_one()
            out.append((json.loads(plan) if isinstance(plan, str) else plan)[0]["Plan"])
    return out


async def _seed(db: AsyncSession, author_id, space_ids: list, small_id) -> None:
    """``small_id`` gets only every 1000th post (a quiet space)."""
    await db.execute(
        text(
            """
            INSERT INTO community_posts (
                id, space_id, author_id, author_role, is_anonymous, post_type, title, content,
                tags, status, helpful_votes, comment_count, view_count, created_at, updated_at,
                deleted_at
            )
            SELECT
                gen_random_uuid(),
                CASE WHEN i % 1000 = 1 THEN CAST(:small AS uuid)
                     ELSE (CAST(:spaces AS uuid[]))[1 + (i % cardinality(CAST(:spaces AS uuid[])))]
                END,
                CAST(:author AS uuid),
                'startup',
                false,
                CASE WHEN i % 4 = 0 THEN 'question' ELSE 'discussion' END,
                'Perf post ' || i,
                'Body of post ' || i,
                jsonb_build_array('tag' || (i % 200), 'topic' || (i % 7)),
                CASE WHEN i % 50 = 0 THEN 'hidden' WHEN i % 97 = 0 THEN 'flagged'
                     ELSE 'published' END,
                i % 53,
                i % 7,
                0,
                now() - i * interval '30 seconds',
                now() - i * interval '30 seconds',
                CASE WHEN i % 211 = 0 THEN now() ELSE NULL END
            FROM generate_series(1, :n) AS i
            """
        ),
        {
            "spaces": [str(s) for s in space_ids],
            "small": str(small_id),
            "author": str(author_id),
            "n": N_POSTS,
        },
    )
    await db.commit()
    async with test_engine.connect() as conn:
        await conn.execute(text("ANALYZE community_posts"))
        await conn.commit()


async def test_feed_on_100k_posts(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    open_ids = [s.id for s in sp.values() if not s.allowed_roles]
    author, headers = await member(db_session, client, "asha@example.com")
    _, seeker = await member(db_session, client, "ravi@example.com", roles=(UserRole.jobseeker,))
    small = sp["wins-milestones"]
    await _seed(db_session, author.id, [s.id for s in sp.values() if s.id != small.id], small.id)
    assert len(open_ids) >= 2
    for slug in ("ask-community", "product-tech"):
        assert (
            await client.put(f"{C}/spaces/{slug}/membership", headers=seeker)
        ).status_code == 200

    first = (await client.get(POSTS, params={"space": "ask-community"}, headers=seeker)).json()
    page2_cursor = first["next_cursor"]
    quiet: dict[str, Any] = {"space": "wins-milestones", "limit": 5}
    quiet_cursor = (await client.get(POSTS, params=quiet, headers=seeker)).json()["next_cursor"]
    top_cursor = (await client.get(POSTS, params={"tab": "top"}, headers=seeker)).json()[
        "next_cursor"
    ]

    feed_idx, recent_idx = "community_posts_feed_idx", "community_posts_recent_idx"
    cases: list[tuple[str, str, dict[str, Any], set[str]]] = [
        ("for_you (all spaces)", POSTS, {}, {recent_idx, feed_idx}),
        # A busy space (1/11 of all posts): either index is a good plan.
        ("for_you, busy space", POSTS, {"space": "ask-community"}, {feed_idx, recent_idx}),
        (
            "for_you, busy space, page 2",
            POSTS,
            {"space": "ask-community", "cursor": page2_cursor},
            {feed_idx, recent_idx},
        ),
        # A quiet space (100 posts): only the per-space index is acceptable.
        ("for_you, quiet space", POSTS, quiet, {feed_idx}),
        ("for_you, quiet space, p2", POSTS, {**quiet, "cursor": quiet_cursor}, {feed_idx}),
        ("following (2 spaces)", POSTS, {"tab": "following"}, {feed_idx, recent_idx}),
        ("unanswered", POSTS, {"tab": "unanswered"}, {"community_posts_unanswered_idx"}),
        (
            "unanswered, rail (3)",
            POSTS,
            {"tab": "unanswered", "limit": 3},
            {"community_posts_unanswered_idx"},
        ),
        ("top (7 days)", POSTS, {"tab": "top"}, {recent_idx, feed_idx}),
        ("top, page 2", POSTS, {"tab": "top", "cursor": top_cursor}, {recent_idx, feed_idx}),
        ("tag filter", POSTS, {"tag": "tag42"}, {"community_posts_tags_idx", recent_idx, feed_idx}),
        ("type filter", POSTS, {"post_type": "question"}, {recent_idx, feed_idx}),
        ("trending tags", f"{C}/tags/trending", {}, {recent_idx, feed_idx}),
    ]

    capture = Capture()
    event.listen(test_engine.sync_engine, "before_cursor_execute", capture)
    report: list[str] = []
    try:
        for name, url, params, expected in cases:
            timings = []
            for i in range(REPEAT):
                capture.statements.clear()
                capture.on = True
                start = time.perf_counter()
                resp = await client.get(url, params=params, headers=seeker)
                timings.append((time.perf_counter() - start) * 1000)
                capture.on = False
                assert resp.status_code == 200, (name, resp.text)
                if i == 0:
                    assert resp.json()["items"], name
            plans = await _plans(capture.statements)
            assert plans, name
            used: set[str] = set()
            for plan in plans:
                for node in _walk(plan):
                    rel = node.get("Relation Name")
                    assert not (node["Node Type"] == "Seq Scan" and rel == "community_posts"), (
                        f"{name}: sequential scan of community_posts\n{json.dumps(plan, indent=1)}"
                    )
                    if node.get("Index Name"):
                        used.add(node["Index Name"])
            assert used & expected, (
                f"{name}: used {used}, expected one of {expected}\n"
                + "\n".join(s for s, _ in capture.statements)
                + json.dumps(plans, indent=1)
            )
            best, median = min(timings), sorted(timings)[len(timings) // 2]
            report.append(
                f"{name:<28} first {timings[0]:7.1f} ms  median {median:7.1f} ms  "
                f"best {best:7.1f} ms  indexes: {', '.join(sorted(used))}"
            )
            assert median < MAX_MS, f"{name}: median {median:.0f} ms"
    finally:
        event.remove(test_engine.sync_engine, "before_cursor_execute", capture)
    print(f"\nCommunity feed on {N_POSTS:,} posts (PostgreSQL, through the API):")
    print("\n".join(report))
