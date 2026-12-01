"""Step 15b: audit log read API (/admin/audit/events, /me/audit-events,
/admin/audit/summary): auth wall, permission levels, filters, input limits."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditAction, AuditOutcome, AuditTargetType
from app.services import audit_service
from app.services.audit_service import SYSTEM_CLI
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    create_admin,
    normal_user_headers,
)

LEVELS = ["analyst", "support", "manager", "super_admin"]
EXPORT = str(uuid.uuid4())

# Every 15b endpoint, for the 401 wall.
ROUTES = [
    ("GET", "/audit/events", None),
    ("GET", "/audit/events/1", None),
    ("GET", "/me/audit-events", None),
    ("GET", "/audit/summary", None),
    ("POST", "/audit/integrity-checks", {}),
    ("GET", "/audit/integrity-checks", None),
    ("POST", "/audit/exports", {"scope": {}, "purpose": "x"}),
    ("GET", "/audit/exports", None),
    ("POST", f"/audit/exports/{EXPORT}/approve", {}),
    ("POST", f"/audit/exports/{EXPORT}/deny", {"reason": "nope nope"}),
    ("GET", f"/audit/exports/{EXPORT}/download", None),
]
MANAGER_ROUTES = [r for r in ROUTES if r[1] != "/me/audit-events"]
SUPER_ROUTES = [r for r in ROUTES if r[1].endswith(("/approve", "/deny"))]


def _iso(value: datetime) -> str:
    return value.isoformat()


async def _team(client: AsyncClient, db: AsyncSession) -> dict[str, AdminAuth]:
    return {
        level: await admin_with_session(client, db, f"{level}@example.com", level)
        for level in LEVELS
    }


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_every_audit_route_requires_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    user = await normal_user_headers(client, db_session, "founder@example.com")
    for headers in ({}, {"Authorization": "Bearer nonsense"}, user):
        resp = await client.request(method, f"{ADMIN}{path}", json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


async def test_levels_below_manager_are_refused(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = await _team(client, db_session)
    for level in ("analyst", "support"):
        for method, path, body in MANAGER_ROUTES:
            resp = await client.request(
                method, f"{ADMIN}{path}", json=body, headers=team[level].headers
            )
            assert resp.status_code == 403, (level, method, path, resp.text)
    for method, path, body in SUPER_ROUTES:
        resp = await client.request(
            method, f"{ADMIN}{path}", json=body, headers=team["manager"].headers
        )
        assert resp.status_code == 403, (method, path, resp.text)
    full = await client.post(
        f"{ADMIN}/audit/integrity-checks",
        json={"mode": "full"},
        headers=team["manager"].headers,
    )
    assert full.status_code == 403
    for level in ("manager", "super_admin"):
        resp = await client.get(f"{ADMIN}/audit/events", headers=team[level].headers)
        assert resp.status_code == 200


async def test_list_newest_first_without_sensitive_columns(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    resp = await client.get(f"{ADMIN}/audit/events", headers=auth.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total"] == 2 and body["limit"] == 50 and body["offset"] == 0
    first, second = body["items"]
    assert first["id"] > second["id"]
    assert first["action"] == "admin.session.login"
    assert first["actor_name"] == "Ops" and first["actor_role"] == "manager"
    assert first["category"] == "security" and first["outcome"] == "success"
    for hidden in ("ip", "device", "before_state", "after_state", "row_hash", "session_id"):
        assert hidden not in first


async def test_detail_has_snapshots_ip_and_hashes(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    await client.patch(f"{ADMIN}/me", json={"department": "Trust"}, headers=auth.headers)
    page = (await client.get(f"{ADMIN}/audit/events", headers=auth.headers)).json()
    update = next(i for i in page["items"] if i["action"] == "admin.profile.updated")
    resp = await client.get(f"{ADMIN}/audit/events/{update['id']}", headers=auth.headers)
    assert resp.status_code == 200, resp.text
    detail = resp.json()
    assert detail["before_state"] == {"department": None}
    assert detail["after_state"] == {"department": "Trust"}
    assert detail["ip"] == "127.0.0.1" and detail["session_id"]
    assert len(detail["row_hash"]) == 64 and len(detail["prev_hash"]) == 64
    missing = await client.get(f"{ADMIN}/audit/events/999999", headers=auth.headers)
    assert missing.status_code == 404
    for bad in ("0", "-1", "abc", str(2**63)):
        resp = await client.get(f"{ADMIN}/audit/events/{bad}", headers=auth.headers)
        assert resp.status_code == 422, bad


async def test_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    target, org = uuid.uuid4(), uuid.uuid4()
    await audit_service.record(
        db_session,
        SYSTEM_CLI,
        AuditAction.readiness_rejected,
        target_type=AuditTargetType.readiness_item,
        target_id=target,
        org_id=org,
        reason="Evidence 100% missing_here",
        outcome=AuditOutcome.failure,
    )
    await db_session.commit()

    async def ids(**params) -> list[str]:
        resp = await client.get(f"{ADMIN}/audit/events", params=params, headers=auth.headers)
        assert resp.status_code == 200, resp.text
        return [i["action"] for i in resp.json()["items"]]

    assert await ids(category="verification") == ["readiness.rejected"]
    assert await ids(outcome="failure") == ["readiness.rejected"]
    assert await ids(target_type="readiness_item", target_id=str(target)) == ["readiness.rejected"]
    assert await ids(org_id=str(org)) == ["readiness.rejected"]
    assert await ids(org_id=str(uuid.uuid4())) == []
    assert await ids(action="admin.session.login") == ["admin.session.login"]
    me = (await client.get(f"{ADMIN}/me", headers=auth.headers)).json()
    assert set(await ids(actor_id=me["id"])) == {"admin.session.login", "admin.mfa.enrolled"}
    # Search is a literal substring: % and _ are not wildcards.
    assert await ids(q="100% missing_") == ["readiness.rejected"]
    assert await ids(q="1%0") == []
    assert await ids(q="READINESS") == ["readiness.rejected"]
    # Time window.
    now = datetime.now(UTC)
    future = {"from": _iso(now + timedelta(hours=1)), "to": _iso(now + timedelta(hours=2))}
    assert await ids(**future) == []
    old = await ids(**{"from": _iso(now - timedelta(days=3)), "to": _iso(now - timedelta(days=2))})
    assert old == []


@pytest.mark.parametrize(
    "params",
    [
        {"limit": 0},
        {"limit": 101},
        {"offset": -1},
        {"category": "gossip"},
        {"outcome": "blocked"},
        {"action": "made.up"},
        {"target_type": "planet"},
        {"actor_id": "not-a-uuid"},
        {"q": "x" * 101},
        {"from": "yesterday"},
    ],
)
async def test_list_input_limits(
    client: AsyncClient, db_session: AsyncSession, params: dict
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    resp = await client.get(f"{ADMIN}/audit/events", params=params, headers=auth.headers)
    assert resp.status_code == 422, (params, resp.text)


async def test_time_window_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    now = datetime.now(UTC)
    for params in (
        {"from": _iso(now), "to": _iso(now - timedelta(hours=1))},
        {"from": _iso(now), "to": _iso(now)},
        {"from": _iso(now - timedelta(days=400)), "to": _iso(now)},
    ):
        resp = await client.get(f"{ADMIN}/audit/events", params=params, headers=auth.headers)
        assert resp.status_code == 422, params
        assert resp.json()["error"]["code"] == "VALIDATION_ERROR"


async def test_my_events_are_only_mine(client: AsyncClient, db_session: AsyncSession) -> None:
    team = await _team(client, db_session)
    boss = (await client.get(f"{ADMIN}/me", headers=team["super_admin"].headers)).json()
    for level in ("analyst", "support"):
        mine = await client.get(
            f"{ADMIN}/me/audit-events",
            params={"actor_id": boss["id"]},  # ignored: always the caller
            headers=team[level].headers,
        )
        assert mine.status_code == 200, mine.text
        items = mine.json()["items"]
        assert items and {i["actor_role"] for i in items} == {level}
        me = (await client.get(f"{ADMIN}/me", headers=team[level].headers)).json()
        assert {i["actor_id"] for i in items} == {me["id"]}
        assert "before_state" not in items[0]


async def test_summary(client: AsyncClient, db_session: AsyncSession) -> None:
    team = await _team(client, db_session)
    await client.get(f"{ADMIN}/staff", headers=team["analyst"].headers)  # denied row
    await client.patch(f"{ADMIN}/me", json={"department": "Ops"}, headers=team["manager"].headers)
    resp = await client.get(f"{ADMIN}/audit/summary", headers=team["manager"].headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    # 4 admins x (enrolled + login) + 1 denied + 1 profile update
    assert body["events_24h"] == 10 and body["chain_head_id"] == 10
    assert body["privileged_actions_24h"] == 1
    assert body["denied_24h"] == 1
    assert body["latest_integrity_check"] is None
    check = await client.post(
        f"{ADMIN}/audit/integrity-checks", json={}, headers=team["manager"].headers
    )
    assert check.status_code == 201
    body = (await client.get(f"{ADMIN}/audit/summary", headers=team["manager"].headers)).json()
    assert body["latest_integrity_check"]["status"] == "ok"
    assert body["latest_integrity_check"]["verified_through"] == 10


async def test_read_rate_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    monkeypatch.setattr(settings, "AUDIT_READ_LIMIT", 2)
    for _ in range(2):
        assert (await client.get(f"{ADMIN}/audit/events", headers=auth.headers)).status_code == 200
    assert (await client.get(f"{ADMIN}/audit/summary", headers=auth.headers)).status_code == 429


async def test_there_is_no_write_endpoint_for_events(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "super_admin")
    for method in ("POST", "PUT", "PATCH", "DELETE"):
        resp = await client.request(
            method, f"{ADMIN}/audit/events", json={"action": "x"}, headers=auth.headers
        )
        assert resp.status_code == 405, method
        resp = await client.request(method, f"{ADMIN}/audit/events/1", headers=auth.headers)
        assert resp.status_code == 405, method
