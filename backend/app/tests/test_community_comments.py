"""Step 10c tests: comments, replies, accepted answers, reactions, bookmarks.

Covers, per AGENTS.md section 7 and the approved Step 10 plan (D7, D8,
D11, D12):

- happy path: comment, reply, thread read, edit, soft delete as a
  placeholder, ``comment_count`` kept by the server;
- one reply level and parent rules (other post, deleted, unknown);
- anonymous comments masked for everyone, refused where not allowed;
- expert label only for a verified mentor, never on anonymous comments;
- acceptance: question author only, top-level live comments only,
  replacing, clearing, and cleared when the comment is deleted; the first
  thread page returns the accepted answer wherever it sits;
- access: hidden posts/comments are 404 everywhere; only the author edits
  or deletes; writers need a verified email and a live space;
- scan on comments (block, flag, blocked edit);
- validation and mass assignment;
- thread keyset pagination;
- reactions: idempotent helpful toggles with counters, no self-votes,
  private bookmarks (posts only), archived and unverified rules;
- the bookmarks list with its filters and cursor;
- 401 on every route; rate limits;
- PostgreSQL only: concurrent toggles, comments and deletes keep counters
  equal to the rows.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunityReaction,
    ModerationScan,
)
from app.models.talent import MentorProfile
from app.tests.conftest import TEST_DATABASE_URL, TestSessionFactory
from app.tests.test_community_posts import ANON, OPEN, _post
from app.tests.test_community_spaces import API, LOUNGE, _admin, _space, _user_row
from app.tests.test_session import _mentor, _signup

DISCUSSION_LOUNGE = {**LOUNGE, "allowed_post_types": ["discussion", "question"]}


async def _comment(client: AsyncClient, who: dict, post_id: str, **body: object) -> dict:
    resp = await client.post(
        f"{API}/posts/{post_id}/comments",
        json={"body": "Use the e-BRC portal.", **body},
        headers=who["headers"],
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _thread(client: AsyncClient, who: dict, post_id: str, query: str = "") -> dict:
    resp = await client.get(f"{API}/posts/{post_id}/comments{query}", headers=who["headers"])
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _count(db: AsyncSession, post_id: str) -> int:
    row = await db.get(CommunityPost, uuid.UUID(post_id))
    assert row is not None
    await db.refresh(row)
    return row.comment_count


async def _setup(client: AsyncClient, db: AsyncSession, tag: str) -> tuple[dict, dict, dict, dict]:
    admin = await _admin(client, db, f"admin-{tag}@c10c.dev")
    founder = await _signup(client, f"founder-{tag}@c10c.dev")
    reader = await _signup(client, f"reader-{tag}@c10c.dev", role="jobseeker")
    await _space(client, admin, **OPEN)
    post = await _post(client, founder)
    return admin, founder, reader, post


# ------------------------------------------------------------------ happy path


async def test_comment_reply_edit_delete(client: AsyncClient, db_session: AsyncSession) -> None:
    _admin_, founder, reader, post = await _setup(client, db_session, "a")
    top = await _comment(client, reader, post["id"])
    assert top["author"]["id"] == reader["id"] and top["parent_id"] is None
    assert top["is_mine"] is True and top["can_edit"] is True and top["is_expert"] is False
    assert top["helpful_votes"] == 0 and top["is_accepted"] is False
    reply = await _comment(client, founder, post["id"], body="Thanks!", parent_id=top["id"])
    assert reply["parent_id"] == top["id"]
    assert await _count(db_session, post["id"]) == 2

    thread = await _thread(client, founder, post["id"])
    (item,) = thread["items"]
    assert item["id"] == top["id"] and item["reply_count"] == 1
    assert [r["id"] for r in item["replies"]] == [reply["id"]]
    assert item["is_mine"] is False and item["replies"][0]["is_mine"] is True
    assert thread["next_cursor"] is None and thread["accepted"] is None
    read = await client.get(f"{API}/posts/{post['id']}", headers=reader["headers"])
    assert read.json()["comment_count"] == 2

    edited = await client.patch(
        f"{API}/comments/{top['id']}",
        json={"body": "  Use the DGFT portal. "},
        headers=reader["headers"],
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["body"] == "Use the DGFT portal." and edited.json()["edited_at"]

    # Deleting the top comment leaves a placeholder; its reply stays readable.
    assert (
        await client.delete(f"{API}/comments/{top['id']}", headers=reader["headers"])
    ).status_code == 204
    assert (
        await client.delete(f"{API}/comments/{top['id']}", headers=reader["headers"])
    ).status_code == 404
    assert await _count(db_session, post["id"]) == 1
    (item,) = (await _thread(client, founder, post["id"]))["items"]
    assert item["is_deleted"] is True and item["body"] is None and item["author"] is None
    assert item["can_edit"] is False
    assert item["replies"][0]["body"] == "Thanks!" and item["reply_count"] == 1
    assert (
        await client.patch(
            f"{API}/comments/{top['id']}", json={"body": "Back"}, headers=reader["headers"]
        )
    ).status_code == 404

    # A deleted parent cannot take new replies.
    resp = await client.post(
        f"{API}/posts/{post['id']}/comments",
        json={"body": "Late reply", "parent_id": top["id"]},
        headers=founder["headers"],
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["details"][0]["loc"] == ["body", "parent_id"]


async def test_one_reply_level_and_parent_rules(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _admin_, founder, reader, post = await _setup(client, db_session, "b")
    other_post = await _post(client, founder, title="A second question for the thread")
    top = await _comment(client, reader, post["id"])
    reply = await _comment(client, founder, post["id"], parent_id=top["id"])
    foreign = await _comment(client, reader, other_post["id"])
    for parent in (reply["id"], foreign["id"], str(uuid.uuid4())):
        resp = await client.post(
            f"{API}/posts/{post['id']}/comments",
            json={"body": "Nested", "parent_id": parent},
            headers=reader["headers"],
        )
        assert resp.status_code == 422, parent
        assert resp.json()["error"]["details"][0]["loc"] == ["body", "parent_id"]
    assert await _count(db_session, post["id"]) == 2


async def test_anonymous_comments_and_expert_label(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-c@c10c.dev")
    founder = await _signup(client, "founder-c@c10c.dev")
    mentor = await _mentor(client, "mentor-c@c10c.dev")
    plain_mentor = await _mentor(client, "plain-c@c10c.dev")
    await _space(client, admin, **OPEN)
    await _space(client, admin, **ANON)
    profile = await db_session.get(MentorProfile, uuid.UUID(mentor["id"]))
    assert profile is not None
    profile.is_verified = True
    profile.expertise = ["Indian taxation", "SaaS"]
    await db_session.commit()

    post = await _post(client, founder)
    expert = await _comment(client, mentor, post["id"])
    assert expert["is_expert"] is True
    assert expert["expert_label"] == "Verified Mentor • Indian taxation"
    unverified = await _comment(client, plain_mentor, post["id"])
    assert unverified["is_expert"] is False and unverified["expert_label"] is None
    founder_c = await _comment(client, founder, post["id"])
    assert founder_c["is_expert"] is False

    refused = await client.post(
        f"{API}/posts/{post['id']}/comments",
        json={"body": "Secret", "is_anonymous": True},
        headers=founder["headers"],
    )
    assert refused.status_code == 422
    assert refused.json()["error"]["details"][0]["loc"] == ["body", "is_anonymous"]

    anon_post = await _post(client, founder, "hiring-careers")
    hidden = await _comment(client, mentor, anon_post["id"], is_anonymous=True)
    assert hidden["author"] is None and hidden["is_mine"] is True
    assert hidden["is_expert"] is False and hidden["expert_label"] is None
    for who in (founder, admin):
        (item,) = (await _thread(client, who, anon_post["id"]))["items"]
        assert item["author"] is None and item["is_mine"] is False
        assert mentor["id"] not in str(item)
    row = await db_session.get(CommunityComment, uuid.UUID(hidden["id"]))
    assert row is not None and str(row.author_id) == mentor["id"] and row.is_expert is False


# ------------------------------------------------------------------ acceptance


async def test_accepting_answers(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, founder, reader, post = await _setup(client, db_session, "d")
    first = await _comment(client, reader, post["id"])
    second = await _comment(client, admin, post["id"], body="Second answer")
    reply = await _comment(client, founder, post["id"], parent_id=first["id"])
    url = f"{API}/posts/{post['id']}/accepted-comment"

    async def unanswered() -> list[str]:
        resp = await client.get(f"{API}/feed?tab=unanswered", headers=founder["headers"])
        return [p["id"] for p in resp.json()["items"]]

    assert await unanswered() == [post["id"]]
    for who in (reader, admin):
        resp = await client.put(url, json={"comment_id": first["id"]}, headers=who["headers"])
        assert resp.status_code == 403
    for bad in (reply["id"], str(uuid.uuid4())):
        resp = await client.put(url, json={"comment_id": bad}, headers=founder["headers"])
        assert resp.status_code == 422
        assert resp.json()["error"]["details"][0]["loc"] == ["body", "comment_id"]

    ok = await client.put(url, json={"comment_id": first["id"]}, headers=founder["headers"])
    assert ok.status_code == 200 and ok.json()["has_accepted_answer"] is True
    again = await client.put(url, json={"comment_id": first["id"]}, headers=founder["headers"])
    assert again.status_code == 200
    assert await unanswered() == []
    thread = await _thread(client, reader, post["id"])
    assert thread["accepted"]["id"] == first["id"]
    assert [c["is_accepted"] for c in thread["items"]] == [True, False]

    switched = await client.put(url, json={"comment_id": second["id"]}, headers=founder["headers"])
    assert switched.status_code == 200
    thread = await _thread(client, reader, post["id"])
    assert thread["accepted"]["id"] == second["id"]
    assert [c["is_accepted"] for c in thread["items"]] == [False, True]

    assert (await client.delete(url, headers=founder["headers"])).status_code == 204
    assert (await _thread(client, reader, post["id"]))["accepted"] is None
    assert (await client.delete(url, headers=reader["headers"])).status_code == 403

    # Deleting the accepted comment clears the acceptance.
    await client.put(url, json={"comment_id": second["id"]}, headers=founder["headers"])
    await client.delete(f"{API}/comments/{second['id']}", headers=admin["headers"])
    after = await client.get(f"{API}/posts/{post['id']}", headers=founder["headers"])
    assert after.json()["has_accepted_answer"] is False
    deleted = await client.put(url, json={"comment_id": second["id"]}, headers=founder["headers"])
    assert deleted.status_code == 422

    discussion = await _post(client, founder, post_type="discussion", title="An open discussion")
    answer = await _comment(client, reader, discussion["id"])
    resp = await client.put(
        f"{API}/posts/{discussion['id']}/accepted-comment",
        json={"comment_id": answer["id"]},
        headers=founder["headers"],
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "NOT_A_QUESTION"
    # Mass assignment: the post's acceptance cannot be set through a post edit.
    edit = await client.patch(
        f"{API}/posts/{post['id']}",
        json={"accepted_comment_id": first["id"]},
        headers=founder["headers"],
    )
    assert edit.status_code == 422


# ------------------------------------------------------------------ access


async def test_comment_access_and_author_rules(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin, founder, reader, post = await _setup(client, db_session, "e")
    mentor = await _signup(client, "mentor-e@c10c.dev", role="mentor")
    lounge = await _space(client, admin, **DISCUSSION_LOUNGE)
    secret_post = await _post(client, mentor, "mentor-lounge", post_type="discussion")
    secret = await _comment(client, mentor, secret_post["id"])

    for method, url, kwargs in (
        ("get", f"{API}/posts/{secret_post['id']}/comments", {}),
        ("post", f"{API}/posts/{secret_post['id']}/comments", {"json": {"body": "Hi"}}),
    ):
        resp = await getattr(client, method)(url, headers=founder["headers"], **kwargs)
        assert resp.status_code == 404 and resp.json()["error"]["code"] == "POST_NOT_FOUND"
    for method, url, kwargs in (
        ("patch", f"{API}/comments/{secret['id']}", {"json": {"body": "Hijack"}}),
        ("delete", f"{API}/comments/{secret['id']}", {}),
        ("put", f"{API}/comments/{secret['id']}/reactions/helpful", {}),
    ):
        resp = await getattr(client, method)(url, headers=founder["headers"], **kwargs)
        assert resp.status_code == 404 and resp.json()["error"]["code"] == "COMMENT_NOT_FOUND"

    mine = await _comment(client, reader, post["id"])
    for who in (founder, admin):  # moderator removal is 10d, not an edit
        resp = await client.patch(
            f"{API}/comments/{mine['id']}", json={"body": "Not mine"}, headers=who["headers"]
        )
        assert resp.status_code == 403
        assert (
            await client.delete(f"{API}/comments/{mine['id']}", headers=who["headers"])
        ).status_code == 403

    # Archived space: read-only.
    await client.patch(
        f"{API}/spaces/{lounge['id']}", json={"is_archived": True}, headers=admin["headers"]
    )
    archived = await client.post(
        f"{API}/posts/{secret_post['id']}/comments",
        json={"body": "Late"},
        headers=mentor["headers"],
    )
    assert archived.status_code == 409
    assert (await _thread(client, mentor, secret_post["id"]))["items"][0]["can_edit"] is False

    user = await _user_row(db_session, reader)
    user.email_verified_at = None
    await db_session.commit()
    unverified = await client.post(
        f"{API}/posts/{post['id']}/comments", json={"body": "Hi"}, headers=reader["headers"]
    )
    assert unverified.status_code == 403
    assert (
        await client.patch(
            f"{API}/comments/{mine['id']}", json={"body": "Edit"}, headers=reader["headers"]
        )
    ).status_code == 403

    # Comments of a deleted post disappear with it.
    await client.delete(f"{API}/posts/{post['id']}", headers=founder["headers"])
    gone = await client.get(f"{API}/posts/{post['id']}/comments", headers=founder["headers"])
    assert gone.status_code == 404
    assert (
        await client.delete(f"{API}/comments/{mine['id']}", headers=reader["headers"])
    ).status_code == 404


async def test_comment_scan(client: AsyncClient, db_session: AsyncSession) -> None:
    _admin_, founder, reader, post = await _setup(client, db_session, "f")
    url = f"{API}/posts/{post['id']}/comments"
    blocked = await client.post(
        url, json={"body": "Pay for job interviews here"}, headers=reader["headers"]
    )
    assert blocked.status_code == 422
    assert blocked.json()["error"]["code"] == "CONTENT_BLOCKED"
    assert blocked.json()["error"]["details"][0]["loc"] == ["body", "body"]
    (scan,) = list((await db_session.execute(select(ModerationScan))).scalars())
    assert scan.target_type == "comment" and scan.target_id is None
    assert scan.matched_rules == ["recruitment_fee"]
    assert await _count(db_session, post["id"]) == 0

    flagged = await _comment(client, reader, post["id"], body="WhatsApp me on 9876543210")
    assert [w["rule"] for w in flagged["moderation_warnings"]] == ["contact_info"]
    flag = (
        await db_session.execute(select(ModerationScan).where(ModerationScan.verdict == "flag"))
    ).scalar_one()
    assert flag.target_type == "comment" and str(flag.target_id) == flagged["id"]

    edit = await client.patch(
        f"{API}/comments/{flagged['id']}",
        json={"body": "Guaranteed returns of 40%"},
        headers=reader["headers"],
    )
    assert edit.status_code == 422
    (item,) = (await _thread(client, reader, post["id"]))["items"]
    assert item["body"] == "WhatsApp me on 9876543210" and item["moderation_warnings"] == []


async def test_comment_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _admin_, founder, reader, post = await _setup(client, db_session, "g")
    other = await _signup(client, "other-g@c10c.dev")
    url = f"{API}/posts/{post['id']}/comments"
    bad: list[dict[str, object]] = [
        {},
        {"body": ""},
        {"body": "   "},
        {"body": "x" * 10001},
        {"body": None},
        {"body": "ok", "parent_id": "nope"},
        {"body": "ok", "is_anonymous": "maybe"},
    ]
    owned: dict[str, object] = {
        "id": str(uuid.uuid4()),
        "post_id": str(uuid.uuid4()),
        "author_id": other["id"],
        "is_expert": True,
        "expert_label": "Verified Mentor",
        "helpful_votes": 50,
        "is_accepted": True,
        "status": "hidden",
        "created_at": "2020-01-01T00:00:00Z",
        "deleted_at": None,
    }
    bad += [{"body": "ok", field: value} for field, value in owned.items()]
    for body in bad:
        resp = await client.post(url, json=body, headers=reader["headers"])
        assert resp.status_code == 422, (body, resp.text)
    assert await _count(db_session, post["id"]) == 0

    created = await _comment(client, reader, post["id"])
    patches: list[dict[str, object]] = [{}, {"body": None}, {"body": " "}]
    patches += [{"body": "x", k: v} for k, v in owned.items()]
    for body in patches:
        resp = await client.patch(
            f"{API}/comments/{created['id']}", json=body, headers=reader["headers"]
        )
        assert resp.status_code == 422, (body, resp.text)
    row = await db_session.get(CommunityComment, uuid.UUID(created["id"]))
    assert row is not None and str(row.author_id) == reader["id"] and row.is_expert is False
    assert (
        await client.get(f"{API}/posts/{post['id']}/comments?limit=51", headers=reader["headers"])
    ).status_code == 422


async def test_thread_pagination(client: AsyncClient, db_session: AsyncSession) -> None:
    _admin_, founder, reader, post = await _setup(client, db_session, "h")
    start = datetime.now(UTC) - timedelta(hours=1)
    rows = []
    for i in range(25):
        rows.append(
            CommunityComment(
                post_id=uuid.UUID(post["id"]),
                author_id=uuid.UUID(reader["id"]),
                body=f"Answer {i}",
                # Ties: comments 10-14 share a timestamp.
                created_at=start + timedelta(minutes=10 if 10 <= i < 15 else i),
            )
        )
    db_session.add_all(rows)
    await db_session.flush()
    db_session.add(
        CommunityComment(
            post_id=uuid.UUID(post["id"]),
            author_id=uuid.UUID(founder["id"]),
            parent_id=rows[24].id,
            body="Reply on the last page",
        )
    )
    await db_session.commit()
    # The question's author accepts an answer that sits on the last page.
    await client.put(
        f"{API}/posts/{post['id']}/accepted-comment",
        json={"comment_id": str(rows[24].id)},
        headers=founder["headers"],
    )

    seen: list[str] = []
    cursor = None
    pages = []
    while True:
        page = await _thread(
            client, reader, post["id"], "?limit=10" + (f"&cursor={cursor}" if cursor else "")
        )
        pages.append(page)
        seen += [c["id"] for c in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert len(pages) == 3 and len(seen) == len(set(seen)) == 25
    expected = sorted(rows, key=lambda r: (r.created_at, r.id))
    assert seen == [str(r.id) for r in expected]
    assert pages[0]["accepted"]["id"] == str(rows[24].id)
    assert pages[1]["accepted"] is None
    last = next(c for c in pages[2]["items"] if c["id"] == str(rows[24].id))
    assert last["reply_count"] == 1 and last["is_accepted"] is True

    feed_cursor = (await client.get(f"{API}/feed?limit=1", headers=reader["headers"])).json()
    token = feed_cursor["next_cursor"] or "e30"
    resp = await client.get(
        f"{API}/posts/{post['id']}/comments?cursor={token}", headers=reader["headers"]
    )
    assert resp.status_code == 422


# ------------------------------------------------------------------ reactions


async def test_post_reactions(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, founder, reader, post = await _setup(client, db_session, "i")
    url = f"{API}/posts/{post['id']}/reactions"

    for expected in (1, 1):  # idempotent
        resp = await client.put(f"{url}/helpful", headers=reader["headers"])
        assert resp.status_code == 200, resp.text
        assert resp.json() == {
            "target_type": "post",
            "target_id": post["id"],
            "kind": "helpful",
            "reacted": True,
            "helpful_votes": expected,
        }
    assert (await client.put(f"{url}/helpful", headers=admin["headers"])).json()[
        "helpful_votes"
    ] == 2
    read = (await client.get(f"{API}/posts/{post['id']}", headers=reader["headers"])).json()
    assert read["helpful_votes"] == 2 and read["viewer_helpful"] is True
    assert read["viewer_bookmarked"] is False
    for expected in (1, 1):
        resp = await client.delete(f"{url}/helpful", headers=reader["headers"])
        assert resp.json()["helpful_votes"] == expected and resp.json()["reacted"] is False

    own = await client.put(f"{url}/helpful", headers=founder["headers"])
    assert own.status_code == 403

    # Bookmarks are private: no counter, the author may bookmark their own post.
    for who in (reader, founder):
        resp = await client.put(f"{url}/bookmark", headers=who["headers"])
        assert resp.status_code == 200 and resp.json()["helpful_votes"] is None
    read = (await client.get(f"{API}/posts/{post['id']}", headers=reader["headers"])).json()
    assert read["viewer_bookmarked"] is True and read["helpful_votes"] == 1
    feed = (await client.get(f"{API}/feed", headers=reader["headers"])).json()
    assert feed["items"][0]["viewer_bookmarked"] is True
    assert feed["items"][0]["viewer_helpful"] is False

    assert (await client.put(f"{url}/celebrate", headers=reader["headers"])).status_code == 422
    assert (
        await client.put(f"{API}/posts/{uuid.uuid4()}/reactions/helpful", headers=reader["headers"])
    ).status_code == 404

    # Unverified: no public votes, bookmarks still work.
    user = await _user_row(db_session, reader)
    user.email_verified_at = None
    await db_session.commit()
    assert (await client.put(f"{url}/helpful", headers=reader["headers"])).status_code == 403
    assert (await client.delete(f"{url}/bookmark", headers=reader["headers"])).status_code == 200

    rows = (
        await db_session.execute(
            select(func.count())
            .select_from(CommunityReaction)
            .where(CommunityReaction.post_id == uuid.UUID(post["id"]))
        )
    ).scalar_one()
    assert rows == 2  # admin's helpful + founder's bookmark


async def test_comment_reactions(client: AsyncClient, db_session: AsyncSession) -> None:
    _admin_, founder, reader, post = await _setup(client, db_session, "j")
    comment = await _comment(client, reader, post["id"])
    url = f"{API}/comments/{comment['id']}/reactions/helpful"
    assert (await client.put(url, headers=founder["headers"])).json()["helpful_votes"] == 1
    assert (await client.put(url, headers=founder["headers"])).json()["helpful_votes"] == 1
    (item,) = (await _thread(client, founder, post["id"]))["items"]
    assert item["helpful_votes"] == 1 and item["viewer_helpful"] is True
    assert (await client.put(url, headers=reader["headers"])).status_code == 403
    assert (await client.delete(url, headers=founder["headers"])).json()["helpful_votes"] == 0
    bookmark = await client.put(
        f"{API}/comments/{comment['id']}/reactions/bookmark", headers=founder["headers"]
    )
    assert bookmark.status_code in (404, 405)
    await client.delete(f"{API}/comments/{comment['id']}", headers=reader["headers"])
    assert (await client.put(url, headers=founder["headers"])).status_code == 404


async def test_reactions_in_archived_space(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, founder, reader, post = await _setup(client, db_session, "k")
    comment = await _comment(client, founder, post["id"])
    space_id = post["space"]["id"]
    await client.patch(
        f"{API}/spaces/{space_id}", json={"is_archived": True}, headers=admin["headers"]
    )
    helpful = await client.put(
        f"{API}/posts/{post['id']}/reactions/helpful", headers=reader["headers"]
    )
    assert helpful.status_code == 409
    assert (
        await client.put(
            f"{API}/comments/{comment['id']}/reactions/helpful", headers=reader["headers"]
        )
    ).status_code == 409
    bookmark = await client.put(
        f"{API}/posts/{post['id']}/reactions/bookmark", headers=reader["headers"]
    )
    assert bookmark.status_code == 200


async def test_bookmarks_list(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, founder, reader, first = await _setup(client, db_session, "l")
    mentor = await _signup(client, "mentor-l@c10c.dev", role="mentor")
    await _space(client, admin, **DISCUSSION_LOUNGE)
    second = await _post(client, founder, title="Second post to bookmark")
    third = await _post(client, founder, title="Third post to bookmark")
    lounge_post = await _post(client, mentor, "mentor-lounge", post_type="discussion")
    for p in (first, second, third, lounge_post):
        resp = await client.put(
            f"{API}/posts/{p['id']}/reactions/bookmark", headers=mentor["headers"]
        )
        assert resp.status_code == 200

    async def ids(query: str = "") -> dict:
        resp = await client.get(f"{API}/bookmarks{query}", headers=mentor["headers"])
        assert resp.status_code == 200, resp.text
        return resp.json()

    newest = [lounge_post["id"], third["id"], second["id"], first["id"]]
    assert [p["id"] for p in (await ids())["items"]] == newest
    assert all(p["viewer_bookmarked"] for p in (await ids())["items"])
    page = await ids("?limit=3")
    assert [p["id"] for p in page["items"]] == newest[:3]
    rest = await ids(f"?limit=3&cursor={page['next_cursor']}")
    assert [p["id"] for p in rest["items"]] == newest[3:] and rest["next_cursor"] is None

    # Deleted posts and spaces the caller lost drop out of the list.
    await client.delete(f"{API}/posts/{third['id']}", headers=founder["headers"])
    assert [p["id"] for p in (await ids())["items"]] == [
        lounge_post["id"],
        second["id"],
        first["id"],
    ]
    other = await client.get(f"{API}/bookmarks", headers=reader["headers"])
    assert other.json() == {"items": [], "next_cursor": None, "pinned": []}
    assert (
        await client.get(f"{API}/bookmarks?cursor=nope", headers=mentor["headers"])
    ).status_code == 422


# ------------------------------------------------------------------ auth, limits


async def test_every_comment_route_needs_a_token(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for method, url in (
        ("get", f"{API}/posts/{some}/comments"),
        ("post", f"{API}/posts/{some}/comments"),
        ("patch", f"{API}/comments/{some}"),
        ("delete", f"{API}/comments/{some}"),
        ("put", f"{API}/posts/{some}/accepted-comment"),
        ("delete", f"{API}/posts/{some}/accepted-comment"),
        ("put", f"{API}/posts/{some}/reactions/helpful"),
        ("delete", f"{API}/posts/{some}/reactions/bookmark"),
        ("put", f"{API}/comments/{some}/reactions/helpful"),
        ("delete", f"{API}/comments/{some}/reactions/helpful"),
        ("get", f"{API}/bookmarks"),
    ):
        kwargs: dict[str, object] = {"json": {}} if method in ("post", "patch", "put") else {}
        resp = await getattr(client, method)(url, **kwargs)
        assert resp.status_code == 401, (method, url, resp.status_code)


async def test_comment_and_reaction_rate_limits(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "COMMUNITY_COMMENT_LIMIT", 2)
    monkeypatch.setattr(settings, "COMMUNITY_REACTION_LIMIT", 2)
    _admin_, founder, reader, post = await _setup(client, db_session, "m")
    await _comment(client, reader, post["id"])
    await _comment(client, reader, post["id"])
    third = await client.post(
        f"{API}/posts/{post['id']}/comments", json={"body": "Third"}, headers=reader["headers"]
    )
    assert third.status_code == 429
    url = f"{API}/posts/{post['id']}/reactions/helpful"
    assert (await client.put(url, headers=reader["headers"])).status_code == 200
    assert (await client.delete(url, headers=reader["headers"])).status_code == 200
    assert (await client.put(url, headers=reader["headers"])).status_code == 429


async def test_openapi_lists_comment_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    p = "/api/v1/community"
    assert set(paths[f"{p}/posts/{{post_id}}/comments"]) == {"get", "post"}
    assert set(paths[f"{p}/comments/{{comment_id}}"]) == {"patch", "delete"}
    assert set(paths[f"{p}/posts/{{post_id}}/accepted-comment"]) == {"put", "delete"}
    assert set(paths[f"{p}/posts/{{post_id}}/reactions/{{kind}}"]) == {"put", "delete"}
    assert set(paths[f"{p}/comments/{{comment_id}}/reactions/helpful"]) == {"put", "delete"}
    assert set(paths[f"{p}/bookmarks"]) == {"get"}


# ------------------------------------------------------------------ PostgreSQL


@pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="requires real concurrent transactions"
)
async def test_concurrent_counters_match_rows(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _admin_, founder, reader, post = await _setup(client, db_session, "z")
    voters = [await _signup(client, f"voter{i}-z@c10c.dev") for i in range(4)]
    url = f"{API}/posts/{post['id']}/reactions/helpful"

    same = await asyncio.gather(*(client.put(url, headers=reader["headers"]) for _ in range(6)))
    assert all(r.status_code == 200 for r in same), [r.text for r in same]
    many = await asyncio.gather(*(client.put(url, headers=v["headers"]) for v in voters))
    assert all(r.status_code == 200 for r in many)
    offs = await asyncio.gather(*(client.delete(url, headers=reader["headers"]) for _ in range(4)))
    assert all(r.status_code == 200 for r in offs)

    comments = await asyncio.gather(
        *(
            client.post(
                f"{API}/posts/{post['id']}/comments",
                json={"body": f"Answer {i}"},
                headers=v["headers"],
            )
            for i, v in enumerate(voters)
        )
    )
    assert all(r.status_code == 201 for r in comments)
    victim = comments[0].json()["id"]
    deletes = await asyncio.gather(
        *(client.delete(f"{API}/comments/{victim}", headers=voters[0]["headers"]) for _ in range(4))
    )
    assert sorted(r.status_code for r in deletes)[0] == 204

    async with TestSessionFactory() as fresh:
        row = await fresh.get(CommunityPost, uuid.UUID(post["id"]))
        assert row is not None
        votes = (
            await fresh.execute(
                select(func.count())
                .select_from(CommunityReaction)
                .where(CommunityReaction.post_id == row.id, CommunityReaction.kind == "helpful")
            )
        ).scalar_one()
        live = (
            await fresh.execute(
                select(func.count())
                .select_from(CommunityComment)
                .where(CommunityComment.post_id == row.id, CommunityComment.deleted_at.is_(None))
            )
        ).scalar_one()
    assert row.helpful_votes == votes == 4
    assert row.comment_count == live == 3
