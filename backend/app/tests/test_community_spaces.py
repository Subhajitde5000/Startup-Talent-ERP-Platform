"""Step 10a: community spaces and membership.

Covers: visibility by role (lounges hidden from the wrong roles, 404 on
detail), join/leave with member_count in the same transaction and
idempotency, the moderators list, the bootstrap seeder (idempotent),
admin create/edit/archive with slug conflicts, audit rows and permission
levels, admin moderator assignment with the role-fit rule, 401s, and
mass-assignment attempts on server-owned fields.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.community import CommunitySpace, CommunitySpaceMember, SpaceRole
from app.models.user import UserRole
from app.services.community_space_service import DEFAULT_SPACES, seed_spaces
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.community_helpers import ADMIN_SPACES, SPACES, add_member, make_space
from app.tests.verification_helpers import make_user, user_headers

pytestmark = pytest.mark.asyncio


# ------------------------------------------------------------- member side


async def test_list_spaces_hides_foreign_lounges(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_space(db_session, "open-space")
    await make_space(db_session, "founders-only", allowed_roles=[UserRole.startup])
    await make_space(db_session, "mentors-only", allowed_roles=[UserRole.mentor])
    await make_space(db_session, "archived-space", is_archived=True)
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    resp = await client.get(SPACES, headers=headers)
    assert resp.status_code == 200
    slugs = [item["slug"] for item in resp.json()["items"]]
    assert slugs == ["founders-only", "open-space"]
    by_slug = {item["slug"]: item for item in resp.json()["items"]}
    assert by_slug["founders-only"]["is_lounge"] is True
    assert by_slug["open-space"]["is_lounge"] is False
    assert by_slug["open-space"]["is_joined"] is False


async def test_lounge_detail_is_404_for_wrong_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_space(db_session, "investors-forum", allowed_roles=[UserRole.investor])
    await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "seeker@test.in")

    resp = await client.get(f"{SPACES}/investors-forum", headers=headers)
    assert resp.status_code == 404
    resp = await client.post(f"{SPACES}/investors-forum/join", headers=headers)
    assert resp.status_code == 404


async def test_multi_role_user_sees_both_lounges(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_space(db_session, "founders-only", allowed_roles=[UserRole.startup])
    await make_space(db_session, "talent-lounge", allowed_roles=[UserRole.jobseeker])
    await make_user(db_session, "both@test.in", roles=(UserRole.startup, UserRole.jobseeker))
    headers = await user_headers(client, "both@test.in")
    resp = await client.get(SPACES, headers=headers)
    assert {s["slug"] for s in resp.json()["items"]} == {"founders-only", "talent-lounge"}


async def test_join_and_leave_move_member_count(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")

    resp = await client.post(f"{SPACES}/open-space/join", headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["is_joined"] is True
    assert resp.json()["member_count"] == 1

    # Idempotent: joining again does not double-count.
    resp = await client.post(f"{SPACES}/open-space/join", headers=headers)
    assert resp.json()["member_count"] == 1

    resp = await client.delete(f"{SPACES}/open-space/membership", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["is_joined"] is False
    assert resp.json()["member_count"] == 0

    # Leaving again stays at zero (never negative).
    resp = await client.delete(f"{SPACES}/open-space/membership", headers=headers)
    assert resp.json()["member_count"] == 0

    row = (
        await db_session.execute(
            select(CommunitySpaceMember).where(CommunitySpaceMember.space_id == space.id)
        )
    ).scalar_one_or_none()
    assert row is None


async def test_moderators_list(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    mod = await make_user(db_session, "mod@test.in", roles=(UserRole.mentor,))
    plain = await make_user(db_session, "plain@test.in", roles=(UserRole.startup,))
    await add_member(db_session, space, mod, SpaceRole.moderator)
    await add_member(db_session, space, plain)
    headers = await user_headers(client, "plain@test.in")

    resp = await client.get(f"{SPACES}/open-space/moderators", headers=headers)
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert len(items) == 1
    assert items[0]["user"]["id"] == str(mod.id)
    assert items[0]["role_in_space"] == "moderator"


async def test_spaces_require_auth(client: AsyncClient) -> None:
    for call in (
        client.get(SPACES),
        client.get(f"{SPACES}/open-space"),
        client.post(f"{SPACES}/open-space/join"),
        client.delete(f"{SPACES}/open-space/membership"),
        client.get(f"{SPACES}/open-space/moderators"),
    ):
        resp = await call
        assert resp.status_code == 401


# ---------------------------------------------------------------- bootstrap


async def test_seed_spaces_is_idempotent(db_session: AsyncSession) -> None:
    added = await seed_spaces(db_session)
    assert added == len(DEFAULT_SPACES)
    assert await seed_spaces(db_session) == 0
    count = len((await db_session.execute(select(CommunitySpace))).scalars().all())
    assert count == len(DEFAULT_SPACES)
    lounge = (
        await db_session.execute(
            select(CommunitySpace).where(CommunitySpace.slug == "founders-lounge")
        )
    ).scalar_one()
    assert lounge.allowed_roles == ["startup", "admin"]
    assert lounge.member_count == 0


# -------------------------------------------------------------- admin side


async def test_admin_crud_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "root@admin.in", "manager")
    body = {
        "slug": "new-space",
        "name": "A New Space",
        "allowed_post_types": ["discussion", "question"],
        "allowed_roles": ["mentor"],
        "anonymous_allowed": True,
        "rules": ["Be kind."],
    }
    resp = await client.post(ADMIN_SPACES, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["is_archived"] is False
    assert created["member_count"] == 0

    # Duplicate slug.
    resp = await client.post(ADMIN_SPACES, json=body, headers=auth.headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "SLUG_TAKEN"

    # Edit + archive.
    resp = await client.patch(
        f"{ADMIN_SPACES}/{created['id']}",
        json={"name": "Renamed Space", "is_archived": True},
        headers=auth.headers,
    )
    assert resp.status_code == 200
    assert resp.json()["name"] == "Renamed Space"
    assert resp.json()["is_archived"] is True

    # No-change patch is a 409.
    resp = await client.patch(
        f"{ADMIN_SPACES}/{created['id']}",
        json={"name": "Renamed Space"},
        headers=auth.headers,
    )
    assert resp.status_code == 409

    # Archived spaces are invisible to members but listed for admin.
    resp = await client.get(ADMIN_SPACES, headers=auth.headers)
    assert "new-space" in [s["slug"] for s in resp.json()["items"]]

    actions = [
        e.action
        for e in (await db_session.execute(select(AuditEvent))).scalars()
        if e.action.startswith("community.")
    ]
    assert actions.count("community.space.created") == 1
    assert actions.count("community.space.updated") == 1


async def test_admin_space_write_needs_manager(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "support@admin.in", "support")
    resp = await client.post(
        ADMIN_SPACES,
        json={"slug": "nope", "name": "Nope Space", "allowed_post_types": ["discussion"]},
        headers=auth.headers,
    )
    assert resp.status_code == 403
    # Reading is fine at support level.
    resp = await client.get(ADMIN_SPACES, headers=auth.headers)
    assert resp.status_code == 200


async def test_admin_routes_reject_user_tokens(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await normal_user_headers(client, db_session, "user@test.in")
    resp = await client.get(ADMIN_SPACES, headers=headers)
    assert resp.status_code == 401


async def test_admin_sets_moderator_with_role_fit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "root@admin.in", "manager")
    space = await make_space(db_session, "mentors-circle", allowed_roles=[UserRole.mentor])
    mentor = await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    seeker = await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))

    resp = await client.put(
        f"{ADMIN_SPACES}/{space.id}/members/{mentor.id}/role",
        json={"role_in_space": "moderator"},
        headers=auth.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["role_in_space"] == "moderator"

    # A jobseeker cannot moderate a mentors-only lounge.
    resp = await client.put(
        f"{ADMIN_SPACES}/{space.id}/members/{seeker.id}/role",
        json={"role_in_space": "moderator"},
        headers=auth.headers,
    )
    assert resp.status_code == 403

    # Demote back to member; membership stays.
    resp = await client.put(
        f"{ADMIN_SPACES}/{space.id}/members/{mentor.id}/role",
        json={"role_in_space": "member"},
        headers=auth.headers,
    )
    assert resp.status_code == 200
    row = (
        await db_session.execute(
            select(CommunitySpaceMember).where(CommunitySpaceMember.user_id == mentor.id)
        )
    ).scalar_one()
    assert row.role_in_space == "member"


async def test_admin_create_rejects_server_fields(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "root@admin.in", "manager")
    resp = await client.post(
        ADMIN_SPACES,
        json={
            "slug": "sneaky",
            "name": "Sneaky Space",
            "allowed_post_types": ["discussion"],
            "member_count": 9999,
        },
        headers=auth.headers,
    )
    assert resp.status_code == 422
