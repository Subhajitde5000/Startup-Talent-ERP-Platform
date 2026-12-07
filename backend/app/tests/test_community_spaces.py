"""Step 10a: community spaces and membership (member side and admin).

Covers: 401 on every route (no token, admin token), the bootstrap being
idempotent, the space list (open spaces, lounges by name only, archived
hidden, ``joined`` filter), lounge content 404 for other roles, join and
leave (idempotent, counter exact, verified email, archived 409, staff
cannot leave), member privacy in anonymous spaces, admin permissions,
validation and mass assignment, slug conflicts, audited writes with
before / after values, space roles (needs access to the space) and a
concurrent-join race on PostgreSQL.
"""

import asyncio
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunitySpace, CommunitySpaceMember
from app.models.user import AccountStatus, UserRole
from app.services.community_space_service import DEFAULT_SPACES, seed_spaces
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.community_helpers import A_SPACES, SPACES, make_staff, member, spaces
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.moderation_helpers import events
from app.tests.verification_helpers import fresh, make_user

_ID = uuid.uuid4()
USER_ROUTES = [
    ("GET", SPACES, None),
    ("GET", f"{SPACES}/ask-community", None),
    ("PUT", f"{SPACES}/ask-community/membership", None),
    ("DELETE", f"{SPACES}/ask-community/membership", None),
    ("GET", f"{SPACES}/ask-community/members", None),
]
ADMIN_ROUTES = [
    ("GET", A_SPACES, None),
    ("POST", A_SPACES, {"slug": "x", "name": "X space", "allowed_post_types": ["question"]}),
    ("PATCH", f"{A_SPACES}/{_ID}", {"name": "New name", "reason": "Renaming it"}),
    ("PUT", f"{A_SPACES}/{_ID}/members/{_ID}", {"role_in_space": "host", "reason": "New host"}),
]

on_pg = pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="needs real concurrency (PostgreSQL)"
)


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


async def test_bootstrap_is_idempotent_and_keeps_admin_edits(db_session: AsyncSession) -> None:
    assert await seed_spaces(db_session) == len(DEFAULT_SPACES) == 11
    space = await db_session.scalar(
        select(CommunitySpace).where(CommunitySpace.slug == "tools-stack")
    )
    assert space is not None
    space.name = "Tools (renamed by admin)"
    await db_session.commit()
    assert await seed_spaces(db_session) == 0
    assert (await fresh(db_session, CommunitySpace, space.id)).name == "Tools (renamed by admin)"
    lounges = {s["slug"]: s["allowed_roles"] for s in DEFAULT_SPACES if s["allowed_roles"]}
    assert set(lounges) == {
        "founders-lounge",
        "mentors-circle",
        "investors-forum",
        "talent-lounge",
        "employers-guild",
    }
    assert all("admin" not in roles for roles in lounges.values())


async def test_list_shows_open_spaces_and_lounges_by_name_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    sp["tools-stack"].is_archived = True
    await db_session.commit()
    _, headers = await member(db_session, client, "founder@example.com", (UserRole.startup,))

    resp = await client.get(SPACES, headers=headers)
    assert resp.status_code == 200
    items = {i["slug"]: i for i in resp.json()["items"]}
    assert "tools-stack" not in items  # archived spaces leave the list
    assert resp.json()["total"] == 10
    assert items["founders-lounge"]["has_access"] is True
    assert items["founders-lounge"]["kind"] == "lounge"
    assert items["ask-community"]["kind"] == "open"
    assert items["ask-community"]["can_post"] is True
    investors = items["investors-forum"]
    assert investors["has_access"] is False
    assert investors["description"] is None and investors["allowed_post_types"] is None
    assert investors["can_post"] is False
    # Display order is the bootstrap's.
    assert list(items)[:2] == ["ask-community", "product-tech"]


async def test_lounge_is_404_for_other_roles(client: AsyncClient, db_session: AsyncSession) -> None:
    await spaces(db_session)
    _, seeker = await member(db_session, client, "seeker@example.com", (UserRole.jobseeker,))
    for path in ("investors-forum", "investors-forum/members"):
        resp = await client.get(f"{SPACES}/{path}", headers=seeker)
        assert resp.status_code == 404
        assert resp.json()["error"]["code"] == "SPACE_NOT_FOUND"
    assert (
        await client.put(f"{SPACES}/investors-forum/membership", headers=seeker)
    ).status_code == 404
    assert (await client.get(f"{SPACES}/no-such-space", headers=seeker)).status_code == 404
    # Multi-role: holding the role (even not primary) opens the lounge.
    _, both = await member(
        db_session, client, "both@example.com", (UserRole.jobseeker, UserRole.investor)
    )
    assert (await client.get(f"{SPACES}/investors-forum", headers=both)).status_code == 200


