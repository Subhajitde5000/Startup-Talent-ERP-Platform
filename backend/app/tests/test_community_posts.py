"""Step 10b tests: community posts, tags, the pre-publication scan and feeds.

Covers, per AGENTS.md section 7 and the approved Step 10 plan:

- happy path: create (tags normalised), read, author edit, soft delete;
- post rules: allowed types per space, polls refused (D6), announcements and
  AMAs only for space moderators and admins (D5), anonymity only where the
  space allows it (D7);
- anonymous masking for every viewer and in the feed, author still stored;
- access (D4): lounge posts are 404 to outsiders (read, edit, delete,
  create, feed); writers need a verified email and a live space;
- only the author edits or deletes (403 for others, admins included);
- scan (D8): blocked content is a 422 plus a target-less ``block`` row,
  warnings publish and record a ``flag`` row, clean content records none,
  the dry run stores nothing;
- validation of every field, PATCH nulls, immutable type/anonymity;
- mass assignment: server-owned fields are rejected;
- feeds: every tab, space and tag filters, deleted/hidden/old posts left
  out, keyset pagination without gaps or duplicates (ties included),
  invalid / foreign cursors;
- 401 on every route; rate limits on posts, edits and scans;
- PostgreSQL only: the feed query uses the partial indexes at volume.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunityPostTag,
    ModerationScan,
)
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.test_community_spaces import (
    API,
    LOUNGE,
    SPACE,
    _admin,
    _space,
    _user_row,
)
from app.tests.test_session import _signup

OPEN = {
    **SPACE,
    "allowed_post_types": ["question", "discussion", "poll", "announcement"],
}
ANON = {
    **SPACE,
    "slug": "hiring-careers",
    "name": "Hiring & Culture",
    "allowed_post_types": ["question", "discussion"],
    "anonymous_allowed": True,
    "display_order": 2,
}
POST = {
    "post_type": "question",
    "title": "How do we file e-BRC for Stripe payouts?",
    "content": "We export SaaS to the US and need FIRCs for every payout.",
    "tags": ["#GST", "Exports"],
}


async def _post(client: AsyncClient, who: dict, slug: str = "ask-community", **over) -> dict:
    resp = await client.post(
        f"{API}/spaces/{slug}/posts", json={**POST, **over}, headers=who["headers"]
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _insert(
    db: AsyncSession, space_id: str, author_id: str, n: int, **fields: object
) -> list[CommunityPost]:
    """Direct rows for feed tests (the API's post rate limit is 10/hour)."""
    base = fields.pop("created_at", None)
    rows = []
    for i in range(n):
        row = CommunityPost(
            space_id=uuid.UUID(space_id),
            author_id=uuid.UUID(author_id),
            post_type=fields.get("post_type", "discussion"),
            title=f"Seeded post number {i}",
            content="Body",
            created_at=base if base is not None else datetime.now(UTC) - timedelta(minutes=n - i),
            **{k: v for k, v in fields.items() if k != "post_type"},
        )
        db.add(row)
        rows.append(row)
    await db.commit()
    return rows


async def _scans(db: AsyncSession) -> list[ModerationScan]:
    return list((await db.execute(select(ModerationScan))).scalars())


def _ids(resp: Response) -> list[str]:
    assert resp.status_code == 200, resp.text
    return [p["id"] for p in resp.json()["items"]]


# ------------------------------------------------------------------ happy path


async def test_create_read_edit_delete(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-a@c10b.dev")
    founder = await _signup(client, "founder-a@c10b.dev")
    reader = await _signup(client, "reader-a@c10b.dev", role="jobseeker")
    space = await _space(client, admin, **OPEN)

    created = await _post(client, founder, tags=["#GST", "gst", "Exports", "e-brc_2"])
    assert created["tags"] == ["gst", "exports", "e-brc_2"]
    assert created["space"] == {"id": space["id"], "slug": "ask-community", "name": SPACE["name"]}
    assert created["author"]["id"] == founder["id"]
    assert created["author"]["display_name"] == "Founder-A"
    assert created["author"]["primary_role"] == "startup"
    assert created["author"]["verified"] is False
    assert created["status"] == "published" and created["is_anonymous"] is False
    assert created["helpful_votes"] == 0 and created["comment_count"] == 0
    assert created["has_accepted_answer"] is False and created["edited_at"] is None
    assert created["is_mine"] is True and created["can_edit"] is True
    assert created["moderation_warnings"] == []

    url = f"{API}/posts/{created['id']}"
    other = await client.get(url, headers=reader["headers"])
    assert other.status_code == 200
    assert other.json()["is_mine"] is False and other.json()["can_edit"] is False
    assert other.json()["title"] == POST["title"]

    edited = await client.patch(
        url,
        json={"title": "  Filing   e-BRC for Stripe  ", "tags": ["Stripe"]},
        headers=founder["headers"],
    )
    assert edited.status_code == 200, edited.text
    body = edited.json()
    assert body["title"] == "Filing e-BRC for Stripe" and body["tags"] == ["stripe"]
    assert body["content"] == POST["content"] and body["edited_at"] is not None
    assert body["post_type"] == "question"

    # An empty PATCH changes nothing.
    same = await client.patch(url, json={}, headers=founder["headers"])
    assert same.status_code == 200 and same.json()["edited_at"] == body["edited_at"]

    assert (await client.delete(url, headers=founder["headers"])).status_code == 204
    for who in (founder, reader, admin):
        gone = await client.get(url, headers=who["headers"])
        assert gone.status_code == 404 and gone.json()["error"]["code"] == "POST_NOT_FOUND"
    assert (await client.delete(url, headers=founder["headers"])).status_code == 404
    row = await db_session.get(CommunityPost, uuid.UUID(created["id"]))
    assert row is not None and row.deleted_at is not None  # soft delete
    assert await _scans(db_session) == []  # clean content leaves no scan rows


# ------------------------------------------------------------------ post rules


async def test_post_type_and_anonymity_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-b@c10b.dev")
    founder = await _signup(client, "founder-b@c10b.dev")
    moderator = await _signup(client, "mod-b@c10b.dev")
    space = await _space(client, admin, **OPEN)
    granted = await client.put(
        f"{API}/spaces/{space['id']}/moderators/{moderator['id']}", headers=admin["headers"]
    )
    assert granted.status_code == 200

    url = f"{API}/spaces/ask-community/posts"
    poll = await client.post(url, json={**POST, "post_type": "poll"}, headers=founder["headers"])
    assert poll.status_code == 422
    assert poll.json()["error"]["details"][0]["loc"] == ["body", "post_type"]
    wrong = await client.post(
        url, json={**POST, "post_type": "milestone"}, headers=founder["headers"]
    )
    assert wrong.status_code == 422
    assert wrong.json()["error"]["details"][0]["loc"] == ["body", "post_type"]

    announcement = {**POST, "post_type": "announcement"}
    assert (
        await client.post(url, json=announcement, headers=founder["headers"])
    ).status_code == 403
    for who in (moderator, admin):
        assert (
            await client.post(url, json=announcement, headers=who["headers"])
        ).status_code == 201

    anon = await client.post(url, json={**POST, "is_anonymous": True}, headers=founder["headers"])
    assert anon.status_code == 422
    assert anon.json()["error"]["details"][0]["loc"] == ["body", "is_anonymous"]


async def test_anonymous_posts_are_masked(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-c@c10b.dev")
    seeker = await _signup(client, "seeker-c@c10b.dev", role="jobseeker")
    reader = await _signup(client, "reader-c@c10b.dev")
    await _space(client, admin, **ANON)

    created = await _post(client, seeker, "hiring-careers", is_anonymous=True)
    assert created["is_anonymous"] is True and created["author"] is None
    assert created["is_mine"] is True

    url = f"{API}/posts/{created['id']}"
    for who in (reader, admin):
        read = (await client.get(url, headers=who["headers"])).json()
        assert read["author"] is None and read["is_mine"] is False
        assert seeker["id"] not in str(read)
    feed = await client.get(f"{API}/feed", headers=reader["headers"])
    (item,) = feed.json()["items"]
    assert item["author"] is None and seeker["id"] not in str(item)

    # D7: the author is stored, so edits, moderation and the audited reveal work.
    row = await db_session.get(CommunityPost, uuid.UUID(created["id"]))
    assert row is not None and str(row.author_id) == seeker["id"]
    edit = await client.patch(url, json={"content": "Updated"}, headers=seeker["headers"])
    assert edit.status_code == 200 and edit.json()["author"] is None


# ------------------------------------------------------------------ access


async def test_lounge_posts_hidden_from_outsiders(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-d@c10b.dev")
    founder = await _signup(client, "founder-d@c10b.dev")
    mentor = await _signup(client, "mentor-d@c10b.dev", role="mentor")
    await _space(client, admin, **OPEN)
    await _space(client, admin, **LOUNGE)

    secret = await _post(client, mentor, "mentor-lounge", post_type="discussion")
    url = f"{API}/posts/{secret['id']}"
    for method, kwargs in (
        ("get", {}),
        ("patch", {"json": {"title": "Hijacked title"}}),
        ("delete", {}),
    ):
        resp = await getattr(client, method)(url, headers=founder["headers"], **kwargs)
        assert resp.status_code == 404, (method, resp.text)
        assert resp.json()["error"]["code"] == "POST_NOT_FOUND"
    blocked = await client.post(
        f"{API}/spaces/mentor-lounge/posts",
        json={**POST, "post_type": "discussion"},
        headers=founder["headers"],
    )
    assert blocked.status_code == 404

    assert _ids(await client.get(f"{API}/feed", headers=founder["headers"])) == []
    named = await client.get(f"{API}/feed?space=mentor-lounge", headers=founder["headers"])
    assert named.status_code == 404
    for who in (mentor, admin):
        assert _ids(await client.get(f"{API}/feed", headers=who["headers"])) == [secret["id"]]
        assert (await client.get(url, headers=who["headers"])).status_code == 200


async def test_writers_need_verified_email_and_live_space(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-e@c10b.dev")
    founder = await _signup(client, "founder-e@c10b.dev")
    space = await _space(client, admin, **OPEN)
    created = await _post(client, founder)
    url = f"{API}/posts/{created['id']}"

    archived = await client.patch(
        f"{API}/spaces/{space['id']}", json={"is_archived": True}, headers=admin["headers"]
    )
    assert archived.status_code == 200
    new = await client.post(
        f"{API}/spaces/ask-community/posts", json=POST, headers=founder["headers"]
    )
    assert new.status_code == 409 and new.json()["error"]["code"] == "SPACE_ARCHIVED"
    edit = await client.patch(url, json={"title": "A new title"}, headers=founder["headers"])
    assert edit.status_code == 409
    # History stays readable: by id and in the named-space feed, not in for_you.
    read = await client.get(url, headers=founder["headers"])
    assert read.status_code == 200 and read.json()["can_edit"] is False
    assert _ids(await client.get(f"{API}/feed?space=ask-community", headers=founder["headers"]))
    assert _ids(await client.get(f"{API}/feed", headers=founder["headers"])) == []

    await client.patch(
        f"{API}/spaces/{space['id']}", json={"is_archived": False}, headers=admin["headers"]
    )
    user = await _user_row(db_session, founder)
    user.email_verified_at = None
    await db_session.commit()
    unverified = await client.post(
        f"{API}/spaces/ask-community/posts", json=POST, headers=founder["headers"]
    )
    assert unverified.status_code == 403
    assert (
        await client.patch(url, json={"title": "A new title"}, headers=founder["headers"])
    ).status_code == 403


async def test_only_the_author_edits_or_deletes(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-f@c10b.dev")
    founder = await _signup(client, "founder-f@c10b.dev")
    other = await _signup(client, "other-f@c10b.dev")
    await _space(client, admin, **OPEN)
    created = await _post(client, founder)
    url = f"{API}/posts/{created['id']}"
    for who in (other, admin):  # moderator/admin removal is 10d, not an edit
        patch = await client.patch(url, json={"title": "Not my post"}, headers=who["headers"])
        assert patch.status_code == 403
        assert (await client.delete(url, headers=who["headers"])).status_code == 403
    after = (await client.get(url, headers=founder["headers"])).json()
    assert after["title"] == POST["title"]


# ------------------------------------------------------------------ scan


async def test_scan_blocks_and_flags(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-g@c10b.dev")
    founder = await _signup(client, "founder-g@c10b.dev")
    space = await _space(client, admin, **OPEN)
    url = f"{API}/spaces/ask-community/posts"

    blocked = await client.post(
        url,
        json={**POST, "content": "We are raising 1 Cr, DM for pitch deck."},
        headers=founder["headers"],
    )
    assert blocked.status_code == 422
    error = blocked.json()["error"]
    assert error["code"] == "CONTENT_BLOCKED"
    assert error["details"][0]["type"] == "investment_solicitation"
    assert (
        await db_session.execute(select(func.count()).select_from(CommunityPost))
    ).scalar_one() == 0
    (scan,) = await _scans(db_session)
    assert scan.verdict == "block" and scan.target_id is None and scan.target_type == "post"
    assert str(scan.actor_id) == founder["id"] and str(scan.space_id) == space["id"]
    assert scan.matched_rules == ["investment_solicitation"] and scan.engine == "rules"

    flagged = await _post(client, founder, content="Call me on +91 98765 43210 or 9876543210")
    assert [w["rule"] for w in flagged["moderation_warnings"]] == ["contact_info"]
    assert flagged["status"] == "published"
    scans = {str(s.verdict): s for s in await _scans(db_session)}
    assert str(scans["flag"].target_id) == flagged["id"]
    assert scans["flag"].matched_rules == ["contact_info"]
    # Warnings are returned on writes only, never on plain reads.
    read = await client.get(f"{API}/posts/{flagged['id']}", headers=founder["headers"])
    assert read.json()["moderation_warnings"] == []

    # A blocked edit leaves the post unchanged.
    edit = await client.patch(
        f"{API}/posts/{flagged['id']}",
        json={"title": "Upfront interview fee is 500"},
        headers=founder["headers"],
    )
    assert edit.status_code == 422 and edit.json()["error"]["code"] == "CONTENT_BLOCKED"
    read = await client.get(f"{API}/posts/{flagged['id']}", headers=founder["headers"])
    assert read.json()["title"] == POST["title"]
    assert len(await _scans(db_session)) == 3

    # Dry run: same verdicts, nothing stored.
    for body, verdict in (
        ({"title": "Guaranteed returns!"}, "block"),
        ({"content": "upi: rhea@okicici"}, "flag"),
        ({"title": "Hello", "content": "prepay for jobs"}, "allow"),
    ):
        resp = await client.post(f"{API}/scan", json=body, headers=founder["headers"])
        assert resp.status_code == 200 and resp.json()["verdict"] == verdict, resp.text
    assert len(await _scans(db_session)) == 3


# ------------------------------------------------------------------ validation


async def test_post_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-h@c10b.dev")
    founder = await _signup(client, "founder-h@c10b.dev")
    await _space(client, admin, **OPEN)
    url = f"{API}/spaces/ask-community/posts"
    bad: list[dict[str, object]] = [
        {"title": "ab"},
        {"title": "   a  "},
        {"title": "x" * 301},
        {"content": "   "},
        {"content": "x" * 20001},
        {"tags": ["has space"]},
        {"tags": ["emoji🙂"]},
        {"tags": ["x" * 41]},
        {"tags": ["a", "b", "c", "d", "e", "f"]},
        {"tags": "gst"},
        {"post_type": "showcase"},
        {"is_anonymous": "maybe"},
        {"title": None},
    ]
    for over in bad:
        resp = await client.post(url, json={**POST, **over}, headers=founder["headers"])
        assert resp.status_code == 422, (over, resp.text)
    missing = await client.post(url, json={"title": "Only a title"}, headers=founder["headers"])
    assert missing.status_code == 422
    # Case-insensitive duplicates collapse, so six spellings of five tags pass.
    ok = await _post(client, founder, tags=["a", "b", "c", "d", "e", "E"])
    assert ok["tags"] == ["a", "b", "c", "d", "e"]

    post_url = f"{API}/posts/{ok['id']}"
    for body in (
        {"title": None},
        {"content": None},
        {"tags": None},
        {"post_type": "discussion"},
        {"is_anonymous": True},
        {"space_id": str(uuid.uuid4())},
    ):
        resp = await client.patch(post_url, json=body, headers=founder["headers"])
        assert resp.status_code == 422, (body, resp.text)
    assert (
        await client.get(f"{API}/posts/not-a-uuid", headers=founder["headers"])
    ).status_code == 422
    assert (
        await client.get(f"{API}/posts/{uuid.uuid4()}", headers=founder["headers"])
    ).status_code == 404


async def test_server_owned_post_fields_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-i@c10b.dev")
    founder = await _signup(client, "founder-i@c10b.dev")
    other = await _signup(client, "other-i@c10b.dev")
    space = await _space(client, admin, **OPEN)
    owned: dict[str, object] = {
        "id": str(uuid.uuid4()),
        "author_id": other["id"],
        "space_id": space["id"],
        "status": "hidden",
        "helpful_votes": 999,
        "comment_count": 5,
        "accepted_comment_id": str(uuid.uuid4()),
        "created_at": "2020-01-01T00:00:00Z",
        "edited_at": "2020-01-01T00:00:00Z",
        "deleted_at": None,
        "author": {"id": other["id"]},
    }
    url = f"{API}/spaces/ask-community/posts"
    for field, value in owned.items():
        resp = await client.post(url, json={**POST, field: value}, headers=founder["headers"])
        assert resp.status_code == 422, (field, resp.text)
    created = await _post(client, founder)
    for field, value in owned.items():
        resp = await client.patch(
            f"{API}/posts/{created['id']}", json={field: value}, headers=founder["headers"]
        )
        assert resp.status_code == 422, (field, resp.text)
    row = await db_session.get(CommunityPost, uuid.UUID(created["id"]))
    assert row is not None and str(row.author_id) == founder["id"]
    assert row.helpful_votes == 0 and row.status == "published"


# ------------------------------------------------------------------ feeds


async def test_feed_tabs_and_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-j@c10b.dev")
    founder = await _signup(client, "founder-j@c10b.dev")
    open_space = await _space(client, admin, **OPEN)
    anon_space = await _space(client, admin, **ANON)
    await client.put(f"{API}/spaces/ask-community/membership", headers=founder["headers"])
    now = datetime.now(UTC)
    a, d = open_space["id"], anon_space["id"]

    (question,) = await _insert(
        db_session, a, founder["id"], 1, post_type="question", created_at=now - timedelta(hours=1)
    )
    (answered,) = await _insert(
        db_session,
        a,
        founder["id"],
        1,
        post_type="question",
        created_at=now - timedelta(hours=2),
    )
    # A real accepted answer (the foreign key exists since 10c).
    answer = CommunityComment(post_id=answered.id, author_id=answered.author_id, body="Answer")
    db_session.add(answer)
    await db_session.flush()
    answered.accepted_comment_id = answer.id
    await db_session.commit()
    (hot,) = await _insert(
        db_session, d, founder["id"], 1, helpful_votes=50, created_at=now - timedelta(days=3)
    )
    (older,) = await _insert(
        db_session, a, founder["id"], 1, helpful_votes=90, created_at=now - timedelta(days=10)
    )
    (ancient,) = await _insert(
        db_session, a, founder["id"], 1, helpful_votes=500, created_at=now - timedelta(days=40)
    )
    (deleted,) = await _insert(db_session, a, founder["id"], 1, created_at=now, deleted_at=now)
    (hidden,) = await _insert(db_session, a, founder["id"], 1, created_at=now, status="hidden")
    db_session.add(CommunityPostTag(post_id=hot.id, tag="esop"))
    db_session.add(CommunityPostTag(post_id=question.id, tag="esop"))
    await db_session.commit()

    async def ids(query: str = "") -> list[str]:
        return _ids(await client.get(f"{API}/feed{query}", headers=founder["headers"]))

    s = str
    assert await ids() == [s(question.id), s(answered.id), s(hot.id), s(older.id), s(ancient.id)]
    assert await ids("?tab=following") == [
        s(question.id),
        s(answered.id),
        s(older.id),
        s(ancient.id),
    ]
    assert await ids("?tab=unanswered") == [s(question.id)]
    assert await ids("?tab=trending") == [s(hot.id), s(question.id), s(answered.id)]
    assert await ids("?tab=top") == [s(older.id), s(hot.id), s(question.id), s(answered.id)]
    assert await ids("?space=hiring-careers") == [s(hot.id)]
    assert await ids("?tag=%23ESOP") == [s(question.id), s(hot.id)]
    assert await ids("?tag=esop&space=ask-community") == [s(question.id)]
    assert await ids("?tag=nothing") == []
    assert deleted.id and hidden.id  # never listed above

    bad_tag = await client.get(f"{API}/feed?tag=two%20words", headers=founder["headers"])
    assert bad_tag.status_code == 422
    assert bad_tag.json()["error"]["details"][0]["loc"] == ["query", "tag"]
    # 10d: the reported tab exists now and is moderators/admins only.
    assert (
        await client.get(f"{API}/feed?tab=reported", headers=founder["headers"])
    ).status_code == 403
    assert (await client.get(f"{API}/feed?limit=51", headers=founder["headers"])).status_code == 422
    unfollowed = await _signup(client, "nobody-j@c10b.dev")
    empty = await client.get(f"{API}/feed?tab=following", headers=unfollowed["headers"])
    assert empty.json() == {"items": [], "next_cursor": None, "pinned": []}


async def test_feed_cursor_pagination(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-k@c10b.dev")
    founder = await _signup(client, "founder-k@c10b.dev")
    space = await _space(client, admin, **OPEN)
    rows = await _insert(db_session, space["id"], founder["id"], 23)
    # Ties: four posts share one timestamp, and votes tie for the ranked tab.
    tied_at = datetime.now(UTC) - timedelta(hours=5)
    rows += await _insert(
        db_session, space["id"], founder["id"], 4, created_at=tied_at, helpful_votes=3
    )

    for tab in ("for_you", "trending"):
        seen: list[str] = []
        cursor = None
        pages = 0
        while True:
            query = f"?tab={tab}&limit=7" + (f"&cursor={cursor}" if cursor else "")
            resp = await client.get(f"{API}/feed{query}", headers=founder["headers"])
            assert resp.status_code == 200, resp.text
            body = resp.json()
            seen += [p["id"] for p in body["items"]]
            pages += 1
            cursor = body["next_cursor"]
            if cursor is None:
                break
        assert pages == 4 and len(seen) == len(set(seen)) == 27, tab
        assert set(seen) == {str(r.id) for r in rows}
        if tab == "for_you":
            stamps = [
                r.created_at for r in sorted(rows, key=lambda r: (r.created_at, r.id), reverse=True)
            ]
            by_id = {str(r.id): r for r in rows}
            assert [by_id[i].created_at for i in seen] == stamps

    first = (await client.get(f"{API}/feed?limit=5", headers=founder["headers"])).json()
    token = first["next_cursor"]
    for bad in ("garbage!!", "e30", token + "x", "A" * 600):
        resp = await client.get(f"{API}/feed?cursor={bad}", headers=founder["headers"])
        assert resp.status_code == 422, bad
    foreign = await client.get(f"{API}/feed?tab=top&cursor={token}", headers=founder["headers"])
    assert foreign.status_code == 422
    assert foreign.json()["error"]["code"] == "INVALID_CURSOR"
    # The same cursor on its own tab keeps working.
    assert (
        await client.get(f"{API}/feed?cursor={token}", headers=founder["headers"])
    ).status_code == 200


# ------------------------------------------------------------------ auth, limits


async def test_every_post_route_needs_a_token(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for method, url in (
        ("post", f"{API}/spaces/ask-community/posts"),
        ("get", f"{API}/posts/{some}"),
        ("patch", f"{API}/posts/{some}"),
        ("delete", f"{API}/posts/{some}"),
        ("get", f"{API}/feed"),
        ("post", f"{API}/scan"),
    ):
        kwargs: dict[str, object] = {"json": {}} if method in ("post", "patch") else {}
        resp = await getattr(client, method)(url, **kwargs)
        assert resp.status_code == 401, (method, url, resp.status_code)


async def test_post_edit_and_scan_rate_limits(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 2)
    monkeypatch.setattr(settings, "COMMUNITY_EDIT_LIMIT", 2)
    monkeypatch.setattr(settings, "COMMUNITY_SCAN_LIMIT", 2)
    admin = await _admin(client, db_session, "admin-l@c10b.dev")
    founder = await _signup(client, "founder-l@c10b.dev")
    await _space(client, admin, **OPEN)

    created = await _post(client, founder)
    # A blocked attempt still counts, so the scan cannot be probed for free.
    blocked = await client.post(
        f"{API}/spaces/ask-community/posts",
        json={**POST, "title": "Selling equity cheap"},
        headers=founder["headers"],
    )
    assert blocked.status_code == 422
    third = await client.post(
        f"{API}/spaces/ask-community/posts", json=POST, headers=founder["headers"]
    )
    assert third.status_code == 429

    url = f"{API}/posts/{created['id']}"
    for _ in range(2):
        ok = await client.patch(url, json={"content": "Edited"}, headers=founder["headers"])
        assert ok.status_code == 200
    limited = await client.patch(url, json={"content": "Again"}, headers=founder["headers"])
    assert limited.status_code == 429

    for _ in range(2):
        resp = await client.post(f"{API}/scan", json={"title": "x"}, headers=founder["headers"])
        assert resp.status_code == 200
    assert (
        await client.post(f"{API}/scan", json={"title": "x"}, headers=founder["headers"])
    ).status_code == 429


async def test_openapi_lists_post_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    assert set(paths["/api/v1/community/spaces/{slug}/posts"]) == {"post"}
    assert set(paths["/api/v1/community/posts/{post_id}"]) == {"get", "patch", "delete"}
    assert set(paths["/api/v1/community/feed"]) == {"get"}
    assert set(paths["/api/v1/community/scan"]) == {"post"}


# ------------------------------------------------------------------ PostgreSQL


@pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="EXPLAIN plans are PostgreSQL only"
)
async def test_feed_uses_partial_indexes_at_volume(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-z@c10b.dev")
    founder = await _signup(client, "founder-z@c10b.dev")
    spaces = [await _space(client, admin, **OPEN)]
    spaces.append(await _space(client, admin, **ANON))
    await db_session.execute(
        text(
            """
            INSERT INTO community_posts (id, space_id, author_id, post_type, title, content,
                                         created_at, helpful_votes)
            SELECT gen_random_uuid(),
                   CASE WHEN g % 100 = 0 THEN CAST(:a AS uuid) ELSE CAST(:b AS uuid) END,
                   CAST(:author AS uuid), 'discussion', 'Seeded post ' || g, 'Body',
                   now() - make_interval(secs => g), g % 37
            FROM generate_series(1, 30000) AS g
            """
        ),
        {"a": spaces[0]["id"], "b": spaces[1]["id"], "author": founder["id"]},
    )
    await db_session.commit()
    await db_session.execute(text("ANALYZE community_posts"))

    # Space A is small (300 of 30,000 posts): its feed must come from the
    # per-space index; the all-spaces feed from the global one. Walk a few
    # pages deep first, then check the plans of a deep page's query.
    cursor = None
    for _ in range(3):
        query = "?limit=50" + (f"&cursor={cursor}" if cursor else "")
        body = (await client.get(f"{API}/feed{query}", headers=founder["headers"])).json()
        assert len(body["items"]) == 50
        cursor = body["next_cursor"]
    assert cursor is not None

    plans = []
    for where in (
        "space_id IN (CAST(:a AS uuid), CAST(:b AS uuid))",
        "space_id = CAST(:a AS uuid)",
    ):
        plan = (
            await db_session.execute(
                text(
                    f"""
                    EXPLAIN SELECT id FROM community_posts
                    WHERE {where} AND status = 'published' AND deleted_at IS NULL
                      AND (created_at, id) < (now() - interval '150 seconds',
                                              CAST(:a AS uuid))
                    ORDER BY created_at DESC, id DESC LIMIT 51
                    """
                ),
                {"a": spaces[0]["id"], "b": spaces[1]["id"]},
            )
        ).scalars()
        plans.append("\n".join(plans_line for plans_line in plan))
    assert "community_posts_latest_idx" in plans[0] or "community_posts_feed_idx" in plans[0], (
        plans[0]
    )
    assert "community_posts_feed_idx" in plans[1], plans[1]
    assert all("Seq Scan" not in p for p in plans), plans
