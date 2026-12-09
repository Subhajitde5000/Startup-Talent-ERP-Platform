"""Step 10k: event registrations.

Covers: register with seat/waitlist decision and the counter in the same
transaction, idempotency, re-registration reusing the unique row, cancel
with automatic waitlist promotion, access rules (paid NOT_BOOKABLE,
invite INVITE_ONLY, members-only org check, host SELF_ACTION, draft 404,
past/cancelled 409), my-registrations and the host's attendee list
(cursor, cancelled rows left out, host/admin only), attendance marking
(after start only, seat rows only, cross-event IDOR), the no-overbooking
concurrency test, 401s, and mass-assignment attempts.
"""

import asyncio

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.events import Event, EventRegistration
from app.models.organization import OrgRole
from app.models.user import UserRole
from app.tests.conftest import TEST_DATABASE_URL, TestSessionFactory
from app.tests.events_helpers import (
    EVENTS,
    in_hours,
    make_event,
    make_host,
    make_registration,
)
from app.tests.verification_helpers import fresh, make_org, make_user, user_headers

pytestmark = pytest.mark.asyncio


# --------------------------------------------------------------- register


async def test_register_cancel_and_reregister(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host, capacity=10)
    await make_user(db_session, "member@test.in")
    headers = await user_headers(client, "member@test.in")

    resp = await client.put(f"{EVENTS}/{event.id}/registration", headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["my_registration"] == "registered"
    assert resp.json()["attendee_count"] == 1
    assert resp.json()["meeting_url"] is not None  # registered callers get the link

    # Idempotent repeat.
    resp = await client.put(f"{EVENTS}/{event.id}/registration", headers=headers)
    assert resp.status_code == 200 and resp.json()["attendee_count"] == 1

    resp = await client.delete(f"{EVENTS}/{event.id}/registration", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["my_registration"] == "cancelled"
    assert resp.json()["attendee_count"] == 0

    # Re-register reuses the one (event_id, user_id) row.
    resp = await client.put(f"{EVENTS}/{event.id}/registration", headers=headers)
    assert resp.status_code == 200 and resp.json()["my_registration"] == "registered"
    rows = (
        (
            await db_session.execute(
                select(EventRegistration).where(EventRegistration.event_id == event.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1


async def test_full_event_waitlists_and_promotes(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host, capacity=1)
    await make_user(db_session, "first@test.in")
    await make_user(db_session, "second@test.in")
    first = await user_headers(client, "first@test.in")
    second = await user_headers(client, "second@test.in")

    assert (await client.put(f"{EVENTS}/{event.id}/registration", headers=first)).json()[
        "my_registration"
    ] == "registered"
    resp = await client.put(f"{EVENTS}/{event.id}/registration", headers=second)
    assert resp.json()["my_registration"] == "waitlisted"
    assert resp.json()["attendee_count"] == 1
    assert resp.json()["meeting_url"] is None  # a waitlisted caller has no seat yet

    # The seat holder cancels: the waitlisted member is promoted in the
    # same transaction.
    resp = await client.delete(f"{EVENTS}/{event.id}/registration", headers=first)
    assert resp.status_code == 200 and resp.json()["attendee_count"] == 1
    resp = await client.get(f"{EVENTS}/{event.id}", headers=second)
    assert resp.json()["my_registration"] == "registered"
    assert resp.json()["meeting_url"] is not None


@pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"),
    reason="requires PostgreSQL row locks (the SQLite test setup shares one connection)",
)
async def test_no_overbooking_under_concurrent_registrations(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host, capacity=3)
    all_headers = []
    for i in range(6):
        await make_user(db_session, f"racer{i}@test.in")
        all_headers.append(await user_headers(client, f"racer{i}@test.in"))

    results = await asyncio.gather(
        *(client.put(f"{EVENTS}/{event.id}/registration", headers=h) for h in all_headers)
    )
    assert all(r.status_code == 200 for r in results), [r.text for r in results]
    statuses = sorted(r.json()["my_registration"] for r in results)
    assert statuses == ["registered"] * 3 + ["waitlisted"] * 3

    async with TestSessionFactory() as db:
        seats = (
            (
                await db.execute(
                    select(EventRegistration).where(
                        EventRegistration.event_id == event.id,
                        EventRegistration.status == "registered",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(seats) == 3  # never above capacity
        row = (await db.execute(select(Event).where(Event.id == event.id))).scalar_one()
        assert row.attendee_count == 3


async def test_access_rules(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    insider = await make_user(db_session, "insider@test.in")
    org = await make_org(db_session, "Members Club", members=((insider, OrgRole.member),))
    paid = await make_event(db_session, host, access="paid")
    invite = await make_event(db_session, host, access="invite")
    members = await make_event(db_session, host, access="members", host_org_id=org.id)
    draft = await make_event(db_session, host, status="draft")
    past = await make_event(db_session, host, starts_in_hours=-2)
    cancelled = await make_event(db_session, host, status="cancelled")
    await make_user(db_session, "outsider@test.in")
    outsider = await user_headers(client, "outsider@test.in")

    resp = await client.put(f"{EVENTS}/{paid.id}/registration", headers=outsider)
    assert (resp.status_code, resp.json()["error"]["code"]) == (409, "NOT_BOOKABLE")
    resp = await client.put(f"{EVENTS}/{invite.id}/registration", headers=outsider)
    assert (resp.status_code, resp.json()["error"]["code"]) == (409, "INVITE_ONLY")
    assert (
        await client.put(f"{EVENTS}/{members.id}/registration", headers=outsider)
    ).status_code == 403
    assert (
        await client.put(f"{EVENTS}/{draft.id}/registration", headers=outsider)
    ).status_code == 404
    assert (
        await client.put(f"{EVENTS}/{past.id}/registration", headers=outsider)
    ).status_code == 409
    assert (
        await client.put(f"{EVENTS}/{cancelled.id}/registration", headers=outsider)
    ).status_code == 409

    # An active org member may register for the members-only event; the
    # list marks it bookable for them and not for outsiders.
    inside = await user_headers(client, "insider@test.in")
    resp = await client.put(f"{EVENTS}/{members.id}/registration", headers=inside)
    assert resp.status_code == 200 and resp.json()["my_registration"] == "registered"
    detail = await client.get(f"{EVENTS}/{members.id}", headers=outsider)
    assert detail.json()["bookable"] is False

    # The host does not register for their own event.
    mine = await user_headers(client, "mentor@test.in")
    resp = await client.put(f"{EVENTS}/{paid.id}/registration", headers=mine)
    assert (resp.status_code, resp.json()["error"]["code"]) == (409, "SELF_ACTION")


async def test_cancel_without_registration_is_404(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host)
    await make_user(db_session, "member@test.in")
    headers = await user_headers(client, "member@test.in")
    assert (
        await client.delete(f"{EVENTS}/{event.id}/registration", headers=headers)
    ).status_code == 404


# ------------------------------------------------------ my registrations


async def test_my_registrations_pages_newest_first(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    member = await make_user(db_session, "member@test.in")
    for i, hours in enumerate((10, 20, 30)):
        event = await make_event(db_session, host, name=f"Event {i}", starts_in_hours=hours)
        await make_registration(db_session, event, member, registered_at=in_hours(-3 + i))
    headers = await user_headers(client, "member@test.in")

    resp = await client.get(f"{EVENTS}/registrations/mine", headers=headers, params={"limit": 2})
    assert resp.status_code == 200
    body = resp.json()
    assert [r["event"]["name"] for r in body["items"]] == ["Event 2", "Event 1"]
    assert body["has_more"] is True
    resp = await client.get(
        f"{EVENTS}/registrations/mine",
        headers=headers,
        params={"limit": 2, "cursor": body["next_cursor"]},
    )
    assert [r["event"]["name"] for r in resp.json()["items"]] == ["Event 0"]

    # Another member sees only their own rows.
    await make_user(db_session, "other@test.in")
    other = await user_headers(client, "other@test.in")
    assert (await client.get(f"{EVENTS}/registrations/mine", headers=other)).json()["items"] == []


# ------------------------------------------------- host list / attendance


async def test_registrations_list_host_or_admin_only(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host)
    reg_user = await make_user(db_session, "attendee@test.in")
    await make_registration(db_session, event, reg_user)
    gone = await make_user(db_session, "gone@test.in")
    await make_registration(db_session, event, gone, status="cancelled", bump_counter=False)
    await make_user(db_session, "outsider@test.in")
    await make_user(db_session, "adminrole@test.in", roles=(UserRole.admin,))

    url = f"{EVENTS}/{event.id}/registrations"
    resp = await client.get(url, headers=await user_headers(client, "mentor@test.in"))
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert len(items) == 1  # the cancelled row is left out
    assert items[0]["user"]["display_name"] == "Attendee"

    assert (
        await client.get(url, headers=await user_headers(client, "outsider@test.in"))
    ).status_code == 403
    assert (
        await client.get(url, headers=await user_headers(client, "attendee@test.in"))
    ).status_code == 403
    assert (
        await client.get(url, headers=await user_headers(client, "adminrole@test.in"))
    ).status_code == 200


async def test_attendance_marking(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    started = await make_event(db_session, host, starts_in_hours=-1, capacity=5)
    upcoming = await make_event(db_session, host, starts_in_hours=24)
    member = await make_user(db_session, "attendee@test.in")
    seat = await make_registration(db_session, started, member)
    future_seat = await make_registration(db_session, upcoming, member)
    waiting = await make_user(db_session, "waiting@test.in")
    wait_row = await make_registration(db_session, started, waiting, status="waitlisted")
    headers = await user_headers(client, "mentor@test.in")

    # Before the start: refused.
    resp = await client.patch(
        f"{EVENTS}/{upcoming.id}/registrations/{future_seat.id}",
        headers=headers,
        json={"status": "attended"},
    )
    assert resp.status_code == 409
    # After the start: attended, then flipped to no-show (frees the seat).
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{seat.id}",
        headers=headers,
        json={"status": "attended"},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "attended" and resp.json()["attended_at"] is not None
    assert (await fresh(db_session, Event, started.id)).attendee_count == 1
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{seat.id}",
        headers=headers,
        json={"status": "no_show"},
    )
    assert resp.status_code == 200 and resp.json()["attended_at"] is None
    assert (await fresh(db_session, Event, started.id)).attendee_count == 0
    # A waitlisted row never held a seat.
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{wait_row.id}",
        headers=headers,
        json={"status": "attended"},
    )
    assert resp.status_code == 409
    # Cross-event IDOR: a registration id of another event is a 404.
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{future_seat.id}",
        headers=headers,
        json={"status": "attended"},
    )
    assert resp.status_code == 404
    # Bad status value and server-owned fields: 422.
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{seat.id}",
        headers=headers,
        json={"status": "registered"},
    )
    assert resp.status_code == 422
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{seat.id}",
        headers=headers,
        json={"status": "attended", "attended_at": "2020-01-01T00:00:00Z"},
    )
    assert resp.status_code == 422


async def test_attendance_is_host_or_admin_only(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    started = await make_event(db_session, host, starts_in_hours=-1)
    member = await make_user(db_session, "attendee@test.in")
    seat = await make_registration(db_session, started, member)
    await make_user(db_session, "outsider@test.in")

    # The attendee cannot mark themselves attended.
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{seat.id}",
        headers=await user_headers(client, "attendee@test.in"),
        json={"status": "attended"},
    )
    assert resp.status_code == 403
    resp = await client.patch(
        f"{EVENTS}/{started.id}/registrations/{seat.id}",
        headers=await user_headers(client, "outsider@test.in"),
        json={"status": "attended"},
    )
    assert resp.status_code == 403


async def test_registration_endpoints_require_auth(client: AsyncClient):
    missing = "00000000-0000-0000-0000-000000000009"
    assert (await client.get(f"{EVENTS}/registrations/mine")).status_code == 401
    assert (await client.get(f"{EVENTS}/{missing}/registrations")).status_code == 401
    assert (await client.delete(f"{EVENTS}/{missing}/registration")).status_code == 401