async def test_revoked_role_loses_the_lounge(client: AsyncClient, db_session: AsyncSession) -> None:
    from datetime import UTC, datetime

    from app.models.user import UserRoleRow

    await spaces(db_session)
    user, headers = await member(
        db_session, client, "inv@example.com", (UserRole.jobseeker, UserRole.investor)
    )
    row = await db_session.scalar(
        select(UserRoleRow).where(
            UserRoleRow.user_id == user.id, UserRoleRow.role == UserRole.investor
        )
    )
    assert row is not None
    row.revoked_at = datetime.now(UTC)
    await db_session.commit()
    assert (await client.get(f"{SPACES}/investors-forum", headers=headers)).status_code == 404


async def test_space_detail_has_rules_and_staff(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    host = await make_user(db_session, "host@example.com", roles=(UserRole.mentor,))
    await make_staff(db_session, sp["ask-community"], host, "host")
    _, headers = await member(db_session, client, "asha@example.com")

    resp = await client.get(f"{SPACES}/Ask-Community", headers=headers)  # slugs are case-blind
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["rules"]) == 3
    assert [s["role_in_space"] for s in body["staff"]] == ["host"]
    assert body["staff"][0]["user"]["display_name"] == "Host"
    assert "primary_email" not in body["staff"][0]["user"]
    assert body["is_member"] is False


