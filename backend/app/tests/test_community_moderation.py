"""Step 10d tests: reports and moderation.

Covers, per AGENTS.md section 7 and the approved Step 10 plan (D7, D10,
D13, D14):

- pin (with the per-space cap and the ``pinned`` list of the first feed
  page) and lock (no comments or edits; helpful votes still work);
- hide / remove / restore posts and comments with a reason; hidden content
  is 404 or a placeholder for everyone but moderators; ``comment_count``
  and the accepted answer follow; only an admin brings back removed content;
- mute / ban on the member row: writes refused with their codes, a ban
  unfollows and blocks re-following, unfollowing keeps a restricted row,
  ``member_count`` counts following rows only, an expired mute stops
  applying, lifting a restriction does not re-follow;
- reports: severity from the category, one per reporter and target, never
  on your own content or on content you cannot see; the queue per moderated
  space (admins: all) with reporter, masked anonymous authors and a cursor;
  the ``reported`` feed tab with ``open_reports``; resolution closes every
  open report on the target and can hide it;
- D7 admin reveal of anonymous authors, audited;
- 403 for non-moderators and moderators of other spaces, 404 for hidden
  spaces, validation and mass assignment, 401 on every route, rate limits;
- every moderator / admin action writes an ``activity_events`` row;
- PostgreSQL only: concurrent duplicate reports and concurrent pins at the
  cap.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.activity import ActivityEvent
from app.models.community import (
    CommunityPost,
    CommunitySpace,
    CommunitySpaceMember,
    UserReport,
)
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.test_community_comments import _comment, _count, _thread
from app.tests.test_community_posts import ANON, OPEN, _post
from app.tests.test_community_spaces import API, LOUNGE, _admin, _space
from app.tests.test_session import _mentor, _signup

SLUG = str(OPEN["slug"])
ANON_SLUG = str(ANON["slug"])
LOUNGE_SLUG = str(LOUNGE["slug"])


async def _setup(client: AsyncClient, db: AsyncSession, tag: str) -> dict[str, dict]:
    """Admin, a moderator of the open space, a founder who posts, a reader."""
    admin = await _admin(client, db, f"admin-{tag}@c10d.dev")
    mod = await _signup(client, f"mod-{tag}@c10d.dev")
    founder = await _signup(client, f"founder-{tag}@c10d.dev")
    reader = await _signup(client, f"reader-{tag}@c10d.dev", role="jobseeker")
    space = await _space(client, admin, **OPEN)
    granted = await client.put(
        f"{API}/spaces/{space['id']}/moderators/{mod['id']}", headers=admin["headers"]
    )
    assert granted.status_code == 200, granted.text
    post = await _post(client, founder)
    return {
        "admin": admin,
        "mod": mod,
        "founder": founder,
        "reader": reader,
        "space": space,
        "post": post,
    }


async def _audits(db: AsyncSession, event_type: str) -> list[ActivityEvent]:
    return list(
        (
            await db.execute(select(ActivityEvent).where(ActivityEvent.event_type == event_type))
        ).scalars()
    )


async def _member(db: AsyncSession, space_id: str, user_id: str) -> CommunitySpaceMember | None:
    """Re-read the row (the API ran in another session)."""
    return (
        await db.execute(
            select(CommunitySpaceMember)
            .where(
                CommunitySpaceMember.space_id == uuid.UUID(space_id),
                CommunitySpaceMember.user_id == uuid.UUID(user_id),
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _member_count(db: AsyncSession, space_id: str) -> int:
    space = await db.get(CommunitySpace, uuid.UUID(space_id))
    assert space is not None
    await db.refresh(space)
    return space.member_count


def _in(days: float) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).isoformat()


# ------------------------------------------------------------------ pin / lock


async def test_pin_and_lock(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await _setup(client, db_session, "a")
    mod, founder, reader, post = s["mod"], s["founder"], s["reader"], s["post"]
    pin_url = f"{API}/posts/{post['id']}/pin"

    assert (await client.put(pin_url, headers=reader["headers"])).status_code == 403
    assert (await client.put(pin_url, headers=founder["headers"])).status_code == 403
    pinned = await client.put(pin_url, headers=mod["headers"])
    assert pinned.status_code == 200, pinned.text
    assert pinned.json()["is_pinned"] is True and pinned.json()["viewer_can_moderate"] is True
    assert (await client.put(pin_url, headers=mod["headers"])).status_code == 200  # idempotent
    assert len(await _audits(db_session, "community_post_moderated")) == 1

    # The first page of the space feed carries the pinned list; later pages
    # and cross-space feeds do not.
    other = await _post(client, founder, title="A second question about payouts")
    page = (await client.get(f"{API}/feed?space={SLUG}&limit=1", headers=reader["headers"])).json()
    assert [p["id"] for p in page["pinned"]] == [post["id"]]
    assert page["pinned"][0]["viewer_can_moderate"] is False
    assert page["pinned"][0]["removed_reason"] is None
    assert page["pinned"][0]["open_reports"] is None
    nxt = (
        await client.get(
            f"{API}/feed?space={SLUG}&limit=1&cursor={page['next_cursor']}",
            headers=reader["headers"],
        )
    ).json()
    assert nxt["pinned"] == []
    assert (await client.get(f"{API}/feed", headers=reader["headers"])).json()["pinned"] == []

    monkeypatch.setattr(get_settings(), "COMMUNITY_PIN_MAX", 1)
    capped = await client.put(f"{API}/posts/{other['id']}/pin", headers=mod["headers"])
    assert capped.status_code == 409 and capped.json()["error"]["code"] == "PIN_LIMIT_REACHED"
    unpinned = await client.delete(pin_url, headers=mod["headers"])
    assert unpinned.status_code == 200 and unpinned.json()["is_pinned"] is False
    assert (
        await client.put(f"{API}/posts/{other['id']}/pin", headers=mod["headers"])
    ).status_code == 200

    # Lock: no new comments, no edits by the post or comment author.
    comment = await _comment(client, reader, post["id"])
    lock_url = f"{API}/posts/{post['id']}/lock"
    assert (await client.put(lock_url, headers=founder["headers"])).status_code == 403
    locked = await client.put(lock_url, headers=mod["headers"])
    assert locked.status_code == 200 and locked.json()["is_locked"] is True
    read = (await client.get(f"{API}/posts/{post['id']}", headers=founder["headers"])).json()
    assert read["is_locked"] is True and read["can_edit"] is False
    blocked = await client.post(
        f"{API}/posts/{post['id']}/comments", json={"body": "Late"}, headers=reader["headers"]
    )
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "POST_LOCKED"
    edit = await client.patch(
        f"{API}/posts/{post['id']}", json={"title": "A new title here"}, headers=founder["headers"]
    )
    assert edit.status_code == 409 and edit.json()["error"]["code"] == "POST_LOCKED"
    cedit = await client.patch(
        f"{API}/comments/{comment['id']}", json={"body": "Edited"}, headers=reader["headers"]
    )
    assert cedit.status_code == 409
    thread = await _thread(client, reader, post["id"])
    assert thread["items"][0]["can_edit"] is False
    # Helpful votes and bookmarks still work on a locked post.
    for kind in ("helpful", "bookmark"):
        resp = await client.put(
            f"{API}/posts/{post['id']}/reactions/{kind}", headers=reader["headers"]
        )
        assert resp.status_code == 200, resp.text
    unlocked = await client.delete(lock_url, headers=mod["headers"])
    assert unlocked.status_code == 200 and unlocked.json()["is_locked"] is False
    await _comment(client, reader, post["id"])
    # pin, unpin, pin(other), lock, unlock
    assert len(await _audits(db_session, "community_post_moderated")) == 5


async def test_moderator_scope(client: AsyncClient, db_session: AsyncSession) -> None:
    """A moderator acts only in their own space; hidden spaces stay 404."""
    s = await _setup(client, db_session, "b")
    admin, mod, founder = s["admin"], s["mod"], s["founder"]
    await _space(client, admin, **ANON)
    elsewhere = await _post(client, founder, slug=ANON_SLUG)
    assert (
        await client.put(f"{API}/posts/{elsewhere['id']}/pin", headers=mod["headers"])
    ).status_code == 403
    assert (
        await client.put(
            f"{API}/posts/{elsewhere['id']}/moderation",
            json={"status": "hidden", "reason": "Spam"},
            headers=mod["headers"],
        )
    ).status_code == 403
    # Admins moderate everywhere.
    assert (
        await client.put(f"{API}/posts/{elsewhere['id']}/pin", headers=admin["headers"])
    ).status_code == 200

    await _space(client, admin, **LOUNGE)
    mentor = await _mentor(client, "mentor-b@c10d.dev")
    lounge_post = await _post(
        client, mentor, slug=LOUNGE_SLUG, post_type="discussion", title="Mentor-only topic"
    )
    for method, path in (
        ("put", f"/posts/{lounge_post['id']}/pin"),
        ("put", f"/posts/{lounge_post['id']}/lock"),
    ):
        resp = await getattr(client, method)(f"{API}{path}", headers=mod["headers"])
        assert resp.status_code == 404, (path, resp.text)
    resp = await client.get(f"{API}/spaces/{LOUNGE_SLUG}/restrictions", headers=mod["headers"])
    assert resp.status_code == 404
    unknown = await client.put(f"{API}/posts/{uuid.uuid4()}/lock", headers=mod["headers"])
    assert unknown.status_code == 404


# ------------------------------------------------------------------ hide / remove


async def test_hide_remove_restore_post(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await _setup(client, db_session, "c")
    admin, mod, founder, reader, post = (
        s["admin"],
        s["mod"],
        s["founder"],
        s["reader"],
        s["post"],
    )
    url = f"{API}/posts/{post['id']}/moderation"

    no_reason = await client.put(url, json={"status": "hidden"}, headers=mod["headers"])
    assert no_reason.status_code == 422
    assert no_reason.json()["error"]["details"][0]["loc"] == ["body", "reason"]
    blank = await client.put(url, json={"status": "hidden", "reason": "  "}, headers=mod["headers"])
    assert blank.status_code == 422
    for extra in ({"removed_reason": "x"}, {"pinned_at": _in(0)}, {"author_id": reader["id"]}):
        resp = await client.put(
            url, json={"status": "hidden", "reason": "Spam", **extra}, headers=mod["headers"]
        )
        assert resp.status_code == 422, extra
    # Authors cannot moderate through their own edit endpoint.
    sneaky = await client.patch(
        f"{API}/posts/{post['id']}", json={"status": "published"}, headers=founder["headers"]
    )
    assert sneaky.status_code == 422
    assert (
        await client.put(url, json={"status": "hidden", "reason": "x"}, headers=reader["headers"])
    ).status_code == 403

    hidden = await client.put(
        url, json={"status": "hidden", "reason": "Asks for fees"}, headers=mod["headers"]
    )
    assert hidden.status_code == 200, hidden.text
    assert hidden.json()["status"] == "hidden"
    assert hidden.json()["removed_reason"] == "Asks for fees"
    for who in (reader, founder):
        assert (
            await client.get(f"{API}/posts/{post['id']}", headers=who["headers"])
        ).status_code == 404
        feed = (await client.get(f"{API}/feed", headers=who["headers"])).json()
        assert post["id"] not in [p["id"] for p in feed["items"]]
    assert (await client.get(f"{API}/posts/{post['id']}", headers=mod["headers"])).json()[
        "status"
    ] == "hidden"
    # Moderators can still read the thread of a hidden post.
    assert (
        await client.get(f"{API}/posts/{post['id']}/comments", headers=mod["headers"])
    ).status_code == 200
    assert (
        await client.get(f"{API}/posts/{post['id']}/comments", headers=reader["headers"])
    ).status_code == 404

    restored = await client.put(url, json={"status": "published"}, headers=mod["headers"])
    assert restored.status_code == 200
    assert restored.json()["status"] == "published" and restored.json()["removed_reason"] is None
    assert (
        await client.get(f"{API}/posts/{post['id']}", headers=reader["headers"])
    ).status_code == 200

    removed = await client.put(
        url, json={"status": "removed", "reason": "Scam"}, headers=mod["headers"]
    )
    assert removed.status_code == 200 and removed.json()["status"] == "removed"
    for status in ("published", "hidden"):
        back = await client.put(
            url, json={"status": status, "reason": "Appeal"}, headers=mod["headers"]
        )
        assert back.status_code == 403, status
    assert (
        await client.put(url, json={"status": "published"}, headers=admin["headers"])
    ).status_code == 200
    events = await _audits(db_session, "community_post_moderated")
    assert [e.data["action"] for e in sorted(events, key=lambda e: e.id) if e.data] == [
        "hide",
        "restore",
        "remove",
        "restore",
    ]
    assert events[0].user_id == uuid.UUID(mod["id"])


async def test_comment_moderation(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await _setup(client, db_session, "d")
    admin, mod, founder, reader, post = (
        s["admin"],
        s["mod"],
        s["founder"],
        s["reader"],
        s["post"],
    )
    top = await _comment(client, reader, post["id"])
    reply = await _comment(client, founder, post["id"], body="Thanks", parent_id=top["id"])
    accepted = await client.put(
        f"{API}/posts/{post['id']}/accepted-comment",
        json={"comment_id": top["id"]},
        headers=founder["headers"],
    )
    assert accepted.status_code == 200
    assert await _count(db_session, post["id"]) == 2
    url = f"{API}/comments/{top['id']}/moderation"

    assert (
        await client.put(url, json={"status": "hidden", "reason": "x"}, headers=founder["headers"])
    ).status_code == 403
    assert (
        await client.put(url, json={"status": "hidden"}, headers=mod["headers"])
    ).status_code == 422
    hidden = await client.put(
        url, json={"status": "hidden", "reason": "Off topic"}, headers=mod["headers"]
    )
    assert hidden.status_code == 200, hidden.text
    assert hidden.json()["status"] == "hidden" and hidden.json()["body"]
    assert hidden.json()["removed_reason"] == "Off topic"
    assert await _count(db_session, post["id"]) == 1
    # Same request again changes nothing.
    await client.put(url, json={"status": "hidden", "reason": "Off topic"}, headers=mod["headers"])
    assert await _count(db_session, post["id"]) == 1
    read = (await client.get(f"{API}/posts/{post['id']}", headers=founder["headers"])).json()
    assert read["has_accepted_answer"] is False  # hiding the answer clears acceptance

    (item,) = (await _thread(client, reader, post["id"]))["items"]
    assert item["status"] == "hidden" and item["body"] is None and item["author"] is None
    assert item["removed_reason"] is None and item["can_edit"] is False
    assert item["replies"][0]["body"] == "Thanks"
    (mod_item,) = (await _thread(client, mod, post["id"]))["items"]
    assert mod_item["body"] and mod_item["removed_reason"] == "Off topic"
    # The author cannot edit, react to or reply under hidden content.
    assert (
        await client.patch(
            f"{API}/comments/{top['id']}", json={"body": "Back"}, headers=reader["headers"]
        )
    ).status_code == 404
    late = await client.post(
        f"{API}/posts/{post['id']}/comments",
        json={"body": "Reply", "parent_id": top["id"]},
        headers=founder["headers"],
    )
    assert late.status_code == 422
    assert (
        await client.put(
            f"{API}/comments/{top['id']}/reactions/helpful", headers=founder["headers"]
        )
    ).status_code == 404

    restored = await client.put(url, json={"status": "published"}, headers=mod["headers"])
    assert restored.status_code == 200 and restored.json()["removed_reason"] is None
    assert await _count(db_session, post["id"]) == 2

    rurl = f"{API}/comments/{reply['id']}/moderation"
    gone = await client.put(
        rurl, json={"status": "removed", "reason": "PII"}, headers=mod["headers"]
    )
    assert gone.status_code == 200
    assert await _count(db_session, post["id"]) == 1
    # removed -> hidden keeps it out of the count; only an admin can restore
    assert (
        await client.put(rurl, json={"status": "published"}, headers=mod["headers"])
    ).status_code == 403
    assert (
        await client.put(rurl, json={"status": "published"}, headers=admin["headers"])
    ).status_code == 200
    assert await _count(db_session, post["id"]) == 2
    assert len(await _audits(db_session, "community_comment_moderated")) == 4

    # A deleted comment is gone for moderation too.
    await client.delete(f"{API}/comments/{reply['id']}", headers=founder["headers"])
    assert (
        await client.put(rurl, json={"status": "hidden", "reason": "x"}, headers=mod["headers"])
    ).status_code == 404


# ------------------------------------------------------------------ mute / ban


async def test_mute_blocks_writes(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await _setup(client, db_session, "e")
    admin, mod, founder, reader, space, post = (
        s["admin"],
        s["mod"],
        s["founder"],
        s["reader"],
        s["space"],
        s["post"],
    )
    url = f"{API}/spaces/{SLUG}/restrictions/{reader['id']}"
    body = {"kind": "mute", "muted_until": _in(1), "reason": "Cooling off"}

    # Validation and who-may-act.
    cases: list[tuple[dict[str, object], str | None]] = [
        ({**body, "muted_until": _in(-1)}, "muted_until"),
        ({**body, "muted_until": _in(400)}, "muted_until"),
        ({"kind": "mute", "reason": "x"}, "muted_until"),
        ({"kind": "ban", "muted_until": _in(1), "reason": "x"}, "muted_until"),
        ({"kind": "mute", "muted_until": _in(1)}, "reason"),
        ({**body, "reason": "   "}, "reason"),
        ({**body, "kind": "shadowban"}, "kind"),
        ({**body, "banned_at": _in(0)}, None),
        ({**body, "is_following": False}, None),
    ]
    for payload, field in cases:
        resp = await client.put(url, json=payload, headers=mod["headers"])
        assert resp.status_code == 422, (payload, resp.text)
        if field is not None:
            assert resp.json()["error"]["details"][0]["loc"][-1] == field, payload
    assert (await client.put(url, json=body, headers=founder["headers"])).status_code == 403
    me = await client.put(
        f"{API}/spaces/{SLUG}/restrictions/{mod['id']}", json=body, headers=mod["headers"]
    )
    assert me.status_code == 422
    adm = await client.put(
        f"{API}/spaces/{SLUG}/restrictions/{admin['id']}", json=body, headers=mod["headers"]
    )
    assert adm.status_code == 403
    other_mod = await _signup(client, "mod2-e@c10d.dev")
    await client.put(
        f"{API}/spaces/{space['id']}/moderators/{other_mod['id']}", headers=admin["headers"]
    )
    peer = await client.put(
        f"{API}/spaces/{SLUG}/restrictions/{other_mod['id']}", json=body, headers=admin["headers"]
    )
    assert peer.status_code == 409 and peer.json()["error"]["code"] == "TARGET_IS_MODERATOR"
    missing = await client.put(
        f"{API}/spaces/{SLUG}/restrictions/{uuid.uuid4()}", json=body, headers=mod["headers"]
    )
    assert missing.status_code == 404

    muted = await client.put(url, json=body, headers=mod["headers"])
    assert muted.status_code == 200, muted.text
    assert muted.json()["restriction"] == "muted" and muted.json()["is_following"] is False
    assert muted.json()["user"]["id"] == reader["id"]

    write = await client.post(
        f"{API}/spaces/{SLUG}/posts",
        json={"post_type": "question", "title": "Muted question here", "content": "Body"},
        headers=reader["headers"],
    )
    assert write.status_code == 403 and write.json()["error"]["code"] == "MUTED_IN_SPACE"
    assert write.json()["error"]["details"]["muted_until"]
    comment = await client.post(
        f"{API}/posts/{post['id']}/comments", json={"body": "Hi"}, headers=reader["headers"]
    )
    assert comment.status_code == 403
    helpful = await client.put(
        f"{API}/posts/{post['id']}/reactions/helpful", headers=reader["headers"]
    )
    assert helpful.status_code == 403
    bookmark = await client.put(
        f"{API}/posts/{post['id']}/reactions/bookmark", headers=reader["headers"]
    )
    assert bookmark.status_code == 200  # bookmarks are private, not writes
    got = (await client.get(f"{API}/spaces/{SLUG}", headers=reader["headers"])).json()
    assert got["restriction"] == "muted" and got["can_post"] is False
    # A muted user can still read and follow.
    joined = await client.put(f"{API}/spaces/{SLUG}/membership", headers=reader["headers"])
    assert joined.status_code == 200 and joined.json()["is_joined"] is True

    listed = (await client.get(f"{API}/spaces/{SLUG}/restrictions", headers=mod["headers"])).json()
    assert [i["user"]["id"] for i in listed["items"]] == [reader["id"]] and listed["total"] == 1
    assert (
        await client.get(f"{API}/spaces/{SLUG}/restrictions", headers=reader["headers"])
    ).status_code == 403

    # An expired mute stops applying without anyone lifting it.
    row = await _member(db_session, space["id"], reader["id"])
    assert row is not None
    row.muted_until = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()
    await _comment(client, reader, post["id"])
    got = (await client.get(f"{API}/spaces/{SLUG}", headers=reader["headers"])).json()
    assert got["restriction"] is None
    assert len(await _audits(db_session, "community_member_restricted")) == 1


async def test_ban_unfollow_and_member_count(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await _setup(client, db_session, "f")
    mod, reader, founder, space, post = (
        s["mod"],
        s["reader"],
        s["founder"],
        s["space"],
        s["post"],
    )
    sid = space["id"]
    assert (
        await client.put(f"{API}/spaces/{SLUG}/membership", headers=reader["headers"])
    ).status_code == 200
    base = await _member_count(db_session, sid)

    # 10a change: unfollowing while muted keeps the row (and the mute).
    mute = {"kind": "mute", "muted_until": _in(2), "reason": "Heated thread"}
    url = f"{API}/spaces/{SLUG}/restrictions/{reader['id']}"
    assert (await client.put(url, json=mute, headers=mod["headers"])).status_code == 200
    assert await _member_count(db_session, sid) == base  # a mute keeps the follow
    assert (
        await client.delete(f"{API}/spaces/{SLUG}/membership", headers=reader["headers"])
    ).status_code == 204
    row = await _member(db_session, sid, reader["id"])
    assert row is not None and row.is_following is False and row.muted_until is not None
    assert await _member_count(db_session, sid) == base - 1
    got = (await client.get(f"{API}/spaces/{SLUG}", headers=reader["headers"])).json()
    assert got["is_joined"] is False and got["restriction"] == "muted"
    following = (await client.get(f"{API}/spaces?joined=true", headers=reader["headers"])).json()
    assert SLUG not in [i["slug"] for i in following["items"]]
    feed = (await client.get(f"{API}/feed?tab=following", headers=reader["headers"])).json()
    assert feed["items"] == []
    # Following again reuses the row.
    rejoin = await client.put(f"{API}/spaces/{SLUG}/membership", headers=reader["headers"])
    assert rejoin.json()["is_joined"] is True
    assert await _member_count(db_session, sid) == base

    # A ban replaces the mute and unfollows.
    banned = await client.put(
        url, json={"kind": "ban", "reason": "Repeated scams"}, headers=mod["headers"]
    )
    assert banned.status_code == 200, banned.text
    assert banned.json()["restriction"] == "banned" and banned.json()["muted_until"] is None
    assert banned.json()["is_following"] is False
    assert await _member_count(db_session, sid) == base - 1
    rejoin = await client.put(f"{API}/spaces/{SLUG}/membership", headers=reader["headers"])
    assert rejoin.status_code == 403 and rejoin.json()["error"]["code"] == "BANNED_FROM_SPACE"
    write = await client.post(
        f"{API}/posts/{post['id']}/comments", json={"body": "Hi"}, headers=reader["headers"]
    )
    assert write.status_code == 403 and write.json()["error"]["code"] == "BANNED_FROM_SPACE"
    # Leaving again is a no-op; the ban stays.
    assert (
        await client.delete(f"{API}/spaces/{SLUG}/membership", headers=reader["headers"])
    ).status_code == 204
    assert await _member_count(db_session, sid) == base - 1
    # A banned user still reads the space.
    assert (
        await client.get(f"{API}/posts/{post['id']}", headers=reader["headers"])
    ).status_code == 200
    # A restricted user cannot be made a moderator.
    grant = await client.put(
        f"{API}/spaces/{sid}/moderators/{reader['id']}", headers=s["admin"]["headers"]
    )
    assert grant.status_code == 422

    # Lifting the ban deletes the restriction-only row; no re-follow.
    assert (await client.delete(url, headers=mod["headers"])).status_code == 204
    assert (await client.delete(url, headers=mod["headers"])).status_code == 204  # idempotent
    assert await _member(db_session, sid, reader["id"]) is None
    assert await _member_count(db_session, sid) == base - 1
    await _comment(client, reader, post["id"])
    assert len(await _audits(db_session, "community_member_unrestricted")) == 1

    # Banning a user who never followed: a non-following row, count untouched.
    outsider = founder
    ban2 = await client.put(
        f"{API}/spaces/{SLUG}/restrictions/{outsider['id']}",
        json={"kind": "ban", "reason": "Spam"},
        headers=mod["headers"],
    )
    assert ban2.status_code == 200
    assert await _member_count(db_session, sid) == base - 1
    following_rows = (
        await db_session.execute(
            select(func.count()).where(
                CommunitySpaceMember.space_id == uuid.UUID(sid),
                CommunitySpaceMember.is_following.is_(True),
            )
        )
    ).scalar_one()
    assert following_rows == await _member_count(db_session, sid)


# ------------------------------------------------------------------ reports


async def test_create_report(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await _setup(client, db_session, "g")
    admin, founder, reader, post = s["admin"], s["founder"], s["reader"], s["post"]
    body = {"target_type": "post", "target_id": post["id"], "category": "upfront_fee_scam"}

    made = await client.post(f"{API}/reports", json=body, headers=reader["headers"])
    assert made.status_code == 201, made.text
    data = made.json()
    assert data["severity"] == "critical" and data["status"] == "open"
    assert data["reporter"] is None and data["target"]["id"] == post["id"]
    assert data["space"]["slug"] == SLUG
    dup = await client.post(
        f"{API}/reports", json={**body, "category": "spam_commercial"}, headers=reader["headers"]
    )
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "ALREADY_REPORTED"
    own = await client.post(f"{API}/reports", json=body, headers=founder["headers"])
    assert own.status_code == 422
    assert own.json()["error"]["details"][0]["loc"] == ["body", "target_id"]

    for bad in (
        {**body, "severity": "info"},
        {**body, "status": "dismissed"},
        {**body, "reporter_id": founder["id"]},
        {**body, "space_id": str(uuid.uuid4())},
        {**body, "category": "other"},
        {**body, "target_type": "user"},
        {**body, "description": "x" * 1001},
        {"target_type": "post", "category": "spam_commercial"},
    ):
        resp = await client.post(f"{API}/reports", json=bad, headers=admin["headers"])
        assert resp.status_code == 422, bad

    # Comments: severity from the category.
    comment = await _comment(client, founder, post["id"], body="DM me your Aadhaar")
    c = await client.post(
        f"{API}/reports",
        json={
            "target_type": "comment",
            "target_id": comment["id"],
            "category": "pii_harvesting",
            "description": "  Asks for Aadhaar  ",
        },
        headers=reader["headers"],
    )
    assert c.status_code == 201, c.text
    assert c.json()["severity"] == "high" and c.json()["description"] == "Asks for Aadhaar"
    assert c.json()["target"]["post_id"] == post["id"] and c.json()["target"]["title"]

    # Content the reporter cannot see: 404, never a leak.
    await _space(client, admin, **LOUNGE)
    mentor = await _mentor(client, "mentor-g@c10d.dev")
    lounge = await _post(
        client, mentor, slug=LOUNGE_SLUG, post_type="discussion", title="Mentor-only topic"
    )
    for target in (lounge["id"], str(uuid.uuid4())):
        resp = await client.post(
            f"{API}/reports", json={**body, "target_id": target}, headers=reader["headers"]
        )
        assert resp.status_code == 404
    # A comment id passed as a post is not found either.
    wrong = await client.post(
        f"{API}/reports", json={**body, "target_id": comment["id"]}, headers=reader["headers"]
    )
    assert wrong.status_code == 404

    monkeypatch.setattr(get_settings(), "COMMUNITY_REPORT_LIMIT", 1)
    other = await _post(client, founder, title="Another question for rate limits")
    first = await client.post(
        f"{API}/reports", json={**body, "target_id": other["id"]}, headers=admin["headers"]
    )
    assert first.status_code == 201
    second = await client.post(
        f"{API}/reports",
        json={**body, "target_id": comment["id"], "target_type": "comment"},
        headers=admin["headers"],
    )
    assert second.status_code == 429


async def test_report_queue_and_resolution(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await _setup(client, db_session, "h")
    admin, mod, founder, reader, post = (
        s["admin"],
        s["mod"],
        s["founder"],
        s["reader"],
        s["post"],
    )
    await _space(client, admin, **ANON)
    anon = await _post(client, founder, slug=ANON_SLUG, is_anonymous=True)
    other = await _signup(client, "other-h@c10d.dev")

    async def report(who: dict, target: str, category: str = "spam_commercial") -> dict:
        resp = await client.post(
            f"{API}/reports",
            json={"target_type": "post", "target_id": target, "category": category},
            headers=who["headers"],
        )
        assert resp.status_code == 201, resp.text
        return resp.json()

    r1 = await report(reader, post["id"])
    r2 = await report(other, post["id"], "harassment_abuse")
    r3 = await report(reader, anon["id"])

    # Moderator: only their space; the reporter is shown.
    queue = (await client.get(f"{API}/reports", headers=mod["headers"])).json()
    assert [i["id"] for i in queue["items"]] == [r2["id"], r1["id"]]
    assert queue["items"][1]["reporter"]["id"] == reader["id"]
    assert queue["items"][0]["target"]["author"]["id"] == founder["id"]
    page1 = (await client.get(f"{API}/reports?limit=1", headers=mod["headers"])).json()
    page2 = (
        await client.get(
            f"{API}/reports?limit=1&cursor={page1['next_cursor']}", headers=mod["headers"]
        )
    ).json()
    assert [i["id"] for i in page1["items"] + page2["items"]] == [r2["id"], r1["id"]]
    assert page2["next_cursor"] is None
    stale = await client.get(
        f"{API}/reports?status=dismissed&cursor={page1['next_cursor']}", headers=mod["headers"]
    )
    assert stale.status_code == 422
    # Admin: every space; anonymous authors stay masked (D7).
    every = (await client.get(f"{API}/reports", headers=admin["headers"])).json()
    assert {i["id"] for i in every["items"]} == {r1["id"], r2["id"], r3["id"]}
    masked = next(i for i in every["items"] if i["id"] == r3["id"])
    assert masked["target"]["author"] is None and masked["target"]["is_anonymous"] is True
    for who, query, code in (
        (reader, "", 403),
        (founder, "", 403),
        (mod, f"?space={ANON_SLUG}", 403),
        (mod, "?space=nope", 404),
        (mod, "?status=closed", 422),
    ):
        resp = await client.get(f"{API}/reports{query}", headers=who["headers"])
        assert resp.status_code == code, (query, resp.text)

    # The reported tab, with open_reports for moderators.
    tab = (await client.get(f"{API}/feed?tab=reported", headers=mod["headers"])).json()
    assert [p["id"] for p in tab["items"]] == [post["id"]]
    assert tab["items"][0]["open_reports"] == 2
    tab = (await client.get(f"{API}/feed?tab=reported", headers=admin["headers"])).json()
    assert {p["id"] for p in tab["items"]} == {post["id"], anon["id"]}

    # Resolution rules.
    rurl = f"{API}/reports/{r1['id']}/resolution"
    for bad in (
        {"status": "open"},
        {"status": "dismissed", "target_action": "hide", "reason": "x"},
        {"status": "actioned", "target_action": "hide"},
        {"status": "actioned", "target_action": "ban", "reason": "x"},
        {"status": "actioned", "resolved_by": admin["id"]},
    ):
        resp = await client.put(rurl, json=bad, headers=mod["headers"])
        assert resp.status_code == 422, (bad, resp.text)
    for who in (reader, founder):
        resp = await client.put(rurl, json={"status": "dismissed"}, headers=who["headers"])
        assert resp.status_code == 404
    assert (
        await client.put(
            f"{API}/reports/{r3['id']}/resolution",
            json={"status": "dismissed"},
            headers=mod["headers"],
        )
    ).status_code == 404
    assert (
        await client.put(
            f"{API}/reports/{uuid.uuid4()}/resolution",
            json={"status": "dismissed"},
            headers=mod["headers"],
        )
    ).status_code == 404

    # Actioned with hide: the post is hidden, BOTH open reports close.
    done = await client.put(
        rurl,
        json={"status": "actioned", "target_action": "hide", "reason": "Fee scam"},
        headers=mod["headers"],
    )
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "actioned" and done.json()["resolved_at"]
    assert done.json()["target"]["status"] == "hidden"
    rows = list(
        (
            await db_session.execute(
                select(UserReport).where(UserReport.target_id == uuid.UUID(post["id"]))
            )
        ).scalars()
    )
    for row in rows:
        await db_session.refresh(row)
    assert {r.status for r in rows} == {"actioned"}
    assert {r.resolved_by for r in rows} == {uuid.UUID(mod["id"])}
    hidden = await db_session.get(CommunityPost, uuid.UUID(post["id"]))
    assert hidden is not None
    await db_session.refresh(hidden)
    assert hidden.status == "hidden" and hidden.removed_reason == "Fee scam"
    again = await client.put(rurl, json={"status": "dismissed"}, headers=mod["headers"])
    assert again.status_code == 409 and again.json()["error"]["code"] == "REPORT_ALREADY_RESOLVED"
    assert (
        await client.get(f"{API}/posts/{post['id']}", headers=reader["headers"])
    ).status_code == 404
    queue = (await client.get(f"{API}/reports", headers=mod["headers"])).json()
    assert queue["items"] == []
    closed = (await client.get(f"{API}/reports?status=actioned", headers=mod["headers"])).json()
    assert {i["id"] for i in closed["items"]} == {r1["id"], r2["id"]}
    tab = (await client.get(f"{API}/feed?tab=reported", headers=mod["headers"])).json()
    assert tab["items"] == []

    # Admin dismisses the other space's report.
    dismissed = await client.put(
        f"{API}/reports/{r3['id']}/resolution",
        json={"status": "dismissed"},
        headers=admin["headers"],
    )
    assert dismissed.status_code == 200 and dismissed.json()["target"]["status"] == "published"
    resolved = await _audits(db_session, "community_report_resolved")
    assert len(resolved) == 2
    assert any(e.data and e.data["closed"] == 2 for e in resolved)
    moderated = await _audits(db_session, "community_post_moderated")
    assert len(moderated) == 1 and moderated[0].data
    assert moderated[0].data["report_id"] == r1["id"]


# ------------------------------------------------------------------ D7 reveal


async def test_admin_reveals_anonymous_author(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await _setup(client, db_session, "i")
    admin, mod, founder, reader, post = (
        s["admin"],
        s["mod"],
        s["founder"],
        s["reader"],
        s["post"],
    )
    await _space(client, admin, **ANON)
    anon = await _post(client, founder, slug=ANON_SLUG, is_anonymous=True)
    anon_comment = await _comment(client, reader, anon["id"], is_anonymous=True)
    url = f"{API}/posts/{anon['id']}/author-reveal"

    for who in (mod, founder, reader):
        resp = await client.post(url, json={"reason": "Fraud check"}, headers=who["headers"])
        assert resp.status_code == 403
    for bad in ({}, {"reason": " "}, {"reason": "ok", "author_id": reader["id"]}):
        assert (await client.post(url, json=bad, headers=admin["headers"])).status_code == 422, bad
    revealed = await client.post(
        url, json={"reason": "Scam investigation #12"}, headers=admin["headers"]
    )
    assert revealed.status_code == 200, revealed.text
    assert revealed.json()["id"] == founder["id"]
    c = await client.post(
        f"{API}/comments/{anon_comment['id']}/author-reveal",
        json={"reason": "Harassment report"},
        headers=admin["headers"],
    )
    assert c.status_code == 200 and c.json()["id"] == reader["id"]
    not_anon = await client.post(
        f"{API}/posts/{post['id']}/author-reveal", json={"reason": "x"}, headers=admin["headers"]
    )
    assert not_anon.status_code == 409 and not_anon.json()["error"]["code"] == "NOT_ANONYMOUS"
    assert (
        await client.post(
            f"{API}/posts/{uuid.uuid4()}/author-reveal",
            json={"reason": "x"},
            headers=admin["headers"],
        )
    ).status_code == 404
    events = await _audits(db_session, "community_author_revealed")
    assert len(events) == 2
    post_event = next(e for e in events if e.entity_type == "community_post")
    assert post_event.user_id == uuid.UUID(admin["id"])
    assert post_event.data == {"author_id": founder["id"], "reason": "Scam investigation #12"}
    # Still masked everywhere else, even for the admin.
    read = (await client.get(f"{API}/posts/{anon['id']}", headers=admin["headers"])).json()
    assert read["author"] is None


# ------------------------------------------------------------------ auth / openapi


async def test_moderation_routes_require_auth(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for method, path in (
        ("put", f"/posts/{some}/pin"),
        ("delete", f"/posts/{some}/pin"),
        ("put", f"/posts/{some}/lock"),
        ("delete", f"/posts/{some}/lock"),
        ("put", f"/posts/{some}/moderation"),
        ("put", f"/comments/{some}/moderation"),
        ("get", f"/spaces/{SLUG}/restrictions"),
        ("put", f"/spaces/{SLUG}/restrictions/{some}"),
        ("delete", f"/spaces/{SLUG}/restrictions/{some}"),
        ("post", "/reports"),
        ("get", "/reports"),
        ("put", f"/reports/{some}/resolution"),
        ("post", f"/posts/{some}/author-reveal"),
        ("post", f"/comments/{some}/author-reveal"),
    ):
        kwargs: dict[str, object] = {"json": {}} if method in ("post", "put") else {}
        resp = await getattr(client, method)(f"{API}{path}", **kwargs)
        assert resp.status_code == 401, (method, path, resp.status_code)


async def test_openapi_lists_moderation_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    p = "/api/v1/community"
    assert set(paths[f"{p}/posts/{{post_id}}/pin"]) == {"put", "delete"}
    assert set(paths[f"{p}/posts/{{post_id}}/lock"]) == {"put", "delete"}
    assert set(paths[f"{p}/posts/{{post_id}}/moderation"]) == {"put"}
    assert set(paths[f"{p}/comments/{{comment_id}}/moderation"]) == {"put"}
    assert set(paths[f"{p}/spaces/{{slug}}/restrictions"]) == {"get"}
    assert set(paths[f"{p}/spaces/{{slug}}/restrictions/{{user_id}}"]) == {"put", "delete"}
    assert set(paths[f"{p}/reports"]) == {"get", "post"}
    assert set(paths[f"{p}/reports/{{report_id}}/resolution"]) == {"put"}
    assert set(paths[f"{p}/posts/{{post_id}}/author-reveal"]) == {"post"}
    assert set(paths[f"{p}/comments/{{comment_id}}/author-reveal"]) == {"post"}


# ------------------------------------------------------------------ PostgreSQL


@pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="requires real concurrent transactions"
)
async def test_concurrent_reports_and_pins(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await _setup(client, db_session, "z")
    mod, founder, reader, post = s["mod"], s["founder"], s["reader"], s["post"]
    body = {"target_type": "post", "target_id": post["id"], "category": "spam_commercial"}
    same = await asyncio.gather(
        *(client.post(f"{API}/reports", json=body, headers=reader["headers"]) for _ in range(5))
    )
    assert sorted(r.status_code for r in same) == [201, 409, 409, 409, 409]
    count = (
        await db_session.execute(
            select(func.count()).where(UserReport.target_id == uuid.UUID(post["id"]))
        )
    ).scalar_one()
    assert count == 1

    monkeypatch.setattr(get_settings(), "COMMUNITY_PIN_MAX", 1)
    posts = [await _post(client, founder, title=f"Pin race question {i}") for i in range(4)]
    pins = await asyncio.gather(
        *(client.put(f"{API}/posts/{p['id']}/pin", headers=mod["headers"]) for p in posts)
    )
    assert sorted(r.status_code for r in pins) == [200, 409, 409, 409]
    pinned = (
        await db_session.execute(
            select(func.count()).where(
                CommunityPost.space_id == uuid.UUID(s["space"]["id"]),
                CommunityPost.pinned_at.is_not(None),
            )
        )
    ).scalar_one()
    assert pinned == 1
