"""Step 15h: support tickets, requester side (/support).

Covers 401 (no token, admin token), raising a ticket (server-owned number,
status, priority, channel, role and SLA), validation and mass assignment,
category and organization checks (unknown / inactive category, an
organization the user does not belong to), privacy (another user's ticket
is 404, internal notes and staff names are never returned), replies
reopening a ticket, closed being final, the rate limit and the open-ticket
cap. Requester actions are not audited.
"""

import re
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.organization import OrgRole
from app.models.support import SupportTicket, SupportTicketMessage, TicketStatus
from app.models.user import UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.support_helpers import (
    A_TICKETS,
    CATEGORIES,
    TICKETS,
    make_category,
    raise_ticket,
)
from app.tests.verification_helpers import fresh, make_org, make_user, user_headers

_ID = uuid.uuid4()
ROUTES = [
    ("GET", CATEGORIES, None),
    ("GET", TICKETS, None),
    ("POST", TICKETS, {"subject": "Help me", "body": "Something broke"}),
    ("GET", f"{TICKETS}/{_ID}", None),
    ("POST", f"{TICKETS}/{_ID}/messages", {"body": "Any update?"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "support")
    resp = await client.request(method, path, json=body, headers=admin.headers)
    assert resp.status_code == 401


async def _user(db: AsyncSession, client: AsyncClient, email: str = "asha@example.com"):
    user = await make_user(db, email, roles=(UserRole.employer, UserRole.jobseeker))
    return user, await user_headers(client, email)


async def test_raise_and_read_a_ticket(client: AsyncClient, db_session: AsyncSession) -> None:
    category = await make_category(db_session)
    await make_category(db_session, "category_old", active=False)
    user, headers = await _user(db_session, client)
    cats = (await client.get(CATEGORIES, headers=headers)).json()["items"]
    assert [c["key"] for c in cats] == ["category_product_help"]
    body = await raise_ticket(client, headers, category_id=str(category.id))
    assert re.fullmatch(r"TCK-\d{4}-[A-HJ-NP-Z2-9]{6}", body["ticket_number"])
    assert body["status"] == "new" and body["category"]["key"] == "category_product_help"
    assert body["organization_id"] is None
    assert [m["from_staff"] for m in body["messages"]] == [False]
    assert set(body["messages"][0]) == {"id", "from_staff", "body", "created_at"}
    row = await fresh(db_session, SupportTicket, uuid.UUID(body["id"]))
    assert row.requester_id == user.id and row.requester_role == "employer"
    assert row.channel == "in_app" and row.priority == "normal"
    assert row.sla_target_at is not None and row.assigned_to is None
    mine = (await client.get(TICKETS, headers=headers)).json()
    assert mine["total"] == 1 and mine["items"][0]["id"] == body["id"]
    got = await client.get(f"{TICKETS}/{body['id']}", headers=headers)
    assert got.status_code == 200 and got.json()["subject"] == "Cannot upload my resume"
    # The requester's own actions are not admin actions: nothing audited.
    assert await db_session.scalar(select(func.count()).select_from(AuditEvent)) == 0


@pytest.mark.parametrize(
    "extra",
    [
        {"status": "resolved"},
        {"priority": "urgent"},
        {"ticket_number": "TCK-2026-AAAAAA"},
        {"requester_id": str(uuid.uuid4())},
        {"requester_role": "admin"},
        {"assigned_to": str(uuid.uuid4())},
        {"channel": "email"},
        {"sla_target_at": "2030-01-01T00:00:00Z"},
        {"is_internal": True},
        {"first_response_at": "2026-01-01T00:00:00Z"},
        {"subject": "ab"},
        {"subject": "x" * 201},
        {"body": "   "},
        {"body": "x" * 5001},
        {"category_id": "not-a-uuid"},
    ],
)
async def test_create_rejects_server_fields_and_bad_input(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    _, headers = await _user(db_session, client)
    body = {"subject": "Cannot log in", "body": "It says my password is wrong.", **extra}
    assert (await client.post(TICKETS, json=body, headers=headers)).status_code == 422, extra
    assert (await db_session.execute(select(SupportTicket))).scalars().first() is None


async def test_category_and_organization_checks(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    inactive = await make_category(db_session, "category_old", active=False)
    user, headers = await _user(db_session, client)
    mine = await make_org(db_session, "Mine Co", members=((user, OrgRole.member),))
    stranger = await make_user(db_session, "owner@example.com")
    theirs = await make_org(db_session, "Theirs Co", members=((stranger, OrgRole.owner),))
    for extra in (
        {"category_id": str(uuid.uuid4())},
        {"category_id": str(inactive.id)},
        {"organization_id": str(theirs.id)},
        {"organization_id": str(uuid.uuid4())},
    ):
        resp = await client.post(
            TICKETS, json={"subject": "Billing", "body": "Charged twice", **extra}, headers=headers
        )
        assert resp.status_code == 422, extra
        assert resp.json()["error"]["details"][0]["loc"][0] == "body"
    body = await raise_ticket(client, headers, organization_id=str(mine.id))
    assert body["organization_id"] == str(mine.id)


async def test_other_users_tickets_are_404(client: AsyncClient, db_session: AsyncSession) -> None:
    _, owner = await _user(db_session, client)
    _, other = await _user(db_session, client, "ravi@example.com")
    ticket = await raise_ticket(client, owner)
    assert (await client.get(f"{TICKETS}/{ticket['id']}", headers=other)).status_code == 404
    resp = await client.post(
        f"{TICKETS}/{ticket['id']}/messages", json={"body": "Me too"}, headers=other
    )
    assert resp.status_code == 404
    assert (await client.get(TICKETS, headers=other)).json()["total"] == 0
    count = await db_session.scalar(select(func.count()).select_from(SupportTicketMessage))
    assert count == 1


async def test_internal_notes_and_staff_names_stay_hidden(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, headers = await _user(db_session, client)
    ticket = await raise_ticket(client, headers)
    staff = await admin_with_session(client, db_session, "kavya@example.com", "support")
    for payload in (
        {"body": "Requester looks legit; check payment logs.", "internal": True},
        {"body": "Thanks, we are looking into it."},
    ):
        resp = await client.post(
            f"{A_TICKETS}/{ticket['id']}/messages", json=payload, headers=staff.headers
        )
        assert resp.status_code == 201, resp.text
    body = (await client.get(f"{TICKETS}/{ticket['id']}", headers=headers)).json()
    texts = [m["body"] for m in body["messages"]]
    assert texts == [
        "The upload button spins forever on Chrome.",
        "Thanks, we are looking into it.",
    ]
    assert body["messages"][1]["from_staff"] is True
    assert "Kavya" not in str(body) and "kavya@" not in str(body)
    assert body["status"] == "open"


async def test_replies_reopen_and_closed_is_final(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, headers = await _user(db_session, client)
    ticket = await raise_ticket(client, headers)
    path = f"{TICKETS}/{ticket['id']}/messages"
    row = await fresh(db_session, SupportTicket, uuid.UUID(ticket["id"]))
    for waiting in (TicketStatus.pending, TicketStatus.resolved):
        row.status = waiting
        await db_session.commit()
        resp = await client.post(path, json={"body": "Still broken."}, headers=headers)
        assert resp.status_code == 201, resp.text
        assert resp.json()["status"] == "open"
        row = await fresh(db_session, SupportTicket, row.id)
        assert row.resolved_at is None
    row.status = TicketStatus.closed
    await db_session.commit()
    resp = await client.post(path, json={"body": "Hello?"}, headers=headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    for bad in ({"body": ""}, {"body": "ok", "internal": True}, {"body": "ok", "author_id": "x"}):
        assert (await client.post(path, json=bad, headers=headers)).status_code == 422


async def test_rate_limit_and_open_ticket_cap(
    client: AsyncClient, db_session: AsyncSession, settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, headers = await _user(db_session, client)
    monkeypatch.setattr(settings, "SUPPORT_MAX_OPEN_TICKETS", 1)
    await raise_ticket(client, headers)
    resp = await client.post(TICKETS, json={"subject": "Second", "body": "x"}, headers=headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "TICKET_LIMIT"
    monkeypatch.setattr(settings, "SUPPORT_MAX_OPEN_TICKETS", 10)
    monkeypatch.setattr(settings, "SUPPORT_TICKET_LIMIT", 3)
    await raise_ticket(client, headers)
    resp = await client.post(TICKETS, json={"subject": "Fourth", "body": "x"}, headers=headers)
    assert resp.status_code == 429
    monkeypatch.setattr(settings, "SUPPORT_REPLY_LIMIT", 1)
    ticket = (await client.get(TICKETS, headers=headers)).json()["items"][0]
    path = f"{TICKETS}/{ticket['id']}/messages"
    assert (await client.post(path, json={"body": "one"}, headers=headers)).status_code == 201
    assert (await client.post(path, json={"body": "two"}, headers=headers)).status_code == 429


async def test_list_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    _, headers = await _user(db_session, client)
    first = await raise_ticket(client, headers, subject="First problem")
    await raise_ticket(client, headers, subject="Second problem")
    row = await fresh(db_session, SupportTicket, uuid.UUID(first["id"]))
    row.status = TicketStatus.resolved
    await db_session.commit()
    open_only = (await client.get(TICKETS, params={"open_only": "true"}, headers=headers)).json()
    assert [i["subject"] for i in open_only["items"]] == ["Second problem"]
    resolved = (await client.get(TICKETS, params={"status": "resolved"}, headers=headers)).json()
    assert [i["id"] for i in resolved["items"]] == [first["id"]]
    for bad in ({"limit": "0"}, {"status": "waiting"}):
        assert (await client.get(TICKETS, params=bad, headers=headers)).status_code == 422
