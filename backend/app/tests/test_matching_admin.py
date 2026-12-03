"""Step 15n: matching rules and fairness metrics (/admin/matching/...).

Covers 401 / user-token rejection on every route; levels (analysts and
support read; only managers write); rules (key rules and uniqueness, fixed
key, weight 0-100, defaults, filters and counts, audit row, nothing-changed
409, 404); calibrate (one transaction, one audit row per changed rule,
unchanged rules skipped, an unknown id rolls everything back, duplicates,
nothing changed); fairness metrics (append-only, value and unit together,
percent at most 100, measured_at not in the future and with a timezone,
latest per metric, filters); validation and mass assignment on every
server-owned field.

These records are platform-wide (no organization and no references to
other records beyond the rule ids in a calibration, which must exist), so
there is no cross-organization case.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.matching import FairnessMetric, MatchingRule
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, user_by_email

MA = f"{ADMIN}/matching"
RU = f"{MA}/rules"
CAL = f"{RU}/calibrate"
FM = f"{MA}/fairness-metrics"
REASON = {"reason": "Quarterly ranking review"}


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _rule(**extra) -> dict:
    return {
        **REASON,
        "key": "mentor-verified-boost",
        "name": "Investor Discover: Mentor-Verified Boost",
        "surface": "investor_discover",
        "weight": "35",
        "description": "Startups with signed mentor milestones rank higher.",
        "fairness_check": "Passed (no pedigree bias)",
        **extra,
    }


def _metric(**extra) -> dict:
    return {
        **REASON,
        "metric_key": "tier2-exposure",
        "label": "Tier-2/3 regional startup exposure rate",
        "surface": "investor_discover",
        "value": "42.8",
        "unit": "percent",
        "note": "Share of total impressions",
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


async def _weights(db: AsyncSession) -> dict[str, str]:
    rows = await db.execute(select(MatchingRule).execution_options(populate_existing=True))
    return {r.key: str(r.weight) for r in rows.scalars()}


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", RU, None),
    ("POST", RU, _rule()),
    ("POST", CAL, {**REASON, "rules": [{"id": str(_ID), "weight": "10"}]}),
    ("GET", f"{RU}/{_ID}", None),
    ("PATCH", f"{RU}/{_ID}", {**REASON, "status": "paused"}),
    ("GET", FM, None),
    ("POST", FM, _metric()),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    rule = await _post(client, RU, _rule(), manager)
    assert rule["updated_by"]["id"] == str((await user_by_email(db_session, manager.email)).id)
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")
    for auth in (analyst, support, manager):
        for path in (RU, f"{RU}/{rule['id']}", FM):
            assert (await client.get(path, headers=auth.headers)).status_code == 200, path
    for auth in (analyst, support):
        for method, path, body in (
            ("POST", RU, _rule(key="other-rule")),
            ("PATCH", f"{RU}/{rule['id']}", {**REASON, "status": "paused"}),
            ("POST", CAL, {**REASON, "rules": [{"id": rule["id"], "weight": "10"}]}),
            ("POST", FM, _metric()),
        ):
            resp = await client.request(method, path, json=body, headers=auth.headers)
            assert resp.status_code == 403, (auth.email, method, path)
    assert await _count(db_session, MatchingRule) == 1
    assert await _count(db_session, FairnessMetric) == 0
    assert (await _weights(db_session))["mentor-verified-boost"] == "35.00"
    # The manager can do all of it.
    resp = await client.patch(
        f"{RU}/{rule['id']}", json={**REASON, "status": "paused"}, headers=manager.headers
    )
    assert resp.status_code == 200
    await _post(client, FM, _metric(), manager)


# ----------------------------------------------------------------- rules


async def test_rule_create_audit_and_key(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    body = await _post(client, RU, _rule(), manager)
    assert body["status"] == "draft" and body["kind"] == "weight"
    assert body["weight"] == "35.00" and len(body["history"]) == 1
    [row] = await events(db_session, "matching.rule.created")
    assert row.category == "configuration" and row.permission == "matching.manage"
    assert row.target_type == "matching_rule" and str(row.target_id) == body["id"]
    after = row.after_state or {}
    assert after["key"] == "mentor-verified-boost" and after["weight"] == "35.00"

    dup = await client.post(RU, json=_rule(name="Another"), headers=manager.headers)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "KEY_TAKEN"
    cap = await _post(
        client,
        RU,
        _rule(key="sponsored-cap", surface="job_search", kind="cap", weight="20", status="active"),
        manager,
    )
    assert cap["kind"] == "cap" and cap["status"] == "active"
    assert await _audit_count(db_session, "matching.rule.created") == 2


async def test_rule_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    bad: list[dict[str, Any]] = [
        {"reason": "  "},
        {"key": "Upper-Case"},
        {"key": "-edge"},
        {"key": "a"},
        {"key": "has space"},
        {"key": "k" * 64},
        {"name": "N"},
        {"surface": "dating"},
        {"kind": "boost"},
        {"weight": "-1"},
        {"weight": "100.01"},
        {"weight": "1.234"},
        {"status": "live"},
        {"fairness_check": "f" * 201},
        {"description": "d" * 2001},
        # server-owned fields
        {"id": str(uuid.uuid4())},
        {"updated_by": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"updated_at": "2026-01-01T00:00:00Z"},
    ]
    for extra in bad:
        resp = await client.post(RU, json=_rule(**extra), headers=manager.headers)
        assert resp.status_code == 422, (extra, resp.text)
    body = _rule()
    body.pop("weight")
    assert (await client.post(RU, json=body, headers=manager.headers)).status_code == 422
    assert await _count(db_session, MatchingRule) == 0
    # Boundaries are fine.
    await _post(client, RU, _rule(key="zero", weight="0"), manager)
    await _post(client, RU, _rule(key="full", weight="100"), manager)


async def test_rule_update(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    rule = await _post(client, RU, _rule(), manager)
    path = f"{RU}/{rule['id']}"
    resp = await client.patch(
        path,
        json={**REASON, "weight": "40", "status": "active", "fairness_check": None},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["fairness_check"] is None
    [upd] = await events(db_session, "matching.rule.updated")
    assert upd.target_field == "fairness_check,status,weight"
    assert (upd.before_state or {})["weight"] == "35.00"
    assert (upd.after_state or {})["weight"] == "40.00"

    same = await client.patch(path, json={**REASON, "weight": "40.00"}, headers=manager.headers)
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    extra: dict[str, Any]
    for extra in (
        {},
        {"key": "renamed-key"},
        {"name": None},
        {"weight": None},
        {"surface": None},
        {"status": None},
        {"kind": None},
        {"weight": "101"},
        {"id": str(uuid.uuid4())},
        {"updated_by": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
    ):
        resp = await client.patch(path, json={**REASON, **extra}, headers=manager.headers)
        assert resp.status_code == 422, (extra, resp.text)
    assert await _audit_count(db_session, "matching.rule.updated") == 1
    missing = f"{RU}/{uuid.uuid4()}"
    assert (await client.get(missing, headers=manager.headers)).status_code == 404
    resp = await client.patch(missing, json={**REASON, "weight": "1"}, headers=manager.headers)
    assert resp.status_code == 404
    detail = (await client.get(path, headers=manager.headers)).json()
    assert [h["action"] for h in detail["history"]] == [
        "matching.rule.updated",
        "matching.rule.created",
    ]


async def test_rule_list(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    a = await _post(client, RU, _rule(key="b-boost", status="active"), manager)
    b = await _post(
        client,
        RU,
        _rule(
            key="a-cap",
            name="Sponsored jobs cap",
            surface="job_search",
            kind="cap",
            weight="20",
        ),
        manager,
    )
    c = await _post(client, RU, _rule(key="a-boost", status="paused"), manager)

    async def ids(**params) -> list[str]:
        resp = await client.get(RU, params=params, headers=manager.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids() == [c["id"], a["id"], b["id"]]  # by surface, then key
    assert await ids(surface="job_search") == [b["id"]]
    assert await ids(kind="cap") == [b["id"]]
    assert await ids(status="paused") == [c["id"]]
    assert await ids(q="sponsored") == [b["id"]]
    page = (await client.get(RU, headers=manager.headers)).json()
    assert page["counts"] == {"active": 1, "paused": 1, "draft": 1} and page["total"] == 3
    resp = await client.get(RU, params={"surface": "dating"}, headers=manager.headers)
    assert resp.status_code == 422


# ----------------------------------------------------------------- calibrate


async def test_calibrate(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    r1 = await _post(client, RU, _rule(key="r1", weight="30"), manager)
    r2 = await _post(client, RU, _rule(key="r2", weight="30"), manager)
    r3 = await _post(client, RU, _rule(key="r3", weight="40"), manager)

    resp = await client.post(
        CAL,
        json={
            **REASON,
            "rules": [
                {"id": r1["id"], "weight": "25"},
                {"id": r2["id"], "weight": "35.5"},
                {"id": r3["id"], "weight": "40"},  # unchanged: skipped
            ],
        },
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["changed"] == 2
    assert [i["weight"] for i in body["items"]] == ["25.00", "35.50", "40.00"]
    rows = await events(db_session, "matching.rule.calibrated")
    assert {str(r.target_id) for r in rows} == {r1["id"], r2["id"]}
    for row in rows:
        assert row.target_field == "weight" and row.category == "configuration"
        assert row.permission == "matching.manage" and row.reason == REASON["reason"]
    by_target = {str(r.target_id): r for r in rows}
    assert (by_target[r2["id"]].before_state or {}) == {"weight": "30.00"}
    assert (by_target[r2["id"]].after_state or {}) == {"weight": "35.50"}

    # An unknown id: 422 at its position and nothing changes.
    resp = await client.post(
        CAL,
        json={
            **REASON,
            "rules": [{"id": r1["id"], "weight": "1"}, {"id": str(uuid.uuid4()), "weight": "2"}],
        },
        headers=manager.headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["details"][0]["loc"] == ["body", "rules", 1, "id"]
    assert (await _weights(db_session))["r1"] == "25.00"
    assert await _audit_count(db_session, "matching.rule.calibrated") == 2

    # Nothing would change.
    resp = await client.post(
        CAL, json={**REASON, "rules": [{"id": r3["id"], "weight": "40"}]}, headers=manager.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"

    for body in (
        {**REASON, "rules": []},
        {"rules": [{"id": r1["id"], "weight": "5"}]},
        {**REASON, "rules": [{"id": r1["id"], "weight": "5"}, {"id": r1["id"], "weight": "6"}]},
        {**REASON, "rules": [{"id": r1["id"], "weight": "101"}]},
        {**REASON, "rules": [{"id": r1["id"], "weight": "5", "status": "active"}]},
        {**REASON, "rules": [{"id": r1["id"], "weight": "5"}], "surface": "job_search"},
        {**REASON, "rules": [{"id": str(uuid.uuid4()), "weight": "5"}] * 51},
    ):
        resp = await client.post(CAL, json=body, headers=manager.headers)
        assert resp.status_code == 422, body
    assert await _audit_count(db_session, "matching.rule.calibrated") == 2


# ----------------------------------------------------------------- fairness


async def test_fairness_record_and_validation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    body = await _post(client, FM, _metric(), manager)
    assert body["value"] == "42.8000" and body["unit"] == "percent" and body["status"] == "ok"
    assert body["recorded_by"]["id"] == str((await user_by_email(db_session, manager.email)).id)
    [row] = await events(db_session, "matching.fairness.recorded")
    assert row.category == "configuration" and row.permission == "matching.manage"
    assert (row.after_state or {})["metric_key"] == "tier2-exposure"

    # Text-only measurement (no value, no unit) is fine.
    clean = await _post(
        client,
        FM,
        {
            **REASON,
            "metric_key": "proxy-scan",
            "label": "Prohibited proxy scan",
            "status": "ok",
            "note": "Clean: zero proxies in model vectors",
        },
        manager,
    )
    assert clean["value"] is None and clean["surface"] is None

    future = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    bad: list[dict[str, Any]] = [
        {"value": "10", "unit": None},
        {"value": None, "unit": "count"},
        {"value": "100.5"},
        {"value": "-1", "unit": "count"},
        {"unit": "ratio"},
        {"status": "fine"},
        {"metric_key": "Bad Key"},
        {"label": "L"},
        {"note": "n" * 301},
        {"measured_at": future},
        {"measured_at": "2026-01-01T10:00:00"},  # no timezone
        {"surface": "dating"},
        # server-owned fields
        {"id": str(uuid.uuid4())},
        {"recorded_by": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
    ]
    for extra in bad:
        resp = await client.post(FM, json=_metric(**extra), headers=manager.headers)
        assert resp.status_code == 422, (extra, resp.text)
    assert await _count(db_session, FairnessMetric) == 2
    # A count above 100 is fine.
    await _post(client, FM, _metric(metric_key="flagged", value="250", unit="count"), manager)


async def test_fairness_latest_and_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    now = datetime.now(UTC)
    old = await _post(
        client,
        FM,
        _metric(value="40", measured_at=(now - timedelta(days=30)).isoformat()),
        manager,
    )
    new = await _post(
        client,
        FM,
        _metric(value="42.8", status="watch", measured_at=(now - timedelta(days=1)).isoformat()),
        manager,
    )
    # Recorded later but measured earlier: not the latest.
    late = await _post(
        client,
        FM,
        _metric(value="39", measured_at=(now - timedelta(days=10)).isoformat()),
        manager,
    )
    jobs = await _post(
        client,
        FM,
        _metric(metric_key="first-time-founders", surface="job_recommendations", value="38.4"),
        manager,
    )

    page = (await client.get(FM, headers=manager.headers)).json()
    assert [i["id"] for i in page["items"]] == [jobs["id"], new["id"], late["id"], old["id"]]
    assert {i["metric_key"]: i["id"] for i in page["latest"]} == {
        "tier2-exposure": new["id"],
        "first-time-founders": jobs["id"],
    }
    assert page["total"] == 4

    filtered = (
        await client.get(FM, params={"metric_key": "tier2-exposure"}, headers=manager.headers)
    ).json()
    assert filtered["total"] == 3 and [i["id"] for i in filtered["latest"]] == [new["id"]]
    by_surface = (
        await client.get(FM, params={"surface": "job_recommendations"}, headers=manager.headers)
    ).json()
    assert [i["id"] for i in by_surface["items"]] == [jobs["id"]]
    watch = (await client.get(FM, params={"status": "watch"}, headers=manager.headers)).json()
    assert [i["id"] for i in watch["items"]] == [new["id"]]
    paged = (await client.get(FM, params={"limit": 1, "offset": 1}, headers=manager.headers)).json()
    assert [i["id"] for i in paged["items"]] == [new["id"]] and len(paged["latest"]) == 2
    for params in ({"metric_key": "Bad Key"}, {"status": "fine"}, {"limit": 0}):
        resp = await client.get(FM, params=params, headers=manager.headers)
        assert resp.status_code == 422, params
