"""Step 10f tests: events, registrations, waitlist and attendance.

Covers, per AGENTS.md section 7 and the approved Step 10 plan (D16):

- admin create / edit / cancel with audit rows; validation (times, the
  14-day cap, deadline after start, https links, access vs roles, unknown
  host organisation) and mass assignment (``attendee_count``, ``status``);
- capacity and waitlist: full events waitlist in order, a cancellation or a
  larger / removed capacity promotes the oldest waitlisted rows, capacity
  cannot drop below the seats taken, ``attendee_count`` equals seated rows;
- ``meeting_url`` only for seated attendees and admins;
- access: invite-only (invite, accept, decline), members-only by role (an
  invitation also admits), unverified accounts, the registration deadline,
  cancelled and started events;
- attendance: only after the start, only for registered rows, attended vs
  no-show; the admin registrations list with waitlist positions;
- lists: upcoming (live included), past, mine (cancelled events included),
  invitations, format filter, keyset cursor, cursor from another list;
- 403 for non-admin writes, 404 unknown ids, 401 on every route, rate limit;
- PostgreSQL only: concurrent registrations never overbook and concurrent
  cancellations promote exactly the freed seats.
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.activity import ActivityEvent
from app.models.event import Event, EventRegistration
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.test_community_spaces import _admin, _user_row
from app.tests.test_session import _mentor, _signup

API = "/api/v1/events"


def _at(hours: float) -> datetime:
    return datetime.now(UTC) + timedelta(hours=hours)


def _body(**over: object) -> dict[str, object]:
    starts = _at(72)
    return {
        "name": "Fintech Founder Demo Day",
        "description": "A focused day for early-stage fintech startups.",
        "host_name": "Forma + Fintech Founders Network",
        "format": "hybrid",
        "focus": "Fintech · Pre-seed and Seed",
        "location": "Mumbai Innovation Hub, BKC",
        "meeting_url": "https://meet.example.com/demo-day",
        "starts_at": starts.isoformat(),
        "ends_at": (starts + timedelta(hours=6)).isoformat(),
        **over,
    }


async def _create(client: AsyncClient, admin: dict, **over: object) -> dict:
    resp = await client.post(API, json=_body(**over), headers=admin["headers"])
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _insert(
    db: AsyncSession, name: str, starts_in: float, hours: float = 2, **extra: object
) -> Event:
    """Past or live events cannot be made through the API."""
    starts = _at(starts_in)
    event = Event(
        name=name,
        host_name="Forma",
        starts_at=starts,
        ends_at=starts + timedelta(hours=hours),
        **extra,
    )
    db.add(event)
    await db.commit()
    await db.refresh(event)
    return event


async def _reg(client: AsyncClient, who: dict, event_id: str, method: str = "put") -> dict:
    resp = await getattr(client, method)(f"{API}/{event_id}/registration", headers=who["headers"])
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _seated(db: AsyncSession, event_id: str) -> tuple[int, int]:
    """(attendee_count, seated rows)."""
    event = await db.get(Event, uuid.UUID(event_id))
    assert event is not None
    await db.refresh(event)
    rows = (
        await db.execute(
            select(func.count()).where(
                EventRegistration.event_id == event.id,
                EventRegistration.status.in_(["registered", "attended"]),
            )
        )
    ).scalar_one()
    return event.attendee_count, rows


def _status(read: dict) -> str | None:
    reg = read["viewer_registration"]
    return reg["status"] if reg else None


# ------------------------------------------------------------------ admin


async def test_admin_creates_edits_cancels(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-a@c10f.dev")
    user = await _signup(client, "user-a@c10f.dev")
    event = await _create(client, admin, capacity=18)
    assert event["format"] == "hybrid" and event["access"] == "open"
    assert event["attendee_count"] == 0 and event["seats_left"] == 18
    assert event["phase"] == "upcoming" and event["registration_open"] is True
    assert event["meeting_url"] == "https://meet.example.com/demo-day"  # admin
    read = (await client.get(f"{API}/{event['id']}", headers=user["headers"])).json()
    assert read["meeting_url"] is None and read["can_register"] is True
    assert read["viewer_registration"] is None

    for resp in (
        await client.post(API, json=_body(), headers=user["headers"]),
        await client.patch(f"{API}/{event['id']}", json={"name": "x"}, headers=user["headers"]),
        await client.delete(f"{API}/{event['id']}", headers=user["headers"]),
    ):
        assert resp.status_code == 403

    s = _at(24)
    cases: list[tuple[dict[str, object], str | None]] = [
        ({"starts_at": _at(-1).isoformat(), "ends_at": _at(1).isoformat()}, "starts_at"),
        ({"starts_at": s.isoformat(), "ends_at": s.isoformat()}, "ends_at"),
        ({"starts_at": s.isoformat(), "ends_at": (s + timedelta(days=15)).isoformat()}, "ends_at"),
        ({"registration_closes_at": (s + timedelta(days=5)).isoformat()}, "registration_closes_at"),
        ({"starts_at": "2030-01-01T10:00:00", "ends_at": "2030-01-01T12:00:00"}, "starts_at"),
        ({"access": "members"}, "allowed_roles"),
        ({"access": "members", "allowed_roles": []}, "allowed_roles"),
        ({"allowed_roles": ["mentor"]}, "allowed_roles"),
        ({"access": "members", "allowed_roles": ["mentor", "mentor"]}, "allowed_roles"),
        ({"access": "paid"}, "access"),
        ({"format": "online"}, "format"),
        ({"meeting_url": "http://meet.example.com/x"}, "meeting_url"),
        ({"meeting_url": "not a url"}, "meeting_url"),
        ({"capacity": 0}, "capacity"),
        ({"capacity": 40000}, "capacity"),
        ({"name": "  "}, "name"),
        ({"host_name": ""}, "host_name"),
        ({"host_org_id": str(uuid.uuid4())}, "host_org_id"),
        ({"host_user_id": str(uuid.uuid4())}, "host_user_id"),
        ({"attendee_count": 5}, None),
        ({"status": "cancelled"}, None),
        ({"id": str(uuid.uuid4())}, None),
    ]
    for over, field in cases:
        resp = await client.post(API, json=_body(**over), headers=admin["headers"])
        assert resp.status_code == 422, (over, resp.text)
        if field is not None:
            assert resp.json()["error"]["details"][0]["loc"][-1] == field, (over, resp.text)

    url = f"{API}/{event['id']}"
    edited = await client.patch(
        url,
        json={
            "name": "  Demo Day 2026 ",
            "focus": None,
            "access": "members",
            "allowed_roles": ["investor"],
        },
        headers=admin["headers"],
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["name"] == "Demo Day 2026" and edited.json()["focus"] is None
    assert edited.json()["allowed_roles"] == ["investor"]
    for body, field in (
        ({"name": None}, "name"),
        ({"access": None}, "access"),
        ({"allowed_roles": None}, "allowed_roles"),
        ({"access": "open"}, "allowed_roles"),  # roles still set
        ({"starts_at": _at(-3).isoformat()}, "starts_at"),
        ({"registration_closes_at": _at(500).isoformat()}, "registration_closes_at"),
        ({"attendee_count": 1}, None),
    ):
        resp = await client.patch(url, json=body, headers=admin["headers"])
        assert resp.status_code == 422, (body, resp.text)
        if field is not None:
            assert resp.json()["error"]["details"][0]["loc"][-1] == field, body
    assert (
        await client.patch(f"{API}/{uuid.uuid4()}", json={"name": "x"}, headers=admin["headers"])
    ).status_code == 404

    assert (await client.delete(url, headers=admin["headers"])).status_code == 204
    assert (await client.delete(url, headers=admin["headers"])).status_code == 204
    got = (await client.get(url, headers=user["headers"])).json()
    assert got["phase"] == "cancelled" and got["registration_open"] is False
    late = await client.patch(url, json={"name": "Back"}, headers=admin["headers"])
    assert late.status_code == 409 and late.json()["error"]["code"] == "EVENT_CANCELLED"
    ended = await _insert(db_session, "Old meetup", -10)
    resp = await client.delete(f"{API}/{ended.id}", headers=admin["headers"])
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "EVENT_ENDED"
    assert (await client.get(f"{API}/{uuid.uuid4()}", headers=user["headers"])).status_code == 404

    types = (
        await db_session.execute(
            select(ActivityEvent.event_type)
            .where(ActivityEvent.entity_id == uuid.UUID(event["id"]))
            .order_by(ActivityEvent.id)
        )
    ).scalars()
    assert list(types) == ["event_created", "event_updated", "event_cancelled"]


# ------------------------------------------------------------------ waitlist


async def test_capacity_waitlist_and_promotion(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-b@c10f.dev")
    users = [await _signup(client, f"u{i}-b@c10f.dev") for i in range(6)]
    event = await _create(client, admin, capacity=2)
    eid = event["id"]

    r0 = await _reg(client, users[0], eid)
    assert _status(r0) == "registered" and r0["meeting_url"] and r0["seats_left"] == 1
    assert r0["can_register"] is False
    assert _status(await _reg(client, users[0], eid)) == "registered"  # idempotent
    await _reg(client, users[1], eid)
    w2 = await _reg(client, users[2], eid)
    assert _status(w2) == "waitlisted" and w2["viewer_registration"]["waitlist_position"] == 1
    assert w2["meeting_url"] is None and w2["seats_left"] == 0
    w3 = await _reg(client, users[3], eid)
    assert w3["viewer_registration"]["waitlist_position"] == 2 and w3["waitlist_count"] == 2
    assert await _seated(db_session, eid) == (2, 2)

    # A cancellation promotes the oldest waitlisted registration.
    off = await _reg(client, users[0], eid, "delete")
    assert _status(off) == "cancelled" and off["meeting_url"] is None
    assert _status(await _reg(client, users[0], eid, "delete")) == "cancelled"  # idempotent
    promoted = (await client.get(f"{API}/{eid}", headers=users[2]["headers"])).json()
    assert _status(promoted) == "registered" and promoted["meeting_url"]
    moved = (await client.get(f"{API}/{eid}", headers=users[3]["headers"])).json()
    assert moved["viewer_registration"]["waitlist_position"] == 1
    assert await _seated(db_session, eid) == (2, 2)

    # Re-registering after a cancellation goes to the back of the line.
    await _reg(client, users[4], eid)
    back = await _reg(client, users[0], eid)
    assert _status(back) == "waitlisted" and back["viewer_registration"]["waitlist_position"] == 3

    # Capacity rules: never below the seats taken; growing promotes.
    url = f"{API}/{eid}"
    shrink = await client.patch(url, json={"capacity": 1}, headers=admin["headers"])
    assert shrink.status_code == 422
    assert shrink.json()["error"]["details"][0]["loc"][-1] == "capacity"
    grown = await client.patch(url, json={"capacity": 3}, headers=admin["headers"])
    assert grown.status_code == 200 and grown.json()["attendee_count"] == 3
    assert grown.json()["waitlist_count"] == 2
    assert _status((await client.get(url, headers=users[3]["headers"])).json()) == "registered"
    unlimited = await client.patch(url, json={"capacity": None}, headers=admin["headers"])
    assert unlimited.json()["attendee_count"] == 5 and unlimited.json()["waitlist_count"] == 0
    assert unlimited.json()["seats_left"] is None
    assert await _seated(db_session, eid) == (5, 5)
    # A waitlisted user cancelling frees nothing and promotes nobody.
    await client.patch(url, json={"capacity": 5}, headers=admin["headers"])
    await _reg(client, users[5], eid)
    assert _status((await client.get(url, headers=users[5]["headers"])).json()) == "waitlisted"
    await _reg(client, users[5], eid, "delete")
    assert await _seated(db_session, eid) == (5, 5)
    updated = (
        await db_session.execute(
            select(ActivityEvent.data).where(
                ActivityEvent.entity_id == uuid.UUID(eid),
                ActivityEvent.event_type == "event_updated",
            )
        )
    ).scalars()
    assert [d["promoted"] for d in updated if d] == [1, 2, 0]


# ------------------------------------------------------------------ access


async def test_invites_roles_and_deadlines(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-c@c10f.dev")
    founder = await _signup(client, "founder-c@c10f.dev")
    other = await _signup(client, "other-c@c10f.dev")
    mentor = await _mentor(client, "mentor-c@c10f.dev")
    invite_only = await _create(
        client, admin, name="Investor Office Hours", access="invite", capacity=8
    )
    iid = invite_only["id"]

    blocked = await client.put(f"{API}/{iid}/registration", headers=founder["headers"])
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "INVITE_ONLY"
    read = (await client.get(f"{API}/{iid}", headers=founder["headers"])).json()
    assert read["can_register"] is False

    inv_url = f"{API}/{iid}/invitations/{founder['id']}"
    assert (await client.put(inv_url, headers=founder["headers"])).status_code == 403
    invited = await client.put(inv_url, headers=admin["headers"])
    assert invited.status_code == 200, invited.text
    assert invited.json()["status"] == "invited" and invited.json()["user"]["id"] == founder["id"]
    assert (await client.put(inv_url, headers=admin["headers"])).status_code == 200  # idempotent
    inbox = (await client.get(f"{API}?when=invitations", headers=founder["headers"])).json()
    assert [e["id"] for e in inbox["items"]] == [iid]
    assert inbox["items"][0]["can_register"] is True
    assert _status(inbox["items"][0]) == "invited"
    accepted = await _reg(client, founder, iid)
    assert _status(accepted) == "registered"
    again = await client.put(inv_url, headers=admin["headers"])
    assert again.status_code == 409 and again.json()["error"]["code"] == "ALREADY_REGISTERED"
    assert (await client.get(f"{API}?when=invitations", headers=founder["headers"])).json()[
        "items"
    ] == []

    # Declining an invitation.
    await client.put(f"{API}/{iid}/invitations/{other['id']}", headers=admin["headers"])
    declined = await _reg(client, other, iid, "delete")
    assert _status(declined) == "cancelled"
    retry = await client.put(f"{API}/{iid}/registration", headers=other["headers"])
    assert retry.status_code == 403  # the invitation is gone
    assert (
        await client.put(f"{API}/{iid}/invitations/{uuid.uuid4()}", headers=admin["headers"])
    ).status_code == 404
    assert (
        await client.put(
            f"{API}/{uuid.uuid4()}/invitations/{other['id']}", headers=admin["headers"]
        )
    ).status_code == 404

    # Members-only ("Priority access"): by role, or by invitation.
    members = await _create(
        client,
        admin,
        name="Priority Demo Day",
        access="members",
        allowed_roles=["mentor", "investor"],
    )
    mid = members["id"]
    no = await client.put(f"{API}/{mid}/registration", headers=founder["headers"])
    assert no.status_code == 403 and no.json()["error"]["code"] == "MEMBERS_ONLY"
    assert _status(await _reg(client, mentor, mid)) == "registered"
    await client.put(f"{API}/{mid}/invitations/{founder['id']}", headers=admin["headers"])
    assert _status(await _reg(client, founder, mid)) == "registered"

    # Unverified accounts cannot register.
    open_event = await _create(client, admin, name="Climate Impact Evening")
    oid = open_event["id"]
    row = await _user_row(db_session, other)
    row.email_verified_at = None
    await db_session.commit()
    assert (
        await client.put(f"{API}/{oid}/registration", headers=other["headers"])
    ).status_code == 403
    assert (await client.get(f"{API}/{oid}", headers=other["headers"])).json()[
        "can_register"
    ] is False
    row.email_verified_at = datetime.now(UTC)
    await db_session.commit()

    # The registration deadline.
    await _reg(client, mentor, oid)
    db_event = await db_session.get(Event, uuid.UUID(oid))
    assert db_event is not None
    db_event.registration_closes_at = _at(-1)
    await db_session.commit()
    closed = await client.put(f"{API}/{oid}/registration", headers=founder["headers"])
    assert closed.status_code == 409 and closed.json()["error"]["code"] == "REGISTRATION_CLOSED"
    closed_invite = await client.put(
        f"{API}/{oid}/invitations/{founder['id']}", headers=admin["headers"]
    )
    assert closed_invite.status_code == 409
    # ...but cancelling stays possible until the start.
    assert _status(await _reg(client, mentor, oid, "delete")) == "cancelled"

    # Cancelled events: no registrations; leaving is fine.
    await client.delete(f"{API}/{mid}", headers=admin["headers"])
    gone = await client.put(f"{API}/{mid}/registration", headers=other["headers"])
    assert gone.status_code == 409 and gone.json()["error"]["code"] == "EVENT_CANCELLED"
    mine = (await client.get(f"{API}?when=mine", headers=mentor["headers"])).json()
    assert [e["id"] for e in mine["items"]] == [mid]
    assert mine["items"][0]["phase"] == "cancelled"
    assert _status(await _reg(client, mentor, mid, "delete")) == "cancelled"

    # Started events: registrations are final.
    live = await _insert(db_session, "Live session", -1, hours=3)
    db_session.add(
        EventRegistration(event_id=live.id, user_id=uuid.UUID(founder["id"]), status="registered")
    )
    await db_session.commit()
    started = await client.delete(f"{API}/{live.id}/registration", headers=founder["headers"])
    assert started.status_code == 409 and started.json()["error"]["code"] == "EVENT_STARTED"
    assert (
        await client.put(f"{API}/{live.id}/registration", headers=other["headers"])
    ).status_code == 409

    invites = (
        await db_session.execute(
            select(func.count()).where(ActivityEvent.event_type == "event_invitation_sent")
        )
    ).scalar_one()
    assert invites == 3


# ------------------------------------------------------------------ attendance


async def test_attendance_and_registration_list(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-d@c10f.dev")
    users = [await _signup(client, f"u{i}-d@c10f.dev") for i in range(4)]
    future = await _create(client, admin, capacity=2)
    fid = future["id"]
    for u in users:
        await _reg(client, u, fid)

    listed = (await client.get(f"{API}/{fid}/registrations", headers=admin["headers"])).json()
    assert listed["total"] == 4
    assert [i["status"] for i in listed["items"]] == [
        "registered",
        "registered",
        "waitlisted",
        "waitlisted",
    ]
    assert [i["waitlist_position"] for i in listed["items"]] == [None, None, 1, 2]
    only = (
        await client.get(
            f"{API}/{fid}/registrations?status=waitlisted&limit=1&offset=1",
            headers=admin["headers"],
        )
    ).json()
    assert only["total"] == 2 and only["items"][0]["user"]["id"] == users[3]["id"]
    assert (
        await client.get(f"{API}/{fid}/registrations", headers=users[0]["headers"])
    ).status_code == 403
    assert (
        await client.get(f"{API}/{fid}/registrations?status=maybe", headers=admin["headers"])
    ).status_code == 422

    att = f"{API}/{fid}/registrations/{users[0]['id']}/attendance"
    early = await client.put(att, json={"status": "attended"}, headers=admin["headers"])
    assert early.status_code == 409 and early.json()["error"]["code"] == "EVENT_NOT_STARTED"

    # Move the event into the past window.
    row = await db_session.get(Event, uuid.UUID(fid))
    assert row is not None
    row.starts_at, row.ends_at = _at(-2), _at(-1)
    await db_session.commit()
    done = await client.put(att, json={"status": "attended"}, headers=admin["headers"])
    assert done.status_code == 200 and done.json()["status"] == "attended"
    assert done.json()["attended_at"]
    assert await _seated(db_session, fid) == (2, 2)
    noshow = await client.put(
        f"{API}/{fid}/registrations/{users[1]['id']}/attendance",
        json={"status": "no_show"},
        headers=admin["headers"],
    )
    assert noshow.status_code == 200 and noshow.json()["attended_at"] is None
    assert await _seated(db_session, fid) == (1, 1)
    flipped = await client.put(att, json={"status": "no_show"}, headers=admin["headers"])
    assert flipped.json()["status"] == "no_show" and flipped.json()["attended_at"] is None
    waiting = await client.put(
        f"{API}/{fid}/registrations/{users[2]['id']}/attendance",
        json={"status": "attended"},
        headers=admin["headers"],
    )
    assert waiting.status_code == 409 and waiting.json()["error"]["code"] == "NOT_REGISTERED"
    stranger = await _signup(client, "stranger-d@c10f.dev")
    assert (
        await client.put(
            f"{API}/{fid}/registrations/{stranger['id']}/attendance",
            json={"status": "attended"},
            headers=admin["headers"],
        )
    ).status_code == 404
    for bad in (
        {"status": "registered"},
        {"status": "attended", "attended_at": "2020-01-01T00:00:00Z"},
    ):
        assert (await client.put(att, json=bad, headers=admin["headers"])).status_code == 422
    assert (
        await client.put(att, json={"status": "attended"}, headers=users[0]["headers"])
    ).status_code == 403
    marks = (
        await db_session.execute(
            select(func.count()).where(ActivityEvent.event_type == "event_attendance_marked")
        )
    ).scalar_one()
    assert marks == 3


# ------------------------------------------------------------------ lists


async def test_lists_and_cursor(client: AsyncClient, db_session: AsyncSession) -> None:
    admin = await _admin(client, db_session, "admin-e@c10f.dev")
    user = await _signup(client, "user-e@c10f.dev")
    later = await _create(client, admin, name="Later", format="in_person", **_window(96))
    soon = await _create(client, admin, name="Soon", format="virtual", **_window(24))
    mid = await _create(client, admin, name="Middle", format="virtual", **_window(48))
    live = await _insert(db_session, "Live", -1, hours=3)
    old = await _insert(db_session, "Old", -96)
    recent = await _insert(db_session, "Recent", -30)
    called_off = await _create(client, admin, name="Called off", **_window(30))
    await _reg(client, user, mid["id"])
    await _reg(client, user, called_off["id"])
    await client.delete(f"{API}/{called_off['id']}", headers=admin["headers"])

    async def ids(query: str) -> list[str]:
        resp = await client.get(f"{API}{query}", headers=user["headers"])
        assert resp.status_code == 200, resp.text
        return [e["id"] for e in resp.json()["items"]]

    assert await ids("") == [str(live.id), soon["id"], mid["id"], later["id"]]
    # Inserted rows default to virtual.
    assert await ids("?format=virtual") == [str(live.id), soon["id"], mid["id"]]
    assert await ids("?when=past") == [str(recent.id), str(old.id)]
    assert await ids("?when=mine") == [called_off["id"], mid["id"]]
    assert await ids("?when=invitations") == []
    first = (await client.get(API, headers=user["headers"])).json()["items"][0]
    assert first["phase"] == "live" and first["registration_open"] is False

    seen: list[str] = []
    cursor = None
    while True:
        query = "?limit=1" + (f"&cursor={cursor}" if cursor else "")
        page = (await client.get(f"{API}{query}", headers=user["headers"])).json()
        seen += [e["id"] for e in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == [str(live.id), soon["id"], mid["id"], later["id"]]
    page = (await client.get(f"{API}?limit=1", headers=user["headers"])).json()
    for other in ("?when=past", "?format=virtual"):
        resp = await client.get(
            f"{API}{other}&cursor={page['next_cursor']}", headers=user["headers"]
        )
        assert resp.status_code == 422, other
    for bad in ("?when=all", "?format=online", "?limit=0", "?limit=51"):
        assert (await client.get(f"{API}{bad}", headers=user["headers"])).status_code == 422


def _window(hours_ahead: float) -> dict[str, object]:
    starts = _at(hours_ahead)
    return {"starts_at": starts.isoformat(), "ends_at": (starts + timedelta(hours=2)).isoformat()}


# ------------------------------------------------------------------ auth / limits


async def test_event_routes_require_auth(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for method, path in (
        ("get", ""),
        ("get", f"/{some}"),
        ("post", ""),
        ("patch", f"/{some}"),
        ("delete", f"/{some}"),
        ("put", f"/{some}/registration"),
        ("delete", f"/{some}/registration"),
        ("get", f"/{some}/registrations"),
        ("put", f"/{some}/invitations/{some}"),
        ("put", f"/{some}/registrations/{some}/attendance"),
    ):
        kwargs: dict[str, object] = {"json": {}} if method in ("post", "patch") else {}
        resp = await getattr(client, method)(f"{API}{path}", **kwargs)
        assert resp.status_code == 401, (method, path, resp.status_code)


async def test_registration_rate_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "EVENT_REGISTRATION_LIMIT", 2)
    admin = await _admin(client, db_session, "admin-f@c10f.dev")
    user = await _signup(client, "user-f@c10f.dev")
    event = await _create(client, admin)
    await _reg(client, user, event["id"])
    await _reg(client, user, event["id"], "delete")
    resp = await client.put(f"{API}/{event['id']}/registration", headers=user["headers"])
    assert resp.status_code == 429


async def test_openapi_lists_event_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    assert set(paths[API]) == {"get", "post"}
    assert set(paths[f"{API}/{{event_id}}"]) == {"get", "patch", "delete"}
    assert set(paths[f"{API}/{{event_id}}/registration"]) == {"put", "delete"}
    assert set(paths[f"{API}/{{event_id}}/registrations"]) == {"get"}
    assert set(paths[f"{API}/{{event_id}}/invitations/{{user_id}}"]) == {"put"}
    assert set(paths[f"{API}/{{event_id}}/registrations/{{user_id}}/attendance"]) == {"put"}


# ------------------------------------------------------------------ PostgreSQL


@pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="requires real concurrent transactions"
)
async def test_concurrent_registrations_never_overbook(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin = await _admin(client, db_session, "admin-z@c10f.dev")
    users = [await _signup(client, f"u{i}-z@c10f.dev") for i in range(8)]
    event = await _create(client, admin, capacity=3)
    eid = event["id"]
    url = f"{API}/{eid}/registration"

    results = await asyncio.gather(*(client.put(url, headers=u["headers"]) for u in users))
    assert all(r.status_code == 200 for r in results), [r.text for r in results]
    statuses = sorted(_status(r.json()) or "" for r in results)
    assert statuses == ["registered"] * 3 + ["waitlisted"] * 5
    assert await _seated(db_session, eid) == (3, 3)
    same = await asyncio.gather(*(client.put(url, headers=users[0]["headers"]) for _ in range(4)))
    assert all(r.status_code == 200 for r in same)

    seated = [u for u, r in zip(users, results, strict=True) if _status(r.json()) == "registered"]
    offs = await asyncio.gather(*(client.delete(url, headers=u["headers"]) for u in seated[:2]))
    assert all(r.status_code == 200 for r in offs)
    assert await _seated(db_session, eid) == (3, 3)
    waiting = (
        await db_session.execute(
            select(func.count()).where(
                EventRegistration.event_id == uuid.UUID(eid),
                EventRegistration.status == "waitlisted",
            )
        )
    ).scalar_one()
    assert waiting == 3
