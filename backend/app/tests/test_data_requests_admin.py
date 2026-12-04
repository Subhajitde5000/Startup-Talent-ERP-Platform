"""Step 15i: admin data requests (/admin/data-requests).

Covers 401 / user-token rejection, the permission level of every endpoint
(analyst none; support records rights requests, works and self-assigns;
manager records authority requests, changes deadlines, assigns others and
closes), deadlines (server-set for rights requests, from the notice for
authority ones), validation and mass assignment, subjects and assignees
(unknown -> 422, non-staff assignee -> 422), the self-request guard,
closing being final, the record inventory and its snapshot, filters and
counts, the link to the Step 3a self-service delete request (authority
requests stay invisible to the subject) and the audit row of every write.

Data requests are platform-wide (not organization-scoped), so the
"wrong organization" check here is: the subject may be any account, but
the assignee must be active staff (support or above).
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.profile import DataRequest
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, make_user, user_by_email
from app.tests.verification_helpers import fresh, user_headers

DR = f"{ADMIN}/data-requests"
REASON = {"reason": "Logged from the privacy inbox"}
LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


def _due(days: int) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).isoformat()


async def _rights(client, auth: AdminAuth, subject_id: uuid.UUID | None = None, **extra) -> dict:
    body = {**REASON, "request_type": "access", "scope": "All account data", **extra}
    if subject_id is not None:
        body["data_subject_id"] = str(subject_id)
    else:
        body.setdefault("data_subject_label", "someone@outside.example")
    resp = await client.post(DR, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def _authority_body(subject_id: uuid.UUID, **extra) -> dict:
    return {
        **REASON,
        "request_type": "law_enforcement",
        "authority": "Kolkata Police, Cyber Cell",
        "data_subject_id": str(subject_id),
        "due_at": _due(10),
        **extra,
    }


# ----------------------------------------------------------------- 401 / user token

_ID = uuid.uuid4()
ROUTES = [
    ("GET", DR, None),
    ("POST", DR, {**REASON, "request_type": "access", "data_subject_label": "x"}),
    ("GET", f"{DR}/{_ID}", None),
    ("PATCH", f"{DR}/{_ID}", {**REASON, "priority": "high"}),
    ("POST", f"{DR}/{_ID}/close", {**REASON, "outcome": "fulfilled"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


# ----------------------------------------------------------------- create / read


async def test_record_a_rights_request(
    client: AsyncClient, db_session: AsyncSession, settings
) -> None:
    support = await _admin(client, db_session, "support")
    subject = await make_user(db_session, "asha@example.com")
    before = datetime.now(UTC)
    body = await _rights(client, support, subject.id)
    assert body["status"] == "received" and body["kind"] == "rights"
    assert body["priority"] == "normal" and body["assigned_to"] is None
    assert body["data_subject"]["email"] == "asha@example.com"
    assert body["data_subject"]["deleted"] is False
    assert body["data_subject_label"] == "asha@example.com"
    due = datetime.fromisoformat(body["due_at"])
    expected = before + timedelta(days=settings.DATA_REQUEST_DUE_DAYS)
    assert abs((due - expected).total_seconds()) < 60
    assert body["overdue"] is False and body["days_left"] in (
        settings.DATA_REQUEST_DUE_DAYS - 1,
        settings.DATA_REQUEST_DUE_DAYS,
    )
    assert body["records_identified"] == 0
    areas = {a["area"]: a["count"] for a in body["inventory"]["areas"]}
    assert areas["account"] == 1 and body["inventory"]["total"] >= 1
    assert [h["action"] for h in body["history"]] == ["data_request.created"]
    row = (await events(db_session, "data_request.created"))[0]
    assert row.category == "admin_action" and row.permission == "data_requests.manage"
    assert row.target_type == "data_request" and str(row.target_id) == body["id"]
    assert row.reason == REASON["reason"]
    got = await client.get(f"{DR}/{body['id']}", headers=support.headers)
    assert got.status_code == 200 and got.json()["id"] == body["id"]
    assert (await client.get(f"{DR}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_label_only_request_has_no_inventory(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    body = await _rights(client, support, request_type="erasure")
    assert body["data_subject"] is None and body["inventory"] is None
    assert body["data_subject_label"] == "someone@outside.example"


async def test_authority_request_needs_a_manager(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    subject = await make_user(db_session, "asha@example.com")
    resp = await client.post(DR, json=_authority_body(subject.id), headers=support.headers)
    assert resp.status_code == 403
    resp = await client.post(DR, json=_authority_body(subject.id), headers=manager.headers)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["kind"] == "authority" and body["authority"] == "Kolkata Police, Cyber Cell"
    assert body["days_left"] in (9, 10)
    row = (await events(db_session, "data_request.created"))[0]
    assert row.permission == "data_requests.decide"


async def test_authority_requests_stay_invisible_to_the_subject(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    subject = await make_user(db_session, "asha@example.com")
    resp = await client.post(DR, json=_authority_body(subject.id), headers=manager.headers)
    assert resp.status_code == 201
    headers = await user_headers(client, "asha@example.com")
    mine = await client.get("/api/v1/users/me/delete-request", headers=headers)
    assert mine.status_code == 200 and mine.json() is None
    # It does not block the user's own erasure request either.
    own = await client.post("/api/v1/users/me/delete-request", headers=headers)
    assert own.status_code in (200, 201), own.text
    # Which lands in the admin queue next to the authority request.
    page = (
        await client.get(DR, params={"data_subject_id": str(subject.id)}, headers=manager.headers)
    ).json()
    assert sorted(i["kind"] for i in page["items"]) == ["authority", "rights"]
    selfservice = next(i for i in page["items"] if i["kind"] == "rights")
    assert selfservice["request_type"] == "erasure" and selfservice["authority"] == "self_service"


async def test_create_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    subject = await make_user(db_session, "asha@example.com")
    sid = str(subject.id)
    bad = [
        {**REASON, "request_type": "access"},  # no subject at all
        {**REASON, "request_type": "access", "data_subject_id": sid, "due_at": _due(5)},
        {**REASON, "request_type": "nonsense", "data_subject_id": sid},
        {**REASON, "request_type": "access", "data_subject_id": str(uuid.uuid4())},
        {"request_type": "access", "data_subject_id": sid},  # no reason
        {**REASON, "request_type": "access", "data_subject_label": "x" * 321},
        {**REASON, "request_type": "access", "data_subject_id": sid, "scope": "x" * 4001},
        _authority_body(subject.id, authority=None),
        _authority_body(subject.id, due_at=None),
        _authority_body(subject.id, due_at=_due(-1)),
        _authority_body(subject.id, due_at=_due(400)),
    ]
    for body in bad:
        body = {k: v for k, v in body.items() if v is not None}
        resp = await client.post(DR, json=body, headers=manager.headers)
        assert resp.status_code == 422, (body, resp.text)
    assert (await db_session.execute(select(DataRequest))).first() is None


async def test_mass_assignment_is_rejected(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    subject = await make_user(db_session, "asha@example.com")
    base = {**REASON, "request_type": "access", "data_subject_id": str(subject.id)}
    for extra in (
        {"status": "fulfilled"},
        {"received_at": _due(-40)},
        {"records_identified": 99},
        {"fulfilled_at": _due(0)},
        {"assigned_to": str(uuid.uuid4())},
        {"id": str(uuid.uuid4())},
    ):
        resp = await client.post(DR, json={**base, **extra}, headers=manager.headers)
        assert resp.status_code == 422, extra
    created = await _rights(client, manager, subject.id)
    path = f"{DR}/{created['id']}"
    for extra in (
        {"status": "fulfilled"},
        {"request_type": "erasure"},
        {"records_identified": 5},
        {"received_at": _due(-40)},
    ):
        resp = await client.patch(path, json={**REASON, **extra}, headers=manager.headers)
        assert resp.status_code == 422, extra


async def test_no_request_about_yourself(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    me = await user_by_email(db_session, manager.email)
    resp = await client.post(
        DR,
        json={**REASON, "request_type": "access", "data_subject_id": str(me.id)},
        headers=manager.headers,
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
    # A request about the admin recorded by a colleague cannot be worked by them.
    support = await _admin(client, db_session, "support")
    created = await _rights(client, support, me.id)
    resp = await client.patch(
        f"{DR}/{created['id']}", json={**REASON, "priority": "high"}, headers=manager.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"


# ----------------------------------------------------------------- levels


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    admins = {level: await _admin(client, db_session, level) for level in LEVELS}
    subject = await make_user(db_session, "asha@example.com")
    created = await _rights(client, admins["support"], subject.id)
    path = f"{DR}/{created['id']}"
    for level, auth in admins.items():
        expected = 403 if level == "analyst" else 200
        assert (await client.get(DR, headers=auth.headers)).status_code == expected, level
        assert (await client.get(path, headers=auth.headers)).status_code == expected, level
    analyst, support = admins["analyst"], admins["support"]
    body = {**REASON, "request_type": "access", "data_subject_id": str(subject.id)}
    assert (await client.post(DR, json=body, headers=analyst.headers)).status_code == 403
    patch = {**REASON, "priority": "high"}
    assert (await client.patch(path, json=patch, headers=analyst.headers)).status_code == 403
    close = {**REASON, "outcome": "fulfilled"}
    assert (
        await client.post(f"{path}/close", json=close, headers=support.headers)
    ).status_code == 403
    manager_id = (await user_by_email(db_session, admins["manager"].email)).id
    for change in ({"assignee_id": str(manager_id)}, {"due_at": _due(3)}):
        resp = await client.patch(path, json={**REASON, **change}, headers=support.headers)
        assert resp.status_code == 403, change
    assert (await fresh(db_session, DataRequest, uuid.UUID(created["id"]))).assigned_to is None


# ----------------------------------------------------------------- working a request


async def test_work_and_close(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    subject = await make_user(db_session, "asha@example.com")
    created = await _rights(client, support, subject.id)
    path = f"{DR}/{created['id']}"
    support_id = (await user_by_email(db_session, support.email)).id

    taken = await client.patch(
        path, json={**REASON, "assignee_id": str(support_id)}, headers=support.headers
    )
    assert taken.status_code == 200, taken.text
    assert taken.json()["assigned_to"]["id"] == str(support_id)
    again = await client.patch(
        path, json={**REASON, "assignee_id": str(support_id)}, headers=support.headers
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "INVALID_STATE"

    working = await client.patch(
        path,
        json={**REASON, "status": "in_progress", "priority": "high"},
        headers=support.headers,
    )
    assert working.status_code == 200
    body = working.json()
    assert body["status"] == "in_progress" and body["priority"] == "high"
    assert body["records_identified"] == body["inventory"]["total"] >= 1
    row = (await events(db_session, "data_request.updated"))[-1]
    assert row.target_field == "priority,records_identified,status"
    assert (row.before_state or {})["status"] == "received" and (row.after_state or {})[
        "status"
    ] == "in_progress"

    # A manager may move the deadline (and take it over).
    moved = await client.patch(path, json={**REASON, "due_at": _due(45)}, headers=manager.headers)
    assert moved.status_code == 200 and moved.json()["days_left"] in (44, 45)
    assert (await events(db_session, "data_request.updated"))[-1].permission == (
        "data_requests.decide"
    )

    bad = await client.post(
        f"{path}/close", json={**REASON, "outcome": "rejected"}, headers=manager.headers
    )
    assert bad.status_code == 422  # rejected needs a note
    bad = await client.post(
        f"{path}/close", json={**REASON, "outcome": "received"}, headers=manager.headers
    )
    assert bad.status_code == 422
    closed = await client.post(
        f"{path}/close", json={**REASON, "outcome": "fulfilled"}, headers=manager.headers
    )
    assert closed.status_code == 200, closed.text
    body = closed.json()
    assert body["status"] == "fulfilled" and body["fulfilled_at"] is not None
    assert body["overdue"] is False and body["days_left"] is None
    assert [h["action"] for h in body["history"]][0] == "data_request.closed"
    row = (await events(db_session, "data_request.closed"))[0]
    assert (
        row.permission == "data_requests.decide"
        and (row.after_state or {})["status"] == "fulfilled"
    )

    for method, url, payload in (
        ("PATCH", path, {**REASON, "priority": "low"}),
        ("POST", f"{path}/close", {**REASON, "outcome": "fulfilled"}),
    ):
        resp = await client.request(method, url, json=payload, headers=manager.headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"


async def test_reject_keeps_the_note(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    created = await _rights(client, manager)
    resp = await client.post(
        f"{DR}/{created['id']}/close",
        json={**REASON, "outcome": "rejected", "note": "Identity could not be verified."},
        headers=manager.headers,
    )
    assert resp.status_code == 200
    assert resp.json()["rejection_reason"] == "Identity could not be verified."
    assert resp.json()["fulfilled_at"] is None


async def test_update_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    subject = await make_user(db_session, "asha@example.com")
    created = await _rights(client, manager, subject.id)
    path = f"{DR}/{created['id']}"
    plain = await make_user(db_session, "not-staff@example.com")
    analyst = await _admin(client, db_session, "analyst")
    analyst_id = (await user_by_email(db_session, analyst.email)).id
    for body in (
        REASON,  # nothing to change
        {**REASON, "status": None},
        {**REASON, "due_at": None},
        {**REASON, "due_at": _due(-2)},
        {**REASON, "data_subject_id": str(uuid.uuid4())},
        {**REASON, "assignee_id": str(plain.id)},  # not staff
        {**REASON, "assignee_id": str(analyst_id)},  # staff, but below support
        {**REASON, "data_subject_id": None, "data_subject_label": None},
    ):
        resp = await client.patch(path, json=body, headers=manager.headers)
        assert resp.status_code == 422, (body, resp.text)
    nothing = await client.patch(
        path, json={**REASON, "priority": "normal"}, headers=manager.headers
    )
    assert nothing.status_code == 409


# ----------------------------------------------------------------- list, filters, counts


async def test_filters_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    me = await user_by_email(db_session, manager.email)
    asha = await make_user(db_session, "asha@example.com")
    ravi = await make_user(db_session, "ravi@example.com")
    a = await _rights(client, manager, asha.id)
    b = await _rights(client, manager, ravi.id, request_type="erasure", priority="urgent")
    resp = await client.post(DR, json=_authority_body(ravi.id), headers=manager.headers)
    c = resp.json()
    row = await fresh(db_session, DataRequest, uuid.UUID(a["id"]))
    row.due_at = datetime.now(UTC) - timedelta(days=1)
    await db_session.commit()
    await client.patch(
        f"{DR}/{b['id']}", json={**REASON, "assignee_id": str(me.id)}, headers=manager.headers
    )

    async def ids(**params) -> list[str]:
        resp = await client.get(DR, params=params, headers=manager.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids() == [a["id"], c["id"], b["id"]]  # due date ascending
    assert await ids(overdue="true") == [a["id"]]
    assert await ids(kind="authority") == [c["id"]]
    assert set(await ids(kind="rights")) == {a["id"], b["id"]}
    assert await ids(request_type="erasure") == [b["id"]]
    assert await ids(assigned="me") == [b["id"]]
    assert set(await ids(assigned="unassigned")) == {a["id"], c["id"]}
    assert set(await ids(q="ravi@")) == {b["id"], c["id"]}
    assert await ids(q="cyber cell") == [c["id"]]
    assert await ids(q=a["id"]) == [a["id"]]
    assert (await ids(sort="priority_desc"))[0] == b["id"]
    assert len(await ids(limit="1", offset="1")) == 1
    page = (await client.get(DR, params={"kind": "authority"}, headers=manager.headers)).json()
    assert page["total"] == 1
    assert page["counts"] == {
        "open": 3,
        "overdue": 1,
        "due_within_7_days": 0,
        "authority_open": 1,
        "unassigned": 2,
        "closed_last_30_days": 0,
    }
    item = next(
        i
        for i in (await client.get(DR, headers=manager.headers)).json()["items"]
        if i["id"] == a["id"]
    )
    assert item["overdue"] is True and item["days_left"] < 0
    for params in ({"limit": "0"}, {"limit": "101"}, {"q": "x" * 101}, {"kind": "other"}):
        assert (await client.get(DR, params=params, headers=manager.headers)).status_code == 422
