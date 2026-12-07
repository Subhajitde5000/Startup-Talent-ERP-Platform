"""Step 10h: hide / remove / restore, reported queues, audit logging.

Covers: the moderator trio on posts and comments (status transitions,
reason validation, 409 on no-ops), authorization (member 403, moderator
of another space 403, foreign lounge 404, 401), the D5 author view of
hidden/removed posts, feed/list exclusion, the audit rows (actor_role
``moderator``, source_app ``web``, category ``moderation``) including
the pin/lock retrofit, the moderator and admin reported queues (scoping,
anonymous masking) and the 15e case resolution ``removed`` on a post.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.community import SpaceRole
from app.models.moderation import ModerationCase
from app.models.user import UserRole
from app.tests.admin_helpers import admin_with_session
from app.tests.community_helpers import (
    COMMUNITY,
    POSTS,
    add_member,
    make_comment,
    make_post,
    make_space,
)
from app.tests.verification_helpers import make_user, user_headers

pytestmark = pytest.mark.asyncio

COMMENTS = f"{COMMUNITY}/comments"
REPORTED = f"{COMMUNITY}/moderation/reported"
ADMIN_REPORTED = "/api/v1/admin/community/reported"
REPORTS = "/api/v1/reports"


async def _mod_headers(client, db_session, space, email="mod@test.in"):
    mod = await make_user(db_session, email, roles=(UserRole.mentor,))
    await add_member(db_session, space, mod, role_in_space=SpaceRole.moderator)
    return await user_headers(client, email)


async def _audit_rows(db_session: AsyncSession, action: str) -> list[AuditEvent]:
    return list(
        (
            await db_session.execute(select(AuditEvent).where(AuditEvent.action == action))
        ).scalars()
    )


# ------------------------------------------------------------------- posts


async def test_hide_and_restore_post(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    mod = await _mod_headers(client, db_session, space)
    reader = await user_headers(client, "author@test.in")

    resp = await client.post(f"{POSTS}/{post.id}/hide", headers=mod)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "hidden"

    # Hidden: out of the feed, 404 for non-authors via the normal read.
    feed = (await client.get(f"{COMMUNITY}/feed", headers=mod)).json()
    assert all(p["id"] != str(post.id) for p in feed["items"])

    # Hiding again is a 409.
    resp = await client.post(f"{POSTS}/{post.id}/hide", headers=mod)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "INVALID_STATE"

    resp = await client.post(f"{POSTS}/{post.id}/restore", headers=mod)
    assert resp.status_code == 200
    assert resp.json()["status"] == "published"
    assert (await client.get(f"{POSTS}/{post.id}", headers=reader)).status_code == 200

    hidden_rows = await _audit_rows(db_session, "community.post.hidden")
    restored_rows = await _audit_rows(db_session, "community.post.restored")
    assert len(hidden_rows) == 1 and len(restored_rows) == 1
    row = hidden_rows[0]
    assert row.actor_role == "moderator"
    assert row.source_app == "web"
    assert row.category == "moderation"
    assert row.target_type == "community_post"
    assert row.target_id == post.id


async def test_remove_post_with_reason_author_view(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "reader@test.in", roles=(UserRole.jobseeker,))
    mod = await _mod_headers(client, db_session, space)
    author_h = await user_headers(client, "author@test.in")
    reader_h = await user_headers(client, "reader@test.in")

    # Reason is mandatory and validated.
    assert (
        await client.post(f"{POSTS}/{post.id}/remove", json={}, headers=mod)
    ).status_code == 422
    assert (
        await client.post(f"{POSTS}/{post.id}/remove", json={"reason": "x"}, headers=mod)
    ).status_code == 422

    resp = await client.post(
        f"{POSTS}/{post.id}/remove",
        json={"reason": "Solicitation of investment in an open feed."},
        headers=mod,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "removed"

    # Plan D5: the author still sees it, with status and reason...
    resp = await client.get(f"{POSTS}/{post.id}", headers=author_h)
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "removed"
    assert body["removed_reason"] == "Solicitation of investment in an open feed."
    # ...everyone else gets a 404.
    assert (await client.get(f"{POSTS}/{post.id}", headers=reader_h)).status_code == 404

    # Restore clears the reason.
    resp = await client.post(f"{POSTS}/{post.id}/restore", headers=mod)
    assert resp.json()["removed_reason"] is None
    removed_rows = await _audit_rows(db_session, "community.post.removed")
    assert removed_rows[0].reason == "Solicitation of investment in an open feed."


async def test_moderation_authorization(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    other_space = await make_space(db_session, "other-space")
    lounge = await make_space(db_session, "founders-lounge", allowed_roles=(UserRole.startup,))
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    lounge_post = await make_post(db_session, lounge, author)

    # A plain member of the space: 403.
    member = await make_user(db_session, "member@test.in", roles=(UserRole.jobseeker,))
    await add_member(db_session, space, member)
    member_h = await user_headers(client, "member@test.in")
    assert (await client.post(f"{POSTS}/{post.id}/hide", headers=member_h)).status_code == 403

    # A moderator of a different space: 403 (same-visibility IDOR).
    other_mod = await _mod_headers(client, db_session, other_space, "othermod@test.in")
    assert (await client.post(f"{POSTS}/{post.id}/hide", headers=other_mod)).status_code == 403

    # Content in a lounge the moderator cannot even see: 404, not 403.
    assert (
        await client.post(f"{POSTS}/{lounge_post.id}/hide", headers=other_mod)
    ).status_code == 404

    # Signed out: 401.
    assert (await client.post(f"{POSTS}/{post.id}/hide")).status_code == 401

    # The author of the post is not a moderator either.
    author_h = await user_headers(client, "author@test.in")
    assert (await client.post(f"{POSTS}/{post.id}/hide", headers=author_h)).status_code == 403


# ---------------------------------------------------------------- comments


async def test_comment_moderation_trio(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    comment = await make_comment(db_session, post, author)
    mod = await _mod_headers(client, db_session, space)
    author_h = await user_headers(client, "author@test.in")

    resp = await client.post(f"{COMMENTS}/{comment.id}/hide", headers=mod)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "hidden"

    # Hidden comments leave the public list.
    listing = (await client.get(f"{POSTS}/{post.id}/comments", headers=author_h)).json()
    assert all(c["id"] != str(comment.id) for c in listing["items"])

    resp = await client.post(
        f"{COMMENTS}/{comment.id}/remove", json={"reason": "Harassment."}, headers=mod
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "removed"

    resp = await client.post(f"{COMMENTS}/{comment.id}/restore", headers=mod)
    assert resp.status_code == 200
    assert resp.json()["status"] == "published"

    for action in (
        "community.comment.hidden",
        "community.comment.removed",
        "community.comment.restored",
    ):
        rows = await _audit_rows(db_session, action)
        assert len(rows) == 1, action
        assert rows[0].target_type == "community_comment"
    removed = await _audit_rows(db_session, "community.comment.removed")
    assert removed[0].reason == "Harassment."


# ------------------------------------------------------------ audit retrofit


async def test_pin_and_lock_write_audit_rows(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    mod = await _mod_headers(client, db_session, space)

    assert (await client.post(f"{POSTS}/{post.id}/pin", headers=mod)).status_code == 200
    assert (await client.delete(f"{POSTS}/{post.id}/pin", headers=mod)).status_code == 200
    assert (await client.post(f"{POSTS}/{post.id}/lock", headers=mod)).status_code == 200

    for action in ("community.post.pinned", "community.post.unpinned", "community.post.locked"):
        rows = await _audit_rows(db_session, action)
        assert len(rows) == 1, action
        assert rows[0].actor_role == "moderator"
        assert rows[0].source_app == "web"


# ------------------------------------------------------------ reported queues


async def test_reported_queue_scoped_to_moderated_spaces(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    my_space = await make_space(db_session, "my-space")
    other_space = await make_space(db_session, "other-space", anonymous_allowed=True)
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    my_post = await make_post(db_session, my_space, author, title="Mine to moderate")
    anon_post = await make_post(
        db_session, other_space, author, title="Anon elsewhere", is_anonymous=True
    )
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    reporter = await user_headers(client, "reporter@test.in")
    for post in (my_post, anon_post):
        resp = await client.post(
            REPORTS,
            json={
                "target_type": "post",
                "target_id": str(post.id),
                "category": "spam",
                "description": "Looks like spam to me, please review it.",
            },
            headers=reporter,
        )
        assert resp.status_code == 201, resp.text

    mod = await _mod_headers(client, db_session, my_space)
    resp = await client.get(REPORTED, headers=mod)
    assert resp.status_code == 200, resp.text
    page = resp.json()
    # Only the report in the moderated space; the reporter stays private.
    assert len(page["items"]) == 1
    item = page["items"][0]
    assert item["target"]["title"] == "Mine to moderate"
    assert item["category"] == "spam"
    assert "reporter" not in item

    # Non-moderators get a 403; signed-out a 401.
    author_h = await user_headers(client, "author@test.in")
    assert (await client.get(REPORTED, headers=author_h)).status_code == 403
    assert (await client.get(REPORTED)).status_code == 401

    # The admin queue sees both; the anonymous author stays masked.
    auth = await admin_with_session(client, db_session, "support@admin.in", "support")
    resp = await client.get(ADMIN_REPORTED, headers=auth.headers)
    assert resp.status_code == 200, resp.text
    admin_page = resp.json()
    assert len(admin_page["items"]) == 2
    anon_item = next(
        i for i in admin_page["items"] if i["target"]["title"] == "Anon elsewhere"
    )
    assert anon_item["target"]["is_anonymous"] is True
    assert anon_item["target"]["author"] is None
    assert anon_item["target"]["author_role"] is None

    # A user token on the admin route is refused.
    assert (await client.get(ADMIN_REPORTED, headers=author_h)).status_code == 401


# --------------------------------------------------------- case enforcement


async def test_case_resolution_removes_post(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    reporter = await user_headers(client, "reporter@test.in")
    resp = await client.post(
        REPORTS,
        json={
            "target_type": "post",
            "target_id": str(post.id),
            "category": "scam",
            "description": "Clear upfront-fee scam post, please remove.",
        },
        headers=reporter,
    )
    assert resp.status_code == 201

    case_id = (await db_session.execute(select(ModerationCase.id))).scalar_one()
    auth = await admin_with_session(client, db_session, "manager@admin.in", "manager")
    resp = await client.post(
        f"/api/v1/admin/moderation/cases/{case_id}/resolve",
        json={"action": "removed", "reason": "Confirmed scam content."},
        headers=auth.headers,
    )
    assert resp.status_code == 200, resp.text

    await db_session.refresh(post)
    assert post.status == "removed"
    assert post.removed_reason == "Confirmed scam content."
    rows = await _audit_rows(db_session, "community.post.removed")
    assert any(r.source_app == "admin" for r in rows)
