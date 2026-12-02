"""Step 15f: admin disputes (/admin/disputes).

Covers 401 / user-token rejection, the permission level of every endpoint
(analyst none; support records, works and self-assigns; manager assigns
others and resolves), parties and contexts (unknown or deleted -> 422, the
parties must be the two sides of the context, the same party twice ->
422), the staff-party guard, update rules (nothing changed -> 409, nulls),
resolution being final, filters and counts, the organization's
``active_disputes`` count, mass assignment and the audit row of every write.
"""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.appeal import Dispute
from app.models.organization import OrgRole, OrgType
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.appeal_helpers import DECISIONS, REASON, D, make_mentorship
from app.tests.moderation_helpers import events, make_org, make_user, user_by_email
from app.tests.verification_helpers import fresh, user_headers

LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


async def _parties(db: AsyncSession):
    mentor = await make_user(db, "mentor@example.com")
    founder = await make_user(db, "founder@example.com")
    startup = await make_org(
        db, "Acme Startup", type=OrgType.startup, members=((founder, OrgRole.owner),)
    )
    mentorship = await make_mentorship(db, mentor, startup)
    return mentor, startup, mentorship


def _body(mentor, startup, mentorship=None, **extra) -> dict:
    body = {
        **REASON,
        "title": "Mentor fee not refunded",
        "claimant": {"type": "organization", "id": str(startup.id)},
        "respondent": {"type": "user", "id": str(mentor.id)},
        "amount": "15000.50",
        "currency": "INR",
        "details": "Sessions were cancelled but the advance was kept.",
        "deadline": str(date.today() + timedelta(days=7)),
    }
    if mentorship is not None:
        body["context_type"] = "mentorship"
        body["context_id"] = str(mentorship.id)
    body.update(extra)
    return body


