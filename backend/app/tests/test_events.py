"""Step 10j: events core.

Covers: create as draft (verified hosts only), host_org_id ownership and
cross-organization refusals, the upcoming list with filters and cursor,
draft visibility (404 for everyone but the host, listed via
mine=hosting), publish and cancel flows (admin cancel audited), edit
rules (access/org only in draft, capacity floor), the meeting link held
back from unregistered callers, 401s, and mass-assignment attempts on
server-owned fields.
"""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.organization import OrgRole, OrgType
from app.models.user import UserRole
from app.tests.events_helpers import (
    EVENTS,
    iso_in_hours,
    make_event,
    make_host,
    make_registration,
)
from app.tests.verification_helpers import make_org, make_user, user_headers

pytestmark = pytest.mark.asyncio


# ----------------------------------------------------------------- create


async def test_verified_investor_creates_draft(client: AsyncClient, db_session: AsyncSession):
    await make_host(db_session, "investor@test.in", role=UserRole.investor)
    headers = await user_headers(client, "investor@test.in")
    resp = await client.post(
        EVENTS,
        headers=headers,
        json={
            "name": "Pre-seed pitch night",
            "description": "Eight startups, five minutes each.",
            "format": "in_person",
            "focus": "Fintech",
            "location": "Kolkata",
            "starts_at": iso_in_hours(72),
            "ends_at": iso_in_hours(75),
            "capacity": 40,
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["status"] == "draft"
    assert body["attendee_count"] == 0
    assert body["is_host"] is True
    assert body["bookable"] is False  # drafts are never bookable


@pytest.mark.parametrize(
    ("email", "role", "verified"),
    [
        ("seeker@test.in", UserRole.jobseeker, True),
        ("rawmentor@test.in", UserRole.mentor, False),
        ("adminrole@test.in", UserRole.admin, True),  # admins do not host events
    ],
)
async def test_non_hosts_cannot_create(
    client: AsyncClient, db_session: AsyncSession, email: str, role: UserRole, verified: bool
):
    if role == UserRole.admin:
        await make_user(db_session, email, roles=(role,))
    else:
        await make_host(db_session, email, role=role, verified=verified)
    headers = await user_headers(client, email)
    resp = await client.post(
        EVENTS, headers=headers, json={"name": "Nope event", "starts_at": iso_in_hours(24)}
    )
    assert resp.status_code == 403


async def test_create_validation(client: AsyncClient, db_session: AsyncSession):
    await make_host(db_session, "mentor@test.in")
    headers = await user_headers(client, "mentor@test.in")
    base = {"name": "Validation event", "starts_at": iso_in_hours(24)}
    cases = [
        {**base, "starts_at": iso_in_hours(-1)},  # past start
        {**base, "ends_at": iso_in_hours(23)},  # ends before start
        {**base, "capacity": 0},  # zero capacity
        {**base, "meeting_url": "ftp://not-http.example"},  # non-http link
        {**base, "access": "members"},  # members without an org
        {**base, "name": "ab"},  # short name
    ]
    for payload in cases:
        resp = await client.post(EVENTS, headers=headers, json=payload)
        assert resp.status_code == 422, payload


async def test_create_rejects_server_owned_fields(client: AsyncClient, db_session: AsyncSession):
    await make_host(db_session, "mentor@test.in")
    headers = await user_headers(client, "mentor@test.in")
    for extra in (
        {"status": "scheduled"},
        {"attendee_count": 99},
        {"host_user_id": "00000000-0000-0000-0000-000000000001"},
    ):
        resp = await client.post(
            EVENTS,
            headers=headers,
            json={"name": "Mass assignment", "starts_at": iso_in_hours(24), **extra},
        )
        assert resp.status_code == 422, extra


async def test_host_org_must_be_administered_by_caller(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    stranger = await make_host(db_session, "other@test.in", role=UserRole.investor)
    their_org = await make_org(
        db_session, "Their Firm", type=OrgType.investor_firm, members=((stranger, OrgRole.owner),)
    )
    member_org = await make_org(
        db_session, "Member Only", type=OrgType.startup, members=((host, OrgRole.member),)
    )
    my_org = await make_org(
        db_session, "My Collective", type=OrgType.other, members=((host, OrgRole.admin),)
    )
    headers = await user_headers(client, "mentor@test.in")
    base = {"name": "Org event", "starts_at": iso_in_hours(24)}

    # Someone else's org: 404, no existence leak (cross-org reference).
    resp = await client.post(
        EVENTS, headers=headers, json={**base, "host_org_id": str(their_org.id)}
    )
    assert resp.status_code == 404
    # Plain member (not owner/admin): also refused.
    resp = await client.post(
        EVENTS, headers=headers, json={**base, "host_org_id": str(member_org.id)}
    )
    assert resp.status_code == 404
    # Unknown org id: refused.
    resp = await client.post(
        EVENTS,
        headers=headers,
        json={**base, "host_org_id": "00000000-0000-0000-0000-000000000005"},
    )
    assert resp.status_code == 404
    # My org as admin: works.
    resp = await client.post(EVENTS, headers=headers, json={**base, "host_org_id": str(my_org.id)})
    assert resp.status_code == 201
    assert resp.json()["host_org"]["name"] == "My Collective"


# ---------------------------------------------------------- list / detail


async def test_list_upcoming_with_filters_and_cursor(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    await make_event(db_session, host, name="Virtual pitch", starts_in_hours=10)
    await make_event(
        db_session,
        host,
        name="Offline mixer",
        format_="in_person",
        focus="Hiring",
        starts_in_hours=20,
    )
    await make_event(db_session, host, name="Draft thing", status="draft", starts_in_hours=30)
    await make_event(db_session, host, name="Cancelled thing", status="cancelled")
    await make_event(db_session, host, name="Past thing", starts_in_hours=-5)
    await make_user(db_session, "member@test.in")
    headers = await user_headers(client, "member@test.in")

    resp = await client.get(EVENTS, headers=headers)
    assert resp.status_code == 200
    names = [e["name"] for e in resp.json()["items"]]
    assert names == ["Virtual pitch", "Offline mixer"]  # soonest first

    resp = await client.get(EVENTS, headers=headers, params={"format": "in_person"})
    assert [e["name"] for e in resp.json()["items"]] == ["Offline mixer"]
    resp = await client.get(EVENTS, headers=headers, params={"focus": "hir"})
    assert [e["name"] for e in resp.json()["items"]] == ["Offline mixer"]
    resp = await client.get(EVENTS, headers=headers, params={"q": "virtual"})
    assert [e["name"] for e in resp.json()["items"]] == ["Virtual pitch"]

    resp = await client.get(EVENTS, headers=headers, params={"limit": 1})
    page = resp.json()
    assert [e["name"] for e in page["items"]] == ["Virtual pitch"] and page["has_more"]
    resp = await client.get(
        EVENTS, headers=headers, params={"limit": 1, "cursor": page["next_cursor"]}
    )
    assert [e["name"] for e in resp.json()["items"]] == ["Offline mixer"]


async def test_mine_hosting_shows_drafts_and_past(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    other = await make_host(db_session, "other@test.in", role=UserRole.investor)
    await make_event(db_session, host, name="My draft", status="draft")
    await make_event(db_session, host, name="My past", starts_in_hours=-10)
    await make_event(db_session, other, name="Not mine")
    headers = await user_headers(client, "mentor@test.in")
    resp = await client.get(EVENTS, headers=headers, params={"mine": "hosting"})
    assert sorted(e["name"] for e in resp.json()["items"]) == ["My draft", "My past"]


async def test_draft_detail_404_for_everyone_but_host(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    draft = await make_event(db_session, host, name="Secret draft", status="draft")
    await make_user(db_session, "member@test.in")

    member = await user_headers(client, "member@test.in")
    assert (await client.get(f"{EVENTS}/{draft.id}", headers=member)).status_code == 404

    mine = await user_headers(client, "mentor@test.in")
    resp = await client.get(f"{EVENTS}/{draft.id}", headers=mine)
    assert resp.status_code == 200 and resp.json()["status"] == "draft"


async def test_meeting_url_only_for_host_and_registered(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host)
    registered = await make_user(db_session, "registered@test.in")
    await make_registration(db_session, event, registered)
    waitlisted = await make_user(db_session, "waitlisted@test.in")
    await make_registration(db_session, event, waitlisted, status="waitlisted")
    await make_user(db_session, "outsider@test.in")

    url = "https://meet.example.com/office-hours"
    resp = await client.get(
        f"{EVENTS}/{event.id}", headers=await user_headers(client, "mentor@test.in")
    )
    assert resp.json()["meeting_url"] == url
    resp = await client.get(
        f"{EVENTS}/{event.id}", headers=await user_headers(client, "registered@test.in")
    )
    assert resp.json()["meeting_url"] == url
    # Waitlisted = no seat, no link; outsiders never see it.
    resp = await client.get(
        f"{EVENTS}/{event.id}", headers=await user_headers(client, "waitlisted@test.in")
    )
    assert resp.json()["meeting_url"] is None
    resp = await client.get(
        f"{EVENTS}/{event.id}", headers=await user_headers(client, "outsider@test.in")
    )
    assert resp.json()["meeting_url"] is None
    # And the list never carries it either.
    resp = await client.get(EVENTS, headers=await user_headers(client, "outsider@test.in"))
    assert resp.json()["items"][0]["meeting_url"] is None


# -------------------------------------------------- edit / publish / cancel


async def test_publish_flow(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    draft = await make_event(db_session, host, name="To publish", status="draft")
    headers = await user_headers(client, "mentor@test.in")

    resp = await client.post(f"{EVENTS}/{draft.id}/publish", headers=headers)
    assert resp.status_code == 200 and resp.json()["status"] == "scheduled"
    # Publishing twice is a 409.
    assert (await client.post(f"{EVENTS}/{draft.id}/publish", headers=headers)).status_code == 409
    # And it is now listed publicly.
    await make_user(db_session, "member@test.in")
    member = await user_headers(client, "member@test.in")
    assert "To publish" in [
        e["name"] for e in (await client.get(EVENTS, headers=member)).json()["items"]
    ]


async def test_publish_requires_future_start(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    stale = await make_event(db_session, host, status="draft", starts_in_hours=-2)
    headers = await user_headers(client, "mentor@test.in")
    assert (await client.post(f"{EVENTS}/{stale.id}/publish", headers=headers)).status_code == 422


async def test_only_host_edits_and_publishes(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host)  # scheduled
    draft = await make_event(db_session, host, status="draft")
    await make_host(db_session, "other@test.in", role=UserRole.investor)
    other = await user_headers(client, "other@test.in")

    # Published event of someone else: 403 (it visibly exists).
    assert (
        await client.patch(f"{EVENTS}/{event.id}", headers=other, json={"name": "Hijack"})
    ).status_code == 403
    assert (await client.post(f"{EVENTS}/{event.id}/cancel", headers=other)).status_code == 403
    # Foreign draft: 404 everywhere (no existence leak).
    assert (
        await client.patch(f"{EVENTS}/{draft.id}", headers=other, json={"name": "Hijack"})
    ).status_code == 404
    assert (await client.post(f"{EVENTS}/{draft.id}/publish", headers=other)).status_code == 404
    assert (await client.post(f"{EVENTS}/{draft.id}/cancel", headers=other)).status_code == 404


async def test_edit_rules(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    org = await make_org(db_session, "Host Org", members=((host, OrgRole.owner),))
    scheduled = await make_event(db_session, host, capacity=5)
    headers = await user_headers(client, "mentor@test.in")

    # Ordinary fields are editable while scheduled.
    resp = await client.patch(
        f"{EVENTS}/{scheduled.id}", headers=headers, json={"name": "Renamed", "capacity": 3}
    )
    assert resp.status_code == 200 and resp.json()["capacity"] == 3
    # Access and host_org change only in draft.
    resp = await client.patch(
        f"{EVENTS}/{scheduled.id}", headers=headers, json={"access": "members"}
    )
    assert resp.status_code == 409
    resp = await client.patch(
        f"{EVENTS}/{scheduled.id}", headers=headers, json={"host_org_id": str(org.id)}
    )
    assert resp.status_code == 409
    # Cancelled events are frozen.
    cancelled = await make_event(db_session, host, status="cancelled")
    resp = await client.patch(
        f"{EVENTS}/{cancelled.id}", headers=headers, json={"name": "Too late"}
    )
    assert resp.status_code == 409


async def test_capacity_cannot_drop_below_taken_seats(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host, capacity=5)
    for i in range(3):
        await make_registration(db_session, event, await make_user(db_session, f"att{i}@test.in"))
    headers = await user_headers(client, "mentor@test.in")
    resp = await client.patch(f"{EVENTS}/{event.id}", headers=headers, json={"capacity": 2})
    assert resp.status_code == 422
    resp = await client.patch(f"{EVENTS}/{event.id}", headers=headers, json={"capacity": 3})
    assert resp.status_code == 200


async def test_raising_capacity_promotes_waitlist(client: AsyncClient, db_session: AsyncSession):
    host = await make_host(db_session, "mentor@test.in")
    event = await make_event(db_session, host, capacity=1)
    await make_registration(db_session, event, await make_user(db_session, "seat@test.in"))
    await make_registration(
        db_session,
        event,
        await make_user(db_session, "waiting@test.in"),
        status="waitlisted",
    )
    headers = await user_headers(client, "mentor@test.in")
    resp = await client.patch(f"{EVENTS}/{event.id}", headers=headers, json={"capacity": 2})
    assert resp.status_code == 200
    assert resp.json()["attendee_count"] == 2
    waiting = await user_headers(client, "waiting@test.in")
    resp = await client.get(f"{EVENTS}/{event.id}", headers=waiting)
    assert resp.json()["my_registration"] == "registered"


async def test_admin_cancel_is_audited_host_cancel_is_not(
    client: AsyncClient, db_session: AsyncSession
):
    host = await make_host(db_session, "mentor@test.in")
    mine = await make_event(db_session, host, name="Mine")
    theirs = await make_event(db_session, host, name="Theirs")
    await make_user(db_session, "adminrole@test.in", roles=(UserRole.admin,))

    resp = await client.post(
        f"{EVENTS}/{mine.id}/cancel", headers=await user_headers(client, "mentor@test.in")
    )
    assert resp.status_code == 200 and resp.json()["status"] == "cancelled"
    resp = await client.post(
        f"{EVENTS}/{theirs.id}/cancel", headers=await user_headers(client, "adminrole@test.in")
    )
    assert resp.status_code == 200

    events = (
        (await db_session.execute(select(AuditEvent).where(AuditEvent.action == "event.cancelled")))
        .scalars()
        .all()
    )
    assert len(events) == 1 and events[0].target_id == theirs.id


async def test_events_require_auth(client: AsyncClient):
    assert (await client.get(EVENTS)).status_code == 401
    assert (await client.post(EVENTS, json={})).status_code == 401
    missing = "00000000-0000-0000-0000-000000000009"
    assert (await client.get(f"{EVENTS}/{missing}")).status_code == 401
    assert (await client.put(f"{EVENTS}/{missing}/registration")).status_code == 401
