"""Step 10a tests: community spaces and membership.

Covers, per AGENTS.md section 7 and the approved Step 10 plan:

- happy path: admin creates a space (audited), users list, read, follow and
  unfollow it, with ``member_count`` kept by the server;
- access (D4): role lounges are visible only to holders of an allowed role
  (multi-role users and admins included) and are a 404 for everyone else,
  by slug, on join and on leave;
- follow semantics: joining/leaving is idempotent, a user who lost access
  can still unfollow, archived spaces refuse new followers;
- ``can_post``: needs a verified email and a live space;
- moderators: admin grant/revoke (audited, idempotent grant), target rules
  (unknown, inactive, cannot see the space), moderators cannot leave;
- validation of every input field, including PATCH nulls and the
  immutable slug;
- 401 on every route, 403 for non-admin writes and ``include_archived``;
- mass assignment: server-owned fields are rejected or ignored;
- list filters and pagination; rate limit on join/leave;
- PostgreSQL only: concurrent joins keep exactly one row and one count.
"""

import asyncio
import uuid
from datetime import datetime
from typing import Any

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.activity import ActivityEvent
from app.models.community import CommunitySpace, CommunitySpaceMember
from app.models.user import AccountStatus, User, UserRole, UserRoleRow
from app.tests.conftest import TEST_DATABASE_URL, TestSessionFactory
from app.tests.test_session import _signup

API = "/api/v1/community"

SPACE = {
    "slug": "ask-community",
    "name": "Ask the Community",
    "category": "open",
    "description": "Practical questions about running and financing Indian startups.",
    "rules": ["Include what you have already tried.", "No confidential terms."],
    "audience": "All verified members",
    "allowed_roles": [],
    "allowed_post_types": ["question", "discussion", "poll"],
    "anonymous_allowed": False,
    "icon": "HelpCircle",
    "display_order": 1,
}
LOUNGE = {
    **SPACE,
    "slug": "mentor-lounge",
    "name": "Mentor Lounge",
    "category": "lounge",
    "allowed_roles": ["mentor", "admin"],
    "allowed_post_types": ["discussion", "resource"],
    "display_order": 10,
}


async def _user_row(db: AsyncSession, auth: dict) -> User:
    return (await db.execute(select(User).where(User.id == uuid.UUID(auth["id"])))).scalar_one()


async def _grant_role(db: AsyncSession, auth: dict, role: UserRole) -> None:
    """Direct ``user_roles`` row: the public API never grants admin, and the
    dev seed / 15a bootstrap create the platform admin the same way."""
    db.add(UserRoleRow(user_id=uuid.UUID(auth["id"]), role=role, is_primary=False))
    await db.commit()


async def _admin(client: AsyncClient, db: AsyncSession, email: str) -> dict:
    auth = await _signup(client, email)
    await _grant_role(db, auth, UserRole.admin)
    return auth


async def _space(client: AsyncClient, admin: dict, **over) -> dict:
    resp = await client.post(f"{API}/spaces", json={**SPACE, **over}, headers=admin["headers"])
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _events(db: AsyncSession, event_type: str) -> list[ActivityEvent]:
    return list(
        (await db.execute(select(ActivityEvent).where(ActivityEvent.event_type == event_type)))
        .scalars()
        .all()
    )


def _slugs(resp: Response) -> list[str]:
    assert resp.status_code == 200, resp.text
    return [s["slug"] for s in resp.json()["items"]]


# ------------------------------------------------------------------ happy path


