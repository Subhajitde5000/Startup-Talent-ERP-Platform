"""Step 10b: community posts.

Covers: create with role/space/type/anonymity rules, the 422s for
unavailable types and foreign fields (mass assignment), anonymous posts
never revealing the author, duplicate detection, the per-minute rate
limit, read visibility (lounge 404, deleted/hidden 404), author-only
edit inside the window, locked and expired-window refusals, soft delete,
and moderator-only pin/lock.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityPost, SpaceRole
from app.models.user import UserRole
from app.tests.community_helpers import POSTS, add_member, api_create_post, make_post, make_space
from app.tests.verification_helpers import fresh, make_user, user_headers

pytestmark = pytest.mark.asyncio


async def test_create_and_read_post(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    body = await api_create_post(
        client,
        headers,
        space.id,
        title="How should we structure export invoices?",
        content="Looking for compliance advice. https://gst.gov.in has the forms.",
        tags=["GST", "SaaS"],
        stage_badge="early_revenue",
    )
    assert body["status"] == "published"
    assert body["author"]["id"] == str(author.id)
    assert body["author_role"] == "startup"
    assert body["stage_badge"] == "early_revenue"
    assert body["tags"] == ["GST", "SaaS"]
    assert body["helpful_votes"] == 0 and body["comment_count"] == 0
    assert body["is_pinned"] is False and body["is_locked"] is False
    assert body["can_edit"] is True

    resp = await client.get(f"{POSTS}/{body['id']}", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["space_slug"] == "open-space"


async def test_post_requires_auth(client: AsyncClient) -> None:
    resp = await client.post(POSTS, json={})
    assert resp.status_code == 401
    resp = await client.get(f"{POSTS}/{uuid.uuid4()}")
    assert resp.status_code == 401


async def test_cannot_post_as_unheld_role(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "seeker@test.in")
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "mentor",
            "post_type": "discussion",
            "title": "Posting as a role I do not hold",
            "content": "Should fail.",
        },
        headers=headers,
    )
    assert resp.status_code == 403


async def test_cannot_post_into_foreign_lounge(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    lounge = await make_space(db_session, "mentors-circle", allowed_roles=[UserRole.mentor])
    await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "seeker@test.in")
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(lounge.id),
            "author_role": "jobseeker",
            "post_type": "discussion",
            "title": "Sneaking into the lounge",
            "content": "Should 404, the lounge is invisible.",
        },
        headers=headers,
    )
    assert resp.status_code == 404


async def test_role_held_but_not_allowed_in_lounge(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    # A startup+mentor user may see the mentors lounge but cannot post
    # there AS startup.
    lounge = await make_space(db_session, "mentors-circle", allowed_roles=[UserRole.mentor])
    await make_user(db_session, "both@test.in", roles=(UserRole.startup, UserRole.mentor))
    headers = await user_headers(client, "both@test.in")
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(lounge.id),
            "author_role": "startup",
            "post_type": "discussion",
            "title": "Wearing the wrong hat",
            "content": "Should be forbidden.",
        },
        headers=headers,
    )
    assert resp.status_code == 403


async def test_ama_and_announcement_types_not_available_yet(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Polls became creatable in 10f; ama (10i) and announcement stay 422."""
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")
    for post_type in ("ama", "announcement"):
        resp = await client.post(
            POSTS,
            json={
                "space_id": str(space.id),
                "author_role": "startup",
                "post_type": post_type,
                "title": "Not yet available type",
                "content": "Should be a 422.",
            },
            headers=headers,
        )
        assert resp.status_code == 422, post_type
        assert resp.json()["error"]["code"] == "POST_TYPE_NOT_AVAILABLE"


async def test_type_not_allowed_by_space(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "wins", allowed_post_types=["showcase"])
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "question",
            "title": "A question in a showcase-only space",
            "content": "Should be a 422.",
        },
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "POST_TYPE_NOT_ALLOWED"


