"""Step 15l: platform configuration (/admin/config/...) and your own console
preferences (/admin/me/preferences).

Covers 401 / user-token rejection on every route; levels (analysts and
support read; managers write flags; only super admins write limits; any
admin manages only their own preferences); feature flags (key rules and
uniqueness, value checked against the type, environments, archive is final
and its own audit action, filters and counts); platform limits (exactly one
value, switching between number and text, non-negative, decimals); the
preferences (defaults without a row, first change creates it, locked
categories, no-op writes nothing, isolation between admins); validation and
mass assignment (every server-owned field and the fixed keys are a 422);
nothing-changed 409; 404; and the audit row of every write.

These records are platform-wide (no organization and no references to other
records), so there is no cross-reference 422 to test beyond the fixed keys.
"""

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.platform_config import AdminPreferences, FeatureFlag, PlatformLimit
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, user_by_email

CFG = f"{ADMIN}/config"
FL = f"{CFG}/flags"
LI = f"{CFG}/limits"
PREF = f"{ADMIN}/me/preferences"
REASON = {"reason": "Configuration change review"}


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _flag(**extra) -> dict:
    return {
        **REASON,
        "key": "advanced-data-rooms",
        "name": "High-Security Investor Data Rooms",
        "description": "Watermarked, view-only data rooms for investors.",
        "owner_team": "product",
        **extra,
    }


def _limit(**extra) -> dict:
    return {
        **REASON,
        "limit_key": "daily-job-posts",
        "label": "Max daily job postings (employer tier)",
        "value_num": "50",
        "unit": "posts/day",
        "owner_team": "product",
        **extra,
    }


