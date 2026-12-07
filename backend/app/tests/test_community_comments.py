"""Step 10c: comments, the depth limit, the accepted answer and expert labels.

Covers: 401 on every route, commenting and replying (two levels, 422
MAX_DEPTH), cross-post parent references, the comment counter (exact, and
under concurrency on PostgreSQL), threads with reply previews and cursors,
anonymity, expert labels (current verification for the role written as,
never on anonymous comments), validation and mass assignment, locked posts
and archived spaces, lounge isolation, edit window and soft delete (a
deleted comment with replies keeps its place), the accepted answer (who,
what, one per post, replace, clear, cleared on delete) and rate limits.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityComment, CommunityPost
from app.models.user import UserRole
from app.models.verification import VerificationStatus, VerificationType
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.community_helpers import (
    COMMENTS,
    POSTS,
    age,
    make_comment,
    make_post,
    make_staff,
    member,
    spaces,
)
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.verification_helpers import fresh, make_verification

_ID = uuid.uuid4()
ROUTES = [
    ("GET", f"{POSTS}/{_ID}/comments", None),
    ("POST", f"{POSTS}/{_ID}/comments", {"body": "Hello"}),
    ("PATCH", f"{COMMENTS}/{_ID}", {"body": "Edited"}),
    ("DELETE", f"{COMMENTS}/{_ID}", None),
    ("GET", f"{COMMENTS}/{_ID}/replies", None),
    ("PUT", f"{POSTS}/{_ID}/accepted-answer", {"comment_id": str(_ID)}),
    ("DELETE", f"{POSTS}/{_ID}/accepted-answer", None),
]

on_pg = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="needs real concurrency (PostgreSQL)"
)


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.request(method, path, json=body, headers=admin.headers)).status_code == 401


async def _thread(client: AsyncClient, db: AsyncSession, space: str = "ask-community"):
    sp = await spaces(db)
    author, a_headers = await member(db, client, "asha@example.com")
    helper, h_headers = await member(db, client, "ravi@example.com", (UserRole.mentor,))
    post = await make_post(client, a_headers, sp[space])
    return sp, (author, a_headers), (helper, h_headers), post


async def test_comment_reply_and_counter(client: AsyncClient, db_session: AsyncSession) -> None:
    _, (_, a), (helper, h), post = await _thread(client, db_session)
    top = await make_comment(client, h, post["id"])
    assert top["author"]["display_name"] == "Ravi" and top["author"]["role"] == "mentor"
    assert top["parent_id"] is None and top["is_mine"] is True and top["can_edit"] is True
    assert top["helpful_votes"] == 0 and top["is_accepted"] is False
    reply = await make_comment(client, a, post["id"], body="Thanks!", parent_id=top["id"])
    assert reply["parent_id"] == top["id"]

    deeper = await client.post(
        f"{POSTS}/{post['id']}/comments",
        json={"body": "Too deep", "parent_id": reply["id"]},
        headers=h,
    )
    assert deeper.status_code == 422 and deeper.json()["error"]["code"] == "MAX_DEPTH"

    assert (await client.get(f"{POSTS}/{post['id']}", headers=a)).json()["comment_count"] == 2
    listing = (await client.get(f"{POSTS}/{post['id']}/comments", headers=a)).json()
    assert len(listing["items"]) == 1
    thread = listing["items"][0]
    assert thread["reply_count"] == 1 and [r["id"] for r in thread["replies"]] == [reply["id"]]
    assert thread["is_mine"] is False and thread["replies"][0]["is_mine"] is True


async def test_parent_must_be_on_the_same_post(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp, (_, a), (_, h), post = await _thread(client, db_session)
    other_post = await make_post(client, a, sp["product-tech"])
    elsewhere = await make_comment(client, h, other_post["id"])
    for parent in (elsewhere["id"], str(uuid.uuid4())):
        resp = await client.post(
            f"{POSTS}/{post['id']}/comments", json={"body": "Hi", "parent_id": parent}, headers=h
        )
        assert resp.status_code == 422
        assert resp.json()["error"]["details"][0]["loc"] == ["body", "parent_id"]


async def test_reply_previews_and_cursors(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    monkeypatch.setattr(settings, "COMMUNITY_COMMENT_LIMIT", 100)
    _, (_, a), (_, h), post = await _thread(client, db_session)
    tops = [await make_comment(client, h, post["id"], body=f"Answer {i}") for i in range(3)]
    replies = [
        await make_comment(client, a, post["id"], body=f"Reply {i}", parent_id=tops[0]["id"])
        for i in range(5)
    ]

    page1 = (await client.get(f"{POSTS}/{post['id']}/comments?limit=2", headers=a)).json()
    assert [c["id"] for c in page1["items"]] == [tops[0]["id"], tops[1]["id"]]
    first = page1["items"][0]
    assert first["reply_count"] == 5
    assert [r["id"] for r in first["replies"]] == [r["id"] for r in replies[:3]]
    assert first["replies_next_cursor"]
    assert page1["items"][1]["replies"] == [] and page1["items"][1]["replies_next_cursor"] is None
    page2 = (
        await client.get(
            f"{POSTS}/{post['id']}/comments", params={"cursor": page1["next_cursor"]}, headers=a
        )
    ).json()
    assert [c["id"] for c in page2["items"]] == [tops[2]["id"]] and page2["next_cursor"] is None

    rest = (
        await client.get(
            f"{COMMENTS}/{tops[0]['id']}/replies",
            params={"cursor": first["replies_next_cursor"]},
            headers=a,
        )
    ).json()
    assert [r["id"] for r in rest["items"]] == [r["id"] for r in replies[3:]]
    # Replies have no replies of their own.
    assert (
        await client.get(f"{COMMENTS}/{replies[0]['id']}/replies", headers=a)
    ).status_code == 404


async def test_anonymous_comments(client: AsyncClient, db_session: AsyncSession) -> None:
    sp, (_, a), (helper, h), post = await _thread(client, db_session, "hiring-careers")
    anon = await make_comment(client, h, post["id"], is_anonymous=True)
    assert anon["author"] is None and anon["is_mine"] is True and anon["expert_label"] is None
    seen = await client.get(f"{POSTS}/{post['id']}/comments", headers=a)
    assert str(helper.id) not in seen.text and "Ravi" not in seen.text
    assert seen.json()["items"][0]["is_mine"] is False
    row = await fresh(db_session, CommunityComment, uuid.UUID(anon["id"]))
    assert row.author_id == helper.id

    plain = await make_post(client, a, sp["ask-community"])
    refused = await client.post(
        f"{POSTS}/{plain['id']}/comments", json={"body": "Hi", "is_anonymous": True}, headers=h
    )
    assert refused.status_code == 422 and refused.json()["error"]["code"] == "ANONYMOUS_NOT_ALLOWED"


async def test_expert_label_follows_current_verification(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp, (_, a), (helper, h), post = await _thread(client, db_session, "hiring-careers")
    await make_verification(
        db_session, user=helper, vtype=VerificationType.mentor, status=VerificationStatus.verified
    )
    labelled = await make_comment(client, h, post["id"])
    assert labelled["expert_label"] == "Verified Mentor"
    anon = await make_comment(client, h, post["id"], body="Off the record", is_anonymous=True)
    assert anon["expert_label"] is None

    # Writing as another role carries no mentor label.
    dual, d = await member(
        db_session, client, "dual@example.com", (UserRole.jobseeker, UserRole.mentor)
    )
    await make_verification(
        db_session, user=dual, vtype=VerificationType.mentor, status=VerificationStatus.verified
    )
    as_seeker = await make_comment(client, d, post["id"], author_role="jobseeker")
    assert as_seeker["expert_label"] is None
    as_mentor = await make_comment(client, d, post["id"], body="As a mentor", author_role="mentor")
    assert as_mentor["expert_label"] == "Verified Mentor"

    # An expired verification stops the label on read (no stored flag).
    expired, e = await member(db_session, client, "old@example.com", (UserRole.investor,))
    await make_verification(
        db_session,
        user=expired,
        vtype=VerificationType.investor,
        status=VerificationStatus.verified,
        expires_at=datetime.now(UTC) - timedelta(days=1),
    )
    assert (await make_comment(client, e, post["id"]))["expert_label"] is None


async def test_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, (_, a), (_, h), post = await _thread(client, db_session)
    url = f"{POSTS}/{post['id']}/comments"
    bad = [
        {"body": " "},
        {"body": "x" * 5001},
        {"body": "ok", "parent_id": "nope"},
        {"body": "ok", "author_role": "admin"},
        {"body": "ok", "is_accepted": True},
        {"body": "ok", "expert_label": "Verified Mentor"},
        {"body": "ok", "is_expert": True},
        {"body": "ok", "helpful_votes": 10},
        {"body": "ok", "status": "hidden"},
        {"body": "ok", "author_id": str(uuid.uuid4())},
        {"body": "ok", "post_id": str(uuid.uuid4())},
    ]
    for payload in bad:
        assert (await client.post(url, json=payload, headers=h)).status_code == 422, payload
    links = " ".join(f"https://a.io/{i}" for i in range(4))
    resp = await client.post(url, json={"body": links}, headers=h)
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "TOO_MANY_LINKS"
    held = await client.post(url, json={"body": "ok", "author_role": "investor"}, headers=h)
    assert held.status_code == 422 and held.json()["error"]["code"] == "ROLE_NOT_HELD"


async def test_locked_archived_and_lounges(client: AsyncClient, db_session: AsyncSession) -> None:
    sp, (_, a), (helper, h), post = await _thread(client, db_session)
    mod, m = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, sp["ask-community"], mod)
    await client.put(f"{POSTS}/{post['id']}/lock", headers=m)
    resp = await client.post(f"{POSTS}/{post['id']}/comments", json={"body": "Hi"}, headers=h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "POST_LOCKED"
    await client.delete(f"{POSTS}/{post['id']}/lock", headers=m)

    sp["ask-community"].is_archived = True
    await db_session.commit()
    resp = await client.post(f"{POSTS}/{post['id']}/comments", json={"body": "Hi"}, headers=h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SPACE_ARCHIVED"
    assert (await client.get(f"{POSTS}/{post['id']}/comments", headers=h)).status_code == 200

    founder_post = await make_post(client, a, sp["founders-lounge"])
    for method, body in (("GET", None), ("POST", {"body": "Let me in"})):
        resp = await client.request(
            method, f"{POSTS}/{founder_post['id']}/comments", json=body, headers=h
        )
        assert resp.status_code == 404
    # A comment id from a lounge is just as invisible.
    inside = await make_comment(client, a, founder_post["id"])
    assert (
        await client.patch(f"{COMMENTS}/{inside['id']}", json={"body": "x"}, headers=h)
    ).status_code == 404
    assert (await client.get(f"{COMMENTS}/{inside['id']}/replies", headers=h)).status_code == 404


async def test_edit_and_delete(client: AsyncClient, db_session: AsyncSession) -> None:
    _, (_, a), (_, h), post = await _thread(client, db_session)
    top = await make_comment(client, h, post["id"])
    reply = await make_comment(client, a, post["id"], body="Follow-up", parent_id=top["id"])
    lonely = await make_comment(client, a, post["id"], body="Unrelated")

    edited = await client.patch(
        f"{COMMENTS}/{top['id']}", json={"body": "Better answer"}, headers=h
    )
    assert edited.status_code == 200 and edited.json()["edited_at"] is not None
    assert (
        await client.patch(f"{COMMENTS}/{top['id']}", json={"body": "x"}, headers=a)
    ).status_code == 403
    extra = await client.patch(
        f"{COMMENTS}/{top['id']}", json={"body": "x", "parent_id": None}, headers=h
    )
    assert extra.status_code == 422
    await age(db_session, CommunityComment, top["id"], 61)
    late = await client.patch(f"{COMMENTS}/{top['id']}", json={"body": "Later"}, headers=h)
    assert late.status_code == 409 and late.json()["error"]["code"] == "EDIT_WINDOW_CLOSED"

    assert (await client.delete(f"{COMMENTS}/{top['id']}", headers=a)).status_code == 403
    assert (await client.delete(f"{COMMENTS}/{top['id']}", headers=h)).status_code == 204
    assert (await client.delete(f"{COMMENTS}/{lonely['id']}", headers=a)).status_code == 204
    assert (await client.delete(f"{COMMENTS}/{lonely['id']}", headers=a)).status_code == 404
    assert (await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))).comment_count == 1

    items = (await client.get(f"{POSTS}/{post['id']}/comments", headers=a)).json()["items"]
    assert len(items) == 1  # the lonely deleted comment is gone
    ghost = items[0]
    assert ghost["is_deleted"] is True and ghost["body"] is None and ghost["author"] is None
    assert [r["id"] for r in ghost["replies"]] == [reply["id"]]


async def test_accepted_answer(client: AsyncClient, db_session: AsyncSession) -> None:
    sp, (author, a), (helper, h), post = await _thread(client, db_session)
    url = f"{POSTS}/{post['id']}/accepted-answer"
    first = await make_comment(client, h, post["id"])
    _, o = await member(db_session, client, "other@example.com", (UserRole.investor,))
    second = await make_comment(client, o, post["id"], body="Another angle")
    own = await make_comment(client, a, post["id"], body="Self answer")
    reply = await make_comment(client, o, post["id"], body="A reply", parent_id=first["id"])

    assert (await client.put(url, json={"comment_id": first["id"]}, headers=h)).status_code == 403
    resp = await client.put(url, json={"comment_id": first["id"]}, headers=a)
    assert resp.status_code == 200
    assert resp.json()["accepted_comment_id"] == first["id"]
    assert resp.json()["accepted_answer"]["id"] == first["id"]
    assert resp.json()["accepted_answer"]["is_accepted"] is True

    replaced = await client.put(url, json={"comment_id": second["id"]}, headers=a)
    assert replaced.json()["accepted_comment_id"] == second["id"]
    listing = (await client.get(f"{POSTS}/{post['id']}/comments", headers=h)).json()["items"]
    assert [c["is_accepted"] for c in listing] == [False, True, False]

    mine = await client.put(url, json={"comment_id": own["id"]}, headers=a)
    assert mine.status_code == 409 and mine.json()["error"]["code"] == "OWN_ANSWER"
    deep = await client.put(url, json={"comment_id": reply["id"]}, headers=a)
    assert deep.status_code == 422 and deep.json()["error"]["code"] == "MAX_DEPTH"
    other_post = await make_post(client, a, sp["product-tech"])
    foreign = await make_comment(client, h, other_post["id"])
    for cid in (foreign["id"], str(uuid.uuid4())):
        resp = await client.put(url, json={"comment_id": cid}, headers=a)
        assert resp.status_code == 422 and resp.json()["error"]["details"][0]["loc"] == [
            "body",
            "comment_id",
        ]
    extra = await client.put(url, json={"comment_id": first["id"], "post_id": "x"}, headers=a)
    assert extra.status_code == 422

    # A space moderator may choose too; a discussion has no answer.
    mod, m = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, sp["ask-community"], mod)
    assert (await client.put(url, json={"comment_id": first["id"]}, headers=m)).status_code == 200
    talk = await make_post(client, a, sp["ask-community"], post_type="discussion")
    talk_comment = await make_comment(client, h, talk["id"])
    resp = await client.put(
        f"{POSTS}/{talk['id']}/accepted-answer", json={"comment_id": talk_comment["id"]}, headers=a
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "NOT_A_QUESTION"

    # Deleting the accepted comment clears the choice; DELETE clears it too.
    await client.delete(f"{COMMENTS}/{first['id']}", headers=h)
    assert (await client.get(f"{POSTS}/{post['id']}", headers=a)).json()[
        "accepted_comment_id"
    ] is None
    await client.put(url, json={"comment_id": second["id"]}, headers=a)
    cleared = await client.delete(url, headers=a)
    assert cleared.status_code == 200 and cleared.json()["accepted_answer"] is None


async def test_comment_rate_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    monkeypatch.setattr(settings, "COMMUNITY_COMMENT_LIMIT", 2)
    _, (_, a), (_, h), post = await _thread(client, db_session)
    for _ in range(2):
        await make_comment(client, h, post["id"])
    resp = await client.post(f"{POSTS}/{post['id']}/comments", json={"body": "Third"}, headers=h)
    assert resp.status_code == 429
    assert resp.json()["error"]["message"].startswith("Limit reached: 2 comments per minute.")


@on_pg
async def test_concurrent_comments_count_exactly(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, (_, a), _, post = await _thread(client, db_session)
    people = [await member(db_session, client, f"c{i}@example.com") for i in range(8)]
    results = await asyncio.gather(
        *(
            client.post(f"{POSTS}/{post['id']}/comments", json={"body": f"Hi {i}"}, headers=hd)
            for i, (_, hd) in enumerate(people)
        )
    )
    assert all(r.status_code == 201 for r in results)
    assert (await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))).comment_count == 8
