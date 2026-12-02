"""Step 15h: admin support tickets (/admin/support/tickets).

Covers 401 / user-token rejection, the permission level of every endpoint
(analyst none; support works, takes and claims; manager assigns others),
replies and internal notes (first response, new -> open, the audit row
keeps no message text), status rules (resolved / reopen / closed final,
nothing changed -> 409), priority moving the SLA target, category and
assignee checks (422), the self-handling guard, claim-next, the computed
SLA state and filters, queue counts, mass assignment and the audit row of
every write.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.support import SupportTicket, SupportTicketCategory, TicketStatus
from app.services.support_service import DEFAULT_CATEGORIES, seed_categories
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, make_user, user_by_email
from app.tests.support_helpers import (
    A_TICKETS,
    REASON,
    make_category,
    raise_ticket,
    ticket_row,
)
from app.tests.verification_helpers import fresh, user_headers

LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


async def _ticket(client: AsyncClient, db: AsyncSession, email: str = "asha@example.com") -> dict:
    await make_user(db, email)
    return await raise_ticket(client, await user_headers(client, email))


_ID = uuid.uuid4()
A_CATEGORIES = A_TICKETS.replace("/tickets", "/categories")
ROUTES = [
    ("GET", A_CATEGORIES, None),
    ("GET", A_TICKETS, None),
    ("POST", f"{A_TICKETS}/claim-next", None),
    ("GET", f"{A_TICKETS}/{_ID}", None),
    ("PATCH", f"{A_TICKETS}/{_ID}", {**REASON, "status": "open"}),
    ("POST", f"{A_TICKETS}/{_ID}/messages", {"body": "Hello"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    admins = {level: await _admin(client, db_session, level) for level in LEVELS}
    ticket = await _ticket(client, db_session)
    path = f"{A_TICKETS}/{ticket['id']}"
    for level, auth in admins.items():
        expected = 403 if level == "analyst" else 200
        assert (await client.get(A_TICKETS, headers=auth.headers)).status_code == expected
        assert (await client.get(path, headers=auth.headers)).status_code == expected
    analyst, support, manager = admins["analyst"], admins["support"], admins["manager"]
    for method, url, payload in (
        ("PATCH", path, {**REASON, "priority": "high"}),
        ("POST", f"{path}/messages", {"body": "Hi"}),
        ("POST", f"{A_TICKETS}/claim-next", None),
    ):
        resp = await client.request(method, url, json=payload, headers=analyst.headers)
        assert resp.status_code == 403
    manager_id = (await user_by_email(db_session, manager.email)).id
    support_id = (await user_by_email(db_session, support.email)).id
    resp = await client.patch(
        path, json={**REASON, "assignee_id": str(manager_id)}, headers=support.headers
    )
    assert resp.status_code == 403
    resp = await client.patch(
        path, json={**REASON, "assignee_id": str(support_id)}, headers=support.headers
    )
    assert resp.status_code == 200 and resp.json()["assigned_to"]["id"] == str(support_id)
    # Taking over a colleague's ticket is a manager action too.
    resp = await client.patch(
        path, json={**REASON, "assignee_id": str(manager_id)}, headers=manager.headers
    )
    assert resp.status_code == 200
    resp = await client.patch(path, json={**REASON, "assignee_id": None}, headers=support.headers)
    assert resp.status_code == 403
    rows = await events(db_session, "support.ticket.updated")
    assert [r.permission for r in rows] == ["support.work", "support.assign"]
    assert rows[0].category == "admin_action" and rows[0].reason == REASON["reason"]


async def test_reply_note_and_first_response(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    ticket = await _ticket(client, db_session)
    path = f"{A_TICKETS}/{ticket['id']}/messages"
    secret = "Internal: payment logs show a duplicate charge."
    resp = await client.post(path, json={"body": secret, "internal": True}, headers=support.headers)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["status"] == "new" and body["first_response_at"] is None
    assert body["messages"][-1]["internal"] is True
    assert body["messages"][-1]["author"]["display_name"]
    resp = await client.post(path, json={"body": "We are on it."}, headers=support.headers)
    body = resp.json()
    assert body["status"] == "open" and body["first_response_at"] is not None
    assert body["sla"]["state"] == "met"
    assert [m["from_staff"] for m in body["messages"]] == [False, True, True]
    rows = await events(db_session, "support.ticket.replied")
    assert [r.target_field for r in rows] == ["internal_note", "reply"]
    assert all(r.reason is None and r.permission == "support.work" for r in rows)
    assert secret not in str(rows[0].after_state)
    assert (rows[0].after_state or {})["internal"] is True
    assert (rows[0].after_state or {})["length"] == len(secret)
    assert (rows[1].after_state or {})["status"] == "open"
    assert [h["action"] for h in body["history"]] == ["support.ticket.replied"] * 2
    for bad in ({"body": ""}, {"body": "x" * 5001}, {"body": "ok", "author_id": str(_ID)}):
        assert (await client.post(path, json=bad, headers=support.headers)).status_code == 422


async def test_status_rules_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    ticket = await _ticket(client, db_session)
    path = f"{A_TICKETS}/{ticket['id']}"
    resp = await client.patch(path, json={**REASON, "status": "resolved"}, headers=support.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["resolved_at"] is not None
    row = (await events(db_session, "support.ticket.updated"))[0]
    assert row.before_state == {"status": "new"} and row.after_state == {"status": "resolved"}
    assert row.target_field == "status"
    resp = await client.patch(path, json={**REASON, "status": "resolved"}, headers=support.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    resp = await client.patch(path, json={**REASON, "status": "open"}, headers=support.headers)
    assert resp.json()["resolved_at"] is None
    resp = await client.patch(path, json={**REASON, "status": "closed"}, headers=support.headers)
    assert resp.status_code == 200 and resp.json()["resolved_at"] is not None
    for method, url, payload in (
        ("PATCH", path, {**REASON, "status": "open"}),
        ("POST", f"{path}/messages", {"body": "Reopening"}),
    ):
        resp = await client.request(method, url, json=payload, headers=support.headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"


async def test_priority_category_and_assignee_checks(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    ticket = await _ticket(client, db_session)
    path = f"{A_TICKETS}/{ticket['id']}"
    created = datetime.fromisoformat(ticket["created_at"])
    resp = await client.patch(path, json={**REASON, "priority": "urgent"}, headers=support.headers)
    target = datetime.fromisoformat(resp.json()["sla"]["target_at"])
    assert abs((target - created) - timedelta(hours=2)) < timedelta(seconds=5)
    category = await make_category(db_session)
    inactive = await make_category(db_session, "category_old", active=False)
    resp = await client.patch(
        path, json={**REASON, "category_id": str(category.id)}, headers=support.headers
    )
    assert resp.status_code == 200 and resp.json()["category"]["key"] == "category_product_help"
    resp = await client.patch(path, json={**REASON, "category_id": None}, headers=support.headers)
    assert resp.status_code == 200 and resp.json()["category"] is None
    outsider = await make_user(db_session, "not-staff@example.com")
    manager = await _admin(client, db_session, "manager")
    for bad in (
        {**REASON, "category_id": str(uuid.uuid4())},
        {**REASON, "category_id": str(inactive.id)},
        {**REASON, "status": "new"},
        {**REASON, "status": None},
        {**REASON, "priority": "critical"},
        REASON,
        {"status": "open"},
        {**REASON, "ticket_number": "TCK-2026-AAAAAA"},
        {**REASON, "first_response_at": "2026-01-01T00:00:00Z"},
        {**REASON, "requester_id": str(uuid.uuid4())},
        {**REASON, "sla_target_at": "2030-01-01T00:00:00Z"},
    ):
        resp = await client.patch(path, json=bad, headers=support.headers)
        assert resp.status_code == 422, bad
    resp = await client.patch(
        path, json={**REASON, "assignee_id": str(outsider.id)}, headers=manager.headers
    )
    assert resp.status_code == 422


async def test_cannot_handle_own_ticket(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    me = await user_by_email(db_session, support.email)
    mine = await ticket_row(db_session, me)
    path = f"{A_TICKETS}/{mine.id}"
    for method, url, payload in (
        ("PATCH", path, {**REASON, "status": "open"}),
        ("POST", f"{path}/messages", {"body": "Self-service"}),
    ):
        resp = await client.request(method, url, json=payload, headers=support.headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
    resp = await client.post(f"{A_TICKETS}/claim-next", headers=support.headers)
    assert resp.status_code == 404


async def test_claim_next(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    requester = await make_user(db_session, "asha@example.com")
    now = datetime.now(UTC)
    await ticket_row(db_session, requester, subject="Later", sla_target_at=now + timedelta(hours=5))
    soon = await ticket_row(
        db_session, requester, subject="Sooner", sla_target_at=now + timedelta(hours=1)
    )
    await ticket_row(
        db_session,
        requester,
        subject="Waiting on user",
        status=TicketStatus.pending,
        sla_target_at=now - timedelta(hours=1),
    )
    resp = await client.post(f"{A_TICKETS}/claim-next", headers=support.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["id"] == str(soon.id) and resp.json()["assigned_to"] is not None
    row = (await events(db_session, "support.ticket.updated"))[0]
    assert row.target_field == "assigned_to" and row.reason
    second = await client.post(f"{A_TICKETS}/claim-next", headers=support.headers)
    assert second.json()["subject"] == "Later"
    assert (
        await client.post(f"{A_TICKETS}/claim-next", headers=support.headers)
    ).status_code == 404


async def test_sla_state_counts_and_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    me = (await user_by_email(db_session, support.email)).id
    requester = await make_user(db_session, "asha@example.com")
    now = datetime.now(UTC)
    late = await ticket_row(
        db_session, requester, subject="Payment failed", sla_target_at=now - timedelta(hours=1)
    )
    risky = await ticket_row(
        db_session,
        requester,
        subject="Login loop",
        priority="urgent",
        sla_target_at=now + timedelta(minutes=10),
    )
    paused = await ticket_row(
        db_session,
        requester,
        subject="Need a document",
        status=TicketStatus.pending,
        sla_target_at=now - timedelta(hours=1),
        assigned_to=me,
    )
    calm = await ticket_row(
        db_session, requester, subject="Feature idea", sla_target_at=now + timedelta(hours=20)
    )
    done = await ticket_row(db_session, requester, subject="Fixed", status=TicketStatus.resolved)
    done.resolved_at = now
    await db_session.commit()
    page = (await client.get(A_TICKETS, headers=support.headers)).json()
    states = {i["id"]: i["sla"]["state"] for i in page["items"]}
    assert states == {
        str(late.id): "breached",
        str(risky.id): "at_risk",
        str(paused.id): "paused",
        str(calm.id): "on_track",
        str(done.id): None,
    }
    # Default sort: earliest SLA target first.
    assert page["items"][0]["id"] in (str(late.id), str(paused.id))
    counts = page["counts"]
    assert counts["open"] == 4 and counts["new"] == 3 and counts["pending"] == 1
    assert counts["unassigned"] == 3 and counts["mine"] == 1
    assert counts["sla_breached"] == 1 and counts["resolved_last_7_days"] == 1
    assert counts["avg_first_response_hours_30d"] is None
    first = page["items"][0]
    assert first["first_message"] == "First message from the requester."
    assert first["requester"]["email"] == "asha@example.com"

    async def ids(**params: str) -> list[str]:
        resp = await client.get(A_TICKETS, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids(sla="breached") == [str(late.id)]
    assert await ids(sla="at_risk") == [str(risky.id)]
    assert await ids(sla="paused") == [str(paused.id)]
    assert await ids(sla="on_track") == [str(calm.id)]
    assert await ids(assigned="me") == [str(paused.id)]
    assert set(await ids(open_only="true")) == {
        str(late.id),
        str(risky.id),
        str(paused.id),
        str(calm.id),
    }
    assert await ids(q="login") == [str(risky.id)]
    assert len(await ids(q="asha@")) == 5
    assert await ids(q=late.ticket_number.lower()) == [str(late.id)]
    assert (await ids(sort="priority_desc"))[0] == str(risky.id)
    assert await ids(requester_id=str(uuid.uuid4())) == []
    for bad in ({"sort": "nope"}, {"sla": "late"}, {"q": "x" * 101}, {"limit": "101"}):
        assert (await client.get(A_TICKETS, params=bad, headers=support.headers)).status_code == 422


async def test_requester_gone_is_safe(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    t = await ticket_row(db_session, None)
    body = (await client.get(f"{A_TICKETS}/{t.id}", headers=support.headers)).json()
    assert body["requester"]["id"] is None and body["requester"]["verified"] is False
    row = await fresh(db_session, SupportTicket, t.id)
    assert row.requester_id is None


async def test_seed_categories_is_idempotent(db_session: AsyncSession) -> None:
    existing = await make_category(db_session, DEFAULT_CATEGORIES[0][0])
    existing.label = "Custom label"
    await db_session.commit()
    added = await seed_categories(db_session)
    assert added == len(DEFAULT_CATEGORIES) - 1
    assert await seed_categories(db_session) == 0
    rows = list((await db_session.execute(select(SupportTicketCategory))).scalars())
    assert len(rows) == len(DEFAULT_CATEGORIES)
    kept = next(r for r in rows if r.key == DEFAULT_CATEGORIES[0][0])
    assert kept.label == "Custom label"  # existing rows keep their values


async def test_admin_categories(client: AsyncClient, db_session: AsyncSession) -> None:
    """Active categories only, label order, support and above (analyst 403)."""
    await make_category(db_session, "category_zeta")
    await make_category(db_session, "category_alpha")
    await make_category(db_session, "category_retired", active=False)
    for level in LEVELS:
        auth = await _admin(client, db_session, level)
        resp = await client.get(A_CATEGORIES, headers=auth.headers)
        if level == "analyst":
            assert resp.status_code == 403
            continue
        assert resp.status_code == 200
        assert [c["key"] for c in resp.json()["items"]] == ["category_alpha", "category_zeta"]