async def _post(client, path: str, body: dict, auth: AdminAuth) -> dict:
    resp = await client.post(path, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _count(db: AsyncSession, model) -> int:
    return int(await db.scalar(select(func.count()).select_from(model)) or 0)


async def _audit_count(db: AsyncSession, action: str) -> int:
    return int(
        await db.scalar(
            select(func.count()).select_from(AuditEvent).where(AuditEvent.action == action)
        )
        or 0
    )


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", FL, None),
    ("POST", FL, _flag()),
    ("GET", f"{FL}/{_ID}", None),
    ("PATCH", f"{FL}/{_ID}", {**REASON, "status": "on"}),
    ("GET", LI, None),
    ("POST", LI, _limit()),
    ("GET", f"{LI}/{_ID}", None),
    ("PATCH", f"{LI}/{_ID}", {**REASON, "label": "Other"}),
    ("GET", PREF, None),
    ("PATCH", PREF, {"theme": "dark"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    root = await _admin(client, db_session, "super_admin")
    flag = await _post(client, FL, _flag(), root)
    limit = await _post(client, LI, _limit(), root)
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")

    for auth in (analyst, support, manager):
        for path in (FL, f"{FL}/{flag['id']}", LI, f"{LI}/{limit['id']}", PREF):
            assert (await client.get(path, headers=auth.headers)).status_code == 200, path

    # Flags: analyst and support no; manager yes.
    for auth in (analyst, support):
        for method, path, body in (
            ("POST", FL, _flag(key="other-flag")),
            ("PATCH", f"{FL}/{flag['id']}", {**REASON, "status": "on"}),
        ):
            resp = await client.request(method, path, json=body, headers=auth.headers)
            assert resp.status_code == 403, (auth.email, method, path)
    made = await _post(client, FL, _flag(key="manager-flag"), manager)
    assert made["changed_by"]["id"] == str((await user_by_email(db_session, manager.email)).id)
    on = await client.patch(
        f"{FL}/{flag['id']}", json={**REASON, "status": "on"}, headers=manager.headers
    )
    assert on.status_code == 200 and on.json()["status"] == "on"

    # Limits: only super admins write.
    for auth in (analyst, support, manager):
        for method, path, body in (
            ("POST", LI, _limit(limit_key="other-limit")),
            ("PATCH", f"{LI}/{limit['id']}", {**REASON, "label": "Changed label"}),
        ):
            resp = await client.request(method, path, json=body, headers=auth.headers)
            assert resp.status_code == 403, (auth.email, method, path)
    changed = await client.patch(
        f"{LI}/{limit['id']}", json={**REASON, "value_num": "60"}, headers=root.headers
    )
    assert changed.status_code == 200 and changed.json()["value_num"] == "60.0000"

    # Preferences: every level manages its own.
    for auth in (analyst, support, manager, root):
        resp = await client.patch(PREF, json={"density": "compact"}, headers=auth.headers)
        assert resp.status_code == 200 and resp.json()["density"] == "compact", auth.email

    assert await _count(db_session, FeatureFlag) == 2
    assert await _count(db_session, PlatformLimit) == 1
    assert await _count(db_session, AdminPreferences) == 4
    denied = await _audit_count(db_session, "admin.access.denied")
    assert denied >= 1


# ----------------------------------------------------------------- feature flags


async def test_flag_create_defaults_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    body = await _post(client, FL, _flag(), manager)
    assert body["key"] == "advanced-data-rooms"
    assert body["flag_type"] == "boolean" and body["value"] is False
    assert body["status"] == "off" and body["rollout_pct"] == 0
    assert body["environments"] == ["production"]
    assert body["owner_team"] == "product"
    assert [h["action"] for h in body["history"]] == ["config.flag.created"]

    row = (await events(db_session, "config.flag.created"))[0]
    assert row.category == "configuration" and row.permission == "flags.manage"
    assert row.target_type == "feature_flag" and str(row.target_id) == body["id"]
    assert row.reason == REASON["reason"]
    after = row.after_state or {}
    assert after["key"] == "advanced-data-rooms" and after["value"] is False
    assert after["environments"] == ["production"]

    # Defaults per type; environments are stored and returned in a fixed order.
    for kind, default in (("number", 0), ("string", ""), ("json", {})):
        made = await _post(client, FL, _flag(key=f"typed-{kind}", flag_type=kind), manager)
        assert made["value"] == default, kind
    staged = await _post(
        client,
        FL,
        _flag(
            key="instant-bank-verification",
            status="staged",
            rollout_pct=10,
            environments=["production", "development"],
            owner_team="trust",
        ),
        manager,
    )
    assert staged["environments"] == ["development", "production"]
    assert staged["rollout_pct"] == 10 and staged["status"] == "staged"

    dup = await client.post(FL, json=_flag(name="Again"), headers=manager.headers)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "KEY_TAKEN"
    assert await _count(db_session, FeatureFlag) == 5


async def test_flag_create_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    bad_bodies = [
        # keys
        _flag(key="A-flag"),
        _flag(key="-leading"),
        _flag(key="trailing-"),
        _flag(key="under_score"),
        _flag(key="has space"),
        _flag(key="x"),
        _flag(key="a" * 64),
        # values vs type
        _flag(value="yes"),
        _flag(value=1),
        _flag(value=None),
        _flag(flag_type="number", value=True),
        _flag(flag_type="number", value="5"),
        _flag(flag_type="string", value=5),
        _flag(flag_type="string", value="x" * 501),
        _flag(flag_type="json", value="text"),
        _flag(flag_type="json", value={"blob": "x" * 9000}),
        _flag(flag_type="flag"),
        # other fields
        _flag(environments=[]),
        _flag(environments=["production", "production"]),
        _flag(environments=["qa"]),
        _flag(rollout_pct=101),
        _flag(rollout_pct=-1),
        _flag(status="archived"),
        _flag(status="live"),
        _flag(owner_team="marketing"),
        _flag(name=" "),
        _flag(description="d" * 2001),
        {k: v for k, v in _flag().items() if k != "reason"},
        {k: v for k, v in _flag().items() if k != "owner_team"},
        _flag(reason="no"),
        # server-owned fields
        _flag(id=str(uuid.uuid4())),
        _flag(changed_by=str(uuid.uuid4())),
        _flag(created_at="2026-01-01T00:00:00Z"),
        _flag(updated_at="2026-01-01T00:00:00Z"),
    ]
    for bad in bad_bodies:
        resp = await client.post(FL, json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    assert await _count(db_session, FeatureFlag) == 0

    # Accepted edge cases: 2 and 63 characters, numbers as floats, arrays.
    await _post(client, FL, _flag(key="ab"), manager)
    await _post(client, FL, _flag(key="a" * 63), manager)
    await _post(client, FL, _flag(key="ratio", flag_type="number", value=0.25), manager)
    await _post(client, FL, _flag(key="regions", flag_type="json", value=["in", "sg"]), manager)


async def test_flag_update_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    other = await _admin(client, db_session, "manager", "2")
    flag = await _post(client, FL, _flag(), manager)
    path = f"{FL}/{flag['id']}"

    async def patch_as(auth: AdminAuth, **change: Any):
        return await client.patch(path, json={**REASON, **change}, headers=auth.headers)

    async def patch(**change: Any):
        return await patch_as(manager, **change)

    moved = await patch_as(
        other, status="staged", rollout_pct=25, environments=["staging", "production"]
    )
    assert moved.status_code == 200, moved.text
    body = moved.json()
    assert body["status"] == "staged" and body["rollout_pct"] == 25
    assert body["environments"] == ["staging", "production"]
    assert body["changed_by"]["id"] == str((await user_by_email(db_session, other.email)).id)
    upd = (await events(db_session, "config.flag.updated"))[-1]
    assert upd.target_field == "environments,rollout_pct,status"
    assert (upd.before_state or {})["status"] == "off"
    assert (upd.after_state or {})["environments"] == ["staging", "production"]
    assert [h["action"] for h in body["history"]] == ["config.flag.updated", "config.flag.created"]

    # Value must fit the (new) type.
    wrong = await patch(value=3)
    assert wrong.status_code == 422
    assert wrong.json()["error"]["details"][0]["loc"] == ["body", "value"]
    retype = await patch(flag_type="number")
    assert retype.status_code == 422  # current value false is not a number
    assert retype.json()["error"]["details"][0]["loc"] == ["body", "value"]
    ok = await patch(flag_type="number", value=7)
    assert ok.status_code == 200 and ok.json()["value"] == 7
    assert (await patch(value=7.5)).json()["value"] == 7.5

    same = await patch(rollout_pct=25)
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"

    # Validation and mass assignment on update.
    bad: dict[str, Any]
    for bad in (
        {},
        {"status": None},
        {"value": None},
        {"environments": None},
        {"environments": []},
        {"name": None},
        {"rollout_pct": 150},
        {"key": "renamed-flag"},
        {"changed_by": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"id": str(uuid.uuid4())},
    ):
        resp = await patch(**bad)
        assert resp.status_code == 422, bad
    no_reason = await client.patch(path, json={"status": "on"}, headers=manager.headers)
    assert no_reason.status_code == 422

    # Description can be cleared.
    cleared = await patch(description=None)
    assert cleared.status_code == 200 and cleared.json()["description"] is None

    # Archive: its own audit action, then final.
    archived = await patch(status="archived")
    assert archived.status_code == 200 and archived.json()["status"] == "archived"
    arch = (await events(db_session, "config.flag.archived"))[0]
    assert arch.target_field == "status" and arch.category == "configuration"
    for change in ({"status": "on"}, {"name": "Revived"}):
        resp = await patch(**change)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"

    missing = await client.patch(
        f"{FL}/{uuid.uuid4()}", json={**REASON, "status": "on"}, headers=manager.headers
    )
    assert missing.status_code == 404
    assert (await client.get(f"{FL}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404
    assert (await client.get(f"{FL}/not-a-uuid", headers=manager.headers)).status_code == 422


async def test_flag_list_filters_counts_and_paging(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    await _post(
        client, FL, _flag(key="zeta-pipeline", name="Kanban pipeline", status="on"), manager
    )
    await _post(
        client,
        FL,
        _flag(
            key="beta-sso",
            name="Enterprise SSO",
            owner_team="security",
            environments=["staging"],
            status="staged",
        ),
        manager,
    )
    ai = await _post(
        client,
        FL,
        _flag(
            key="alpha-voice",
            name="AI voice practice",
            owner_team="ai_quality",
            flag_type="number",
            value=3,
            environments=["development", "staging", "production"],
        ),
        manager,
    )
    await client.patch(
        f"{FL}/{ai['id']}", json={**REASON, "status": "archived"}, headers=manager.headers
    )

    async def keys(**params) -> list[str]:
        resp = await client.get(FL, params=params, headers=analyst.headers)
        assert resp.status_code == 200, resp.text
        return [i["key"] for i in resp.json()["items"]]

    assert await keys() == ["alpha-voice", "beta-sso", "zeta-pipeline"]
    assert await keys(status="staged") == ["beta-sso"]
    assert await keys(owner_team="security") == ["beta-sso"]
    assert await keys(flag_type="number") == ["alpha-voice"]
    assert await keys(environment="staging") == ["alpha-voice", "beta-sso"]
    assert await keys(environment="production") == ["alpha-voice", "zeta-pipeline"]
    assert await keys(environment="development") == ["alpha-voice"]
    assert await keys(q="KANBAN") == ["zeta-pipeline"]
    assert await keys(q=ai["id"]) == ["alpha-voice"]

    page = (await client.get(FL, params={"limit": 1, "offset": 1}, headers=analyst.headers)).json()
    assert [i["key"] for i in page["items"]] == ["beta-sso"]
    assert page["total"] == 3 and page["limit"] == 1 and page["offset"] == 1
    assert page["counts"] == {"off": 0, "on": 1, "staged": 1, "archived": 1}

    for bad in (
        {"limit": 101},
        {"limit": 0},
        {"offset": -1},
        {"status": "live"},
        {"environment": "qa"},
    ):
        resp = await client.get(FL, params=bad, headers=analyst.headers)
        assert resp.status_code == 422, bad


# ----------------------------------------------------------------- platform limits


async def test_limit_create_update_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    root = await _admin(client, db_session, "super_admin")
    body = await _post(client, LI, _limit(), root)
    assert body["value_num"] == "50.0000" and body["value_text"] is None
    assert body["scope"] == "global" and body["unit"] == "posts/day"
    root_id = str((await user_by_email(db_session, root.email)).id)
    assert body["updated_by"]["id"] == root_id
    assert [h["action"] for h in body["history"]] == ["config.limit.created"]
    row = (await events(db_session, "config.limit.created"))[0]
    assert row.category == "configuration" and row.permission == "limits.manage"
    assert row.target_type == "platform_limit" and str(row.target_id) == body["id"]
    assert (row.after_state or {})["limit_key"] == "daily-job-posts"

    text = await _post(
        client,
        LI,
        _limit(
            limit_key="upload-types",
            label="Allowed upload types",
            value_num=None,
            value_text=" pdf, docx ",
            unit=None,
            scope="org",
            owner_team="platform",
        ),
        root,
    )
    assert text["value_text"] == "pdf, docx" and text["value_num"] is None

    dup = await client.post(LI, json=_limit(label="Again"), headers=root.headers)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "KEY_TAKEN"

    path = f"{LI}/{body['id']}"

    async def patch(**change):
        return await client.patch(path, json={**REASON, **change}, headers=root.headers)

    # Switching to text needs the number nulled in the same request.
    half = await patch(value_text="unlimited")
    assert half.status_code == 422
    assert half.json()["error"]["details"][0]["loc"] == ["body", "value_text"]
    emptied = await patch(value_num=None)
    assert emptied.status_code == 422
    switched = await patch(value_text="unlimited", value_num=None)
    assert switched.status_code == 200, switched.text
    assert switched.json()["value_text"] == "unlimited" and switched.json()["value_num"] is None
    back = await patch(value_num="12.5", value_text=None, scope="user")
    assert back.status_code == 200 and back.json()["value_num"] == "12.5000"
    upd = (await events(db_session, "config.limit.updated"))[-1]
    assert upd.target_field == "scope,value_num,value_text"
    assert (upd.after_state or {})["value_num"] == "12.5"

    same = await patch(value_num="12.50")
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    unit_cleared = await patch(unit=None)
    assert unit_cleared.status_code == 200 and unit_cleared.json()["unit"] is None

    missing = await client.patch(
        f"{LI}/{uuid.uuid4()}", json={**REASON, "label": "Nope"}, headers=root.headers
    )
    assert missing.status_code == 404
    assert (await client.get(f"{LI}/{uuid.uuid4()}", headers=root.headers)).status_code == 404


async def test_limit_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    root = await _admin(client, db_session, "super_admin")
    for bad in (
        _limit(value_text="also"),  # both
        _limit(value_num=None),  # neither
        _limit(value_num=None, value_text="   "),  # blank text is no value
        _limit(value_num="-1"),
        _limit(value_num="1.23456"),  # more than 4 decimals
        _limit(value_num="123456789012345"),  # more than 14 integer digits
        _limit(value_num="abc"),
        _limit(value_num=None, value_text="t" * 201),
        _limit(unit="u" * 33),
        _limit(scope="team"),
        _limit(owner_team="sales"),
        _limit(limit_key="Daily_Posts"),
        _limit(label="x"),
        _limit(id=str(uuid.uuid4())),
        _limit(updated_by=str(uuid.uuid4())),
        _limit(created_at="2026-01-01T00:00:00Z"),
        {k: v for k, v in _limit().items() if k != "reason"},
    ):
        assert (await client.post(LI, json=bad, headers=root.headers)).status_code == 422, bad
    assert await _count(db_session, PlatformLimit) == 0

    made = await _post(client, LI, _limit(value_num="0"), root)
    path = f"{LI}/{made['id']}"
    for bad in (
        {},
        {"value_num": "5", "value_text": "x"},
        {"label": None},
        {"scope": None},
        {"owner_team": None},
        {"limit_key": "renamed"},
        {"updated_by": str(uuid.uuid4())},
        {"value_num": "-0.5"},
    ):
        resp = await client.patch(path, json={**REASON, **bad}, headers=root.headers)
        assert resp.status_code == 422, bad


async def test_limit_list_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    root = await _admin(client, db_session, "super_admin")
    support = await _admin(client, db_session, "support")
    await _post(
        client,
        LI,
        _limit(
            limit_key="storage-quota-per-org",
            label="Storage quota",
            unit="GB/org",
            scope="org",
            owner_team="platform",
        ),
        root,
    )
    await _post(
        client,
        LI,
        _limit(
            limit_key="api-rate-limit",
            label="Global API rate",
            unit="req/min",
            owner_team="platform",
        ),
        root,
    )
    await _post(client, LI, _limit(), root)

    async def keys(**params) -> list[str]:
        resp = await client.get(LI, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["limit_key"] for i in resp.json()["items"]]

    assert await keys() == ["api-rate-limit", "daily-job-posts", "storage-quota-per-org"]
    assert await keys(scope="org") == ["storage-quota-per-org"]
    assert await keys(owner_team="platform") == ["api-rate-limit", "storage-quota-per-org"]
    assert await keys(q="req/min") == ["api-rate-limit"]
    page = (await client.get(LI, params={"limit": 2}, headers=support.headers)).json()
    assert page["total"] == 3 and len(page["items"]) == 2
    assert (
        await client.get(LI, params={"scope": "team"}, headers=support.headers)
    ).status_code == 422


# ----------------------------------------------------------------- preferences


async def test_preferences_defaults_update_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await _admin(client, db_session, "analyst")
    me = await user_by_email(db_session, auth.email)

    start = (await client.get(PREF, headers=auth.headers)).json()
    assert start["updated_at"] is None
    assert start["theme"] == "system" and start["density"] == "comfortable"
    assert start["font_scale"] == "default"
    assert start["high_contrast"] is False and start["reduce_motion"] is False
    by_cat = {n["category"]: n for n in start["notifications"]}
    assert list(by_cat) == ["security", "escalations", "sla_breaches", "approvals", "maintenance"]
    assert by_cat["security"] == {
        "category": "security",
        "in_app": True,
        "email": True,
        "push": True,
        "locked": True,
    }
    assert by_cat["escalations"]["locked"] is True
    assert by_cat["sla_breaches"] == {
        "category": "sla_breaches",
        "in_app": True,
        "email": True,
        "push": False,
        "locked": False,
    }
    assert (by_cat["approvals"]["in_app"], by_cat["approvals"]["email"]) == (True, False)
    assert await _count(db_session, AdminPreferences) == 0

    resp = await client.patch(
        PREF,
        json={
            "theme": "dark",
            "high_contrast": True,
            "notifications": {"approvals": {"email": True}, "sla_breaches": {"push": True}},
        },
        headers=auth.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["theme"] == "dark" and body["high_contrast"] is True
    assert body["updated_at"] is not None
    cats = {n["category"]: n for n in body["notifications"]}
    assert cats["approvals"]["email"] is True and cats["sla_breaches"]["push"] is True
    assert cats["maintenance"]["email"] is False  # untouched default
    assert await _count(db_session, AdminPreferences) == 1

    row = (await events(db_session, "admin.preferences.updated"))[0]
    assert row.category == "admin_action" and row.permission == "admin.profile.manage_own"
    assert row.target_type == "admin_member" and row.target_id == me.id
    assert row.target_field == "approvals_email,high_contrast,sla_breaches_push,theme"
    assert row.before_state == {
        "approvals_email": False,
        "high_contrast": False,
        "sla_breaches_push": False,
        "theme": "system",
    }
    assert (row.after_state or {})["theme"] == "dark"
    assert row.reason is None

    # A request that changes nothing writes nothing; locked "true" is a no-op.
    for same in ({"theme": "dark"}, {"notifications": {"security": {"email": True}}}):
        again = await client.patch(PREF, json=same, headers=auth.headers)
        assert again.status_code == 200, same
    assert await _audit_count(db_session, "admin.preferences.updated") == 1

    second = await client.patch(
        PREF, json={"font_scale": "large", "reduce_motion": True}, headers=auth.headers
    )
    assert second.status_code == 200
    assert (await events(db_session, "admin.preferences.updated"))[-1].target_field == (
        "font_scale,reduce_motion"
    )
    assert (await client.get(PREF, headers=auth.headers)).json()["font_scale"] == "large"


async def test_preferences_validation_and_isolation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    alice = await _admin(client, db_session, "support", "a")
    bob = await _admin(client, db_session, "manager", "b")
    bad: dict[str, Any]
    for bad in (
        {},
        {"theme": "neon"},
        {"density": "spacious"},
        {"font_scale": "huge"},
        {"theme": None},
        {"high_contrast": None},
        {"notifications": {}},
        {"notifications": None},
        {"notifications": {"security": {"email": False}}},
        {"notifications": {"escalations": {"push": False}}},
        {"notifications": {"approvals": {}}},
        {"notifications": {"approvals": {"sms": True}}},
        {"notifications": {"approvals": {"email": None}}},
        {"notifications": {"marketing": {"email": True}}},
        {"admin_id": str(uuid.uuid4())},
        {"updated_at": "2026-01-01T00:00:00Z"},
        {"reason": "not part of this body"},
    ):
        resp = await client.patch(PREF, json=bad, headers=alice.headers)
        assert resp.status_code == 422, bad
    assert await _count(db_session, AdminPreferences) == 0

    assert (
        await client.patch(PREF, json={"theme": "light"}, headers=alice.headers)
    ).status_code == 200
    # Bob still sees the defaults: preferences are per admin, by token only.
    assert (await client.get(PREF, headers=bob.headers)).json()["theme"] == "system"
    assert (await client.get(PREF, headers=alice.headers)).json()["theme"] == "light"
