"""Step 10h: community moderation.

Covers: 401 on every route (no token, the other kind of token); space
moderators hiding and restoring posts and comments in their own space (the
reason the author sees, unpinning, comment counts, idempotency, audit rows
as the member), refusals (other members 403 / 404, another space's
moderator, own content SELF_ACTION, admin-hidden ADMIN_HIDDEN, removed
INVALID_STATE, validation and mass assignment), who sees hidden content,
the Reported tab (counts by category, rule names, no reporters, cursor),
the admin reported list, admin hide / restore / pin / lock (levels,
changed flag, take-over of a space hide, PIN_LIMIT, audit), revealing an
author (manager only, audited, rate limited), mutes (every write refused
with COMMUNITY_MUTED, reads / bookmarks / deletes allowed, one active mute,
1 hour to 30 days, lift, expired mutes replaced, levels), 15e removal and
an overturned appeal restoring the content, audited space-staff pin / lock
/ poll close, and on PostgreSQL a concurrent-mute race.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models.community import CommunityComment, CommunityMute, CommunityPost
from app.models.moderation import CaseType, ModerationCase
from app.models.user import UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    admin_with_session,
    clock,
)
from app.tests.community_helpers import (
    POSTS,
    C,
    make_comment,
    make_post,
    make_staff,
    member,
    spaces,
)
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.moderation_helpers import REPORTS, events

on_pg = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="needs real concurrency (PostgreSQL)"
)

AC = f"{ADMIN}/community"
MUTES = f"{AC}/mutes"
REASON = {"reason": "Breaks rule 2: no self-promotion"}
HIDE = {"reason": "Off-topic self-promotion"}
PHONE = "+91 98765 43210"
_ID = uuid.uuid4()

USER_ROUTES = [
    ("PUT", f"{POSTS}/{_ID}/hidden", HIDE),
    ("DELETE", f"{POSTS}/{_ID}/hidden", None),
    ("PUT", f"{C}/comments/{_ID}/hidden", HIDE),
    ("DELETE", f"{C}/comments/{_ID}/hidden", None),
    ("GET", f"{C}/reported?space=ask-community", None),
    ("POST", f"{C}/scan", {"content": "hello"}),
    ("GET", REPORTS, None),
]
ADMIN_ROUTES = [
    ("GET", f"{AC}/reported", None),
    ("POST", f"{AC}/posts/{_ID}/moderation", {**REASON, "action": "hide"}),
    ("POST", f"{AC}/comments/{_ID}/moderation", {**REASON, "action": "hide"}),
    ("POST", f"{AC}/author-lookups", {**REASON, "target_type": "post", "target_id": str(_ID)}),
    ("GET", MUTES, None),
    ("POST", MUTES, {**REASON, "user_id": str(_ID), "muted_until": "2099-01-01T00:00:00Z"}),
    ("POST", f"{MUTES}/{_ID}/lift", REASON),
]


def _until(**delta: float) -> str:
    return (datetime.now(UTC) + timedelta(**(delta or {"days": 1}))).isoformat()


async def _get(client: AsyncClient, path: str, headers: dict[str, str]) -> Any:
    return await client.get(path, headers=headers)


async def _row(db: AsyncSession, model: type, row_id: str) -> Any:
    return await db.get(model, uuid.UUID(row_id), populate_existing=True)


async def _case(db: AsyncSession, subject_id: str) -> ModerationCase:
    return (
        await db.execute(
            select(ModerationCase)
            .where(
                ModerationCase.subject_id == uuid.UUID(subject_id),
                ModerationCase.case_type == CaseType.user_report,
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


def _report(ttype: str, tid: str, category: str) -> dict[str, Any]:
    return {
        "target_type": ttype,
        "target_id": tid,
        "category": category,
        "description": "Please take a look at this one.",
    }


@pytest.mark.parametrize(("method", "path", "body"), USER_ROUTES)
async def test_member_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.request(method, path, json=body, headers=admin.headers)).status_code == 401


@pytest.mark.parametrize(("method", "path", "body"), ADMIN_ROUTES)
async def test_admin_routes_refuse_users(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    _, headers = await member(db_session, client, "asha@example.com")
    assert (await client.request(method, path, json=body, headers=headers)).status_code == 401


# ------------------------------------------------------------------ space staff


async def test_space_moderator_hides_and_restores_a_post(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    post = await make_post(client, author, s["ask-community"])
    assert (await client.put(f"{POSTS}/{post['id']}/pin", headers=mod_h)).status_code == 200

    resp = await client.put(f"{POSTS}/{post['id']}/hidden", json=HIDE, headers=mod_h)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "hidden" and body["pinned_at"] is None
    assert body["moderation_note"] == HIDE["reason"]
    # Idempotent: no second audit row.
    assert (
        await client.put(f"{POSTS}/{post['id']}/hidden", json=HIDE, headers=mod_h)
    ).status_code == 200

    seen = (await _get(client, f"{POSTS}/{post['id']}", author)).json()
    assert seen["status"] == "hidden" and seen["moderation_note"] == HIDE["reason"]
    assert (await _get(client, f"{POSTS}/{post['id']}", other)).status_code == 404
    feed = (await _get(client, f"{C}/feed?space=ask-community", other)).json()
    assert post["id"] not in {p["id"] for p in feed["items"] + feed["pinned"]}
    assert (await _get(client, f"{POSTS}/{post['id']}", mod_h)).json()["moderation_note"]

    row = await _row(db_session, CommunityPost, post["id"])
    assert row.moderated_via == "space" and row.moderated_by == mod.id

    hidden = await events(db_session, "community.post.hidden")
    assert len(hidden) == 1
    ev = hidden[0]
    assert (ev.actor_id, ev.actor_role, ev.source_app) == (mod.id, "member", "app")
    assert ev.permission == "community.space_staff" and ev.reason == HIDE["reason"]
    assert ev.before_state is not None and ev.after_state is not None
    assert ev.before_state["status"] == "published" and ev.after_state["status"] == "hidden"

    resp = await client.delete(f"{POSTS}/{post['id']}/hidden", headers=mod_h)
    assert resp.status_code == 200 and resp.json()["status"] == "published"
    assert resp.json()["moderation_note"] is None
    assert (await _get(client, f"{POSTS}/{post['id']}", other)).status_code == 200
    assert len(await events(db_session, "community.post.unhidden")) == 1
    # Pin and unpin by space staff are audited as the member too.
    pinned = await events(db_session, "community.post.pinned")
    assert len(pinned) == 1 and pinned[0].actor_role == "member"


async def test_space_moderation_refusals(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await spaces(db_session)
    author_user, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    other_mod, other_mod_h = await member(db_session, client, "omod@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    await make_staff(db_session, s["tools-stack"], other_mod)
    post = await make_post(client, author, s["ask-community"])
    mine = await make_post(client, mod_h, s["ask-community"])
    url = f"{POSTS}/{post['id']}/hidden"

    assert (await client.put(url, json=HIDE, headers=other)).status_code == 403
    assert (await client.put(url, json=HIDE, headers=other_mod_h)).status_code == 403
    assert (await client.put(url, json=HIDE, headers=author)).status_code == 403
    resp = await client.put(f"{POSTS}/{mine['id']}/hidden", json=HIDE, headers=mod_h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
    resp = await client.put(f"{POSTS}/{uuid.uuid4()}/hidden", json=HIDE, headers=mod_h)
    assert resp.status_code == 404
    for bad in (
        {},
        {"reason": "no"},
        {"reason": "   "},
        {"reason": "x" * 501},
        {**HIDE, "status": "removed"},
    ):
        assert (await client.put(url, json=bad, headers=mod_h)).status_code == 422, bad

    # Hidden: other members get 404 (not 403), so hidden content is not confirmed.
    assert (await client.put(url, json=HIDE, headers=mod_h)).status_code == 200
    assert (await client.delete(url, headers=other)).status_code == 404
    # A lounge post: an outsider moderator of another space gets 404.
    lounge = await make_post(client, author, s["founders-lounge"])
    _, mentor_mod = await member(db_session, client, "mm@example.com", roles=(UserRole.mentor,))
    assert (
        await client.put(f"{POSTS}/{lounge['id']}/hidden", json=HIDE, headers=mentor_mod)
    ).status_code == 404

    # Admin-hidden: the space moderator cannot undo or change it.
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    resp = await client.post(
        f"{AC}/posts/{post['id']}/moderation",
        json={**REASON, "action": "hide"},
        headers=support.headers,
    )
    assert resp.status_code == 200 and resp.json()["changed"] is True
    assert resp.json()["moderated_via"] == "admin"
    resp = await client.delete(url, headers=mod_h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "ADMIN_HIDDEN"
    resp = await client.put(url, json=HIDE, headers=mod_h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "ADMIN_HIDDEN"
    assert author_user.id is not None


async def test_hidden_comments_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    post = await make_post(client, other, s["ask-community"])
    c1 = await make_comment(client, author, post["id"])
    c2 = await make_comment(client, author, post["id"], body="Second thought on this.")
    assert (await _get(client, f"{POSTS}/{post['id']}", other)).json()["comment_count"] == 2

    resp = await client.put(f"{C}/comments/{c1['id']}/hidden", json=HIDE, headers=mod_h)
    assert resp.status_code == 200 and resp.json()["status"] == "hidden"
    assert resp.json()["moderation_note"] == HIDE["reason"]
    assert (await _get(client, f"{POSTS}/{post['id']}", other)).json()["comment_count"] == 1

    def ids(page: Any) -> set[str]:
        return {c["id"] for c in page.json()["items"]}

    assert ids(await _get(client, f"{POSTS}/{post['id']}/comments", other)) == {c2["id"]}
    mine = await _get(client, f"{POSTS}/{post['id']}/comments", author)
    assert ids(mine) == {c1["id"], c2["id"]}
    hidden_one = next(c for c in mine.json()["items"] if c["id"] == c1["id"])
    assert hidden_one["moderation_note"] == HIDE["reason"] and hidden_one["can_edit"] is False
    assert ids(await _get(client, f"{POSTS}/{post['id']}/comments", mod_h)) == {c1["id"], c2["id"]}
    # The author cannot edit it or vote on it, the others cannot reach it.
    resp = await client.patch(f"{C}/comments/{c1['id']}", json={"body": "edit"}, headers=author)
    assert resp.status_code == 404
    assert (
        await client.put(f"{C}/comments/{c1['id']}/reactions/helpful", headers=other)
    ).status_code == 404

    resp = await client.delete(f"{C}/comments/{c1['id']}/hidden", headers=mod_h)
    assert resp.status_code == 200 and resp.json()["status"] == "published"
    assert (await _get(client, f"{POSTS}/{post['id']}", other)).json()["comment_count"] == 2
    assert len(await events(db_session, "community.comment.hidden")) == 1
    assert len(await events(db_session, "community.comment.unhidden")) == 1

    # The author deleting a hidden comment does not take it off the count twice.
    await client.put(f"{C}/comments/{c2['id']}/hidden", json=HIDE, headers=mod_h)
    assert (await client.delete(f"{C}/comments/{c2['id']}", headers=author)).status_code == 204
    assert (await _get(client, f"{POSTS}/{post['id']}", other)).json()["comment_count"] == 1


# ------------------------------------------------------------------ reported lists


async def test_reported_tab_and_admin_list(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    _, r1 = await member(db_session, client, "reporter.one@example.com")
    _, r2 = await member(db_session, client, "reporter.two@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    post = await make_post(client, author, s["ask-community"])
    elsewhere = await make_post(client, author, s["tools-stack"])
    await client.post(REPORTS, json=_report("post", post["id"], "spam"), headers=r1)
    await client.post(REPORTS, json=_report("post", post["id"], "solicitation"), headers=r2)
    await client.post(REPORTS, json=_report("post", elsewhere["id"], "spam"), headers=r1)
    flagged = await make_comment(client, author, post["id"], body=f"Call me on {PHONE}")
    assert flagged["status"] == "flagged"

    resp = await _get(client, f"{C}/reported?space=ask-community", mod_h)
    assert resp.status_code == 200, resp.text
    items = resp.json()["items"]
    assert [i["target_id"] for i in items] == [flagged["id"], post["id"]]
    comment_item, post_item = items
    assert comment_item["target_type"] == "comment" and comment_item["rules"] == ["Phone number"]
    assert comment_item["report_count"] == 0 and comment_item["status"] == "flagged"
    assert post_item["report_count"] == 2
    assert {(c["category"], c["count"]) for c in post_item["categories"]} == {
        ("spam", 1),
        ("solicitation", 1),
    }
    assert post_item["severity"] == "medium" and post_item["author"]["display_name"]
    text = resp.text.lower()
    assert "reporter" not in text and "please take a look" not in text

    first = (await _get(client, f"{C}/reported?space=ask-community&limit=1", mod_h)).json()
    assert len(first["items"]) == 1 and first["next_cursor"]
    second = (
        await _get(
            client, f"{C}/reported?space=ask-community&limit=1&cursor={first['next_cursor']}", mod_h
        )
    ).json()
    assert [i["target_id"] for i in second["items"]] == [post["id"]]
    assert second["next_cursor"] is None

    assert (await _get(client, f"{C}/reported?space=ask-community", author)).status_code == 403
    assert (await _get(client, f"{C}/reported?space=tools-stack", mod_h)).status_code == 403
    assert (await _get(client, f"{C}/reported?space=nope", mod_h)).status_code == 404
    assert (await _get(client, f"{C}/reported", mod_h)).status_code == 422

    analyst = await admin_with_session(client, db_session, "analyst@example.com", "analyst")
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    assert (await _get(client, f"{AC}/reported", analyst.headers)).status_code == 403
    page = (await _get(client, f"{AC}/reported", support.headers)).json()
    assert page["total"] == 3 and all(i["case_ids"] for i in page["items"])
    page = (await _get(client, f"{AC}/reported?space=tools-stack", support.headers)).json()
    assert [i["target_id"] for i in page["items"]] == [elsewhere["id"]]
    page = (await _get(client, f"{AC}/reported?target_type=comment", support.headers)).json()
    assert [i["target_id"] for i in page["items"]] == [flagged["id"]]
    assert (await _get(client, f"{AC}/reported?space=nope", support.headers)).status_code == 404
    assert (
        await _get(client, f"{AC}/reported?target_type=user", support.headers)
    ).status_code == 422


# ------------------------------------------------------------------ admin actions


async def test_admin_post_and_comment_moderation(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    s = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    post = await make_post(client, author, s["ask-community"])
    other_post = await make_post(client, author, s["ask-community"])
    comment = await make_comment(client, mod_h, post["id"])
    analyst = await admin_with_session(client, db_session, "analyst@example.com", "analyst")
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    url = f"{AC}/posts/{post['id']}/moderation"

    def act(action: str) -> dict[str, Any]:
        return {**REASON, "action": action}

    assert (await client.post(url, json=act("lock"), headers=analyst.headers)).status_code == 403
    for bad in ({"action": "lock"}, act("delete"), {**act("lock"), "status": "removed"}):
        assert (await client.post(url, json=bad, headers=support.headers)).status_code == 422

    for action, field, value in (
        ("lock", "locked_at", True),
        ("unlock", "locked_at", False),
        ("pin", "pinned_at", True),
        ("unpin", "pinned_at", False),
    ):
        resp = await client.post(url, json=act(action), headers=support.headers)
        assert resp.status_code == 200, resp.text
        assert resp.json()["changed"] is True and (resp.json()[field] is not None) == value
        again = await client.post(url, json=act(action), headers=support.headers)
        assert again.json()["changed"] is False
    for action in ("locked", "unlocked", "pinned", "unpinned"):
        evs = await events(db_session, f"community.post.{action}")
        assert len(evs) == 1 and evs[0].actor_role == "support"
        assert evs[0].permission == "community.moderate"

    monkeypatch.setattr(settings, "COMMUNITY_PIN_LIMIT", 1)
    await client.post(url, json=act("pin"), headers=support.headers)
    resp = await client.post(
        f"{AC}/posts/{other_post['id']}/moderation", json=act("pin"), headers=support.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "PIN_LIMIT"

    # A space moderator's hide is taken over by an admin hide.
    await client.put(f"{POSTS}/{other_post['id']}/hidden", json=HIDE, headers=mod_h)
    resp = await client.post(
        f"{AC}/posts/{other_post['id']}/moderation", json=act("hide"), headers=support.headers
    )
    assert resp.json()["changed"] is True and resp.json()["moderated_via"] == "admin"
    assert resp.json()["removed_reason"] == REASON["reason"]
    resp = await client.post(
        f"{AC}/posts/{other_post['id']}/moderation", json=act("unhide"), headers=support.headers
    )
    assert resp.json()["status"] == "published"

    c_url = f"{AC}/comments/{comment['id']}/moderation"
    assert (await client.post(c_url, json=act("pin"), headers=support.headers)).status_code == 422
    resp = await client.post(c_url, json=act("hide"), headers=support.headers)
    assert resp.status_code == 200 and resp.json()["status"] == "hidden"
    assert (await _get(client, f"{POSTS}/{post['id']}", author)).json()["comment_count"] == 0
    resp = await client.post(c_url, json=act("unhide"), headers=support.headers)
    assert resp.json()["status"] == "published"
    assert (await _get(client, f"{POSTS}/{post['id']}", author)).json()["comment_count"] == 1
    assert (
        await client.post(
            f"{AC}/comments/{uuid.uuid4()}/moderation", json=act("hide"), headers=support.headers
        )
    ).status_code == 404


async def test_reveal_author(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    s = await spaces(db_session)
    author, h = await member(db_session, client, "asha@example.com", roles=(UserRole.jobseeker,))
    post = await make_post(client, h, s["hiring-careers"], is_anonymous=True)
    assert post["author"] is None
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    manager = await admin_with_session(client, db_session, "mgr@example.com", "manager")
    body = {**REASON, "target_type": "post", "target_id": post["id"]}
    assert (
        await client.post(f"{AC}/author-lookups", json=body, headers=support.headers)
    ).status_code == 403
    resp = await client.post(f"{AC}/author-lookups", json=body, headers=manager.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["author_id"] == str(author.id) and resp.json()["is_anonymous"] is True
    assert resp.json()["primary_email"] == "asha@example.com"
    evs = await events(db_session, "community.author.revealed")
    assert len(evs) == 1 and evs[0].category == "sensitive_access"
    assert evs[0].reason == REASON["reason"] and evs[0].actor_role == "manager"
    missing = {**body, "target_id": str(uuid.uuid4())}
    assert (
        await client.post(f"{AC}/author-lookups", json=missing, headers=manager.headers)
    ).status_code == 404
    assert (
        await client.post(
            f"{AC}/author-lookups",
            json={"target_type": "post", "target_id": post["id"]},
            headers=manager.headers,
        )
    ).status_code == 422

    monkeypatch.setattr(settings, "COMMUNITY_AUTHOR_LOOKUP_LIMIT", 1)
    other_mgr = await admin_with_session(client, db_session, "mgr2@example.com", "manager")
    assert (
        await client.post(f"{AC}/author-lookups", json=body, headers=other_mgr.headers)
    ).status_code == 200
    assert (
        await client.post(f"{AC}/author-lookups", json=body, headers=other_mgr.headers)
    ).status_code == 429


# ------------------------------------------------------------------ mutes


async def test_mutes(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await spaces(db_session)
    target, h = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    own_post = await make_post(client, h, s["ask-community"])
    other_post = await make_post(client, other, s["ask-community"])
    analyst = await admin_with_session(client, db_session, "analyst@example.com", "analyst")
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    body = {**REASON, "user_id": str(target.id), "muted_until": _until(days=3)}

    assert (await client.post(MUTES, json=body, headers=analyst.headers)).status_code == 403
    for bad in (
        {**body, "muted_until": _until(minutes=30)},
        {**body, "muted_until": _until(days=31)},
        {**body, "muted_until": "2099-01-01T00:00:00"},
        {**body, "lifted_at": _until()},
        {"user_id": str(target.id), "muted_until": _until()},
    ):
        assert (await client.post(MUTES, json=bad, headers=support.headers)).status_code == 422, bad
    resp = await client.post(
        MUTES, json={**body, "user_id": str(uuid.uuid4())}, headers=support.headers
    )
    assert resp.status_code == 404

    resp = await client.post(MUTES, json=body, headers=support.headers)
    assert resp.status_code == 201, resp.text
    mute = resp.json()
    assert mute["active"] is True and mute["user"]["id"] == str(target.id)
    assert mute["created_by"]["display_name"]
    resp = await client.post(MUTES, json=body, headers=support.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "ALREADY_MUTED"

    def muted(resp: Any) -> bool:
        return resp.status_code == 403 and resp.json()["error"]["code"] == "COMMUNITY_MUTED"

    from app.tests.community_helpers import post_body

    assert muted(await client.post(POSTS, json=post_body(s["ask-community"]), headers=h))
    assert muted(
        await client.patch(f"{POSTS}/{own_post['id']}", json={"title": "New title here"}, headers=h)
    )
    assert muted(
        await client.post(f"{POSTS}/{other_post['id']}/comments", json={"body": "hi"}, headers=h)
    )
    assert muted(await client.put(f"{POSTS}/{other_post['id']}/reactions/helpful", headers=h))
    assert muted(await client.put(f"{C}/spaces/tools-stack/membership", headers=h))
    # Reading, bookmarks, leaving and deleting your own content still work.
    assert (await _get(client, f"{POSTS}/{other_post['id']}", h)).status_code == 200
    assert (
        await client.put(f"{POSTS}/{other_post['id']}/reactions/bookmark", headers=h)
    ).status_code == 200
    assert (await client.delete(f"{POSTS}/{own_post['id']}", headers=h)).status_code == 204

    page = (await _get(client, f"{MUTES}?active=true", analyst.headers)).json()
    assert page["total"] == 1 and page["items"][0]["reason"] == REASON["reason"]
    assert (await _get(client, f"{MUTES}?user_id={target.id}", analyst.headers)).json()[
        "total"
    ] == 1
    assert len(await events(db_session, "community.mute.created")) == 1

    assert (
        await client.post(f"{MUTES}/{mute['id']}/lift", json=REASON, headers=analyst.headers)
    ).status_code == 403
    resp = await client.post(f"{MUTES}/{mute['id']}/lift", json=REASON, headers=support.headers)
    assert resp.status_code == 200 and resp.json()["active"] is False
    assert resp.json()["lifted_by"]["display_name"]
    resp = await client.post(f"{MUTES}/{mute['id']}/lift", json=REASON, headers=support.headers)
    assert resp.status_code == 409
    assert (
        await client.post(f"{MUTES}/{uuid.uuid4()}/lift", json=REASON, headers=support.headers)
    ).status_code == 404
    assert len(await events(db_session, "community.mute.lifted")) == 1
    assert (
        await client.put(f"{POSTS}/{other_post['id']}/reactions/helpful", headers=h)
    ).status_code == 200

    # An expired mute that was never lifted is closed when the next one is set.
    resp = await client.post(
        MUTES, json={**body, "muted_until": _until(hours=2)}, headers=support.headers
    )
    assert resp.status_code == 201
    second = resp.json()["id"]
    await db_session.execute(
        update(CommunityMute)
        .where(CommunityMute.id == uuid.UUID(second))
        .values(
            created_at=datetime.now(UTC) - timedelta(days=2),
            muted_until=datetime.now(UTC) - timedelta(days=1),
        )
    )
    await db_session.commit()
    assert (
        await client.put(f"{POSTS}/{other_post['id']}/reactions/helpful", headers=h)
    ).status_code == 200
    assert (await _get(client, f"{MUTES}?active=true", analyst.headers)).json()["total"] == 0
    resp = await client.post(MUTES, json=body, headers=support.headers)
    assert resp.status_code == 201
    old = await db_session.get(CommunityMute, uuid.UUID(second), populate_existing=True)
    assert old is not None and old.lifted_at is not None and old.lifted_by is None


async def test_muted_moderator_cannot_moderate(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    post = await make_post(client, author, s["ask-community"])
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    body = {**REASON, "user_id": str(mod.id), "muted_until": _until()}
    assert (await client.post(MUTES, json=body, headers=support.headers)).status_code == 201
    resp = await client.put(f"{POSTS}/{post['id']}/hidden", json=HIDE, headers=mod_h)
    assert resp.status_code == 403 and resp.json()["error"]["code"] == "COMMUNITY_MUTED"
    resp = await client.put(f"{POSTS}/{post['id']}/pin", headers=mod_h)
    assert resp.status_code == 403 and resp.json()["error"]["code"] == "COMMUNITY_MUTED"


# ------------------------------------------------------------------ 15e removal and appeals


async def test_removal_decision_and_overturned_appeal(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    _, rep = await member(db_session, client, "ravi@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    post = await make_post(client, author, s["ask-community"])
    comment = await make_comment(client, author, post["id"])
    await client.post(REPORTS, json=_report("post", post["id"], "solicitation"), headers=rep)
    await client.post(REPORTS, json=_report("comment", comment["id"], "spam"), headers=rep)
    m1 = await admin_with_session(client, db_session, "mgr1@example.com", "manager")
    m2 = await admin_with_session(client, db_session, "mgr2@example.com", "manager")
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    case = await _case(db_session, post["id"])
    c_case = await _case(db_session, comment["id"])

    resolve = f"{ADMIN}/moderation/cases/{case.id}/resolve"
    body = {**REASON, "action": "removed", "note": "Fundraising pitch in the open feed."}
    assert (await client.post(resolve, json=body, headers=support.headers)).status_code == 403
    resp = await client.post(resolve, json=body, headers=m1.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["enforcement"]["status_before"] == "published"
    seen = (await _get(client, f"{POSTS}/{post['id']}", author)).json()
    assert seen["status"] == "removed" and seen["moderation_note"] == body["note"]
    assert (await _get(client, f"{POSTS}/{post['id']}", rep)).status_code == 404
    resp = await client.put(f"{POSTS}/{post['id']}/hidden", json=HIDE, headers=mod_h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    resp = await client.post(
        f"{AC}/posts/{post['id']}/moderation",
        json={**REASON, "action": "unhide"},
        headers=support.headers,
    )
    assert resp.status_code == 409

    resp = await client.post(
        f"{ADMIN}/moderation/cases/{c_case.id}/resolve",
        json={**REASON, "action": "removed"},
        headers=m1.headers,
    )
    assert resp.status_code == 200
    row = await _row(db_session, CommunityComment, comment["id"])
    assert row.status == "removed" and row.removed_reason and row.moderated_via == "case"

    decisions = (await _get(client, "/api/v1/moderation/decisions", author)).json()
    assert {d["case_id"] for d in decisions["items"]} == {str(case.id), str(c_case.id)}
    assert (await _get(client, "/api/v1/moderation/decisions", rep)).json()["total"] == 0
    statement = "That was a question about our round, not a pitch. Please look again."
    resp = await client.post(
        "/api/v1/appeals", json={"case_id": str(case.id), "reason": statement}, headers=rep
    )
    assert resp.status_code == 404
    resp = await client.post(
        "/api/v1/appeals", json={"case_id": str(case.id), "reason": statement}, headers=author
    )
    assert resp.status_code == 201, resp.text
    appeal_id = resp.json()["id"]
    decide = f"{ADMIN}/appeals/{appeal_id}/decide"
    verdict = {**REASON, "outcome": "overturned", "decision_note": "Restored."}
    resp = await client.post(decide, json=verdict, headers=m1.headers)
    assert resp.status_code == 409  # the original decider
    resp = await client.post(decide, json=verdict, headers=m2.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["reversal"]["content_restored"] is True
    restored = (await _get(client, f"{POSTS}/{post['id']}", rep)).json()
    assert restored["status"] == "published" and restored["moderation_note"] is None


async def test_space_staff_poll_close_is_audited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    mod, mod_h = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, s["ask-community"], mod)
    poll = await make_post(
        client,
        author,
        s["ask-community"],
        post_type="poll",
        poll={"options": ["Yes", "No"], "closes_at": _until(days=2)},
    )
    own = await make_post(
        client,
        author,
        s["ask-community"],
        post_type="poll",
        poll={"options": ["A", "B"], "closes_at": _until(days=2)},
    )
    assert (await client.post(f"{POSTS}/{poll['id']}/poll/close", headers=mod_h)).status_code == 200
    assert (await client.post(f"{POSTS}/{own['id']}/poll/close", headers=author)).status_code == 200
    evs = await events(db_session, "community.poll.closed")
    assert len(evs) == 1 and str(evs[0].target_id) == poll["id"] and evs[0].actor_id == mod.id
    locked = await client.put(f"{POSTS}/{poll['id']}/lock", headers=mod_h)
    assert locked.status_code == 200
    assert len(await events(db_session, "community.post.locked")) == 1


# ------------------------------------------------------------------ PostgreSQL


@on_pg
async def test_concurrent_mutes_leave_one_active(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    target, _ = await member(db_session, client, "asha@example.com")
    s1 = await admin_with_session(client, db_session, "support1@example.com", "support")
    s2 = await admin_with_session(client, db_session, "support2@example.com", "support")
    body = {**REASON, "user_id": str(target.id), "muted_until": _until()}
    results = await asyncio.gather(
        client.post(MUTES, json=body, headers=s1.headers),
        client.post(MUTES, json=body, headers=s2.headers),
    )
    assert sorted(r.status_code for r in results) == [201, 409]
    engine = create_async_engine(TEST_DATABASE_URL)
    try:
        async with async_sessionmaker(engine)() as fresh:
            active = (
                (
                    await fresh.execute(
                        select(CommunityMute).where(
                            CommunityMute.user_id == target.id, CommunityMute.lifted_at.is_(None)
                        )
                    )
                )
                .scalars()
                .all()
            )
            assert len(active) == 1
    finally:
        await engine.dispose()
