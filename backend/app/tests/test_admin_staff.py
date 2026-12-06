"""Step 15a: the admin's own account (/admin/me) and staff management
(/admin/staff): permission levels, guards, IDOR, mass assignment, audit."""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.models.admin import AdminMember, AdminPermissionLevel
from app.models.audit import AuditEvent
from app.models.auth import AuthSession
from app.models.user import User, UserRole, UserRoleRow
from app.schemas.admin import AdminStaffUpdate
from app.services import admin_staff_service, email_service
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    PASSWORD,
    AdminAuth,
    admin_with_session,
    clock,
    code_now,
    cookie_header,
    create_admin,
    password_step,
    sign_in,
    trust_test_proxy,
)

LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _user(db: AsyncSession, email: str) -> User:
    return (
        await db.execute(
            select(User)
            .where(User.primary_email == email)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _member(db: AsyncSession, user_id: uuid.UUID) -> AdminMember:
    return (
        await db.execute(
            select(AdminMember)
            .where(AdminMember.user_id == user_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _events(db: AsyncSession, action: str) -> list[AuditEvent]:
    """Step 15b: admin actions are audited in ``audit_events``."""
    rows = await db.execute(
        select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id)
    )
    return list(rows.scalars())


async def _team(client: AsyncClient, db: AsyncSession) -> dict[str, AdminAuth]:
    team = {}
    for level in LEVELS:
        team[level] = await admin_with_session(client, db, f"{level}@example.com", level)
    return team


# ----------------------------------------------------------------- 401 everywhere

ROUTES = [
    ("GET", "/me", None),
    ("PATCH", "/me", {"department": "Ops"}),
    ("GET", "/me/sessions", None),
    ("DELETE", f"/me/sessions/{uuid.uuid4()}", None),
    ("POST", "/me/mfa/recovery-codes", {"code": "123456"}),
    ("GET", "/staff", None),
    (
        "POST",
        "/staff",
        {"email": "x@example.com", "display_name": "X", "permission_level": "analyst"},
    ),
    ("PATCH", f"/staff/{uuid.uuid4()}", {"department": "Ops"}),
    ("POST", f"/staff/{uuid.uuid4()}/revoke", {"reason": "left the company"}),
    ("POST", f"/staff/{uuid.uuid4()}/reset-mfa", {"reason": "lost phone"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_every_admin_route_requires_an_admin_token(
    client: AsyncClient, method: str, path: str, body: dict | None
) -> None:
    for headers in ({}, {"Authorization": "Bearer nonsense"}, {"Authorization": "Basic x"}):
        resp = await client.request(method, f"{ADMIN}{path}", json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


# ----------------------------------------------------------------- /me


async def test_me_shows_level_permissions_and_current_session(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    keys = {}
    for level, auth in team.items():
        resp = await client.get(f"{ADMIN}/me", headers=auth.headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["permission_level"] == level
        assert body["email"] == f"{level}@example.com"
        assert body["session_ttl_min"] == 30 and body["ip_allowlist"] == []
        keys[level] = {p["key"] for p in body["permissions"]}
        assert body["session_expires_at"]
        for perm in body["permissions"]:
            assert set(perm) == {
                "key",
                "label",
                "module",
                "minimum_level",
                "can_write",
                "can_delete",
            }
            assert perm["module"] and isinstance(perm["can_write"], bool)
        by_key = {p["key"]: p for p in body["permissions"]}
        if "admin.staff.read" in by_key:
            assert by_key["admin.staff.read"]["can_write"] is False
            assert by_key["admin.staff.read"]["minimum_level"] == "manager"
    # Step 15d: queue totals are the one analyst-level verification capability.
    # Step 15e: moderation queue totals too.
    assert keys["analyst"] == {
        "admin.profile.manage_own",
        "verifications.summary",
        "moderation.summary",
        # Step 15h, 15i, 15j
        "help.read",
        "consent.read",
        "compliance.read",
        # Step 15l, 15m
        "config.read",
        "integrations.read",
        "system.read",
        # Step 15n
        "opportunities.read",
        "matching.read",
        # Step 15o
        "ai_quality.read",
        # Step 15p
        "content.read",
        # Step 15q
        "dashboard.read",
        "analytics.read",
        "notifications.read",
        # Step 10a, 10h
        "community.spaces.read",
        "community.mutes.read",
    }
    # Step 15c (+ 15d, 15e, 15f, 15g)
    assert keys["support"] == keys["analyst"] | {
        "users.read",
        "users.manage",
        "verifications.read",
        "verifications.review",
        "moderation.read",
        "moderation.triage",
        # Step 15f
        "appeals.read",
        "appeals.manage",
        "disputes.manage",
        # Step 15g
        "policies.read",
        "fraud.review",
        "security_alerts.read",
        # Step 15h, 15i
        "support.work",
        "data_requests.manage",
        # Step 15k
        "compliance.incidents.report",
        # Step 15m
        "system.operate",
        # Step 15n
        "opportunities.edit",
        # Step 15o
        "ai_quality.open",
        # Step 15p
        "content.edit",
        # Step 10h
        "community.moderate",
    }
    assert keys["manager"] == keys["support"] | {
        "users.verify",
        "orgs.manage",
        "verifications.decide",
        "moderation.enforce",
        "appeals.decide",
        "disputes.resolve",
        "policies.manage",
        "security_alerts.manage",
        # Step 15h, 15i, 15j
        "help.manage",
        "support.assign",
        "data_requests.decide",
        "consent.manage",
        "compliance.manage",
        # Step 15l, 15m
        "flags.manage",
        "integrations.manage",
        "system.manage",
        # Step 15n
        "opportunities.publish",
        "matching.manage",
        # Step 15o
        "ai_quality.review",
        "ai_quality.models.manage",
        # Step 15p
        "content.publish",
        "admin.profile.manage_own",
        "admin.staff.read",
        "readiness.review",
        # Step 15b
        "audit.read",
        "audit.integrity.run",
        "audit.export.request",
        # Step 10a, 10h
        "community.spaces.manage",
        "community.authors.reveal",
    }
    assert keys["super_admin"] == keys["manager"] | {
        "admin.staff.manage",
        "audit.export.decide",
        "audit.integrity.full",
        "users.delete",
        # Step 15l
        "limits.manage",
    }


async def test_update_me_edits_profile_fields_and_audits(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "support")
    resp = await client.patch(
        f"{ADMIN}/me",
        json={
            "display_name": "  Kavya Menon ",
            "title": "Member Support Lead",
            "department": "Support",
            "emergency_phone": "+91 98300 12345",
            "avatar_initials": "km",
        },
        headers=auth.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["display_name"] == "Kavya Menon"
    assert body["title"] == "Member Support Lead"
    assert body["avatar_initials"] == "KM"
    assert body["emergency_phone"] == "+91 98300 12345"
    assert body["permission_level"] == "support"
    user = await _user(db_session, "ops@example.com")
    assert user.headline == "Member Support Lead"  # role title = users.headline

    [event] = await _events(db_session, "admin.profile.updated")
    assert event.actor_id == user.id and event.org_id is None
    assert event.actor_role == "support" and event.permission == "admin.profile.manage_own"
    assert event.after_state is not None and event.before_state is not None
    assert event.after_state["emergency_phone"] == "[redacted]"  # number not logged
    assert event.after_state["display_name"] == "Kavya Menon"
    assert "+91" not in str(event.after_state) + str(event.before_state)


@pytest.mark.parametrize(
    "body",
    [
        {"permission_level": "super_admin"},
        {"ip_allowlist": []},
        {"session_ttl_min": 480},
        {"two_factor_enabled": False},
        {"user_id": str(uuid.uuid4())},
        {"revoked_at": None},
        {"last_review_at": "2026-01-01T00:00:00Z"},
        {"email": "other@example.com"},
        {"department": "Ops", "permission_level": "super_admin"},
    ],
)
async def test_update_me_rejects_server_controlled_fields(
    client: AsyncClient, db_session: AsyncSession, body: dict
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "analyst")
    resp = await client.patch(f"{ADMIN}/me", json=body, headers=auth.headers)
    assert resp.status_code == 422
    user = await _user(db_session, "ops@example.com")
    member = await _member(db_session, user.id)
    assert member.permission_level == AdminPermissionLevel.analyst
    assert member.department is None and member.session_ttl_min == 30


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"display_name": None},
        {"display_name": "   "},
        {"display_name": "x" * 161},
        {"emergency_phone": "call me"},
        {"avatar_initials": "A1"},
        {"avatar_initials": "ABCD"},
        {"department": "x" * 81},
    ],
)
async def test_update_me_validation(
    client: AsyncClient, db_session: AsyncSession, body: dict
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "analyst")
    resp = await client.patch(f"{ADMIN}/me", json=body, headers=auth.headers)
    assert resp.status_code == 422


async def test_own_sessions_list_and_revoke(client: AsyncClient, db_session: AsyncSession) -> None:
    first = await admin_with_session(client, db_session, "ops@example.com", "analyst")
    second = await sign_in(client, "ops@example.com", secret=first.secret)

    resp = await client.get(f"{ADMIN}/me/sessions", headers=second.headers)
    assert resp.status_code == 200, resp.text
    page = resp.json()
    assert page["total"] == 2 and page["limit"] == 20
    assert [s["is_current"] for s in page["items"]].count(True) == 1
    other = next(s for s in page["items"] if not s["is_current"])

    revoke = await client.delete(f"{ADMIN}/me/sessions/{other['id']}", headers=second.headers)
    assert revoke.status_code == 204
    assert (await client.get(f"{ADMIN}/me", headers=first.headers)).status_code == 401
    assert (await client.get(f"{ADMIN}/me", headers=second.headers)).status_code == 200
    again = await client.delete(f"{ADMIN}/me/sessions/{other['id']}", headers=second.headers)
    assert again.status_code == 404
    assert len(await _events(db_session, "admin.session.revoked")) == 1

    bad = await client.get(f"{ADMIN}/me/sessions?limit=101", headers=second.headers)
    assert bad.status_code == 422


async def test_cannot_revoke_another_admins_session(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    mine = await admin_with_session(client, db_session, "ops@example.com", "super_admin")
    theirs = await admin_with_session(client, db_session, "other@example.com", "analyst")
    their_session = (await client.get(f"{ADMIN}/me/sessions", headers=theirs.headers)).json()[
        "items"
    ][0]["id"]
    resp = await client.delete(f"{ADMIN}/me/sessions/{their_session}", headers=mine.headers)
    assert resp.status_code == 404  # even for a super_admin: not your session
    assert (await client.get(f"{ADMIN}/me", headers=theirs.headers)).status_code == 200
    missing = await client.delete(f"{ADMIN}/me/sessions/{uuid.uuid4()}", headers=mine.headers)
    assert missing.status_code == 404


async def test_regenerate_recovery_codes(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "analyst")
    wrong = await client.post(
        f"{ADMIN}/me/mfa/recovery-codes", json={"code": "000000"}, headers=auth.headers
    )
    assert wrong.status_code == 401
    assert wrong.json()["error"]["code"] == "INVALID_MFA_CODE"
    malformed = await client.post(
        f"{ADMIN}/me/mfa/recovery-codes", json={"code": "abcde-fghij"}, headers=auth.headers
    )
    assert malformed.status_code == 422

    resp = await client.post(
        f"{ADMIN}/me/mfa/recovery-codes",
        json={"code": code_now(auth.secret)},
        headers=auth.headers,
    )
    assert resp.status_code == 200, resp.text
    fresh = resp.json()["recovery_codes"]
    assert len(fresh) == 10 and not set(fresh) & set(auth.recovery_codes)
    me = (await client.get(f"{ADMIN}/me", headers=auth.headers)).json()
    assert me["mfa"]["recovery_codes_remaining"] == 10

    challenge = (await password_step(client, "ops@example.com")).json()["challenge_token"]
    old = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": challenge, "code": auth.recovery_codes[0]},
    )
    assert old.status_code == 401
    new = await client.post(
        f"{ADMIN}/auth/mfa/verify", json={"challenge_token": challenge, "code": fresh[0]}
    )
    assert new.status_code == 200
    assert len(await _events(db_session, "admin.mfa.recovery_codes_regenerated")) == 1


# ----------------------------------------------------------------- staff: read


async def test_staff_list_needs_manager_level(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    for level, expected in (("analyst", 403), ("support", 403), ("manager", 200)):
        resp = await client.get(f"{ADMIN}/staff", headers=team[level].headers)
        assert resp.status_code == expected, level
    body = (await client.get(f"{ADMIN}/staff", headers=team["super_admin"].headers)).json()
    assert body["total"] == 4
    assert {i["permission_level"] for i in body["items"]} == set(LEVELS)
    assert all(i["mfa_enrolled"] and i["last_login_at"] for i in body["items"])


async def test_staff_list_filters_and_phone_visibility(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    await client.patch(
        f"{ADMIN}/me", json={"emergency_phone": "+91 90000 00000"}, headers=team["support"].headers
    )
    support_id = (await _user(db_session, "support@example.com")).id
    await client.post(
        f"{ADMIN}/staff/{support_id}/revoke",
        json={"reason": "moved to another team"},
        headers=team["super_admin"].headers,
    )

    def find(body: dict, email: str) -> dict | None:
        return next((i for i in body["items"] if i["email"] == email), None)

    manager = team["manager"].headers
    active = (await client.get(f"{ADMIN}/staff", headers=manager)).json()
    assert active["total"] == 3 and find(active, "support@example.com") is None
    revoked = (await client.get(f"{ADMIN}/staff?status=revoked", headers=manager)).json()
    assert [i["email"] for i in revoked["items"]] == ["support@example.com"]
    assert revoked["items"][0]["emergency_phone"] is None  # manager cannot see it
    every = (await client.get(f"{ADMIN}/staff?status=all", headers=manager)).json()
    assert every["total"] == 4
    by_level = (await client.get(f"{ADMIN}/staff?level=manager", headers=manager)).json()
    assert [i["email"] for i in by_level["items"]] == ["manager@example.com"]
    search = (await client.get(f"{ADMIN}/staff?q=SUPER_", headers=manager)).json()
    assert [i["email"] for i in search["items"]] == ["super_admin@example.com"]
    page = (await client.get(f"{ADMIN}/staff?limit=2&offset=2", headers=manager)).json()
    assert page["total"] == 3 and len(page["items"]) == 1

    sup = (
        await client.get(f"{ADMIN}/staff?status=all", headers=team["super_admin"].headers)
    ).json()
    support_row = find(sup, "support@example.com")
    assert support_row is not None
    assert support_row["emergency_phone"] == "+91 90000 00000"

    for query in (
        "status=gone",
        "level=god",
        "limit=0",
        "limit=101",
        "offset=-1",
        "q=" + "x" * 101,
    ):
        assert (await client.get(f"{ADMIN}/staff?{query}", headers=manager)).status_code == 422


# ----------------------------------------------------------------- staff: create


async def test_super_admin_creates_an_admin_who_sets_a_password_and_enrolls(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await admin_with_session(client, db_session, "root@example.com", "super_admin")
    email_service.clear_sent_emails()
    resp = await client.post(
        f"{ADMIN}/staff",
        json={
            "email": "New.Hire@Example.com",
            "display_name": "New Hire",
            "permission_level": "support",
            "title": "Support Specialist",
            "department": "Support",
            "ip_allowlist": ["203.0.113.7", "10.0.0.0/8", "10.0.0.0/8"],
            "session_ttl_min": 20,
        },
        headers=sup.headers,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["email"] == "new.hire@example.com"
    assert body["permission_level"] == "support" and body["status"] == "active"
    assert body["ip_allowlist"] == ["203.0.113.7/32", "10.0.0.0/8"]  # normalised, deduped
    assert body["mfa_enrolled"] is False and body["last_review_at"] is not None

    user = await _user(db_session, "new.hire@example.com")
    assert user.password_hash is None and user.headline == "Support Specialist"
    role = await db_session.get(UserRoleRow, (user.id, UserRole.admin))
    assert role is not None
    [event] = await _events(db_session, "admin.staff.created")
    assert event.actor_id != user.id and event.target_id == user.id
    assert event.after_state is not None and event.after_state["permission_level"] == "support"
    assert event.permission == "admin.staff.manage" and event.category == "admin_action"

    # The emailed single-use link is the normal reset-password token.
    [mail] = [m for m in email_service.SENT_EMAILS if m["to"] == "new.hire@example.com"]
    token = mail["body"].split("reset-password?token=")[1].split()[0]
    reset = await client.post(
        "/api/v1/auth/reset-password", json={"token": token, "new_password": PASSWORD}
    )
    assert reset.status_code == 200, reset.text
    # The new admin signs in only through the admin console, with MFA.
    user_login = await client.post(
        "/api/v1/auth/login", json={"email": "new.hire@example.com", "password": PASSWORD}
    )
    assert user_login.status_code == 401
    # Allow-listed IP needed: 203.0.113.7 via a trusted proxy is not set up
    # here, so lift the allow-list first.
    await client.patch(f"{ADMIN}/staff/{user.id}", json={"ip_allowlist": []}, headers=sup.headers)
    new = await sign_in(client, "new.hire@example.com")
    assert len(new.recovery_codes) == 10
    assert (await client.get(f"{ADMIN}/me", headers=new.headers)).json()["session_ttl_min"] == 20


async def test_create_staff_permissions_and_conflicts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    payload = {"email": "fresh@example.com", "display_name": "Fresh", "permission_level": "analyst"}
    for level in ("analyst", "support", "manager"):
        resp = await client.post(f"{ADMIN}/staff", json=payload, headers=team[level].headers)
        assert resp.status_code == 403, level
    # Dedicated accounts only: an email already in use (admin or not) is 409.
    for email in ("manager@example.com", "MANAGER@example.com"):
        dup = await client.post(
            f"{ADMIN}/staff", json={**payload, "email": email}, headers=team["super_admin"].headers
        )
        assert dup.status_code == 409
        assert dup.json()["error"]["code"] == "EMAIL_IN_USE"
    ok = await client.post(f"{ADMIN}/staff", json=payload, headers=team["super_admin"].headers)
    assert ok.status_code == 201


@pytest.mark.parametrize(
    "extra",
    [
        {"user_id": str(uuid.uuid4())},
        {"revoked_at": "2026-01-01T00:00:00Z"},
        {"last_review_at": "2026-01-01T00:00:00Z"},
        {"two_factor_enabled": True},
        {"password": "Some-Password-123"},
        {"emergency_phone": "+91 90000 00000"},
        {"permission_level": "owner"},
        {"ip_allowlist": ["not-an-ip"]},
        {"ip_allowlist": [f"10.0.{i}.0/24" for i in range(21)]},
        {"session_ttl_min": 4},
        {"session_ttl_min": 481},
        {"display_name": "   "},
        {"email": "not-an-email"},
    ],
)
async def test_create_staff_rejects_bad_or_server_fields(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    sup = await admin_with_session(client, db_session, "root@example.com", "super_admin")
    payload = {
        "email": "fresh@example.com",
        "display_name": "Fresh",
        "permission_level": "analyst",
        **extra,
    }
    resp = await client.post(f"{ADMIN}/staff", json=payload, headers=sup.headers)
    assert resp.status_code == 422, resp.text
    assert (
        await db_session.execute(select(User).where(User.primary_email == "fresh@example.com"))
    ).scalar_one_or_none() is None


# ----------------------------------------------------------------- staff: update


async def test_update_staff_changes_access_and_audits_before_after(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    target = (await _user(db_session, "analyst@example.com")).id
    resp = await client.patch(
        f"{ADMIN}/staff/{target}",
        json={"permission_level": "manager", "department": "Programs", "session_ttl_min": 60},
        headers=team["super_admin"].headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["permission_level"] == "manager"
    assert resp.json()["session_ttl_min"] == 60
    # The new level applies to the target's very next request.
    staff = await client.get(f"{ADMIN}/staff", headers=team["analyst"].headers)
    assert staff.status_code == 200
    [event] = await _events(db_session, "admin.staff.updated")
    assert event.before_state == {
        "department": None,
        "permission_level": "analyst",
        "session_ttl_min": 30,
    }
    assert event.after_state is not None and event.after_state["permission_level"] == "manager"

    manager_try = await client.patch(
        f"{ADMIN}/staff/{target}", json={"department": "X"}, headers=team["manager"].headers
    )
    assert manager_try.status_code == 403


async def test_update_staff_guards(client: AsyncClient, db_session: AsyncSession) -> None:
    team = await _team(client, db_session)
    sup = team["super_admin"].headers
    me = (await _user(db_session, "super_admin@example.com")).id
    self_demote = await client.patch(
        f"{ADMIN}/staff/{me}", json={"permission_level": "manager"}, headers=sup
    )
    assert self_demote.status_code == 409
    assert self_demote.json()["error"]["code"] == "SELF_ACTION"
    # Same level is not a change: allowed (e.g. editing own department).
    same = await client.patch(
        f"{ADMIN}/staff/{me}",
        json={"permission_level": "super_admin", "department": "Ops"},
        headers=sup,
    )
    assert same.status_code == 200
    # Locking yourself out of your own allow-list is refused.
    lockout = await client.patch(
        f"{ADMIN}/staff/{me}", json={"ip_allowlist": ["198.51.100.0/24"]}, headers=sup
    )
    assert lockout.status_code == 422

    # IDOR / cross-reference: unknown ids and non-admin users are 404.
    founder = User(
        primary_email="founder@example.com",
        display_name="Founder",
        email_verified_at=datetime.now(UTC),
    )
    db_session.add(founder)
    await db_session.commit()
    for target in (uuid.uuid4(), founder.id):
        resp = await client.patch(f"{ADMIN}/staff/{target}", json={"department": "X"}, headers=sup)
        assert resp.status_code == 404
    assert (
        await client.patch(f"{ADMIN}/staff/not-a-uuid", json={}, headers=sup)
    ).status_code == 422


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"permission_level": None},
        {"ip_allowlist": None},
        {"session_ttl_min": None},
        {"revoked_at": None},
        {"last_review_at": "2020-01-01T00:00:00Z"},
        {"user_id": str(uuid.uuid4())},
        {"display_name": "Renamed"},
        {"emergency_phone": "+91 90000 00000"},
        {"two_factor_enabled": False},
    ],
)
async def test_update_staff_rejects_bad_or_server_fields(
    client: AsyncClient, db_session: AsyncSession, body: dict
) -> None:
    sup = await admin_with_session(client, db_session, "root@example.com", "super_admin")
    target = await create_admin(db_session, "t@example.com", "analyst")
    resp = await client.patch(f"{ADMIN}/staff/{target.id}", json=body, headers=sup.headers)
    assert resp.status_code == 422


async def test_last_super_admin_guard_holds_even_under_a_race(
    db_session: AsyncSession,
) -> None:
    """Through the API an acting super_admin always counts, so the guard
    is defence in depth: simulate the actor being demoted concurrently."""
    actor = await create_admin(db_session, "a@example.com", "super_admin")
    target = await create_admin(db_session, "b@example.com", "super_admin")
    actor_member = await _member(db_session, actor.id)
    actor_member.permission_level = AdminPermissionLevel.manager
    session = AuthSession(
        user_id=actor.id,
        kind="admin",
        refresh_token_hash="x" * 64,
        expires_at=datetime.now(UTC),
    )
    db_session.add(session)
    await db_session.commit()
    ctx = AdminContext(user=actor, member=actor_member, session=session, ip=None)
    from app.core.exceptions import AppException

    with pytest.raises(AppException) as demote:
        await admin_staff_service.update_staff(
            db_session,
            ctx,
            target.id,
            AdminStaffUpdate(permission_level=AdminPermissionLevel.manager),
        )
    assert demote.value.code == "LAST_SUPER_ADMIN"
    from app.schemas.admin import AdminReasonRequest

    with pytest.raises(AppException) as revoke:
        await admin_staff_service.revoke_staff(
            db_session, ctx, target.id, AdminReasonRequest(reason="testing the guard")
        )
    assert revoke.value.code == "LAST_SUPER_ADMIN"


# ----------------------------------------------------------------- staff: revoke


async def test_revoke_ends_access_role_and_sessions_immediately(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    sup = team["super_admin"].headers
    target = await _user(db_session, "manager@example.com")
    resp = await client.post(
        f"{ADMIN}/staff/{target.id}/revoke", json={"reason": "  left the company "}, headers=sup
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "revoked" and resp.json()["revoked_at"]

    assert (await client.get(f"{ADMIN}/me", headers=team["manager"].headers)).status_code == 401
    refresh = await client.post(
        f"{ADMIN}/auth/refresh", headers=cookie_header(team["manager"].refresh)
    )
    assert refresh.status_code == 401
    assert (await password_step(client, "manager@example.com")).status_code == 401
    role = await db_session.get(UserRoleRow, (target.id, UserRole.admin))
    assert role is not None
    await db_session.refresh(role)
    assert role.revoked_at is not None
    [event] = await _events(db_session, "admin.staff.revoked")
    assert event.reason == "left the company"
    assert event.after_state == {"status": "revoked", "sessions_ended": 1}

    again = await client.post(
        f"{ADMIN}/staff/{target.id}/revoke", json={"reason": "again please"}, headers=sup
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "ADMIN_REVOKED"
    edit = await client.patch(f"{ADMIN}/staff/{target.id}", json={"department": "X"}, headers=sup)
    assert edit.status_code == 409


async def test_revoke_guards_and_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    team = await _team(client, db_session)
    sup = team["super_admin"].headers
    me = (await _user(db_session, "super_admin@example.com")).id
    target = (await _user(db_session, "analyst@example.com")).id
    self_revoke = await client.post(
        f"{ADMIN}/staff/{me}/revoke", json={"reason": "goodbye world"}, headers=sup
    )
    assert self_revoke.status_code == 409
    assert self_revoke.json()["error"]["code"] == "SELF_ACTION"
    for body in ({}, {"reason": "no"}, {"reason": "   "}, {"reason": "x" * 501}):
        resp = await client.post(f"{ADMIN}/staff/{target}/revoke", json=body, headers=sup)
        assert resp.status_code == 422
    manager = await client.post(
        f"{ADMIN}/staff/{target}/revoke",
        json={"reason": "managers cannot"},
        headers=team["manager"].headers,
    )
    assert manager.status_code == 403
    missing = await client.post(
        f"{ADMIN}/staff/{uuid.uuid4()}/revoke", json={"reason": "who is this"}, headers=sup
    )
    assert missing.status_code == 404


# ----------------------------------------------------------------- staff: reset MFA


async def test_reset_mfa_forces_re_enrollment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    sup = team["super_admin"].headers
    target = await _user(db_session, "support@example.com")
    resp = await client.post(
        f"{ADMIN}/staff/{target.id}/reset-mfa", json={"reason": "lost their phone"}, headers=sup
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["mfa_enrolled"] is False
    assert (await client.get(f"{ADMIN}/me", headers=team["support"].headers)).status_code == 401
    login = (await password_step(client, "support@example.com")).json()
    assert login["status"] == "mfa_enrollment_required"
    assert login["secret"] != team["support"].secret
    [event] = await _events(db_session, "admin.mfa.reset")
    assert event.ip == "127.0.0.1" and event.session_id is not None
    assert event.reason == "lost their phone"
    assert event.after_state == {"mfa_enrolled": False, "sessions_ended": 1}


async def test_reset_mfa_guards(client: AsyncClient, db_session: AsyncSession) -> None:
    team = await _team(client, db_session)
    me = (await _user(db_session, "super_admin@example.com")).id
    target = (await _user(db_session, "analyst@example.com")).id
    self_reset = await client.post(
        f"{ADMIN}/staff/{me}/reset-mfa",
        json={"reason": "lost my phone"},
        headers=team["super_admin"].headers,
    )
    assert self_reset.status_code == 409
    for level in ("analyst", "support", "manager"):
        resp = await client.post(
            f"{ADMIN}/staff/{target}/reset-mfa",
            json={"reason": "not allowed"},
            headers=team[level].headers,
        )
        assert resp.status_code == 403
    missing = await client.post(
        f"{ADMIN}/staff/{uuid.uuid4()}/reset-mfa",
        json={"reason": "who is this"},
        headers=team["super_admin"].headers,
    )
    assert missing.status_code == 404


# ----------------------------------------------------------------- write rate limit


async def test_admin_writes_are_rate_limited(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, settings
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "analyst")
    monkeypatch.setattr(settings, "ADMIN_WRITE_LIMIT", 2)
    for _ in range(2):
        ok = await client.patch(f"{ADMIN}/me", json={"department": "Ops"}, headers=auth.headers)
        assert ok.status_code == 200
    limited = await client.patch(f"{ADMIN}/me", json={"department": "Ops"}, headers=auth.headers)
    assert limited.status_code == 429


@pytest.mark.usefixtures("trust_test_proxy")
async def test_audit_rows_record_the_admin_ip(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    ip = {"X-Forwarded-For": "203.0.113.50"}
    await create_admin(db_session, "ops@example.com", "analyst")
    auth = await sign_in(client, "ops@example.com", headers=ip)
    await client.patch(f"{ADMIN}/me", json={"department": "Ops"}, headers={**auth.headers, **ip})
    [login] = await _events(db_session, "admin.session.login")
    [update] = await _events(db_session, "admin.profile.updated")
    assert login.ip == update.ip == "203.0.113.50"