async def test_anonymous_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    strict = await make_space(db_session, "no-anon")
    loose = await make_space(db_session, "anon-ok", anonymous_allowed=True)
    author = await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "seeker@test.in")

    resp = await client.post(
        POSTS,
        json={
            "space_id": str(strict.id),
            "author_role": "jobseeker",
            "post_type": "question",
            "title": "Anonymous where it is not allowed",
            "content": "Should be a 422.",
            "is_anonymous": True,
        },
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "ANONYMOUS_NOT_ALLOWED"

    body = await api_create_post(
        client,
        headers,
        loose.id,
        title="My compensation check, anonymously",
        author_role="jobseeker",
        is_anonymous=True,
    )
    # The author (and even the role) never appear in the response.
    assert body["author"] is None
    assert body["author_role"] is None
    text = str(body)
    assert str(author.id) not in text
    assert "seeker@test.in" not in text
    assert "Seeker" not in text  # display_name

    # ... but the author IS stored for accountability.
    row = (
        await db_session.execute(
            select(CommunityPost).where(CommunityPost.id == uuid.UUID(body["id"]))
        )
    ).scalar_one()
    assert row.author_id == author.id

    # Another signed-in user reads it: still no author.
    await make_user(db_session, "other@test.in", roles=(UserRole.mentor,))
    other = await user_headers(client, "other@test.in")
    resp = await client.get(f"{POSTS}/{body['id']}", headers=other)
    assert resp.json()["author"] is None
    assert str(author.id) not in str(resp.json())


async def test_stage_badge_only_for_startup_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    headers = await user_headers(client, "mentor@test.in")
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "mentor",
            "post_type": "discussion",
            "title": "A mentor with a stage badge",
            "content": "Should be a 422.",
            "stage_badge": "growth",
        },
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "STAGE_BADGE_NOT_ALLOWED"


async def test_validation_limits(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    base = {
        "space_id": str(space.id),
        "author_role": "startup",
        "post_type": "discussion",
        "content": "Fine content.",
    }
    # Title too short.
    resp = await client.post(POSTS, json={**base, "title": "ab"}, headers=headers)
    assert resp.status_code == 422
    # Too many tags.
    resp = await client.post(
        POSTS,
        json={**base, "title": "Too many tags", "tags": ["a1", "a2", "a3", "a4", "a5", "a6"]},
        headers=headers,
    )
    assert resp.status_code == 422
    # Bad tag characters.
    resp = await client.post(
        POSTS, json={**base, "title": "Bad tag", "tags": ["no spaces!"]}, headers=headers
    )
    assert resp.status_code == 422
    # Too many links.
    links = " ".join(f"https://x{i}.example" for i in range(6))
    resp = await client.post(
        POSTS,
        json={**base, "title": "Too many links", "content": links},
        headers=headers,
    )
    assert resp.status_code == 422
    # Bad stage badge value.
    resp = await client.post(
        POSTS,
        json={**base, "title": "Bad badge", "stage_badge": "unicorn"},
        headers=headers,
    )
    assert resp.status_code == 422


async def test_mass_assignment_rejected(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")
    for field, value in (
        ("status", "hidden"),
        ("helpful_votes", 999),
        ("comment_count", 50),
        ("pinned_at", "2026-01-01T00:00:00Z"),
        ("author_id", str(uuid.uuid4())),
        ("accepted_comment_id", str(uuid.uuid4())),
    ):
        resp = await client.post(
            POSTS,
            json={
                "space_id": str(space.id),
                "author_role": "startup",
                "post_type": "discussion",
                "title": "Mass assignment attempt",
                "content": "Should be a 422.",
                field: value,
            },
            headers=headers,
        )
        assert resp.status_code == 422, field


async def test_duplicate_title_conflict(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")
    await api_create_post(client, headers, space.id, title="Exactly the same title")
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "question",
            "title": "exactly THE same title",
            "content": "Different content, same title.",
        },
        headers=headers,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "DUPLICATE_POST"


async def test_post_rate_limit(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")
    for i in range(5):
        await api_create_post(client, headers, space.id, title=f"Rate limited post {i}")
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "question",
            "title": "One post too many this minute",
            "content": "Should be a 429.",
        },
        headers=headers,
    )
    assert resp.status_code == 429


async def test_read_visibility(client: AsyncClient, db_session: AsyncSession) -> None:
    lounge = await make_space(db_session, "mentors-circle", allowed_roles=[UserRole.mentor])
    mentor = await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    post = await make_post(db_session, lounge, mentor, author_role=UserRole.mentor)
    hidden = await make_post(
        db_session, lounge, mentor, author_role=UserRole.mentor, status="hidden"
    )
    deleted = await make_post(db_session, lounge, mentor, author_role=UserRole.mentor, deleted=True)

    await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))
    await make_user(db_session, "mentor2@test.in", roles=(UserRole.mentor,))
    outsider = await user_headers(client, "seeker@test.in")
    insider = await user_headers(client, "mentor@test.in")
    other_insider = await user_headers(client, "mentor2@test.in")

    # The lounge post is invisible to the wrong role (IDOR via direct id).
    resp = await client.get(f"{POSTS}/{post.id}", headers=outsider)
    assert resp.status_code == 404
    resp = await client.get(f"{POSTS}/{post.id}", headers=insider)
    assert resp.status_code == 200

    # Hidden and deleted posts are 404 for plain members who are not the
    # author (10h plan D5: the author keeps seeing hidden/removed).
    for gone in (hidden, deleted):
        resp = await client.get(f"{POSTS}/{gone.id}", headers=other_insider)
        assert resp.status_code == 404
    resp = await client.get(f"{POSTS}/{hidden.id}", headers=insider)
    assert resp.status_code == 200
    assert resp.json()["status"] == "hidden"
    resp = await client.get(f"{POSTS}/{deleted.id}", headers=insider)
    assert resp.status_code == 404  # soft-deleted stays gone for everyone

    # Flagged posts stay visible (published pending review).
    flagged = await make_post(
        db_session, lounge, mentor, author_role=UserRole.mentor, status="flagged"
    )
    resp = await client.get(f"{POSTS}/{flagged.id}", headers=insider)
    assert resp.status_code == 200


