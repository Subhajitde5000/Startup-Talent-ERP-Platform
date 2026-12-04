"""Step 15k: compliance operations (/admin/compliance/...).

Covers 401 / user-token rejection on every route; levels (analyst reads,
support may log an incident and nothing else, managers write); the incident
lifecycle (allowed moves, closed is final, the 72-hour clock and its
states, NOTIFICATION_MISSING, notification-time rules); legal holds
(target must exist for its type, placed / released by the server, released
once, never edited); trainings (completion bounds, below target, renewal
overdue); the calendar (owner must be staff, computed overdue,
completed_at follows status, date range); the overview counts (including
the 15j register warnings); validation and mass assignment (every
server-owned field is a 422); nothing-changed 409; and the audit row of
every write.

These records are platform-wide (no organization), so the cross-reference
checks are the hold target and the calendar owner.
"""

import re
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.compliance_ops import (
    ComplianceCalendarItem,
    ComplianceIncident,
    ComplianceTraining,
    LegalHold,
)
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, make_case, user_by_email
from app.tests.support_helpers import ticket_row
from app.tests.verification_helpers import make_org, make_user

C = f"{ADMIN}/compliance"
OV = f"{C}/overview"
IN = f"{C}/incidents"
LH = f"{C}/legal-holds"
TR = f"{C}/trainings"
CA = f"{C}/calendar"
REASON = {"reason": "Compliance operations review"}


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _ago(hours: float) -> str:
    return (datetime.now(UTC) - timedelta(hours=hours)).isoformat()


def _incident(**extra) -> dict:
    return {
        **REASON,
        "incident_type": "personal_data_breach",
        "severity": "high",
        "aware_at": _ago(2),
        "subject_count": 340,
        "notification_required": True,
        "summary": "Export link shared outside the company.",
        **extra,
    }


def _hold(target_type: str = "other", target_id: uuid.UUID | None = None, **extra) -> dict:
    body = {
        **REASON,
        "scope": "Account usr_8f21c",
        "target_type": target_type,
        "hold_reason": "Regulator investigation",
        "requested_by": "regulator",
        **extra,
    }
    if target_id is not None:
        body["target_id"] = str(target_id)
    return body


def _training(**extra) -> dict:
    return {
        **REASON,
        "title": "DPDP personal data governance",
        "scope": "All staff",
        "completion_pct": "98.00",
        "renew_on": str(date.today() + timedelta(days=90)),
        **extra,
    }


def _calendar(**extra) -> dict:
    return {
        **REASON,
        "due_date": str(date.today() + timedelta(days=10)),
        "title": "Annual CERT-In audit milestone",
        "item_type": "statutory_audit",
        **extra,
    }