async def test_join_and_leave_are_idempotent_and_count_exactly(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    url = f"{SPACES}/ask-community/membership"

    first = await client.put(url, headers=headers)
    assert first.status_code == 200
    assert first.json() == {
        "space_id": str(sp["ask-community"].id),
        "is_member": True,
        "role_in_space": "member",
        "member_count": 1,
    }
    again = await client.put(url, headers=headers)
    assert again.json()["member_count"] == 1
    assert (await client.get(f"{SPACES}?joined=true", headers=headers)).json()["total"] == 1
    assert (await client.get(f"{SPACES}?joined=false", headers=headers)).json()["total"] == 10

    left = await client.delete(url, headers=headers)
    assert left.json() == {
        "space_id": str(sp["ask-community"].id),
        "is_member": False,
        "role_in_space": None,
        "member_count": 0,
    }
    assert (await client.delete(url, headers=headers)).json()["member_count"] == 0
    assert (await fresh(db_session, CommunitySpace, sp["ask-community"].id)).member_count == 0


async def test_join_takes_no_body_fields(client: AsyncClient, db_session: AsyncSession) -> None:
    """A self-join is always a plain member; a body cannot pick a role."""
    await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    resp = await client.put(
        f"{SPACES}/ask-community/membership",
        json={"role_in_space": "host", "member_count": 99},
        headers=headers,
    )
    assert resp.status_code == 200
    assert resp.json()["role_in_space"] == "member"
    assert resp.json()["member_count"] == 1


async def test_join_needs_a_verified_email_and_a_live_space(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    user, headers = await member(db_session, client, "asha@example.com")
    user.email_verified_at = None
    await db_session.commit()
    resp = await client.put(f"{SPACES}/ask-community/membership", headers=headers)
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "EMAIL_NOT_VERIFIED"

    _, ok = await member(db_session, client, "ravi@example.com")
    sp["product-tech"].is_archived = True
    await db_session.commit()
    resp = await client.put(f"{SPACES}/product-tech/membership", headers=ok)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "SPACE_ARCHIVED"
    # Archived spaces stay readable.
    detail = await client.get(f"{SPACES}/product-tech", headers=ok)
    assert detail.status_code == 200 and detail.json()["is_archived"] is True
    assert detail.json()["can_post"] is False


async def test_suspended_user_is_refused(client: AsyncClient, db_session: AsyncSession) -> None:
    await spaces(db_session)
    user, headers = await member(db_session, client, "asha@example.com")
    user.status = AccountStatus.suspended
    await db_session.commit()
    resp = await client.put(f"{SPACES}/ask-community/membership", headers=headers)
    assert resp.status_code in (401, 403)
    assert (await client.get(SPACES, headers=headers)).status_code in (401, 403)


async def test_staff_cannot_leave(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    user, headers = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, sp["ask-community"], user, "moderator")
    resp = await client.delete(f"{SPACES}/ask-community/membership", headers=headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "SPACE_STAFF_CANNOT_LEAVE"


async def test_member_list_and_privacy_in_anonymous_spaces(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    host = await make_user(db_session, "host@example.com", roles=(UserRole.jobseeker,))
    await make_staff(db_session, sp["talent-lounge"], host, "host")
    await make_staff(db_session, sp["ask-community"], host, "host")
    _, seeker = await member(db_session, client, "seeker@example.com", (UserRole.jobseeker,))
    for slug in ("talent-lounge", "ask-community"):
        assert (await client.put(f"{SPACES}/{slug}/membership", headers=seeker)).status_code == 200

    open_list = (await client.get(f"{SPACES}/ask-community/members", headers=seeker)).json()
    assert [m["role_in_space"] for m in open_list["items"]] == ["host", "member"]
    assert open_list["total"] == 2

    # talent-lounge allows anonymous posts: only staff are listed.
    private = (await client.get(f"{SPACES}/talent-lounge/members", headers=seeker)).json()
    assert [m["user"]["display_name"] for m in private["items"]] == ["Host"]
    assert private["total"] == 1


@on_pg
async def test_concurrent_joins_count_once(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    url = f"{SPACES}/ask-community/membership"
    results = await asyncio.gather(*(client.put(url, headers=headers) for _ in range(8)))
    assert all(r.status_code == 200 for r in results)
    assert (await fresh(db_session, CommunitySpace, sp["ask-community"].id)).member_count == 1

    others = [await member(db_session, client, f"m{i}@example.com") for i in range(6)]
    await asyncio.gather(*(client.put(url, headers=h) for _, h in others))
    count = await db_session.scalar(
        select(func.count()).where(CommunitySpaceMember.space_id == sp["ask-community"].id)
    )
    assert count == 7
    assert (await fresh(db_session, CommunitySpace, sp["ask-community"].id)).member_count == 7


# ------------------------------------------------------------------ admin


async def test_admin_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    await spaces(db_session)
    analyst = await admin_with_session(client, db_session, "an@example.com", "analyst")
    resp = await client.get(f"{A_SPACES}?archived=false&q=lounge", headers=analyst.headers)
    assert resp.status_code == 200
    assert {i["slug"] for i in resp.json()["items"]} == {"founders-lounge", "talent-lounge"}
    create = await client.post(
        A_SPACES,
        json={
            "slug": "legal",
            "name": "Legal",
            "allowed_post_types": ["question"],
            "reason": "New legal space",
        },
        headers=analyst.headers,
    )
    assert create.status_code == 403


async def test_admin_create_edit_archive_audited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await spaces(db_session)
    mgr = await admin_with_session(client, db_session, "mgr@example.com", "manager")
    resp = await client.post(
        A_SPACES,
        json={
            "slug": "legal-compliance",
            "name": "  Legal & Compliance ",
            "description": "Contracts, ROC filings and labour law.",
            "rules": ["No legal advice for a fee."],
            "audience": "Founders and employers",
            "allowed_roles": ["startup", "employer"],
            "allowed_post_types": ["question", "discussion"],
            "anonymous_allowed": False,
            "icon": "Scale",
            "display_order": 70,
            "reason": "Requested by founders",
        },
        headers=mgr.headers,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["name"] == "Legal & Compliance"
    assert body["kind"] == "lounge" and body["member_count"] == 0 and body["staff_count"] == 0
    created = await events(db_session, "community.space.created")
    assert len(created) == 1 and created[0].reason == "Requested by founders"
    after = created[0].after_state
    assert after is not None and after["allowed_roles"] == ["startup", "employer"]

    space_id = body["id"]
    patch = await client.patch(
        f"{A_SPACES}/{space_id}",
        json={"is_archived": True, "allowed_roles": [], "reason": "Merged into ask-community"},
        headers=mgr.headers,
    )
    assert patch.status_code == 200
    assert patch.json()["is_archived"] is True and patch.json()["kind"] == "open"
    updated = await events(db_session, "community.space.updated")
    assert updated[0].before_state == {
        "is_archived": False,
        "allowed_roles": ["startup", "employer"],
    }
    assert updated[0].after_state == {"is_archived": True, "allowed_roles": []}
    # A no-op edit writes no audit row.
    await client.patch(
        f"{A_SPACES}/{space_id}", json={"is_archived": True, "reason": "Again"}, headers=mgr.headers
    )
    assert len(await events(db_session, "community.space.updated")) == 1


async def test_admin_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    mgr = await admin_with_session(client, db_session, "mgr@example.com", "manager")
    base = {"slug": "new-space", "name": "New space", "allowed_post_types": ["question"]}
    bad = [
        {**base, "reason": "ok reason", "member_count": 500},  # server-owned
        {**base, "reason": "ok reason", "id": str(uuid.uuid4())},
        {**base, "reason": "ok reason", "allowed_roles": ["admin"]},  # D15
        {**base, "reason": "ok reason", "allowed_roles": ["startup", "startup"]},
        {**base, "reason": "ok reason", "allowed_post_types": []},
        {**base, "reason": "ok reason", "allowed_post_types": ["meme"]},
        {**base, "reason": "ok reason", "slug": "Has Spaces"},
        {**base, "reason": "ok reason", "slug": "-dash"},
        {**base, "reason": "ok reason", "icon": "<script>"},
        {**base, "reason": "ok reason", "name": " "},
        {**base, "reason": "ok reason", "rules": ["no"]},
        base,  # no reason
    ]
    for payload in bad:
        resp = await client.post(A_SPACES, json=payload, headers=mgr.headers)
        assert resp.status_code == 422, (payload, resp.text)

    taken = await client.post(
        A_SPACES, json={**base, "slug": "ask-community", "reason": "dup"}, headers=mgr.headers
    )
    assert taken.status_code == 409 and taken.json()["error"]["code"] == "KEY_TAKEN"

    target = f"{A_SPACES}/{sp['product-tech'].id}"
    for payload in (
        {"reason": "nothing to change"},
        {"name": None, "reason": "null name"},
        {"member_count": 3, "reason": "counter"},
    ):
        assert (await client.patch(target, json=payload, headers=mgr.headers)).status_code == 422
    clash = await client.patch(
        target, json={"slug": "ask-community", "reason": "clash"}, headers=mgr.headers
    )
    assert clash.status_code == 409
    missing = await client.patch(
        f"{A_SPACES}/{uuid.uuid4()}", json={"name": "Gone", "reason": "x y z"}, headers=mgr.headers
    )
    assert missing.status_code == 404


async def test_admin_sets_space_roles(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    mgr = await admin_with_session(client, db_session, "mgr@example.com", "manager")
    mentor, headers = await member(db_session, client, "mentor@example.com", (UserRole.mentor,))
    seeker = await make_user(db_session, "seeker@example.com", roles=(UserRole.jobseeker,))
    lounge = sp["mentors-circle"]

    resp = await client.put(
        f"{A_SPACES}/{lounge.id}/members/{mentor.id}",
        json={"role_in_space": "host", "reason": "Runs the circle"},
        headers=mgr.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["role_in_space"] == "host" and resp.json()["member_count"] == 1
    assert (await client.get(f"{SPACES}/mentors-circle", headers=headers)).json()[
        "role_in_space"
    ] == "host"
    audit = await events(db_session, "community.space.role_set")
    assert audit[0].before_state == {"user_id": str(mentor.id), "role_in_space": None}
    assert audit[0].after_state == {"user_id": str(mentor.id), "role_in_space": "host"}

    demote = await client.put(
        f"{A_SPACES}/{lounge.id}/members/{mentor.id}",
        json={"role_in_space": "member", "reason": "Stepping down"},
        headers=mgr.headers,
    )
    assert demote.json()["role_in_space"] == "member" and demote.json()["member_count"] == 1

    # Cannot staff a lounge with someone who cannot enter it.
    denied = await client.put(
        f"{A_SPACES}/{lounge.id}/members/{seeker.id}",
        json={"role_in_space": "moderator", "reason": "Wrong person"},
        headers=mgr.headers,
    )
    assert denied.status_code == 422
    assert denied.json()["error"]["code"] == "NO_SPACE_ACCESS"
    # "member" for a non-member is a 404, and so is an unknown user.
    for user_id, role in ((seeker.id, "member"), (uuid.uuid4(), "host")):
        resp = await client.put(
            f"{A_SPACES}/{sp['ask-community'].id}/members/{user_id}",
            json={"role_in_space": role, "reason": "Check refusal"},
            headers=mgr.headers,
        )
        assert resp.status_code == 404
    bad_role = await client.put(
        f"{A_SPACES}/{lounge.id}/members/{mentor.id}",
        json={"role_in_space": "owner", "reason": "Bad role"},
        headers=mgr.headers,
    )
    assert bad_role.status_code == 422


async def test_can_post_matches_the_verified_rule_for_pending_accounts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """A verified email on a still ``pending`` account: the server refuses a
    post (``require_verified``), so ``can_post`` and ``/me.email_verified``
    must say so too instead of offering a button that ends in a 403."""
    sp = await spaces(db_session)
    user, headers = await member(db_session, client, "pending@example.com")
    assert user.email_verified_at is not None
    user.status = AccountStatus.pending
    await db_session.commit()

    listed = {s["slug"]: s for s in (await client.get(SPACES, headers=headers)).json()["items"]}
    assert listed["ask-community"]["can_post"] is False
    detail = await client.get(f"{SPACES}/ask-community", headers=headers)
    assert detail.status_code == 200 and detail.json()["can_post"] is False
    me = await client.get(f"{SPACES.rsplit('/', 1)[0]}/me", headers=headers)
    assert me.status_code == 200 and me.json()["email_verified"] is False
    body = {
        "space_id": str(sp["ask-community"].id),
        "post_type": "question",
        "title": "Pending account question",
        "content": "This must be refused while the account is pending.",
    }
    refused = await client.post(f"{SPACES.rsplit('/', 1)[0]}/posts", json=body, headers=headers)
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "EMAIL_NOT_VERIFIED"
