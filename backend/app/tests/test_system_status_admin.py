"""Step 15m: system status (/admin/system/...).

Covers 401 / user-token rejection on every route; levels (analysts read;
support records health, incidents and alerts; managers add and rename
services); services (key rules and uniqueness, health figures and
``checked_at``, open-alert count, filters); incidents (INC reference,
cannot open resolved or in the future, free moves between unresolved
states, resolving sets ``resolved_at`` and is final); alerts (service and
incident must exist, firing -> acknowledged -> resolved with the server
stamping who and when, resolved is final, unlinking); the summary
(``overall_status`` is the worst tier-1 status); validation and mass
assignment; nothing-changed 409; 404; and the audit row of every write.
"""

import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.system_status import SystemAlert, SystemIncident, SystemService
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events

SYS = f"{ADMIN}/system"
SV = f"{SYS}/services"
INC = f"{SYS}/incidents"
AL = f"{SYS}/alerts"
REASON = {"reason": "System status update"}


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _ago(**delta: Any) -> str:
    return (datetime.now(UTC) - timedelta(**delta)).isoformat()


def _service(**extra: Any) -> dict:
    return {
        **REASON,
        "service_key": "api-gateway",
        "name": "API Gateway",
        "tier": 1,
        "owner": "platform",
        "slo_attainment": "99.95",
        "p95_ms": 180,
        "error_rate_pct": "0.120",
        **extra,
    }


def _incident(**extra: Any) -> dict:
    return {
        **REASON,
        "title": "Elevated payment failures",
        "severity": "high",
        "affected": "Payments Gateway",
        "impact": "About 4% of checkouts fail on the first try.",
        "started_at": _ago(minutes=30),
        **extra,
    }


def _alert(service_id: str | uuid.UUID, **extra: Any) -> dict:
    return {**REASON, "service_id": str(service_id), "rule": "p95 latency > 400ms", **extra}