async def test_edit_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "other@test.in", roles=(UserRole.startup,))
    author_headers = await user_headers(client, "founder@test.in")
    other_headers = await user_headers(client, "other@test.in")
    body = await api_create_post(client, author_headers, space.id)
    post_id = body["id"]

    # Not the author.
    resp = await client.patch(
        f"{POSTS}/{post_id}", json={"title": "Hijacked title"}, headers=other_headers
    )
    assert resp.status_code == 403

    # The author edits fine inside the window.
    resp = await client.patch(
        f"{POSTS}/{post_id}",
        json={"title": "A clarified question title", "tags": ["Clarified"]},
        headers=author_headers,
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == "A clarified question title"

    # Nothing to change.
    resp = await client.patch(f"{POSTS}/{post_id}", json={}, headers=author_headers)
    assert resp.status_code == 422

    # After the window: 403 EDIT_WINDOW_EXPIRED.
    row = await fresh(db_session, CommunityPost, uuid.UUID(post_id))
    row.created_at = datetime.now(UTC) - timedelta(minutes=45)
    await db_session.commit()
    resp = await client.patch(
        f"{POSTS}/{post_id}", json={"title": "Too late to edit this"}, headers=author_headers
    )
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "EDIT_WINDOW_EXPIRED"


async def test_delete_is_soft_and_author_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "other@test.in", roles=(UserRole.mentor,))
    author_headers = await user_headers(client, "founder@test.in")
    other_headers = await user_headers(client, "other@test.in")
    body = await api_create_post(client, author_headers, space.id)

    resp = await client.delete(f"{POSTS}/{body['id']}", headers=other_headers)
    assert resp.status_code == 403
    resp = await client.delete(f"{POSTS}/{body['id']}", headers=author_headers)
    assert resp.status_code == 204

    row = await fresh(db_session, CommunityPost, uuid.UUID(body["id"]))
    assert row.deleted_at is not None
    resp = await client.get(f"{POSTS}/{body['id']}", headers=author_headers)
    assert resp.status_code == 404


async def test_pin_and_lock_are_moderator_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    moderator = await make_user(db_session, "mod@test.in", roles=(UserRole.mentor,))
    await make_user(db_session, "adminrole@test.in", roles=(UserRole.admin,))
    await add_member(db_session, space, moderator, SpaceRole.moderator)
    post = await make_post(db_session, space, author)

    author_headers = await user_headers(client, "founder@test.in")
    mod_headers = await user_headers(client, "mod@test.in")
    admin_headers = await user_headers(client, "adminrole@test.in")

    # The author is not a moderator.
    resp = await client.post(f"{POSTS}/{post.id}/pin", headers=author_headers)
    assert resp.status_code == 403
    resp = await client.post(f"{POSTS}/{post.id}/lock", headers=author_headers)
    assert resp.status_code == 403

    # Space moderator pins; platform-admin-role user locks.
    resp = await client.post(f"{POSTS}/{post.id}/pin", headers=mod_headers)
    assert resp.status_code == 200 and resp.json()["is_pinned"] is True
    resp = await client.post(f"{POSTS}/{post.id}/lock", headers=admin_headers)
    assert resp.status_code == 200 and resp.json()["is_locked"] is True

    # A locked post refuses author edits.
    resp = await client.patch(
        f"{POSTS}/{post.id}", json={"title": "Editing a locked post"}, headers=author_headers
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "POST_LOCKED"

    # Unlock and unpin.
    resp = await client.delete(f"{POSTS}/{post.id}/lock", headers=mod_headers)
    assert resp.status_code == 200 and resp.json()["is_locked"] is False
    resp = await client.delete(f"{POSTS}/{post.id}/pin", headers=mod_headers)
    assert resp.status_code == 200 and resp.json()["is_pinned"] is False