async def _post(client, path: str, body: dict, auth: AdminAuth) -> dict:
    resp = await client.post(path, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _count(db: AsyncSession, model) -> int:
    return int(await db.scalar(select(func.count()).select_from(model)) or 0)


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", OV, None),
    ("GET", IN, None),
    ("POST", IN, _incident()),
    ("GET", f"{IN}/{_ID}", None),
    ("PATCH", f"{IN}/{_ID}", {**REASON, "status": "investigating"}),
    ("GET", LH, None),
    ("POST", LH, _hold()),
    ("GET", f"{LH}/{_ID}", None),
    ("POST", f"{LH}/{_ID}/release", REASON),
    ("GET", TR, None),
    ("POST", TR, _training()),
    ("PATCH", f"{TR}/{_ID}", {**REASON, "status": "retired"}),
    ("GET", CA, None),
    ("POST", CA, _calendar()),
    ("PATCH", f"{CA}/{_ID}", {**REASON, "status": "done"}),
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
    incident = await _post(client, IN, _incident(), manager)
    hold = await _post(client, LH, _hold(), manager)
    training = await _post(client, TR, _training(), manager)
    item = await _post(client, CA, _calendar(), manager)
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")

    for auth in (analyst, support):
        for path in (
            OV,
            IN,
            f"{IN}/{incident['id']}",
            LH,
            f"{LH}/{hold['id']}",
            TR,
            CA,
        ):
            assert (await client.get(path, headers=auth.headers)).status_code == 200, path
        for method, path, body in (
            ("PATCH", f"{IN}/{incident['id']}", {**REASON, "status": "investigating"}),
            ("POST", LH, _hold()),
            ("POST", f"{LH}/{hold['id']}/release", REASON),
            ("POST", TR, _training(title="Other")),
            ("PATCH", f"{TR}/{training['id']}", {**REASON, "status": "retired"}),
            ("POST", CA, _calendar(title="Other")),
            ("PATCH", f"{CA}/{item['id']}", {**REASON, "status": "done"}),
        ):
            resp = await client.request(method, path, json=body, headers=auth.headers)
            assert resp.status_code == 403, (auth.email, method, path)

    # Logging an incident: analyst no, support yes.
    assert (await client.post(IN, json=_incident(), headers=analyst.headers)).status_code == 403
    logged = await _post(client, IN, _incident(summary="Seen by support"), support)
    support_id = (await user_by_email(db_session, support.email)).id
    assert logged["reported_by"]["id"] == str(support_id)
    assert logged["status"] == "open"

    assert await _count(db_session, ComplianceIncident) == 2
    for model in (LegalHold, ComplianceTraining, ComplianceCalendarItem):
        assert await _count(db_session, model) == 1
    assert (await client.get(f"{LH}/{hold['id']}", headers=manager.headers)).json()[
        "status"
    ] == "active"


# ----------------------------------------------------------------- incidents


async def test_incident_lifecycle(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    aware = datetime.now(UTC) - timedelta(hours=2)
    body = await _post(client, IN, _incident(aware_at=aware.isoformat()), support)
    assert re.fullmatch(r"CI-\d{4}-[A-HJ-NP-Z2-9]{6}", body["reference"])
    assert body["status"] == "open" and body["clock_state"] == "running"
    due = datetime.fromisoformat(body["notification_clock_due"])
    assert abs((due - aware) - timedelta(hours=72)) < timedelta(seconds=1)
    assert [h["action"] for h in body["history"]] == ["compliance.incident.reported"]
    row = (await events(db_session, "compliance.incident.reported"))[0]
    assert row.category == "security" and row.permission == "compliance.incidents.report"
    assert row.target_type == "compliance_incident" and str(row.target_id) == body["id"]
    after = row.after_state or {}
    assert after["summary_length"] > 0 and "summary" not in after
    path = f"{IN}/{body['id']}"

    async def patch(**change):
        return await client.patch(path, json={**REASON, **change}, headers=manager.headers)

    moved = await patch(status="investigating", severity="critical")
    assert moved.status_code == 200 and moved.json()["severity"] == "critical"
    upd = (await events(db_session, "compliance.incident.updated"))[-1]
    assert upd.target_field == "severity,status" and upd.permission == "compliance.manage"
    assert (await patch(status="open")).status_code == 409  # never back to open
    assert (await patch(status="contained")).json()["status"] == "contained"
    assert (await patch(status="investigating")).json()["status"] == "investigating"
    same = await patch(severity="critical")
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"

    early = await patch(status="closed")
    assert early.status_code == 409 and early.json()["error"]["code"] == "NOTIFICATION_MISSING"
    for bad in (
        (aware - timedelta(minutes=5)).isoformat(),  # before aware_at
        (datetime.now(UTC) + timedelta(hours=1)).isoformat(),  # future
        "2026-11-01T10:00:00",  # naive
    ):
        assert (await patch(regulator_notified_at=bad)).status_code == 422, bad
    told = await patch(regulator_notified_at=_ago(1))
    assert told.status_code == 200 and told.json()["clock_state"] == "notified"
    cleared = await patch(notification_required=False)
    assert cleared.status_code == 422  # clear the notification time first

    closed = await patch(status="closed")
    assert closed.status_code == 200, closed.text
    assert closed.json()["clock_state"] == "closed" and closed.json()["closed_at"]
    row = (await events(db_session, "compliance.incident.closed"))[0]
    assert row.target_field == "closed_at,status"
    frozen = await patch(summary="Late edit")
    assert frozen.status_code == 409 and frozen.json()["error"]["code"] == "INVALID_STATE"
    assert [h["action"] for h in closed.json()["history"]][0] == "compliance.incident.closed"
    assert (await client.get(f"{IN}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404


async def test_incident_not_notifiable_closes_directly(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    body = await _post(client, IN, _incident(notification_required=False), manager)
    assert body["clock_state"] == "not_required" and body["notification_clock_due"] is None
    path = f"{IN}/{body['id']}"
    wrong = await client.patch(
        path, json={**REASON, "regulator_notified_at": _ago(1)}, headers=manager.headers
    )
    assert wrong.status_code == 422
    done = await client.patch(path, json={**REASON, "status": "closed"}, headers=manager.headers)
    assert done.status_code == 200 and done.json()["status"] == "closed"


async def test_incident_clock_states_filters_and_counts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    overdue = await _post(client, IN, _incident(aware_at=_ago(80)), manager)
    soon = await _post(client, IN, _incident(aware_at=_ago(60), severity="medium"), manager)
    running = await _post(client, IN, _incident(aware_at=_ago(1)), manager)
    quiet = await _post(
        client,
        IN,
        _incident(
            notification_required=False,
            incident_type="misuse_by_staff",
            severity="low",
            summary="Staff looked up a friend",
        ),
        manager,
    )
    assert overdue["clock_state"] == "overdue"
    assert soon["clock_state"] == "due_soon"
    assert running["clock_state"] == "running"
    assert quiet["clock_state"] == "not_required"

    page = (await client.get(IN, headers=manager.headers)).json()
    assert [i["id"] for i in page["items"]] == [  # newest aware_at first
        running["id"],
        quiet["id"],
        soon["id"],
        overdue["id"],
    ]
    assert page["counts"] == {
        "open": 4,
        "investigating": 0,
        "contained": 0,
        "closed": 0,
        "clock_overdue": 1,
        "clock_due_soon": 1,
    }
    for state, wanted in (
        ("overdue", overdue),
        ("due_soon", soon),
        ("running", running),
        ("not_required", quiet),
    ):
        resp = await client.get(IN, params={"clock_state": state}, headers=manager.headers)
        assert [i["id"] for i in resp.json()["items"]] == [wanted["id"]], state
    by_type = await client.get(
        IN, params={"incident_type": "misuse_by_staff"}, headers=manager.headers
    )
    assert by_type.json()["total"] == 1
    found = await client.get(IN, params={"q": "friend"}, headers=manager.headers)
    assert [i["id"] for i in found.json()["items"]] == [quiet["id"]]
    by_ref = await client.get(IN, params={"q": soon["reference"]}, headers=manager.headers)
    assert [i["id"] for i in by_ref.json()["items"]] == [soon["id"]]
    assert (
        await client.get(IN, params={"clock_state": "late"}, headers=manager.headers)
    ).status_code == 422

    # Moving aware_at moves the clock; turning notification off clears it.
    moved = await client.patch(
        f"{IN}/{overdue['id']}", json={**REASON, "aware_at": _ago(3)}, headers=manager.headers
    )
    assert moved.json()["clock_state"] == "running"
    off = await client.patch(
        f"{IN}/{running['id']}",
        json={**REASON, "notification_required": False},
        headers=manager.headers,
    )
    assert off.json()["clock_state"] == "not_required"
    assert off.json()["notification_clock_due"] is None


async def test_incident_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    future = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    for bad in (
        _incident(incident_type="leak"),
        _incident(severity="notifiable"),
        _incident(aware_at=future),
        _incident(aware_at="2026-11-01T10:00:00"),
        _incident(subject_count=-1),
        _incident(summary="x" * 2001),
        {k: v for k, v in _incident().items() if k != "reason"},
        {k: v for k, v in _incident().items() if k != "aware_at"},
        _incident(status="closed"),
        _incident(reference="CI-2026-AAAAAA"),
        _incident(reported_by=str(uuid.uuid4())),
        _incident(notification_clock_due=future),
        _incident(regulator_notified_at=_ago(1)),
        _incident(closed_at=_ago(1)),
        _incident(id=str(uuid.uuid4())),
    ):
        resp = await client.post(IN, json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    assert await _count(db_session, ComplianceIncident) == 0
    row = await _post(client, IN, _incident(), manager)
    for bad in (
        REASON,
        {**REASON, "status": None},
        {**REASON, "aware_at": None},
        {**REASON, "severity": None},
        {**REASON, "aware_at": future},
        {**REASON, "notification_clock_due": future},
        {**REASON, "closed_at": _ago(1)},
        {**REASON, "reference": "CI-2026-AAAAAA"},
        {**REASON, "reported_by": str(uuid.uuid4())},
    ):
        resp = await client.patch(f"{IN}/{row['id']}", json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad


# ----------------------------------------------------------------- legal holds


async def test_legal_holds(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    other_manager = await _admin(client, db_session, "manager", "2")
    manager_id = (await user_by_email(db_session, manager.email)).id
    other_id = (await user_by_email(db_session, other_manager.email)).id
    person = await make_user(db_session, "held@example.com")
    org = await make_org(db_session, "Held Org")
    ticket = await ticket_row(db_session, person)
    case = await make_case(db_session, subject_type="user", subject_id=person.id)

    body = await _post(client, LH, _hold("user", person.id), manager)
    assert re.fullmatch(r"HOLD-\d{4}-[A-HJ-NP-Z2-9]{6}", body["reference"])
    assert body["status"] == "active" and body["placed_by"]["id"] == str(manager_id)
    assert body["target_id"] == str(person.id) and body["released_at"] is None
    row = (await events(db_session, "compliance.legal_hold.placed"))[0]
    assert row.category == "admin_action" and row.permission == "compliance.manage"
    assert row.target_type == "legal_hold" and (row.after_state or {})["target_type"] == "user"
    for target_type, target_id in (
        ("organization", org.id),
        ("support_ticket", ticket.id),
        ("moderation_case", case.id),
    ):
        await _post(client, LH, _hold(target_type, target_id, requested_by="legal"), manager)
    await _post(client, LH, _hold(scope="Matter 2026/14", requested_by="court"), manager)

    page = (await client.get(LH, headers=manager.headers)).json()
    assert page["total"] == 5 and page["counts"] == {"active": 5, "released": 0}
    by_target = await client.get(LH, params={"target_id": str(person.id)}, headers=manager.headers)
    assert [i["id"] for i in by_target.json()["items"]] == [body["id"]]
    courts = await client.get(LH, params={"requested_by": "court"}, headers=manager.headers)
    assert courts.json()["total"] == 1
    by_type = await client.get(LH, params={"target_type": "organization"}, headers=manager.headers)
    assert by_type.json()["total"] == 1
    found = await client.get(LH, params={"q": "matter 2026"}, headers=manager.headers)
    assert found.json()["total"] == 1

    path = f"{LH}/{body['id']}"
    released = await client.post(f"{path}/release", json=REASON, headers=other_manager.headers)
    assert released.status_code == 200, released.text
    out = released.json()
    assert out["status"] == "released" and out["released_by"]["id"] == str(other_id)
    assert out["released_at"] and out["placed_by"]["id"] == str(manager_id)
    rel = (await events(db_session, "compliance.legal_hold.released"))[0]
    assert rel.target_field == "released_at,released_by,status"
    again = await client.post(f"{path}/release", json=REASON, headers=manager.headers)
    assert again.status_code == 409 and again.json()["error"]["code"] == "INVALID_STATE"
    assert [h["action"] for h in out["history"]] == [
        "compliance.legal_hold.released",
        "compliance.legal_hold.placed",
    ]
    # A hold is never edited.
    assert (
        await client.patch(path, json={**REASON, "scope": "Changed"}, headers=manager.headers)
    ).status_code == 405
    counts = (await client.get(LH, headers=manager.headers)).json()["counts"]
    assert counts == {"active": 4, "released": 1}
    missing = await client.post(
        f"{LH}/{uuid.uuid4()}/release", json=REASON, headers=manager.headers
    )
    assert missing.status_code == 404
    assert (await client.get(f"{LH}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404


@pytest.mark.parametrize(
    "target_type", ["user", "organization", "support_ticket", "moderation_case", "data_request"]
)
async def test_legal_hold_target_must_exist(
    client: AsyncClient, db_session: AsyncSession, target_type: str
) -> None:
    manager = await _admin(client, db_session, "manager")
    resp = await client.post(LH, json=_hold(target_type, uuid.uuid4()), headers=manager.headers)
    assert resp.status_code == 422, resp.text
    assert resp.json()["error"]["details"][0]["loc"] == ["body", "target_id"]
    # A real id of another type is not accepted either.
    person = await make_user(db_session, f"{target_type}@example.com")
    if target_type != "user":
        wrong = await client.post(LH, json=_hold(target_type, person.id), headers=manager.headers)
        assert wrong.status_code == 422
    assert await _count(db_session, LegalHold) == 0


async def test_legal_hold_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    person = await make_user(db_session, "p@example.com")
    for bad in (
        _hold("other", person.id),  # other takes no id
        _hold("user"),  # user needs an id
        _hold("account", person.id),
        _hold(requested_by="Compliance"),
        _hold(scope="x"),
        _hold(scope="x" * 201),
        _hold(hold_reason="no"),
        _hold(hold_reason="x" * 1001),
        {k: v for k, v in _hold().items() if k != "reason"},
        _hold(status="released"),
        _hold(placed_by=str(uuid.uuid4())),
        _hold(placed_at=_ago(1)),
        _hold(released_at=_ago(1)),
        _hold(reference="HOLD-2026-AAAAAA"),
    ):
        resp = await client.post(LH, json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    hold = await _post(client, LH, _hold(), manager)
    for bad in ({}, {"reason": "x"}, {**REASON, "released_by": str(uuid.uuid4())}):
        resp = await client.post(f"{LH}/{hold['id']}/release", json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    assert await _count(db_session, LegalHold) == 1


# ----------------------------------------------------------------- trainings


async def test_trainings(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    yesterday = str(date.today() - timedelta(days=1))
    good = await _post(client, TR, _training(), manager)
    assert good["completion_pct"] == "98.00" and good["status"] == "active"
    assert good["renewal_overdue"] is False
    row = (await events(db_session, "compliance.training.created"))[0]
    assert row.category == "configuration" and row.target_type == "compliance_training"
    low = await _post(
        client, TR, _training(title="Incident runbook", completion_pct="72.5"), manager
    )
    late = await _post(
        client, TR, _training(title="Access control policy", renew_on=yesterday), manager
    )
    assert late["renewal_overdue"] is True
    await _post(client, TR, _training(title="AML protocols", completion_pct=None), manager)

    page = (await client.get(TR, headers=manager.headers)).json()
    assert [i["title"] for i in page["items"]] == [
        "Access control policy",
        "AML protocols",
        "DPDP personal data governance",
        "Incident runbook",
    ]
    assert page["counts"] == {"active": 4, "retired": 0, "below_target": 1, "renewal_overdue": 1}
    below = await client.get(TR, params={"below_target": True}, headers=manager.headers)
    assert [i["id"] for i in below.json()["items"]] == [low["id"]]
    overdue = await client.get(TR, params={"renewal_overdue": True}, headers=manager.headers)
    assert [i["id"] for i in overdue.json()["items"]] == [late["id"]]

    retired = await client.patch(
        f"{TR}/{late['id']}", json={**REASON, "status": "retired"}, headers=manager.headers
    )
    assert retired.status_code == 200 and retired.json()["renewal_overdue"] is False
    upd = (await events(db_session, "compliance.training.updated"))[-1]
    assert upd.before_state == {"status": "active"} and upd.after_state == {"status": "retired"}
    same = await client.patch(
        f"{TR}/{good['id']}", json={**REASON, "completion_pct": "98"}, headers=manager.headers
    )
    assert same.status_code == 409
    counts = (await client.get(TR, headers=manager.headers)).json()["counts"]
    assert counts["retired"] == 1 and counts["renewal_overdue"] == 0

    for bad in (
        _training(completion_pct="100.01"),
        _training(completion_pct="-1"),
        _training(completion_pct="12.345"),
        _training(status="compliant"),
        _training(title="x"),
        _training(scope="x" * 121),
        _training(renewal_overdue=True),
        _training(created_at=_ago(1)),
    ):
        assert (await client.post(TR, json=bad, headers=manager.headers)).status_code == 422, bad
    for bad in (REASON, {**REASON, "title": None}, {**REASON, "status": None}):
        resp = await client.patch(f"{TR}/{good['id']}", json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    missing = await client.patch(
        f"{TR}/{uuid.uuid4()}", json={**REASON, "status": "retired"}, headers=manager.headers
    )
    assert missing.status_code == 404


# ----------------------------------------------------------------- calendar


async def test_calendar(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    analyst = await _admin(client, db_session, "analyst")
    support_id = (await user_by_email(db_session, support.email)).id
    analyst_id = (await user_by_email(db_session, analyst.email)).id
    today = date.today()

    soon = await _post(client, CA, _calendar(owner_id=str(support_id)), manager)
    assert soon["status"] == "upcoming" and soon["owner"]["id"] == str(support_id)
    assert soon["overdue"] is False and soon["completed_at"] is None
    row = (await events(db_session, "compliance.calendar.created"))[0]
    assert row.category == "configuration" and row.target_type == "compliance_calendar_item"
    late = await _post(
        client,
        CA,
        _calendar(title="DPA expiry review", item_type="contractual", due_date=str(today)),
        manager,
    )
    assert late["overdue"] is False  # due today is not overdue yet
    past = await _post(
        client,
        CA,
        _calendar(
            title="Rights processing review",
            item_type="regulatory_filing",
            due_date=str(today - timedelta(days=3)),
        ),
        manager,
    )
    assert past["overdue"] is True
    far = await _post(
        client,
        CA,
        _calendar(title="Key rotation sweep", due_date=str(today + timedelta(days=45))),
        manager,
    )

    page = (await client.get(CA, headers=manager.headers)).json()
    assert [i["id"] for i in page["items"]] == [past["id"], late["id"], soon["id"], far["id"]]
    assert page["counts"] == {
        "upcoming": 4,
        "done": 0,
        "waived": 0,
        "overdue": 1,
        "due_next_30_days": 2,
    }
    window = await client.get(
        CA,
        params={"due_from": str(today), "due_to": str(today + timedelta(days=30))},
        headers=manager.headers,
    )
    assert [i["id"] for i in window.json()["items"]] == [late["id"], soon["id"]]
    flipped = await client.get(
        CA,
        params={"due_from": str(today), "due_to": str(today - timedelta(days=1))},
        headers=manager.headers,
    )
    assert flipped.status_code == 422
    mine = await client.get(CA, params={"owner_id": str(support_id)}, headers=manager.headers)
    assert [i["id"] for i in mine.json()["items"]] == [soon["id"]]
    od = await client.get(CA, params={"overdue": True}, headers=manager.headers)
    assert [i["id"] for i in od.json()["items"]] == [past["id"]]

    path = f"{CA}/{past['id']}"
    done = await client.patch(path, json={**REASON, "status": "done"}, headers=manager.headers)
    assert done.status_code == 200
    assert done.json()["completed_at"] and done.json()["overdue"] is False
    upd = (await events(db_session, "compliance.calendar.updated"))[-1]
    assert upd.target_field == "completed_at,status"
    waived = await client.patch(path, json={**REASON, "status": "waived"}, headers=manager.headers)
    assert waived.json()["status"] == "waived" and waived.json()["completed_at"]
    reopened = await client.patch(
        path, json={**REASON, "status": "upcoming"}, headers=manager.headers
    )
    assert reopened.json()["completed_at"] is None and reopened.json()["overdue"] is True
    owner_cleared = await client.patch(
        f"{CA}/{soon['id']}", json={**REASON, "owner_id": None}, headers=manager.headers
    )
    assert owner_cleared.json()["owner"] is None

    for owner in (analyst_id, uuid.uuid4()):
        resp = await client.post(CA, json=_calendar(owner_id=str(owner)), headers=manager.headers)
        assert resp.status_code == 422 and resp.json()["error"]["details"][0]["loc"] == [
            "body",
            "owner_id",
        ]
        resp = await client.patch(
            path, json={**REASON, "owner_id": str(owner)}, headers=manager.headers
        )
        assert resp.status_code == 422
    for bad in (
        _calendar(item_type="Statutory Audit"),
        _calendar(due_date="next week"),
        _calendar(title="x"),
        _calendar(status="done"),
        _calendar(completed_at=_ago(1)),
        _calendar(overdue=True),
        {k: v for k, v in _calendar().items() if k != "item_type"},
    ):
        assert (await client.post(CA, json=bad, headers=manager.headers)).status_code == 422, bad
    for bad in (
        REASON,
        {**REASON, "status": "overdue"},
        {**REASON, "due_date": None},
        {**REASON, "completed_at": _ago(1)},
    ):
        resp = await client.patch(path, json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    assert await _count(db_session, ComplianceCalendarItem) == 4


# ----------------------------------------------------------------- overview


async def test_overview(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    empty = (await client.get(OV, headers=manager.headers)).json()
    assert empty["incidents"]["open"] == 0 and empty["legal_holds_active"] == 0
    assert empty["incidents"]["open_by_severity"] == {
        "info": 0,
        "low": 0,
        "medium": 0,
        "high": 0,
        "critical": 0,
    }

    await _post(client, IN, _incident(aware_at=_ago(80)), manager)  # overdue, high
    await _post(client, IN, _incident(aware_at=_ago(60), severity="critical"), manager)
    closed = await _post(client, IN, _incident(notification_required=False), manager)
    await client.patch(
        f"{IN}/{closed['id']}", json={**REASON, "status": "closed"}, headers=manager.headers
    )
    await _post(client, LH, _hold(), manager)
    released = await _post(client, LH, _hold(), manager)
    await client.post(f"{LH}/{released['id']}/release", json=REASON, headers=manager.headers)
    await _post(client, CA, _calendar(due_date=str(date.today() - timedelta(days=1))), manager)
    await _post(client, CA, _calendar(), manager)
    await _post(client, TR, _training(completion_pct="50"), manager)
    await _post(
        client,
        TR,
        _training(title="Old", renew_on=str(date.today() - timedelta(days=1))),
        manager,
    )
    # 15j registers
    await _post(
        client,
        f"{C}/vendors",
        {
            **REASON,
            "vendor": "SMS gateway",
            "terms_expires_on": str(date.today() + timedelta(days=5)),
        },
        manager,
    )

    body = (await client.get(OV, headers=manager.headers)).json()
    assert body["incidents"] == {
        "open": 2,
        "open_by_severity": {"info": 0, "low": 0, "medium": 0, "high": 1, "critical": 1},
        "clock_overdue": 1,
        "clock_due_soon": 1,
    }
    assert body["legal_holds_active"] == 1
    assert body["calendar"] == {"overdue": 1, "due_next_30_days": 1}
    assert body["trainings"] == {"below_target": 1, "renewal_overdue": 1}
    assert body["registers"] == {
        "dpia_review_overdue": 0,
        "vendor_terms_expiring": 1,
        "vendor_terms_expired": 0,
    }
    assert body["generated_at"]