async def test_admin_creates_space_and_users_follow(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-a@c10.dev")
    founder = await _signup(client, "founder-a@c10.dev")
    seeker = await _signup(client, "seeker-a@c10.dev", role="jobseeker")

    created = await _space(client, admin)
    assert created["member_count"] == 0 and created["is_archived"] is False
    assert created["rules"] == SPACE["rules"] and created["allowed_roles"] == []
    assert created["is_joined"] is False and created["my_role"] is None
    events = await _events(db_session, "community_space_created")
    assert len(events) == 1 and str(events[0].entity_id) == created["id"]
    assert str(events[0].user_id) == admin["id"]

    read = await client.get(f"{API}/spaces/ask-community", headers=founder["headers"])
    assert read.status_code == 200 and read.json()["can_post"] is True

    joined = await client.put(f"{API}/spaces/ask-community/membership", headers=founder["headers"])
    assert joined.status_code == 200, joined.text
    body = joined.json()
    assert body["is_joined"] is True and body["my_role"] == "member" and body["member_count"] == 1

    # Joining again changes nothing.
    again = await client.put(f"{API}/spaces/ask-community/membership", headers=founder["headers"])
    assert again.json()["member_count"] == 1
    await client.put(f"{API}/spaces/ask-community/membership", headers=seeker["headers"])
    read = await client.get(f"{API}/spaces/Ask-Community", headers=founder["headers"])
    assert read.json()["member_count"] == 2, "slug lookup is case-insensitive"

    left = await client.delete(f"{API}/spaces/ask-community/membership", headers=founder["headers"])
    assert left.status_code == 204
    left_again = await client.delete(
        f"{API}/spaces/ask-community/membership", headers=founder["headers"]
    )
    assert left_again.status_code == 204
    read = await client.get(f"{API}/spaces/ask-community", headers=founder["headers"])
    assert read.json()["member_count"] == 1 and read.json()["is_joined"] is False
    rows = (
        await db_session.execute(select(func.count()).select_from(CommunitySpaceMember))
    ).scalar_one()
    assert rows == 1
    # Following is not audited; only the admin's create is.
    assert len(await _events(db_session, "community_space_updated")) == 0


async def test_list_filters_order_and_pagination(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-b@c10.dev")
    mentor = await _signup(client, "mentor-b@c10.dev", role="mentor")
    await _space(client, admin, slug="space-c", name="Space C", display_order=3)
    await _space(client, admin, slug="space-a", name="Space A", display_order=1)
    await _space(client, admin, slug="space-b", name="Space B", display_order=2)
    await _space(client, admin, **LOUNGE)

    first = await client.get(f"{API}/spaces?limit=2", headers=mentor["headers"])
    assert _slugs(first) == ["space-a", "space-b"] and first.json()["total"] == 4
    rest = await client.get(f"{API}/spaces?limit=2&offset=2", headers=mentor["headers"])
    assert _slugs(rest) == ["space-c", "mentor-lounge"]
    lounges = await client.get(f"{API}/spaces?category=lounge", headers=mentor["headers"])
    assert _slugs(lounges) == ["mentor-lounge"]

    await client.put(f"{API}/spaces/space-b/membership", headers=mentor["headers"])
    assert _slugs(await client.get(f"{API}/spaces?joined=true", headers=mentor["headers"])) == [
        "space-b"
    ]
    not_joined = await client.get(f"{API}/spaces?joined=false", headers=mentor["headers"])
    assert "space-b" not in _slugs(not_joined) and not_joined.json()["total"] == 3

    for bad in ("limit=0", "limit=101", "offset=-1", "category=discussion"):
        assert (
            await client.get(f"{API}/spaces?{bad}", headers=mentor["headers"])
        ).status_code == 422


# ------------------------------------------------------------------ access (D4)


async def test_role_lounges_visible_only_to_allowed_roles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-c@c10.dev")
    founder = await _signup(client, "founder-c@c10.dev")
    mentor = await _signup(client, "mentor-c@c10.dev", role="mentor")
    both = await _signup(client, "both-c@c10.dev")
    await _grant_role(db_session, both, UserRole.mentor)
    await _space(client, admin)
    await _space(client, admin, **LOUNGE)

    assert _slugs(await client.get(f"{API}/spaces", headers=founder["headers"])) == [
        "ask-community"
    ]
    for who in (mentor, both, admin):
        assert _slugs(await client.get(f"{API}/spaces", headers=who["headers"])) == [
            "ask-community",
            "mentor-lounge",
        ]

    # A hidden lounge is a 404 everywhere, never a 403.
    hidden = await client.get(f"{API}/spaces/mentor-lounge", headers=founder["headers"])
    assert hidden.status_code == 404 and hidden.json()["error"]["code"] == "SPACE_NOT_FOUND"
    for method in ("put", "delete"):
        resp = await getattr(client, method)(
            f"{API}/spaces/mentor-lounge/membership", headers=founder["headers"]
        )
        assert resp.status_code == 404
    assert (
        await client.get(f"{API}/spaces/no-such-space", headers=founder["headers"])
    ).status_code == 404
    assert (
        await client.get(f"{API}/spaces/mentor-lounge", headers=both["headers"])
    ).status_code == 200

    # A revoked role no longer opens the lounge.
    row = (
        await db_session.execute(
            select(UserRoleRow).where(
                UserRoleRow.user_id == uuid.UUID(both["id"]), UserRoleRow.role == UserRole.mentor
            )
        )
    ).scalar_one()
    row.revoked_at = datetime.now().astimezone()
    await db_session.commit()
    assert (
        await client.get(f"{API}/spaces/mentor-lounge", headers=both["headers"])
    ).status_code == 404


async def test_include_locked_lists_lounges_by_name_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Frontend wiring (A1): locked lounge rows carry name, audience and roles
    only; the space itself stays 404 and cannot be followed."""
    admin = await _admin(client, db_session, "admin-l@c10.dev")
    founder = await _signup(client, "founder-l@c10.dev")
    mentor = await _signup(client, "mentor-l@c10.dev", role="mentor")
    await _space(client, admin)
    await _space(client, admin, **LOUNGE)
    await _space(client, admin, slug="old-lounge", category="lounge", display_order=11)
    await client.patch(
        f"{API}/spaces/{(await client.get(f'{API}/spaces/old-lounge', headers=admin['headers'])).json()['id']}",
        json={"is_archived": True},
        headers=admin["headers"],
    )
    await client.put(f"{API}/spaces/ask-community/membership", headers=founder["headers"])

    resp = await client.get(f"{API}/spaces?include_locked=true", headers=founder["headers"])
    assert _slugs(resp) == ["ask-community", "mentor-lounge"]  # archived stays out
    body = resp.json()
    assert body["total"] == 2
    open_row, locked = body["items"]
    assert open_row["can_access"] is True and open_row["member_count"] == 1
    assert open_row["is_joined"] is True
    assert locked["can_access"] is False and locked["name"] == "Mentor Lounge"
    assert locked["audience"] == "All verified members"
    assert locked["allowed_roles"] == ["mentor", "admin"]
    for withheld, value in (
        ("description", None),
        ("rules", []),
        ("allowed_post_types", []),
        ("member_count", None),
        ("is_joined", False),
        ("can_post", False),
        ("my_role", None),
    ):
        assert locked[withheld] == value, withheld
    # Filters still apply; locked rows are never "joined".
    assert _slugs(
        await client.get(
            f"{API}/spaces?include_locked=true&category=lounge", headers=founder["headers"]
        )
    ) == ["mentor-lounge"]
    assert _slugs(
        await client.get(
            f"{API}/spaces?include_locked=true&joined=true", headers=founder["headers"]
        )
    ) == ["ask-community"]
    # Holders of the role see the full row; the default list is unchanged.
    full = (
        await client.get(f"{API}/spaces?include_locked=true", headers=mentor["headers"])
    ).json()["items"][1]
    assert full["can_access"] is True and full["description"] and full["member_count"] == 0
    assert _slugs(await client.get(f"{API}/spaces", headers=founder["headers"])) == [
        "ask-community"
    ]
    assert (
        await client.get(f"{API}/spaces/mentor-lounge", headers=founder["headers"])
    ).status_code == 404
    assert (
        await client.put(f"{API}/spaces/mentor-lounge/membership", headers=founder["headers"])
    ).status_code == 404


async def test_unfollow_after_losing_access(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-d@c10.dev")
    mentor = await _signup(client, "mentor-d@c10.dev", role="mentor")
    lounge = await _space(client, admin, **LOUNGE)
    await client.put(f"{API}/spaces/mentor-lounge/membership", headers=mentor["headers"])

    narrowed = await client.patch(
        f"{API}/spaces/{lounge['id']}",
        json={"allowed_roles": ["investor"]},
        headers=admin["headers"],
    )
    assert narrowed.status_code == 200 and narrowed.json()["allowed_roles"] == ["investor"]
    assert (
        await client.get(f"{API}/spaces/mentor-lounge", headers=mentor["headers"])
    ).status_code == 404
    assert (
        await client.put(f"{API}/spaces/mentor-lounge/membership", headers=mentor["headers"])
    ).status_code == 404
    left = await client.delete(f"{API}/spaces/mentor-lounge/membership", headers=mentor["headers"])
    assert left.status_code == 204
    space = await db_session.get(CommunitySpace, uuid.UUID(lounge["id"]))
    assert space is not None
    await db_session.refresh(space)
    assert space.member_count == 0


async def test_archived_space(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-e@c10.dev")
    early = await _signup(client, "early-e@c10.dev")
    late = await _signup(client, "late-e@c10.dev")
    space = await _space(client, admin)
    await client.put(f"{API}/spaces/ask-community/membership", headers=early["headers"])

    archived = await client.patch(
        f"{API}/spaces/{space['id']}", json={"is_archived": True}, headers=admin["headers"]
    )
    assert archived.status_code == 200 and archived.json()["is_archived"] is True
    assert len(await _events(db_session, "community_space_updated")) == 1

    assert _slugs(await client.get(f"{API}/spaces", headers=late["headers"])) == []
    read = await client.get(f"{API}/spaces/ask-community", headers=early["headers"])
    assert read.status_code == 200
    assert read.json()["is_archived"] is True and read.json()["can_post"] is False
    assert read.json()["is_joined"] is True

    refused = await client.put(f"{API}/spaces/ask-community/membership", headers=late["headers"])
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "SPACE_ARCHIVED"
    # Existing followers can still re-confirm or leave.
    assert (
        await client.put(f"{API}/spaces/ask-community/membership", headers=early["headers"])
    ).status_code == 200
    assert (
        await client.delete(f"{API}/spaces/ask-community/membership", headers=early["headers"])
    ).status_code == 204

    assert (
        await client.get(f"{API}/spaces?include_archived=true", headers=late["headers"])
    ).status_code == 403
    assert _slugs(
        await client.get(f"{API}/spaces?include_archived=true", headers=admin["headers"])
    ) == ["ask-community"]


async def test_can_post_needs_verified_email(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-f@c10.dev")
    founder = await _signup(client, "founder-f@c10.dev")
    await _space(client, admin)
    user = await _user_row(db_session, founder)
    user.email_verified_at = None
    await db_session.commit()
    read = await client.get(f"{API}/spaces/ask-community", headers=founder["headers"])
    assert read.status_code == 200 and read.json()["can_post"] is False
    # Following needs a verified email too; leaving never does.
    url = f"{API}/spaces/ask-community/membership"
    assert (await client.put(url, headers=founder["headers"])).status_code == 403
    assert (await client.delete(url, headers=founder["headers"])).status_code == 204
    user.email_verified_at = datetime.now().astimezone()
    await db_session.commit()
    assert (await client.put(url, headers=founder["headers"])).status_code == 200


# ------------------------------------------------------------------ moderators


async def test_moderator_grant_and_revoke(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-g@c10.dev")
    mentor = await _signup(client, "mentor-g@c10.dev", role="mentor")
    lounge = await _space(client, admin, **LOUNGE)
    url = f"{API}/spaces/{lounge['id']}/moderators/{mentor['id']}"

    granted = await client.put(url, headers=admin["headers"])
    assert granted.status_code == 200, granted.text
    assert granted.json()["role_in_space"] == "moderator"
    assert granted.json()["display_name"] == "Mentor-G"
    again = await client.put(url, headers=admin["headers"])
    assert again.status_code == 200
    assert len(await _events(db_session, "community_moderator_granted")) == 1, "grant is idempotent"

    read = await client.get(f"{API}/spaces/mentor-lounge", headers=mentor["headers"])
    assert read.json()["my_role"] == "moderator" and read.json()["member_count"] == 1

    stuck = await client.delete(f"{API}/spaces/mentor-lounge/membership", headers=mentor["headers"])
    assert stuck.status_code == 409 and stuck.json()["error"]["code"] == "MODERATOR_CANNOT_LEAVE"

    revoked = await client.delete(url, headers=admin["headers"])
    assert revoked.status_code == 204
    assert len(await _events(db_session, "community_moderator_revoked")) == 1
    read = await client.get(f"{API}/spaces/mentor-lounge", headers=mentor["headers"])
    assert read.json()["my_role"] == "member" and read.json()["member_count"] == 1
    gone = await client.delete(url, headers=admin["headers"])
    assert gone.status_code == 404 and gone.json()["error"]["code"] == "NOT_A_MODERATOR"
    assert (
        await client.delete(f"{API}/spaces/mentor-lounge/membership", headers=mentor["headers"])
    ).status_code == 204

    # An existing follower is promoted in place, without a second count.
    await client.put(f"{API}/spaces/mentor-lounge/membership", headers=mentor["headers"])
    await client.put(url, headers=admin["headers"])
    read = await client.get(f"{API}/spaces/mentor-lounge", headers=mentor["headers"])
    assert read.json()["my_role"] == "moderator" and read.json()["member_count"] == 1


async def test_moderator_target_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-h@c10.dev")
    founder = await _signup(client, "founder-h@c10.dev")
    mentor = await _signup(client, "mentor-h@c10.dev", role="mentor")
    lounge = await _space(client, admin, **LOUNGE)
    base = f"{API}/spaces/{lounge['id']}/moderators"

    unknown = await client.put(f"{base}/{uuid.uuid4()}", headers=admin["headers"])
    assert unknown.status_code == 404 and unknown.json()["error"]["code"] == "USER_NOT_FOUND"
    no_space = await client.put(
        f"{API}/spaces/{uuid.uuid4()}/moderators/{mentor['id']}", headers=admin["headers"]
    )
    assert no_space.status_code == 404 and no_space.json()["error"]["code"] == "SPACE_NOT_FOUND"
    cannot_see = await client.put(f"{base}/{founder['id']}", headers=admin["headers"])
    assert cannot_see.status_code == 422
    assert cannot_see.json()["error"]["details"][0]["loc"] == ["path", "user_id"]

    user = await _user_row(db_session, mentor)
    user.status = AccountStatus.suspended
    await db_session.commit()
    assert (await client.put(f"{base}/{mentor['id']}", headers=admin["headers"])).status_code == 422
    assert (
        await client.delete(f"{base}/{founder['id']}", headers=admin["headers"])
    ).status_code == 404
    assert len(await _events(db_session, "community_moderator_granted")) == 0


# ------------------------------------------------------------------ validation


async def test_create_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-i@c10.dev")
    bad_values: list[dict[str, Any]] = [
        {"slug": "Ask Community"},
        {"slug": "-ask"},
        {"slug": "a"},
        {"slug": "a" * 81},
        {"name": " x "},
        {"name": "n" * 121},
        {"category": "discussion"},
        {"description": "d" * 1001},
        {"rules": ["   "]},
        {"rules": ["r" * 301]},
        {"rules": [f"rule {i}" for i in range(11)]},
        {"audience": "a" * 201},
        {"allowed_roles": ["mentor", "mentor"]},
        {"allowed_roles": ["superuser"]},
        {"allowed_post_types": []},
        {"allowed_post_types": ["showcase"]},
        {"allowed_post_types": ["question", "question"]},
        {"icon": "help-circle"},
        {"display_order": -1},
        {"display_order": 32768},
        {"anonymous_allowed": "maybe"},
    ]
    for over in bad_values:
        resp = await client.post(f"{API}/spaces", json={**SPACE, **over}, headers=admin["headers"])
        assert resp.status_code == 422, (over, resp.text)

    for missing in ("slug", "name"):
        body = {k: v for k, v in SPACE.items() if k != missing}
        assert (
            await client.post(f"{API}/spaces", json=body, headers=admin["headers"])
        ).status_code == 422

    await _space(client, admin)
    taken = await client.post(f"{API}/spaces", json=SPACE, headers=admin["headers"])
    assert taken.status_code == 409 and taken.json()["error"]["code"] == "SLUG_TAKEN"
    assert (
        await db_session.execute(select(func.count()).select_from(CommunitySpace))
    ).scalar_one() == 1


async def test_update_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-j@c10.dev")
    space = await _space(client, admin)
    url = f"{API}/spaces/{space['id']}"
    bad_bodies: tuple[dict[str, Any], ...] = (
        {"name": None},
        {"category": None},
        {"rules": None},
        {"allowed_roles": None},
        {"allowed_post_types": None},
        {"allowed_post_types": []},
        {"is_archived": None},
        {"display_order": None},
        {"slug": "new-slug"},
        {"name": "x"},
    )
    for body in bad_bodies:
        resp = await client.patch(url, json=body, headers=admin["headers"])
        assert resp.status_code == 422, (body, resp.text)

    cleared = await client.patch(
        url,
        json={"description": None, "icon": None, "name": "  Ask Us  "},
        headers=admin["headers"],
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["description"] is None and cleared.json()["icon"] is None
    assert cleared.json()["name"] == "Ask Us" and cleared.json()["slug"] == "ask-community"
    events = await _events(db_session, "community_space_updated")
    assert events[-1].data == {"fields": ["description", "icon", "name"]}

    noop = await client.patch(url, json={}, headers=admin["headers"])
    assert noop.status_code == 200
    assert len(await _events(db_session, "community_space_updated")) == 1, (
        "empty PATCH is not logged"
    )
    missing = await client.patch(
        f"{API}/spaces/{uuid.uuid4()}", json={"name": "Nope"}, headers=admin["headers"]
    )
    assert missing.status_code == 404


# ------------------------------------------------------------------ mass assignment


async def test_server_owned_fields_rejected(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-k@c10.dev")
    founder = await _signup(client, "founder-k@c10.dev")
    for forged in (
        {"id": str(uuid.uuid4())},
        {"member_count": 5000},
        {"is_archived": True},
        {"created_at": "2020-01-01T00:00:00Z"},
        {"is_joined": True},
        {"my_role": "moderator"},
    ):
        resp = await client.post(
            f"{API}/spaces", json={**SPACE, **forged}, headers=admin["headers"]
        )
        assert resp.status_code == 422, (forged, resp.text)

    space = await _space(client, admin)
    for forged in ({"member_count": 9}, {"id": str(uuid.uuid4())}, {"updated_at": "2020-01-01"}):
        resp = await client.patch(
            f"{API}/spaces/{space['id']}", json=forged, headers=admin["headers"]
        )
        assert resp.status_code == 422, (forged, resp.text)

    # The join endpoint takes no body: a forged role is ignored.
    joined = await client.put(
        f"{API}/spaces/ask-community/membership",
        json={"role_in_space": "moderator", "member_count": 99},
        headers=founder["headers"],
    )
    assert joined.status_code == 200
    assert joined.json()["my_role"] == "member" and joined.json()["member_count"] == 1


# ------------------------------------------------------------------ auth


async def test_every_route_needs_a_token(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for method, url in (
        ("get", f"{API}/spaces"),
        ("get", f"{API}/spaces/ask-community"),
        ("put", f"{API}/spaces/ask-community/membership"),
        ("delete", f"{API}/spaces/ask-community/membership"),
        ("post", f"{API}/spaces"),
        ("patch", f"{API}/spaces/{some}"),
        ("put", f"{API}/spaces/{some}/moderators/{some}"),
        ("delete", f"{API}/spaces/{some}/moderators/{some}"),
    ):
        kwargs: dict[str, Any] = {"json": {}} if method in ("post", "patch") else {}
        resp = await getattr(client, method)(url, **kwargs)
        assert resp.status_code == 401, (method, url, resp.status_code)


async def test_admin_routes_refuse_other_roles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-l@c10.dev")
    space = await _space(client, admin)
    for role in ("startup", "mentor", "investor", "jobseeker", "employer"):
        user = await _signup(client, f"{role}-l@c10.dev", role=role)
        h = user["headers"]
        assert (
            await client.post(f"{API}/spaces", json=SPACE | {"slug": "x-y"}, headers=h)
        ).status_code == 403
        assert (
            await client.patch(f"{API}/spaces/{space['id']}", json={"name": "Hijack"}, headers=h)
        ).status_code == 403
        mod_url = f"{API}/spaces/{space['id']}/moderators/{user['id']}"
        assert (await client.put(mod_url, headers=h)).status_code == 403
        assert (await client.delete(mod_url, headers=h)).status_code == 403
    read = await client.get(f"{API}/spaces/ask-community", headers=admin["headers"])
    assert read.json()["name"] == SPACE["name"]
    assert (
        await db_session.execute(select(func.count()).select_from(CommunitySpaceMember))
    ).scalar_one() == 0


async def test_join_rate_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "COMMUNITY_JOIN_LIMIT", 3)
    admin = await _admin(client, db_session, "admin-m@c10.dev")
    founder = await _signup(client, "founder-m@c10.dev")
    await _space(client, admin)
    url = f"{API}/spaces/ask-community/membership"
    for method in ("put", "delete", "put"):
        assert (await getattr(client, method)(url, headers=founder["headers"])).status_code in (
            200,
            204,
        )
    limited = await client.delete(url, headers=founder["headers"])
    assert limited.status_code == 429


async def test_openapi_lists_community_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    assert set(paths["/api/v1/community/spaces"]) == {"get", "post"}
    assert set(paths["/api/v1/community/spaces/{slug}/membership"]) == {"put", "delete"}
    assert set(paths["/api/v1/community/spaces/{space_id}/moderators/{user_id}"]) == {
        "put",
        "delete",
    }
    assert "404" in paths["/api/v1/community/spaces/{slug}"]["get"]["responses"]


# ------------------------------------------------------------------ PostgreSQL


@pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="requires real concurrent transactions"
)
async def test_concurrent_joins_keep_one_row_and_count(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-n@c10.dev")
    founder = await _signup(client, "founder-n@c10.dev")
    others = [await _signup(client, f"other{i}-n@c10.dev") for i in range(4)]
    space = await _space(client, admin)
    url = f"{API}/spaces/ask-community/membership"

    same_user = await asyncio.gather(
        *(client.put(url, headers=founder["headers"]) for _ in range(6))
    )
    assert all(r.status_code == 200 for r in same_user), [r.text for r in same_user]
    many = await asyncio.gather(*(client.put(url, headers=o["headers"]) for o in others))
    assert all(r.status_code == 200 for r in many)

    async with TestSessionFactory() as fresh:
        count = (
            await fresh.execute(
                select(CommunitySpace.member_count).where(
                    CommunitySpace.id == uuid.UUID(space["id"])
                )
            )
        ).scalar_one()
        rows = (
            await fresh.execute(select(func.count()).select_from(CommunitySpaceMember))
        ).scalar_one()
    assert count == rows == 5

    leaves = await asyncio.gather(
        *(client.delete(url, headers=founder["headers"]) for _ in range(4))
    )
    assert all(r.status_code == 204 for r in leaves)
    async with TestSessionFactory() as fresh:
        count = (
            await fresh.execute(
                select(CommunitySpace.member_count).where(
                    CommunitySpace.id == uuid.UUID(space["id"])
                )
            )
        ).scalar_one()
    assert count == 4
