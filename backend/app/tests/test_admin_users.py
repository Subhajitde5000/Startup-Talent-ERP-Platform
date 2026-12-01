"""Step 15c: admin users and organizations (/admin/users, /admin/organizations).

Covers permission levels per endpoint, user-token rejection, IDOR (session of
another user, deleted organization), self / admin-staff guards, state
machine conflicts, mass assignment on server-owned fields, the audit row of
every write, input limits and the shared write rate limit.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.audit import AuditEvent
from app.models.auth import AuthSession
from app.models.organization import (
    MemberStatus,
    Organization,
    OrganizationMember,
    OrgRole,
    OrgType,
)
from app.models.profile import CasePriority, DataRequest, DataRequestStatus, DataRequestType
from app.models.user import AccountStatus, ReviewState, User, UserRole, UserRoleRow
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    USER_PASSWORD,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)

REASON = {"reason": "Trust and safety review T-1001"}
LEVELS = ["analyst", "support", "manager", "super_admin"]


# ----------------------------------------------------------------- helpers


async def _make_user(
    db: AsyncSession,
    email: str,
    *,
    roles: tuple[UserRole, ...] = (UserRole.jobseeker,),
    status: AccountStatus = AccountStatus.active,
    verification: ReviewState = ReviewState.unverified,
    email_verified: bool = True,
    two_factor: bool = False,
    created_at: datetime | None = None,
) -> User:
    user = User(
        primary_email=email,
        password_hash=hash_password(USER_PASSWORD),
        display_name=email.split("@")[0].title(),
        status=status,
        verification=verification,
        email_verified_at=datetime.now(UTC) if email_verified else None,
        two_factor_enabled=two_factor,
        region="Kolkata, WB",
    )
    if created_at is not None:
        user.created_at = created_at
    if status == AccountStatus.deleted:
        user.deleted_at = datetime.now(UTC)
    db.add(user)
    await db.flush()
    for i, role in enumerate(roles):
        db.add(UserRoleRow(user_id=user.id, role=role, is_primary=i == 0))
    await db.commit()
    return user


async def _make_org(
    db: AsyncSession,
    name: str,
    *,
    type: OrgType = OrgType.startup,  # noqa: A002
    status: str = "active",
    verified: bool = False,
    members: tuple[tuple[User, OrgRole], ...] = (),
    deleted: bool = False,
) -> Organization:
    org = Organization(
        name=name,
        slug=name.lower().replace(" ", "-"),
        type=type,
        status=status,
        city="Kolkata",
        verified_at=datetime.now(UTC) if verified else None,
        deleted_at=datetime.now(UTC) if deleted else None,
    )
    db.add(org)
    await db.flush()
    for user, role in members:
        db.add(
            OrganizationMember(
                org_id=org.id,
                user_id=user.id,
                role=role,
                status=MemberStatus.active,
                joined_at=datetime.now(UTC),
            )
        )
    await db.commit()
    return org


async def _login(client: AsyncClient, email: str) -> dict:
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": USER_PASSWORD})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _fresh_user(db: AsyncSession, user_id: uuid.UUID) -> User:
    return (
        await db.execute(
            select(User).where(User.id == user_id).execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _sessions(db: AsyncSession, user_id: uuid.UUID) -> list[AuthSession]:
    rows = await db.execute(
        select(AuthSession)
        .where(AuthSession.user_id == user_id)
        .order_by(AuthSession.created_at)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars())


async def _events(db: AsyncSession, action: str) -> list[AuditEvent]:
    rows = await db.execute(
        select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id)
    )
    return list(rows.scalars())


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


# ----------------------------------------------------------------- 401 / user token

ROUTES = [
    ("GET", "/users", None),
    ("GET", "/users/summary", None),
    ("GET", f"/users/{uuid.uuid4()}", None),
    ("POST", f"/users/{uuid.uuid4()}/suspend", REASON),
    ("POST", f"/users/{uuid.uuid4()}/restore", REASON),
    ("POST", f"/users/{uuid.uuid4()}/force-logout", REASON),
    ("POST", f"/users/{uuid.uuid4()}/sessions/{uuid.uuid4()}/revoke", REASON),
    ("POST", f"/users/{uuid.uuid4()}/verification", {**REASON, "state": "verified"}),
    ("POST", f"/users/{uuid.uuid4()}/delete", {**REASON, "confirm_email": "a@b.co"}),
    ("GET", "/organizations", None),
    ("GET", f"/organizations/{uuid.uuid4()}", None),
    ("POST", f"/organizations/{uuid.uuid4()}/suspend", REASON),
    ("POST", f"/organizations/{uuid.uuid4()}/restore", REASON),
    ("POST", f"/organizations/{uuid.uuid4()}/verification", {**REASON, "verified": True}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_every_route_requires_an_admin_token(
    client: AsyncClient, method: str, path: str, body: dict | None
) -> None:
    for headers in ({}, {"Authorization": "Bearer nonsense"}):
        resp = await client.request(method, f"{ADMIN}{path}", json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


async def test_a_normal_user_token_is_rejected_everywhere(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await normal_user_headers(client, db_session, "founder@example.com")
    for method, path, body in ROUTES:
        resp = await client.request(method, f"{ADMIN}{path}", json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


# ----------------------------------------------------------------- levels


async def test_permission_levels_per_endpoint(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = {level: await _admin(client, db_session, level) for level in LEVELS}
    target = await _make_user(db_session, "target@example.com")
    org = await _make_org(db_session, "Level Labs")
    uid, oid = target.id, org.id

    reads = [
        "/users?limit=5",
        "/users/summary",
        f"/users/{uid}",
        "/organizations",
        f"/organizations/{oid}",
    ]
    for path in reads:
        resp = await client.get(f"{ADMIN}{path}", headers=team["analyst"].headers)
        assert resp.status_code == 403, (path, resp.text)
        for level in ("support", "manager", "super_admin"):
            resp = await client.get(f"{ADMIN}{path}", headers=team[level].headers)
            assert resp.status_code == 200, (level, path, resp.text)

    manager_only = [
        (f"/users/{uid}/verification", {**REASON, "state": "verified"}),
        (f"/organizations/{oid}/suspend", REASON),
        (f"/organizations/{oid}/restore", REASON),
        (f"/organizations/{oid}/verification", {**REASON, "verified": True}),
    ]
    support_ok = [
        (f"/users/{uid}/suspend", REASON),
        (f"/users/{uid}/restore", REASON),
        (f"/users/{uid}/force-logout", REASON),
        (f"/users/{uid}/sessions/{uuid.uuid4()}/revoke", REASON),
    ]
    delete = (f"/users/{uid}/delete", {**REASON, "confirm_email": "target@example.com"})
    for path, body in support_ok + manager_only + [delete]:
        resp = await client.post(f"{ADMIN}{path}", json=body, headers=team["analyst"].headers)
        assert resp.status_code == 403, (path, resp.text)
    for path, body in manager_only + [delete]:
        resp = await client.post(f"{ADMIN}{path}", json=body, headers=team["support"].headers)
        assert resp.status_code == 403, (path, resp.text)
    resp = await client.post(f"{ADMIN}{delete[0]}", json=delete[1], headers=team["manager"].headers)
    assert resp.status_code == 403

    # Allowed levels get through the level check (to a real answer).
    resp = await client.post(
        f"{ADMIN}/users/{uid}/suspend", json=REASON, headers=team["support"].headers
    )
    assert resp.status_code == 200, resp.text
    resp = await client.post(
        f"{ADMIN}/organizations/{oid}/suspend", json=REASON, headers=team["manager"].headers
    )
    assert resp.status_code == 200, resp.text
    resp = await client.post(
        f"{ADMIN}{delete[0]}", json=delete[1], headers=team["super_admin"].headers
    )
    assert resp.status_code == 200, resp.text

    # Refusals are audited (15b) and nothing changed for the refused writes.
    denied = await _events(db_session, "admin.access.denied")
    assert len(denied) >= 10
    assert (await _fresh_user(db_session, uid)).status == AccountStatus.deleted


# ----------------------------------------------------------------- user reads


async def test_list_users_search_filters_and_pagination(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    old = datetime.now(UTC) - timedelta(days=30)
    asha = await _make_user(
        db_session,
        "asha@example.com",
        roles=(UserRole.startup, UserRole.jobseeker),
        verification=ReviewState.verified,
        two_factor=True,
        created_at=old,
    )
    await _make_user(db_session, "ben@example.com", roles=(UserRole.mentor,))
    await _make_user(db_session, "cara@example.com", status=AccountStatus.suspended)
    await _make_user(db_session, "gone@example.com", status=AccountStatus.deleted)
    await _make_org(db_session, "Asha Labs", members=((asha, OrgRole.owner),), verified=True)
    await _make_org(
        db_session, "Second Co", type=OrgType.employer, members=((asha, OrgRole.member),)
    )

    url = f"{ADMIN}/users"
    resp = await client.get(url, headers=support.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    emails = [i["email"] for i in body["items"]]
    # Default view hides deleted accounts; the admin staff account is listed.
    assert "gone@example.com" not in emails
    assert {"asha@example.com", "ben@example.com", "cara@example.com"} <= set(emails)
    assert body["total"] == 4 and body["limit"] == 20 and body["offset"] == 0
    me = next(i for i in body["items"] if i["email"] == "support@example.com")
    assert me["is_admin"] is True

    row = (await client.get(url, params={"q": "ASHA"}, headers=support.headers)).json()["items"]
    assert [i["email"] for i in row] == ["asha@example.com"]
    item = row[0]
    assert item["roles"] == ["startup", "jobseeker"]
    assert item["primary_org"]["name"] == "Asha Labs" and item["primary_org"]["role"] == "owner"
    assert item["org_count"] == 2
    assert item["verification"] == "verified" and item["two_factor_enabled"] is True
    assert item["is_admin"] is False and item["email_verified"] is True
    assert "password_hash" not in item and "plan" not in item

    # The search also matches an organization the user belongs to.
    by_org = (await client.get(url, params={"q": "second co"}, headers=support.headers)).json()
    assert [i["email"] for i in by_org["items"]] == ["asha@example.com"]
    by_id = (await client.get(url, params={"q": str(asha.id)}, headers=support.headers)).json()
    assert [i["id"] for i in by_id["items"]] == [str(asha.id)]
    # LIKE wildcards in the search are literal.
    assert (await client.get(url, params={"q": "%"}, headers=support.headers)).json()["total"] == 0

    async def emails_for(**params) -> set[str]:
        resp = await client.get(url, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return {i["email"] for i in resp.json()["items"]}

    assert await emails_for(role="mentor") == {"ben@example.com"}
    assert await emails_for(status="suspended") == {"cara@example.com"}
    assert await emails_for(status="deleted") == {"gone@example.com"}
    assert await emails_for(verification="verified") == {"asha@example.com"}
    assert await emails_for(is_admin="true") == {"support@example.com"}
    assert "support@example.com" not in await emails_for(is_admin="false")

    page = (await client.get(url, params={"limit": 2, "offset": 2}, headers=support.headers)).json()
    assert len(page["items"]) == 2 and page["total"] == 4

    for bad in (
        {"limit": 0},
        {"limit": 101},
        {"offset": -1},
        {"q": "x" * 101},
        {"role": "wizard"},
        {"status": "frozen"},
    ):
        resp = await client.get(url, params=bad, headers=support.headers)
        assert resp.status_code == 422, (bad, resp.text)


async def test_summary_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    old = datetime.now(UTC) - timedelta(days=30)
    await _make_user(db_session, "a@example.com", two_factor=True, created_at=old)
    await _make_user(db_session, "b@example.com", roles=(UserRole.mentor,), created_at=old)
    await _make_user(db_session, "c@example.com", status=AccountStatus.suspended)
    await _make_user(db_session, "d@example.com", status=AccountStatus.deleted)
    await _make_org(db_session, "Live Org")
    await _make_org(db_session, "Held Org", status="suspended")
    await _make_org(db_session, "Gone Org", deleted=True)

    resp = await client.get(f"{ADMIN}/users/summary", headers=support.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    # support admin + a, b, c (d is deleted and never counted)
    assert body["total_users"] == 4
    assert body["signups_last_7_days"] == 2
    # The support admin enrolled MFA at sign-in, plus "a": 2 of 4.
    assert body["two_factor_rate"] == 50.0
    assert body["suspended"] == 1
    assert body["by_role"]["mentor"] == 1 and body["by_role"]["jobseeker"] == 2
    assert body["by_role"]["admin"] == 1 and set(body["by_role"]) == {r.value for r in UserRole}
    assert body["by_status"]["deleted"] == 0 and body["by_status"]["active"] == 3
    assert body["active_organizations"] == 1


async def test_user_detail_shows_memberships_sessions_and_data_requests(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    user = await _make_user(db_session, "dee@example.com", roles=(UserRole.startup,))
    await _make_org(db_session, "Dee Labs", members=((user, OrgRole.owner),))
    await _login(client, "dee@example.com")
    now = datetime.now(UTC)
    db_session.add(
        DataRequest(
            request_type=DataRequestType.erasure,
            data_subject_id=user.id,
            status=DataRequestStatus.received,
            priority=CasePriority.normal,
            received_at=now,
            due_at=now + timedelta(days=30),
        )
    )
    await db_session.commit()

    resp = await client.get(f"{ADMIN}/users/{user.id}", headers=support.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["email"] == "dee@example.com" and body["locale"] == "en-IN"
    assert [m["name"] for m in body["memberships"]] == ["Dee Labs"]
    assert body["memberships"][0]["role"] == "owner"
    assert len(body["sessions"]) == 1 and body["sessions"][0]["kind"] == "user"
    assert "refresh_token_hash" not in body["sessions"][0]
    assert [r["request_type"] for r in body["data_requests"]] == ["erasure"]

    assert (
        await client.get(f"{ADMIN}/users/{uuid.uuid4()}", headers=support.headers)
    ).status_code == 404
    assert (
        await client.get(f"{ADMIN}/users/not-a-uuid", headers=support.headers)
    ).status_code == 422


# ----------------------------------------------------------------- user writes


async def test_suspend_blocks_the_user_and_restore_brings_them_back(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    headers = await normal_user_headers(client, db_session, "ella@example.com")
    user = (
        await db_session.execute(select(User).where(User.primary_email == "ella@example.com"))
    ).scalar_one()
    assert (await client.get("/api/v1/users/me", headers=headers)).status_code == 200

    resp = await client.post(
        f"{ADMIN}/users/{user.id}/suspend", json=REASON, headers=support.headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "suspended" and resp.json()["sessions"] == []
    # The still-unexpired access token is refused on the very next request.
    me = await client.get("/api/v1/users/me", headers=headers)
    assert me.status_code == 403 and me.json()["error"]["code"] == "ACCOUNT_SUSPENDED"
    assert all(s.revoked_reason == "admin_suspended" for s in await _sessions(db_session, user.id))

    [event] = await _events(db_session, "user.suspended")
    assert event.target_type == "user" and event.target_id == user.id
    assert event.reason == REASON["reason"] and event.permission == "users.manage"
    assert event.before_state == {"status": "active"}
    after = event.after_state or {}
    assert after["status"] == "suspended" and after["sessions_ended"] >= 1
    assert event.category == "admin_action"

    again = await client.post(
        f"{ADMIN}/users/{user.id}/suspend", json=REASON, headers=support.headers
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "INVALID_STATE"

    resp = await client.post(
        f"{ADMIN}/users/{user.id}/restore", json=REASON, headers=support.headers
    )
    assert resp.status_code == 200 and resp.json()["status"] == "active"
    assert (await client.get("/api/v1/users/me", headers=headers)).status_code == 200
    again = await client.post(
        f"{ADMIN}/users/{user.id}/restore", json=REASON, headers=support.headers
    )
    assert again.status_code == 409
    assert len(await _events(db_session, "user.restored")) == 1


async def test_restore_never_skips_email_verification(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    user = await _make_user(
        db_session, "fresh@example.com", status=AccountStatus.pending, email_verified=False
    )
    for action in ("suspend", "restore"):
        resp = await client.post(
            f"{ADMIN}/users/{user.id}/{action}", json=REASON, headers=support.headers
        )
        assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "pending"


async def test_force_logout_and_single_session_revoke(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    user = await _make_user(db_session, "gita@example.com")
    other = await _make_user(db_session, "hari@example.com")
    first = await _login(client, "gita@example.com")
    await _login(client, "gita@example.com")
    await _login(client, "hari@example.com")
    gita_sessions = await _sessions(db_session, user.id)
    [hari_session] = await _sessions(db_session, other.id)
    assert len(gita_sessions) == 2

    # Another user's session through this user's path: 404, nothing revoked.
    resp = await client.post(
        f"{ADMIN}/users/{user.id}/sessions/{hari_session.id}/revoke",
        json=REASON,
        headers=support.headers,
    )
    assert resp.status_code == 404
    assert (await _sessions(db_session, other.id))[0].revoked_at is None

    target = gita_sessions[1]
    resp = await client.post(
        f"{ADMIN}/users/{user.id}/sessions/{target.id}/revoke",
        json=REASON,
        headers=support.headers,
    )
    assert resp.status_code == 200, resp.text
    assert [s["id"] for s in resp.json()["sessions"]] == [str(gita_sessions[0].id)]
    [event] = await _events(db_session, "user.session.revoked")
    assert event.target_type == "auth_session" and event.target_id == target.id
    assert event.category == "security"
    # Already revoked -> 404 (no live session with that id).
    resp = await client.post(
        f"{ADMIN}/users/{user.id}/sessions/{target.id}/revoke",
        json=REASON,
        headers=support.headers,
    )
    assert resp.status_code == 404

    resp = await client.post(
        f"{ADMIN}/users/{user.id}/force-logout", json=REASON, headers=support.headers
    )
    assert resp.status_code == 200 and resp.json()["sessions"] == []
    refresh = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert refresh.status_code == 401
    [event] = await _events(db_session, "user.sessions.revoked")
    assert event.after_state == {"sessions_ended": 1}
    # The other user's session is untouched.
    assert (await _sessions(db_session, other.id))[0].revoked_at is None


async def test_self_admin_staff_deleted_and_unknown_targets(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await _admin(client, db_session, "super_admin")
    other_admin = await _admin(client, db_session, "analyst")
    me = (
        await db_session.execute(select(User).where(User.primary_email == sup.email))
    ).scalar_one()
    staff = (
        await db_session.execute(select(User).where(User.primary_email == other_admin.email))
    ).scalar_one()
    gone = await _make_user(db_session, "gone@example.com", status=AccountStatus.deleted)

    writes = [
        ("suspend", REASON),
        ("force-logout", REASON),
        ("verification", {**REASON, "state": "verified"}),
    ]
    for action, body in writes:
        resp = await client.post(f"{ADMIN}/users/{me.id}/{action}", json=body, headers=sup.headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
        resp = await client.post(
            f"{ADMIN}/users/{staff.id}/{action}", json=body, headers=sup.headers
        )
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "ADMIN_ACCOUNT"
        resp = await client.post(
            f"{ADMIN}/users/{gone.id}/{action}", json=body, headers=sup.headers
        )
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
        resp = await client.post(
            f"{ADMIN}/users/{uuid.uuid4()}/{action}", json=body, headers=sup.headers
        )
        assert resp.status_code == 404
    # The analyst admin can still use the console: nothing happened to them.
    assert (await client.get(f"{ADMIN}/me", headers=other_admin.headers)).status_code == 200
    assert await _events(db_session, "user.suspended") == []


async def test_mass_assignment_and_validation_on_write_bodies(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await _admin(client, db_session, "super_admin")
    user = await _make_user(db_session, "ivy@example.com")
    org = await _make_org(db_session, "Ivy Org")
    bad = [
        (f"/users/{user.id}/suspend", {}),
        (f"/users/{user.id}/suspend", {"reason": "  "}),
        (f"/users/{user.id}/suspend", {"reason": "x" * 501}),
        (f"/users/{user.id}/suspend", {**REASON, "status": "active"}),
        (f"/users/{user.id}/restore", {**REASON, "deleted_at": None}),
        (f"/users/{user.id}/force-logout", {**REASON, "user_id": str(uuid.uuid4())}),
        (f"/users/{user.id}/verification", {**REASON, "state": "pending"}),
        (f"/users/{user.id}/verification", {**REASON, "state": "expired"}),
        (f"/users/{user.id}/verification", {**REASON, "state": "verified", "verification": "x"}),
        (f"/users/{user.id}/verification", REASON),
        (f"/users/{user.id}/delete", REASON),
        (f"/users/{user.id}/delete", {**REASON, "confirm_email": "ivy@example.com", "hard": True}),
        (f"/organizations/{org.id}/suspend", {**REASON, "status": "active"}),
        (f"/organizations/{org.id}/verification", {**REASON, "verified": True, "verified_at": "x"}),
        (f"/organizations/{org.id}/verification", {**REASON, "verified": "maybe"}),
    ]
    for path, body in bad:
        resp = await client.post(f"{ADMIN}{path}", json=body, headers=sup.headers)
        assert resp.status_code == 422, (path, body, resp.text)
        assert resp.json()["error"]["code"] == "VALIDATION_ERROR"
    fresh = await _fresh_user(db_session, user.id)
    assert fresh.status == AccountStatus.active and fresh.verification == ReviewState.unverified
    assert fresh.deleted_at is None
    assert await _events(db_session, "user.suspended") == []


async def test_set_user_verification(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    user = await _make_user(db_session, "jai@example.com", verification=ReviewState.pending)
    url = f"{ADMIN}/users/{user.id}/verification"
    resp = await client.post(url, json={**REASON, "state": "verified"}, headers=manager.headers)
    assert resp.status_code == 200 and resp.json()["verification"] == "verified"
    again = await client.post(url, json={**REASON, "state": "verified"}, headers=manager.headers)
    assert again.status_code == 409 and again.json()["error"]["code"] == "INVALID_STATE"
    resp = await client.post(url, json={**REASON, "state": "rejected"}, headers=manager.headers)
    assert resp.json()["verification"] == "rejected"
    events = await _events(db_session, "user.verification.set")
    assert [(e.after_state or {})["verification"] for e in events] == ["verified", "rejected"]
    assert events[0].before_state == {"verification": "pending"}
    assert events[0].category == "verification" and events[0].permission == "users.verify"


async def test_delete_user_is_a_confirmed_soft_delete(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await _admin(client, db_session, "super_admin")
    user = await _make_user(db_session, "kim@example.com")
    await _login(client, "kim@example.com")
    url = f"{ADMIN}/users/{user.id}/delete"

    wrong = await client.post(
        url, json={**REASON, "confirm_email": "someone@example.com"}, headers=sup.headers
    )
    assert wrong.status_code == 422
    assert wrong.json()["error"]["details"][0]["loc"] == ["body", "confirm_email"]
    assert (await _fresh_user(db_session, user.id)).status == AccountStatus.active

    resp = await client.post(
        url, json={**REASON, "confirm_email": " KIM@Example.com "}, headers=sup.headers
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "deleted" and body["deleted_at"] and body["sessions"] == []
    fresh = await _fresh_user(db_session, user.id)
    assert fresh.deleted_at is not None and fresh.primary_email == "kim@example.com"
    login = await client.post(
        "/api/v1/auth/login", json={"email": "kim@example.com", "password": USER_PASSWORD}
    )
    assert login.status_code in (401, 403)

    listed = await client.get(f"{ADMIN}/users", headers=sup.headers)
    assert str(user.id) not in {i["id"] for i in listed.json()["items"]}
    shown = await client.get(f"{ADMIN}/users", params={"status": "deleted"}, headers=sup.headers)
    assert [i["id"] for i in shown.json()["items"]] == [str(user.id)]
    # Detail stays readable; further actions are refused.
    assert (await client.get(f"{ADMIN}/users/{user.id}", headers=sup.headers)).status_code == 200
    again = await client.post(
        url, json={**REASON, "confirm_email": "kim@example.com"}, headers=sup.headers
    )
    assert again.status_code == 409
    [event] = await _events(db_session, "user.deleted")
    assert event.permission == "users.delete" and (event.after_state or {})["status"] == "deleted"


# ----------------------------------------------------------------- organizations


async def test_org_list_filters_and_detail(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    owner = await _make_user(db_session, "owner@example.com")
    member = await _make_user(db_session, "member@example.com")
    alpha = await _make_org(
        db_session,
        "Alpha Labs",
        verified=True,
        members=((member, OrgRole.member), (owner, OrgRole.owner)),
    )
    await _make_org(db_session, "Beta Hiring", type=OrgType.employer, status="suspended")
    gone = await _make_org(db_session, "Gone Org", deleted=True)

    url = f"{ADMIN}/organizations"
    body = (await client.get(url, headers=support.headers)).json()
    assert {i["name"] for i in body["items"]} == {"Alpha Labs", "Beta Hiring"}
    assert body["total"] == 2
    item = next(i for i in body["items"] if i["name"] == "Alpha Labs")
    assert item["member_count"] == 2 and item["verified_at"] and item["type"] == "startup"

    async def names(**params) -> set[str]:
        resp = await client.get(url, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return {i["name"] for i in resp.json()["items"]}

    assert await names(type="employer") == {"Beta Hiring"}
    assert await names(status="suspended") == {"Beta Hiring"}
    assert await names(verified="true") == {"Alpha Labs"}
    assert await names(verified="false") == {"Beta Hiring"}
    assert await names(q="alpha") == {"Alpha Labs"}
    assert await names(q=str(alpha.id)) == {"Alpha Labs"}
    for bad in ({"type": "cult"}, {"limit": 500}, {"q": "y" * 101}):
        assert (await client.get(url, params=bad, headers=support.headers)).status_code == 422

    detail = await client.get(f"{url}/{alpha.id}", headers=support.headers)
    assert detail.status_code == 200, detail.text
    members = detail.json()["members"]
    assert [m["email"] for m in members] == ["owner@example.com", "member@example.com"]
    assert [m["verification"] for m in members] == ["unverified", "unverified"]
    assert detail.json()["open_jobs"] == 0
    assert detail.json()["member_count"] == 2
    assert (await client.get(f"{url}/{gone.id}", headers=support.headers)).status_code == 404
    assert (await client.get(f"{url}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_org_suspend_restore_and_verification(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    org = await _make_org(db_session, "Gamma Co")
    gone = await _make_org(db_session, "Gone Co", deleted=True)
    url = f"{ADMIN}/organizations/{org.id}"

    resp = await client.post(f"{url}/suspend", json=REASON, headers=manager.headers)
    assert resp.status_code == 200 and resp.json()["status"] == "suspended"
    again = await client.post(f"{url}/suspend", json=REASON, headers=manager.headers)
    assert again.status_code == 409 and again.json()["error"]["code"] == "INVALID_STATE"
    resp = await client.post(f"{url}/restore", json=REASON, headers=manager.headers)
    assert resp.status_code == 200 and resp.json()["status"] == "active"
    assert (
        await client.post(f"{url}/restore", json=REASON, headers=manager.headers)
    ).status_code == 409

    resp = await client.post(
        f"{url}/verification", json={**REASON, "verified": True}, headers=manager.headers
    )
    assert resp.status_code == 200 and resp.json()["verified_at"]
    again = await client.post(
        f"{url}/verification", json={**REASON, "verified": True}, headers=manager.headers
    )
    assert again.status_code == 409
    resp = await client.post(
        f"{url}/verification", json={**REASON, "verified": False}, headers=manager.headers
    )
    assert resp.status_code == 200 and resp.json()["verified_at"] is None

    for action, body in (("suspend", REASON), ("verification", {**REASON, "verified": True})):
        resp = await client.post(
            f"{ADMIN}/organizations/{gone.id}/{action}", json=body, headers=manager.headers
        )
        assert resp.status_code == 404

    [suspended] = await _events(db_session, "org.suspended")
    assert suspended.target_type == "organization" and suspended.org_id == org.id
    assert suspended.permission == "orgs.manage" and suspended.reason == REASON["reason"]
    assert len(await _events(db_session, "org.restored")) == 1
    verification = await _events(db_session, "org.verification.set")
    assert [(e.after_state or {})["verified"] for e in verification] == [True, False]


async def test_suspended_org_is_hidden_from_its_workspace(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Suspension reuses the existing org status checks (startup routes 404)."""
    manager = await _admin(client, db_session, "manager")
    headers = await normal_user_headers(client, db_session, "lead@example.com")
    lead = (
        await db_session.execute(select(User).where(User.primary_email == "lead@example.com"))
    ).scalar_one()
    org = await _make_org(db_session, "Delta Startup", members=((lead, OrgRole.owner),))
    path = f"/api/v1/organizations/{org.id}/milestones"
    assert (await client.get(path, headers=headers)).status_code == 200
    await client.post(
        f"{ADMIN}/organizations/{org.id}/suspend", json=REASON, headers=manager.headers
    )
    assert (await client.get(path, headers=headers)).status_code == 404


async def test_writes_share_the_admin_write_rate_limit(
    client: AsyncClient, db_session: AsyncSession, settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    support = await _admin(client, db_session, "support")
    user = await _make_user(db_session, "lim@example.com")
    monkeypatch.setattr(settings, "ADMIN_WRITE_LIMIT", 2)
    codes = []
    for _ in range(3):
        resp = await client.post(
            f"{ADMIN}/users/{user.id}/force-logout", json=REASON, headers=support.headers
        )
        codes.append(resp.status_code)
    assert codes == [200, 200, 429]