async def _post(client, path: str, body: dict, auth: AdminAuth) -> dict:
    resp = await client.post(path, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _patch(client, path: str, auth: AdminAuth, **change: Any):
    return await client.patch(path, json={**REASON, **change}, headers=auth.headers)


async def _count(db: AsyncSession, model) -> int:
    return int(await db.scalar(select(func.count()).select_from(model)) or 0)


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", f"{SYS}/summary", None),
    ("GET", SV, None),
    ("POST", SV, _service()),
    ("GET", f"{SV}/{_ID}", None),
    ("PATCH", f"{SV}/{_ID}", {**REASON, "name": "Gateway"}),
    ("PATCH", f"{SV}/{_ID}/health", {**REASON, "status": "degraded"}),
    ("GET", INC, None),
    ("POST", INC, _incident()),
    ("GET", f"{INC}/{_ID}", None),
    ("PATCH", f"{INC}/{_ID}", {**REASON, "state": "investigating"}),
    ("GET", AL, None),
    ("POST", AL, _alert(_ID)),
    ("GET", f"{AL}/{_ID}", None),
    ("PATCH", f"{AL}/{_ID}", {**REASON, "state": "acknowledged"}),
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
    support = await _admin(client, db_session, "support")
    analyst = await _admin(client, db_session, "analyst")
    service = await _post(client, SV, _service(), manager)
    incident = await _post(client, INC, _incident(), support)
    alert = await _post(client, AL, _alert(service["id"]), support)

    reads = [
        f"{SYS}/summary",
        SV,
        f"{SV}/{service['id']}",
        INC,
        f"{INC}/{incident['id']}",
        AL,
        f"{AL}/{alert['id']}",
    ]
    for path in reads:
        assert (await client.get(path, headers=analyst.headers)).status_code == 200, path

    support_writes = [
        ("PATCH", f"{SV}/{service['id']}/health", {**REASON, "status": "degraded"}),
        ("POST", INC, _incident(title="Second")),
        ("PATCH", f"{INC}/{incident['id']}", {**REASON, "state": "investigating"}),
        ("POST", AL, _alert(service["id"], rule="Second")),
        ("PATCH", f"{AL}/{alert['id']}", {**REASON, "state": "acknowledged"}),
    ]
    manager_writes = [
        ("POST", SV, _service(service_key="search")),
        ("PATCH", f"{SV}/{service['id']}", {**REASON, "name": "Edge Gateway"}),
    ]
    for method, path, body in support_writes + manager_writes:
        resp = await client.request(method, path, json=body, headers=analyst.headers)
        assert resp.status_code == 403, (method, path)
    for method, path, body in manager_writes:
        resp = await client.request(method, path, json=body, headers=support.headers)
        assert resp.status_code == 403, (method, path)
    assert await _count(db_session, SystemService) == 1
    assert await _count(db_session, SystemIncident) == 1
    assert await _count(db_session, SystemAlert) == 1

    for method, path, body in support_writes:
        resp = await client.request(method, path, json=body, headers=support.headers)
        assert resp.status_code in (200, 201), (method, path, resp.text)


# ----------------------------------------------------------------- services


async def test_service_create_health_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    body = await _post(client, SV, _service(), manager)
    assert body["service_key"] == "api-gateway" and body["status"] == "operational"
    assert body["slo_attainment"] == "99.95" and body["error_rate_pct"] == "0.120"
    assert body["open_alerts"] == 0 and body["checked_at"]
    row = (await events(db_session, "system.service.created"))[0]
    assert row.category == "system" and row.permission == "system.manage"
    assert row.target_type == "system_service" and str(row.target_id) == body["id"]

    dup = await client.post(SV, json=_service(name="Again"), headers=manager.headers)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "KEY_TAKEN"

    path = f"{SV}/{body['id']}"
    health = await _patch(
        client, f"{path}/health", support, status="degraded", p95_ms=420, slo_attainment=None
    )
    assert health.status_code == 200, health.text
    after = health.json()
    assert after["status"] == "degraded" and after["p95_ms"] == 420
    assert after["slo_attainment"] is None and after["checked_at"] > body["checked_at"]
    assert after["name"] == "API Gateway"
    hrow = (await events(db_session, "system.service.health_updated"))[0]
    assert hrow.permission == "system.operate" and hrow.category == "system"
    assert hrow.target_field == "p95_ms,slo_attainment,status"

    renamed = await _patch(client, path, manager, name="Edge Gateway", tier=2, owner="security")
    assert renamed.status_code == 200
    assert renamed.json()["tier"] == 2 and renamed.json()["owner"] == "security"
    assert renamed.json()["status"] == "degraded"
    urow = (await events(db_session, "system.service.updated"))[0]
    assert urow.permission == "system.manage"
    assert (urow.before_state or {})["name"] == "API Gateway"

    same = await _patch(client, path, manager, tier=2)
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    assert [h["action"] for h in renamed.json()["history"]] == [  # newest first
        "system.service.updated",
        "system.service.health_updated",
        "system.service.created",
    ]
    for bad_path, change in (
        (f"{SV}/{uuid.uuid4()}", {"name": "Edge Gateway"}),
        (f"{SV}/{uuid.uuid4()}/health", {"status": "degraded"}),
    ):
        assert (await _patch(client, bad_path, manager, **change)).status_code == 404
    assert (await client.get(f"{SV}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404


async def test_service_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    bad: dict[str, Any]
    for bad in (
        _service(service_key="API"),
        _service(service_key="a"),
        _service(tier=0),
        _service(tier=4),
        _service(owner="ops"),
        _service(status="down"),
        _service(slo_attainment="100.5"),
        _service(error_rate_pct="0.1234"),
        _service(p95_ms=-1),
        _service(name="  "),
        _service(checked_at=_ago(minutes=1)),
        _service(open_alerts=2),
        _service(id=str(uuid.uuid4())),
        {k: v for k, v in _service().items() if k != "owner"},
        {k: v for k, v in _service().items() if k != "reason"},
    ):
        assert (await client.post(SV, json=bad, headers=manager.headers)).status_code == 422, bad
    assert await _count(db_session, SystemService) == 0

    made = await _post(client, SV, _service(), manager)
    path = f"{SV}/{made['id']}"
    change: dict[str, Any]
    for change in (
        {},
        {"service_key": "renamed"},
        {"status": "degraded"},  # health has its own route
        {"name": None},
        {"tier": None},
        {"checked_at": _ago(minutes=1)},
    ):
        assert (await _patch(client, path, manager, **change)).status_code == 422, change
    for change in (
        {},
        {"status": None},
        {"name": "Renamed"},
        {"tier": 2},
        {"checked_at": _ago(minutes=1)},
        {"error_rate_pct": "101"},
    ):
        resp = await _patch(client, f"{path}/health", manager, **change)
        assert resp.status_code == 422, change


async def test_service_list_filters_and_open_alerts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    gw = await _post(client, SV, _service(), manager)
    await _post(
        client,
        SV,
        _service(service_key="search", name="Search", tier=2, owner="data", status="degraded"),
        manager,
    )
    await _post(client, SV, _service(service_key="auth", name="Auth", owner="identity"), manager)
    await _post(client, AL, _alert(gw["id"]), manager)
    second = await _post(client, AL, _alert(gw["id"], rule="5xx > 1%"), manager)
    resolved = await _patch(client, f"{AL}/{second['id']}", manager, state="resolved")
    assert resolved.status_code == 200
    await _post(client, AL, _alert(gw["id"], rule="Queue depth"), manager)

    async def keys(**params: Any) -> list[str]:
        resp = await client.get(SV, params=params, headers=analyst.headers)
        assert resp.status_code == 200, resp.text
        return [i["service_key"] for i in resp.json()["items"]]

    assert await keys() == ["api-gateway", "auth", "search"]  # tier, then name
    assert await keys(tier=2) == ["search"]
    assert await keys(status="degraded") == ["search"]
    assert await keys(owner="identity") == ["auth"]
    assert await keys(q="GATE") == ["api-gateway"]
    page = (await client.get(SV, headers=analyst.headers)).json()
    assert page["items"][0]["open_alerts"] == 2
    assert page["counts"] == {
        "operational": 2,
        "maintenance": 0,
        "degraded": 1,
        "partial_outage": 0,
        "major_outage": 0,
    }
    for bad in ({"tier": 5}, {"owner": "ops"}, {"limit": 0}):
        assert (await client.get(SV, params=bad, headers=analyst.headers)).status_code == 422


# ----------------------------------------------------------------- incidents


async def test_incident_lifecycle(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    body = await _post(client, INC, _incident(), support)
    assert re.fullmatch(r"INC-\d{4}-[0-9A-Z]{6}", body["reference"]), body["reference"]
    assert body["state"] == "open" and body["resolved_at"] is None
    row = (await events(db_session, "system.incident.opened"))[0]
    assert body["opened_by"]["id"] == str(row.actor_id) and body["alert_count"] == 0
    assert row.category == "system" and row.permission == "system.operate"
    assert (row.after_state or {})["reference"] == body["reference"]

    path = f"{INC}/{body['id']}"
    for state in ("investigating", "identified", "monitoring", "identified", "open"):
        resp = await _patch(client, path, support, state=state)
        assert resp.status_code == 200, (state, resp.text)
        assert resp.json()["resolved_at"] is None
    same = await _patch(client, path, support, state="open")
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    future = await _patch(client, path, support, started_at=_ago(minutes=-10))
    assert future.status_code == 422
    assert future.json()["error"]["details"][0]["loc"] == ["body", "started_at"]

    resolved = await _patch(client, path, support, state="resolved", severity="medium")
    assert resolved.status_code == 200
    assert resolved.json()["state"] == "resolved" and resolved.json()["resolved_at"]
    rrow = (await events(db_session, "system.incident.resolved"))[0]
    assert (rrow.after_state or {})["resolved_at"] and (rrow.before_state or {})["state"] == "open"
    assert len(await events(db_session, "system.incident.updated")) == 5

    for change in ({"state": "open"}, {"title": "Renamed"}):
        final = await _patch(client, path, support, **change)
        assert final.status_code == 409 and final.json()["error"]["code"] == "INVALID_STATE"

    missing = await _patch(client, f"{INC}/{uuid.uuid4()}", support, state="identified")
    assert missing.status_code == 404
    assert (await client.get(f"{INC}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_incident_validation_and_list(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    bad: dict[str, Any]
    for bad in (
        _incident(state="resolved"),
        _incident(started_at=_ago(minutes=-5)),
        _incident(started_at="2026-01-01T10:00:00"),  # no time zone
        _incident(severity="sev1"),
        _incident(title=" "),
        _incident(impact="x" * 1001),
        _incident(reference="INC-2026-000001"),
        _incident(resolved_at=_ago(minutes=1)),
        _incident(opened_by=str(uuid.uuid4())),
        _incident(alert_count=1),
        {k: v for k, v in _incident().items() if k != "title"},
    ):
        assert (await client.post(INC, json=bad, headers=support.headers)).status_code == 422, bad
    assert await _count(db_session, SystemIncident) == 0

    first = await _post(client, INC, _incident(started_at=_ago(hours=3)), support)
    path = f"{INC}/{first['id']}"
    for change in (
        {},
        {"state": None},
        {"title": None},
        {"started_at": None},
        {"reference": "INC-2026-ABCDEF"},
        {"resolved_at": _ago(minutes=1)},
    ):
        assert (await _patch(client, path, support, **change)).status_code == 422, change

    await _post(
        client,
        INC,
        _incident(title="Search slow", severity="medium", affected="Search", state="monitoring"),
        support,
    )
    critical = await _post(
        client, INC, _incident(title="Login outage", severity="critical", started_at=None), support
    )
    assert (await _patch(client, path, support, state="resolved")).status_code == 200

    async def titles(**params: Any) -> list[str]:
        resp = await client.get(INC, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["title"] for i in resp.json()["items"]]

    assert await titles() == ["Login outage", "Search slow", "Elevated payment failures"]
    assert await titles(open="true") == ["Login outage", "Search slow"]
    assert await titles(state="resolved") == ["Elevated payment failures"]
    assert await titles(severity="critical") == ["Login outage"]
    assert await titles(q=critical["reference"].lower()) == ["Login outage"]
    counts = (await client.get(INC, headers=support.headers)).json()["counts"]
    assert counts == {
        "open": 1,
        "investigating": 0,
        "identified": 0,
        "monitoring": 1,
        "resolved": 1,
    }


# ----------------------------------------------------------------- alerts


async def test_alert_lifecycle(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    service = await _post(client, SV, _service(), manager)
    incident = await _post(client, INC, _incident(), support)

    body = await _post(
        client, AL, _alert(service["id"], severity="critical", incident_id=incident["id"]), support
    )
    assert body["state"] == "firing" and body["severity"] == "critical"
    assert body["service"] == {
        "id": service["id"],
        "service_key": "api-gateway",
        "name": "API Gateway",
    }
    assert body["incident"] == {
        "id": incident["id"],
        "reference": incident["reference"],
        "state": "open",
    }
    assert body["acknowledged_by"] is None and body["resolved_at"] is None
    row = (await events(db_session, "system.alert.raised"))[0]
    assert row.category == "system" and row.permission == "system.operate"
    assert (row.after_state or {})["service_id"] == service["id"]
    linked = (await client.get(f"{INC}/{incident['id']}", headers=support.headers)).json()
    assert linked["alert_count"] == 1

    path = f"{AL}/{body['id']}"
    ack = await _patch(client, path, support, state="acknowledged")
    assert ack.status_code == 200
    support_id = str((await events(db_session, "system.alert.acknowledged"))[0].actor_id)
    assert ack.json()["acknowledged_by"]["id"] == support_id
    assert ack.json()["acknowledged_at"] and ack.json()["resolved_at"] is None
    back = await _patch(client, path, support, state="firing")
    assert back.status_code == 409 and back.json()["error"]["code"] == "INVALID_STATE"

    unlinked = await _patch(client, path, support, incident_id=None, rule="p95 latency > 500ms")
    assert unlinked.status_code == 200 and unlinked.json()["incident"] is None
    upd = (await events(db_session, "system.alert.updated"))[0]
    assert upd.target_field == "incident_id,rule"

    done = await _patch(client, path, manager, state="resolved")
    assert done.status_code == 200
    out = done.json()
    manager_id = str((await events(db_session, "system.alert.resolved"))[0].actor_id)
    assert manager_id != support_id
    assert out["resolved_by"]["id"] == manager_id and out["resolved_at"]
    assert out["acknowledged_by"]["id"] == support_id
    assert [h["action"] for h in out["history"]] == [  # newest first
        "system.alert.resolved",
        "system.alert.updated",
        "system.alert.acknowledged",
        "system.alert.raised",
    ]
    for change in ({"state": "firing"}, {"rule": "Renamed"}):
        final = await _patch(client, path, support, **change)
        assert final.status_code == 409 and final.json()["error"]["code"] == "INVALID_STATE"

    # firing -> resolved directly: nobody acknowledged it.
    other = await _post(client, AL, _alert(service["id"], rule="Disk 90%"), support)
    direct = await _patch(client, f"{AL}/{other['id']}", support, state="resolved")
    assert direct.status_code == 200
    assert direct.json()["acknowledged_by"] is None and direct.json()["acknowledged_at"] is None
    relink = await _patch(client, f"{AL}/{other['id']}", support, incident_id=incident["id"])
    assert relink.status_code == 409

    missing = await _patch(client, f"{AL}/{uuid.uuid4()}", support, state="resolved")
    assert missing.status_code == 404
    assert (await client.get(f"{AL}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_alert_validation_references_and_list(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    service = await _post(client, SV, _service(), manager)
    sid = service["id"]

    unknown = await client.post(AL, json=_alert(uuid.uuid4()), headers=support.headers)
    assert unknown.status_code == 422
    assert unknown.json()["error"]["details"][0]["loc"] == ["body", "service_id"]
    no_incident = await client.post(
        AL, json=_alert(sid, incident_id=str(uuid.uuid4())), headers=support.headers
    )
    assert no_incident.status_code == 422
    assert no_incident.json()["error"]["details"][0]["loc"] == ["body", "incident_id"]

    bad: dict[str, Any]
    for bad in (
        _alert(sid, state="acknowledged"),
        _alert(sid, severity="low"),
        _alert(sid, rule=""),
        _alert(sid, started_at=_ago(minutes=-5)),
        _alert(sid, acknowledged_by=str(uuid.uuid4())),
        _alert(sid, resolved_at=_ago(minutes=1)),
        _alert(sid, service={"id": sid}),
        {**_alert(sid), "service_id": "nope"},
        {k: v for k, v in _alert(sid).items() if k != "rule"},
    ):
        assert (await client.post(AL, json=bad, headers=support.headers)).status_code == 422, bad
    assert await _count(db_session, SystemAlert) == 0

    first = await _post(client, AL, _alert(sid, started_at=_ago(hours=2)), support)
    path = f"{AL}/{first['id']}"
    for change in (
        {},
        {"state": None},
        {"rule": None},
        {"service_id": sid},
        {"acknowledged_by": str(uuid.uuid4())},
        {"resolved_at": _ago(minutes=1)},
        {"started_at": _ago(minutes=1)},
    ):
        assert (await _patch(client, path, support, **change)).status_code == 422, change
    gone = await _patch(client, path, support, incident_id=str(uuid.uuid4()))
    assert gone.status_code == 422
    assert gone.json()["error"]["details"][0]["loc"] == ["body", "incident_id"]

    search = await _post(client, SV, _service(service_key="search", name="Search", tier=2), manager)
    incident = await _post(client, INC, _incident(), support)
    await _post(
        client,
        AL,
        _alert(search["id"], rule="Index lag", severity="high", incident_id=incident["id"]),
        support,
    )
    third = await _post(client, AL, _alert(sid, rule="5xx > 1%", started_at=_ago(hours=1)), support)
    assert (
        await _patch(client, f"{AL}/{third['id']}", support, state="acknowledged")
    ).status_code == 200
    assert (await _patch(client, path, support, state="resolved")).status_code == 200

    async def rules(**params: Any) -> list[str]:
        resp = await client.get(AL, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["rule"] for i in resp.json()["items"]]

    assert await rules() == ["Index lag", "5xx > 1%", "p95 latency > 400ms"]
    assert await rules(open="true") == ["Index lag", "5xx > 1%"]
    assert await rules(state="acknowledged") == ["5xx > 1%"]
    assert await rules(service_id=search["id"]) == ["Index lag"]
    assert await rules(incident_id=incident["id"]) == ["Index lag"]
    assert await rules(severity="high") == ["Index lag"]
    assert await rules(q="LATENCY") == ["p95 latency > 400ms"]
    counts = (await client.get(AL, headers=support.headers)).json()["counts"]
    assert counts == {"firing": 1, "acknowledged": 1, "resolved": 1}


# ----------------------------------------------------------------- summary


async def test_summary(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")

    empty = (await client.get(f"{SYS}/summary", headers=analyst.headers)).json()
    assert empty["overall_status"] is None and empty["open_incidents"] == 0
    assert empty["open_incidents_by_severity"] == {"critical": 0, "high": 0, "medium": 0}

    gw = await _post(client, SV, _service(), manager)
    auth = await _post(client, SV, _service(service_key="auth", name="Auth"), manager)
    # A tier-2 outage does not change the overall status.
    await _post(
        client,
        SV,
        _service(service_key="reports", name="Reports", tier=3, status="major_outage"),
        manager,
    )

    async def summary() -> dict:
        resp = await client.get(f"{SYS}/summary", headers=analyst.headers)
        assert resp.status_code == 200, resp.text
        return resp.json()

    assert (await summary())["overall_status"] == "operational"
    await _patch(client, f"{SV}/{auth['id']}/health", manager, status="maintenance")
    assert (await summary())["overall_status"] == "maintenance"
    await _patch(client, f"{SV}/{gw['id']}/health", manager, status="partial_outage")
    assert (await summary())["overall_status"] == "partial_outage"
    await _patch(client, f"{SV}/{auth['id']}/health", manager, status="degraded")

    high = await _post(client, INC, _incident(), manager)
    await _post(client, INC, _incident(title="Login", severity="critical"), manager)
    done = await _post(client, INC, _incident(title="Old", severity="medium"), manager)
    await _patch(client, f"{INC}/{done['id']}", manager, state="resolved")
    a1 = await _post(client, AL, _alert(gw["id"], incident_id=high["id"]), manager)
    await _post(client, AL, _alert(gw["id"], rule="5xx"), manager)
    a3 = await _post(client, AL, _alert(auth["id"], rule="Login errors"), manager)
    await _patch(client, f"{AL}/{a1['id']}", manager, state="acknowledged")
    await _patch(client, f"{AL}/{a3['id']}", manager, state="resolved")

    out = await summary()
    assert out == {
        "overall_status": "partial_outage",
        "services": {
            "operational": 0,
            "maintenance": 0,
            "degraded": 1,
            "partial_outage": 1,
            "major_outage": 1,
        },
        "tier1_not_operational": 2,
        "open_incidents": 2,
        "open_incidents_by_severity": {"critical": 1, "high": 1, "medium": 0},
        "firing_alerts": 1,
        "acknowledged_alerts": 1,
    }