async def _create(client, db, auth: AdminAuth) -> dict:
    mentor, startup, mentorship = await _parties(db)
    resp = await client.post(D, json=_body(mentor, startup, mentorship), headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


# ----------------------------------------------------------------- 401 / user token

_ID = uuid.uuid4()
ROUTES = [
    ("GET", D, None),
    ("POST", D, {**REASON, "title": "x"}),
    ("GET", f"{D}/{_ID}", None),
    ("PATCH", f"{D}/{_ID}", {**REASON, "status": "in_review"}),
    ("POST", f"{D}/{_ID}/resolve", {**REASON, "outcome": "split", "resolution": "Halved"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_create_and_read(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    body = await _create(client, db_session, support)
    assert body["status"] == "open"
    assert body["claimant"]["type"] == "organization"
    assert body["claimant"]["name"] == "Acme Startup"
    assert body["respondent"]["email"] == "mentor@example.com"
    assert body["context"]["type"] == "mentorship"
    assert body["context"]["label"] == "Mentor × Acme Startup"
    assert body["amount"] == "15000.50" and body["currency"] == "INR"
    assert body["details"].startswith("Sessions were cancelled")
    assert body["created_by"]["display_name"]
    assert body["overdue"] is False and body["resolution_outcome"] is None
    assert [h["action"] for h in body["history"]] == ["dispute.opened"]
    row = (await events(db_session, "dispute.opened"))[0]
    assert row.category == "moderation" and row.permission == "disputes.manage"
    assert row.org_id == uuid.UUID(body["claimant"]["id"])
    assert row.reason == REASON["reason"]
    got = await client.get(f"{D}/{body['id']}", headers=support.headers)
    assert got.status_code == 200 and got.json()["id"] == body["id"]
    assert (await client.get(f"{D}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    admins = {level: await _admin(client, db_session, level) for level in LEVELS}
    dispute = await _create(client, db_session, admins["support"])
    for level, auth in admins.items():
        expected = 403 if level == "analyst" else 200
        assert (await client.get(D, headers=auth.headers)).status_code == expected, level
        resp = await client.get(f"{D}/{dispute['id']}", headers=auth.headers)
        assert resp.status_code == expected
    analyst, support = admins["analyst"], admins["support"]
    mentor = await make_user(db_session, "m2@example.com")
    org = await make_org(db_session, "Other Co")
    resp = await client.post(D, json=_body(mentor, org), headers=analyst.headers)
    assert resp.status_code == 403
    resolve = {**REASON, "outcome": "split", "resolution": "Refund half of the fee."}
    resp = await client.post(f"{D}/{dispute['id']}/resolve", json=resolve, headers=support.headers)
    assert resp.status_code == 403
    manager_id = (await user_by_email(db_session, admins["manager"].email)).id
    resp = await client.patch(
        f"{D}/{dispute['id']}",
        json={**REASON, "assignee_id": str(manager_id)},
        headers=support.headers,
    )
    assert resp.status_code == 403
    support_id = (await user_by_email(db_session, support.email)).id
    resp = await client.patch(
        f"{D}/{dispute['id']}",
        json={**REASON, "assignee_id": str(support_id)},
        headers=support.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "in_review"
    resp = await client.patch(
        f"{D}/{dispute['id']}",
        json={**REASON, "assignee_id": str(manager_id)},
        headers=admins["manager"].headers,
    )
    assert resp.status_code == 200
    rows = await events(db_session, "dispute.updated")
    assert [r.permission for r in rows] == ["disputes.manage", "disputes.resolve"]


async def test_resolve_is_final(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    dispute = await _create(client, db_session, manager)
    resp = await client.post(
        f"{D}/{dispute['id']}/resolve",
        json={**REASON, "outcome": "split", "resolution": "Refund half of the fee."},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "resolved" and body["resolution_outcome"] == "split"
    assert body["resolution"] == "Refund half of the fee." and body["resolved_by"]
    assert body["resolved_at"] is not None
    row = (await events(db_session, "dispute.resolved"))[0]
    assert row.permission == "disputes.resolve"
    assert row.after_state == {"status": "resolved", "outcome": "split"}
    for method, path, payload in (
        ("PATCH", f"{D}/{dispute['id']}", {**REASON, "status": "in_review"}),
        (
            "POST",
            f"{D}/{dispute['id']}/resolve",
            {**REASON, "outcome": "withdrawn", "resolution": "Withdrawn."},
        ),
    ):
        resp = await client.request(method, path, json=payload, headers=manager.headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"


async def test_update_fields_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    dispute = await _create(client, db_session, support)
    path = f"{D}/{dispute['id']}"
    resp = await client.patch(
        path,
        json={**REASON, "status": "awaiting_info", "amount": "9000", "deadline": None},
        headers=support.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "awaiting_info" and body["amount"] == "9000.00"
    assert body["deadline"] is None
    row = (await events(db_session, "dispute.updated"))[0]
    assert row.before_state is not None and row.after_state is not None
    assert set(row.before_state) == {"status", "amount", "deadline"}
    assert row.after_state["status"] == "awaiting_info"
    # Nothing changed.
    resp = await client.patch(
        path, json={**REASON, "status": "awaiting_info"}, headers=support.headers
    )
    assert resp.status_code == 409
    # Null for a required field, no field at all, resolved via PATCH.
    for bad in (
        {**REASON, "title": None},
        {**REASON, "status": None},
        {**REASON, "currency": None},
        REASON,
        {**REASON, "status": "resolved"},
        {**REASON, "amount": "-1"},
        {**REASON, "amount": "1.001"},
        {**REASON, "currency": "inr"},
        {"status": "in_review"},
    ):
        assert (await client.patch(path, json=bad, headers=support.headers)).status_code == 422, bad


async def test_overdue_filters_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    first = await _create(client, db_session, manager)
    row = await fresh(db_session, Dispute, uuid.UUID(first["id"]))
    row.deadline = date.today() - timedelta(days=1)
    await db_session.commit()
    mentor = await make_user(db_session, "m2@example.com")
    org = await make_org(db_session, "Beta Co")
    resp = await client.post(
        D, json=_body(mentor, org, title="Unpaid salary"), headers=manager.headers
    )
    second = resp.json()
    await client.post(
        f"{D}/{second['id']}/resolve",
        json={**REASON, "outcome": "withdrawn", "resolution": "Claimant withdrew."},
        headers=manager.headers,
    )
    page = (await client.get(D, headers=manager.headers)).json()
    assert page["counts"] == {"total": 2, "active": 1, "overdue": 1, "resolved": 1}
    overdue = (await client.get(D, params={"overdue": True}, headers=manager.headers)).json()
    assert [i["id"] for i in overdue["items"]] == [first["id"]]
    assert overdue["items"][0]["overdue"] is True
    by_party = (
        await client.get(D, params={"party_id": str(org.id)}, headers=manager.headers)
    ).json()
    assert [i["id"] for i in by_party["items"]] == [second["id"]]
    found = (await client.get(D, params={"q": "salary"}, headers=manager.headers)).json()
    assert [i["id"] for i in found["items"]] == [second["id"]]
    ctx = (
        await client.get(D, params={"context_type": "mentorship"}, headers=manager.headers)
    ).json()
    assert [i["id"] for i in ctx["items"]] == [first["id"]]
    for bad in ({"limit": 0}, {"q": "x" * 101}, {"sort": "nope"}, {"context_type": "escrow"}):
        assert (await client.get(D, params=bad, headers=manager.headers)).status_code == 422
    summary = (await client.get(f"{ADMIN}/moderation/summary", headers=manager.headers)).json()
    assert summary["open_disputes"] == 1


async def test_parties_and_context_checks(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    mentor, startup, mentorship = await _parties(db_session)
    stranger = await make_user(db_session, "stranger@example.com")
    gone = await make_user(db_session, "gone@example.com")
    gone.deleted_at = datetime.now(UTC)
    await db_session.commit()

    async def post(body: dict) -> int:
        return (await client.post(D, json=body, headers=support.headers)).status_code

    # Not the two sides of the mentorship.
    assert await post(_body(stranger, startup, mentorship)) == 422
    # Either order is fine.
    swapped = _body(mentor, startup, mentorship)
    swapped["claimant"], swapped["respondent"] = swapped["respondent"], swapped["claimant"]
    assert await post(swapped) == 201
    # Unknown context, unknown / deleted party, missing half of the context.
    assert (
        await post(_body(mentor, startup, context_type="hire", context_id=str(uuid.uuid4()))) == 422
    )
    assert await post(_body(gone, startup)) == 422
    unknown = _body(mentor, startup)
    unknown["claimant"] = {"type": "organization", "id": str(uuid.uuid4())}
    assert await post(unknown) == 422
    assert await post(_body(mentor, startup, context_type="mentorship")) == 422
    same = _body(mentor, startup)
    same["claimant"] = same["respondent"]
    assert await post(same) == 422
    assert (await db_session.execute(select(Dispute))).scalars().all().__len__() == 1


async def test_staff_party_guard(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    me = await user_by_email(db_session, support.email)
    other = await make_user(db_session, "other@example.com")
    mine = await make_org(db_session, "My Co", members=((me, OrgRole.member),))
    for body in (_body(me, mine), _body(other, mine)):
        resp = await client.post(D, json=body, headers=support.headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"


@pytest.mark.parametrize(
    "extra",
    [
        {"status": "resolved"},
        {"resolution_outcome": "claimant_favoured"},
        {"resolved_by": str(uuid.uuid4())},
        {"created_by": str(uuid.uuid4())},
        {"escrow_status": "released"},
        {"claimant_id": str(uuid.uuid4())},
        {"amount": 1.005},
        {"amount": "1e13"},
        {"title": "x" * 201},
        {"currency": "RUPEES"},
        {"details": "x" * 4001},
    ],
)
async def test_create_rejects_server_fields_and_bad_input(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    support = await _admin(client, db_session, "support")
    mentor, startup, _ = await _parties(db_session)
    resp = await client.post(D, json=_body(mentor, startup, **extra), headers=support.headers)
    assert resp.status_code == 422, extra
    assert (await db_session.execute(select(Dispute))).scalars().first() is None


async def test_resolve_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    dispute = await _create(client, db_session, manager)
    for bad in (
        {**REASON, "outcome": "refunded", "resolution": "Refund."},
        {**REASON, "outcome": "split"},
        {"outcome": "split", "resolution": "Halved"},
        {**REASON, "outcome": "split", "resolution": "Halved", "resolved_by": str(uuid.uuid4())},
    ):
        resp = await client.post(f"{D}/{dispute['id']}/resolve", json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad


async def test_org_sees_active_dispute_count(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    dispute = await _create(client, db_session, support)
    headers = await user_headers(client, "founder@example.com")
    resp = await client.get(
        DECISIONS, params={"organization_id": dispute["claimant"]["id"]}, headers=headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["active_disputes"] == 1


async def test_amount_is_decimal(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    dispute = await _create(client, db_session, support)
    row = await fresh(db_session, Dispute, uuid.UUID(dispute["id"]))
    assert row.amount == Decimal("15000.50")
