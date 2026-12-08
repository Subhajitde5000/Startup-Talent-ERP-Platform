"""Step 10i: AMAs and RSVPs.

Covers: scheduling (verified hosts only — verified mentor/investor or
platform admin), the upcoming list with cursor pagination and the
caller's RSVP state, editing and cancelling (host or admin, with the
admin audit row), RSVP and un-RSVP with the attendee count moving in the
same transaction and idempotency, refusals for cancelled and past AMAs,
401s, and mass-assignment attempts on server-owned fields.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.community import CommunityAma, CommunityRsvp
from app.models.user import UserRole
from app.tests.events_helpers import AMAS, iso_in_hours, make_ama, make_host, make_rsvp
from app.tests.verification_helpers import fresh, make_user, user_headers

pytestmark = pytest.mark.asyncio


# --------------------------------------------------------------- schedule


async def test_verified_mentor_schedules_ama(client: AsyncClient, db_session: AsyncSession):
    await make_host(db_session, "mentor@test.in")
    headers = await user_headers(client, "mentor@test.in")

    resp = await client.post(
        AMAS,
        headers=headers,
        json={
            "title": "Ask me anything about seed fundraising",
            "topic": "Term sheets, dilution, SAFE notes for Indian startups",
            "starts_at": iso_in_hours(24),
            "ends_at": iso_in_hours(25),
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["status"] == "scheduled"
    assert body["attendee_count"] == 0
    assert body["my_rsvp"] is False
    assert body["is_host"] is True
    assert body["host"]["display_name"] == "Mentor"


async def test_admin_role_may_schedule(client: AsyncClient, db_session: AsyncSession):
    await make_user(db_session, "adminrole@test.in", roles=(UserRole.admin,))
    headers = await user_headers(client, "adminrole@test.in")
    resp = await client.post(
        AMAS,
        headers=headers,
        json={"title": "Platform roadmap AMA", "starts_at": iso_in_hours(5)},
    )
    assert resp.status_code == 201, resp.text


@pytest.mark.parametrize(
    ("email", "role", "verified"),
    [
        ("seeker@test.in", UserRole.jobseeker, True),
        ("founder@test.in", UserRole.startup, True),
        ("rawmentor@test.in", UserRole.mentor, False),
        ("rawinvestor@test.in", UserRole.investor, False),
    ],
)
async def test_non_hosts_cannot_schedule(
    client: AsyncClient, db_session: AsyncSession, email: str, role: UserRole, verified: bool
):
    await make_host(db_session, email, role=role, verified=verified)
    headers = await user_headers(client, email)
    resp = await client.post(
        AMAS, headers=headers, json={"title": "Not allowed", "starts_at": iso_in_hours(24)}
    )
    assert resp.status_code == 403


async def test_schedule_validation(client: AsyncClient, db_session: AsyncSession):
    await make_host(db_session, "mentor@test.in")
    headers = await user_headers(client, "mentor@test.in")
    # Past start.
    resp = await client.post(
        AMAS, headers=headers, json={"title": "Past AMA", "starts_at": iso_in_hours(-1)}
    )
    assert resp.status_code == 422
    # Ends before it starts.
    resp = await client.post(
        AMAS,
        headers=headers,
        json={"title": "Backwards", "starts_at": iso_in_hours(24), "ends_at": iso_in_hours(23)},
    )
    assert resp.status_code == 422
    # Title too short.
    resp = await client.post(
        AMAS, headers=headers, json={"title": "ab", "starts_at": iso_in_hours(24)}
    )
    assert resp.status_code == 422


async def test_schedule_rejects_server_owned_fields(client: AsyncClient, db_session: AsyncSession):
    await make_host(db_session, "mentor@test.in")
    headers = await user_headers(client, "mentor@test.in")
    for extra in (
        {"attendee_count": 500},
        {"status": "completed"},
        {"host_user_id": "00000000-0000-0000-0000-000000000001"},
    ):
        resp = await client.post(
            AMAS,
            headers=headers,
            json={"title": "Mass assignment", "starts_at": iso_in_hours(24), **extra},
        )
        assert resp.status_code == 422, extra


# ------------------------------------------------------------------- list


async def test_list_upcoming_order_rsvp_state_and_cursor(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    member = await make_user(db_session, "member@test.in", roles=(UserRole.startup,))
    first = await make_ama(db_session, host, title="First AMA", starts_in_hours=10)
    second = await make_ama(db_session, host, title="Second AMA", starts_in_hours=20)
    third = await make_ama(db_session, host, title="Third AMA", starts_in_hours=30)
    await make_ama(db_session, host, title="Cancelled AMA", status="cancelled")
    await make_ama(db_session, host, title="Finished AMA", starts_in_hours=-3, ends_in_hours=-2)
    await make_rsvp(db_session, second, member)
    headers = await user_headers(client, "member@test.in")

    resp = await client.get(AMAS, headers=headers, params={"limit": 2})
    assert resp.status_code == 200
    body = resp.json()
    assert [a["title"] for a in body["items"]] == ["First AMA", "Second AMA"]
    assert body["items"][0]["my_rsvp"] is False
    assert body["items"][1]["my_rsvp"] is True
    assert body["items"][1]["attendee_count"] == 1
    assert body["has_more"] is True

    resp = await client.get(
        AMAS, headers=headers, params={"limit": 2, "cursor": body["next_cursor"]}
    )
    assert resp.status_code == 200
    page2 = resp.json()
    assert [a["title"] for a in page2["items"]] == ["Third AMA"]
    assert page2["has_more"] is False and page2["next_cursor"] is None
    assert {first.id, second.id, third.id}  # silence unused warnings


async def test_list_requires_auth(client: AsyncClient):
    assert (await client.get(AMAS)).status_code == 401
    assert (await client.post(AMAS, json={})).status_code == 401


# ----------------------------------------------------------- edit / cancel


async def test_host_edits_ama(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    ama = await make_ama(db_session, host)
    headers = await user_headers(client, "mentor@test.in")
    resp = await client.patch(
        f"{AMAS}/{ama.id}", headers=headers, json={"title": "New title", "topic": "New topic"}
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == "New title"


async def test_only_host_or_admin_edits(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    ama = await make_ama(db_session, host)
    await make_host(db_session, "other@test.in", role=UserRole.investor)
    other = await user_headers(client, "other@test.in")
    resp = await client.patch(f"{AMAS}/{ama.id}", headers=other, json={"title": "Hijacked"})
    assert resp.status_code == 403
    resp = await client.post(f"{AMAS}/{ama.id}/cancel", headers=other)
    assert resp.status_code == 403


async def test_edit_refused_once_started_or_cancelled(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    started = await make_ama(db_session, host, starts_in_hours=-1, ends_in_hours=2)
    cancelled = await make_ama(db_session, host, status="cancelled")
    headers = await user_headers(client, "mentor@test.in")
    for ama in (started, cancelled):
        resp = await client.patch(f"{AMAS}/{ama.id}", headers=headers, json={"title": "Nope!"})
        assert resp.status_code == 409


async def test_host_cancel_not_audited_admin_cancel_audited(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    mine = await make_ama(db_session, host, title="My own AMA")
    other = await make_ama(db_session, host, title="Someone else's AMA")
    await make_user(db_session, "adminrole@test.in", roles=(UserRole.admin,))

    host_headers = await user_headers(client, "mentor@test.in")
    resp = await client.post(f"{AMAS}/{mine.id}/cancel", headers=host_headers)
    assert resp.status_code == 200
    assert resp.json()["status"] == "cancelled"

    admin_headers = await user_headers(client, "adminrole@test.in")
    resp = await client.post(f"{AMAS}/{other.id}/cancel", headers=admin_headers)
    assert resp.status_code == 200

    events = (
        (
            await db_session.execute(
                select(AuditEvent).where(AuditEvent.action == "community.ama.cancelled")
            )
        )
        .scalars()
        .all()
    )
    assert len(events) == 1  # only the admin's cancel
    assert events[0].target_id == other.id

    # Cancelling twice is a 409.
    resp = await client.post(f"{AMAS}/{mine.id}/cancel", headers=host_headers)
    assert resp.status_code == 409


async def test_unknown_ama_is_404(client: AsyncClient, db_session: AsyncSession):
    await make_user(db_session, "member@test.in")
    headers = await user_headers(client, "member@test.in")
    missing = "00000000-0000-0000-0000-000000000009"
    assert (await client.patch(f"{AMAS}/{missing}", headers=headers, json={})).status_code == 404
    assert (await client.put(f"{AMAS}/{missing}/rsvp", headers=headers)).status_code == 404


# ------------------------------------------------------------------ RSVPs


async def test_rsvp_and_cancel_move_the_counter(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    ama = await make_ama(db_session, host)
    await make_user(db_session, "member@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "member@test.in")

    resp = await client.put(f"{AMAS}/{ama.id}/rsvp", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["my_rsvp"] is True
    assert resp.json()["attendee_count"] == 1

    # Idempotent: a second RSVP does not double-count.
    resp = await client.put(f"{AMAS}/{ama.id}/rsvp", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["attendee_count"] == 1
    assert (await fresh(db_session, CommunityAma, ama.id)).attendee_count == 1

    resp = await client.delete(f"{AMAS}/{ama.id}/rsvp", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["my_rsvp"] is False
    assert resp.json()["attendee_count"] == 0

    # Idempotent: removing again is a no-op, never negative.
    resp = await client.delete(f"{AMAS}/{ama.id}/rsvp", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["attendee_count"] == 0
    rows = (await db_session.execute(select(CommunityRsvp))).scalars().all()
    assert rows == []


async def test_rsvp_refused_for_cancelled_and_past(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    cancelled = await make_ama(db_session, host, status="cancelled")
    past = await make_ama(db_session, host, starts_in_hours=-3, ends_in_hours=-2)
    await make_user(db_session, "member@test.in")
    headers = await user_headers(client, "member@test.in")
    assert (await client.put(f"{AMAS}/{cancelled.id}/rsvp", headers=headers)).status_code == 409
    assert (await client.put(f"{AMAS}/{past.id}/rsvp", headers=headers)).status_code == 409
