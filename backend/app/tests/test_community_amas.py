"""Step 10e tests: AMAs and RSVPs.

Covers, per AGENTS.md section 7 and the approved Step 10 plan (D15):

- admin schedule / edit / cancel with audit rows; times stored in UTC;
- validation (past start, window, 8-hour cap, naive datetimes, blank
  title, inactive or unknown host, nulls on required fields) and mass
  assignment (``attendee_count``, ``cancelled_at``);
- 403 for non-admin writes, 404 for unknown AMAs, 409 on cancelled or ended
  AMAs;
- RSVP / cancel: idempotent, ``attendee_count`` kept by the server, needs
  an active verified account, refused once cancelled or ended;
- lists: upcoming (live included, cancelled and past excluded), past, mine
  (cancelled included), keyset cursor, cursor from another list rejected;
- 401 on every route; rate limit;
- PostgreSQL only: concurrent RSVPs keep ``attendee_count`` equal to rows.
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
from app.models.community import CommunityAma, CommunityRsvp
from app.tests.conftest import TEST_DATABASE_URL
from app.tests.test_community_spaces import API, _admin, _user_row
from app.tests.test_session import _mentor, _signup


def _at(hours: float) -> datetime:
    return datetime.now(UTC) + timedelta(hours=hours)


def _ama_body(host_id: str, **over: object) -> dict[str, object]:
    starts = _at(48)
    return {
        "title": "Architecting for High Throughput on Indian 4G/5G Networks",
        "host_user_id": host_id,
        "host_title": "Ex-Google Staff Eng • BITS Pilani",
        "topic": "SSR streaming and WebSocket backpressure.",
        "starts_at": starts.isoformat(),
        "ends_at": (starts + timedelta(hours=1)).isoformat(),
        **over,
    }


async def _create(client: AsyncClient, admin: dict, host: dict, **over: object) -> dict:
    resp = await client.post(
        f"{API}/amas", json=_ama_body(host["id"], **over), headers=admin["headers"]
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _insert(
    db: AsyncSession, host: dict, title: str, starts_in: float, hours: float = 1, **extra: object
) -> CommunityAma:
    """AMAs in the past or already live cannot be made through the API."""
    starts = _at(starts_in)
    ama = CommunityAma(
        title=title,
        host_user_id=uuid.UUID(host["id"]),
        starts_at=starts,
        ends_at=starts + timedelta(hours=hours),
        **extra,
    )
    db.add(ama)
    await db.commit()
    await db.refresh(ama)
    return ama


async def _rows(db: AsyncSession, ama_id: str) -> int:
    return (
        await db.execute(select(func.count()).where(CommunityRsvp.ama_id == uuid.UUID(ama_id)))
    ).scalar_one()


async def _setup(client: AsyncClient, db: AsyncSession, tag: str) -> tuple[dict, dict, dict]:
    admin = await _admin(client, db, f"admin-{tag}@c10e.dev")
    host = await _mentor(client, f"host-{tag}@c10e.dev")
    user = await _signup(client, f"user-{tag}@c10e.dev")
    return admin, host, user


# ------------------------------------------------------------------ admin


async def test_admin_schedules_edits_cancels(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, host, user = await _setup(client, db_session, "a")
    # +05:30 input comes back as the same instant in UTC.
    starts = datetime(2030, 1, 10, 17, 0, tzinfo=UTC) + timedelta(hours=-5, minutes=-30)
    ama = await _create(
        client,
        admin,
        host,
        starts_at="2030-01-10T17:00:00+05:30",
        ends_at="2030-01-10T18:00:00+05:30",
    )
    assert datetime.fromisoformat(ama["starts_at"]) == starts
    assert ama["host"]["id"] == host["id"] and ama["host_title"].startswith("Ex-Google")
    assert ama["attendee_count"] == 0 and ama["viewer_rsvped"] is False
    assert ama["is_cancelled"] is False and ama["can_rsvp"] is True
    assert ama["is_live"] is False and ama["has_ended"] is False
    read = await client.get(f"{API}/amas/{ama['id']}", headers=user["headers"])
    assert read.status_code == 200 and read.json()["title"] == ama["title"]

    # Who may write.
    for who in (user, host):
        resp = await client.post(f"{API}/amas", json=_ama_body(host["id"]), headers=who["headers"])
        assert resp.status_code == 403
        assert (
            await client.patch(
                f"{API}/amas/{ama['id']}", json={"title": "Mine now"}, headers=who["headers"]
            )
        ).status_code == 403
        assert (
            await client.delete(f"{API}/amas/{ama['id']}", headers=who["headers"])
        ).status_code == 403

    # Validation and mass assignment on create.
    s = _at(24)
    bad_bodies: list[tuple[dict[str, object], str | None]] = [
        ({"starts_at": _at(-1).isoformat(), "ends_at": _at(1).isoformat()}, "starts_at"),
        ({"starts_at": s.isoformat(), "ends_at": s.isoformat()}, "ends_at"),
        ({"starts_at": s.isoformat(), "ends_at": (s + timedelta(hours=9)).isoformat()}, "ends_at"),
        ({"starts_at": "2030-01-10T17:00:00", "ends_at": "2030-01-10T18:00:00"}, "starts_at"),
        ({"title": "   "}, "title"),
        ({"title": "x" * 201}, "title"),
        ({"host_title": "x" * 121}, "host_title"),
        ({"topic": "x" * 1001}, "topic"),
        ({"host_user_id": str(uuid.uuid4())}, "host_user_id"),
        ({"attendee_count": 500}, None),
        ({"cancelled_at": _at(0).isoformat()}, None),
        ({"id": str(uuid.uuid4())}, None),
    ]
    for over, field in bad_bodies:
        resp = await client.post(
            f"{API}/amas", json=_ama_body(host["id"], **over), headers=admin["headers"]
        )
        assert resp.status_code == 422, (over, resp.text)
        if field is not None:
            assert resp.json()["error"]["details"][0]["loc"][-1] == field, over
    missing = _ama_body(host["id"])
    del missing["ends_at"]
    assert (
        await client.post(f"{API}/amas", json=missing, headers=admin["headers"])
    ).status_code == 422
    # An unverified host is refused.
    row = await _user_row(db_session, user)
    row.email_verified_at = None
    await db_session.commit()
    resp = await client.post(f"{API}/amas", json=_ama_body(user["id"]), headers=admin["headers"])
    assert resp.status_code == 422
    row.email_verified_at = datetime.now(UTC)
    await db_session.commit()

    # Edit.
    url = f"{API}/amas/{ama['id']}"
    edited = await client.patch(
        url, json={"title": "  New title  ", "topic": None}, headers=admin["headers"]
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["title"] == "New title" and edited.json()["topic"] is None
    for body, field in (
        ({"title": None}, "title"),
        ({"starts_at": None}, "starts_at"),
        ({"host_user_id": None}, "host_user_id"),
        ({"starts_at": _at(-2).isoformat()}, "starts_at"),
        ({"ends_at": "2030-01-10T10:00:00+00:00"}, "ends_at"),
        ({"attendee_count": 3}, None),
    ):
        resp = await client.patch(url, json=body, headers=admin["headers"])
        assert resp.status_code == 422, (body, resp.text)
        if field is not None:
            assert resp.json()["error"]["details"][0]["loc"][-1] == field, body
    moved = await client.patch(
        url,
        json={"starts_at": "2030-02-01T10:00:00Z", "ends_at": "2030-02-01T12:00:00Z"},
        headers=admin["headers"],
    )
    assert moved.status_code == 200
    unknown = await client.patch(
        f"{API}/amas/{uuid.uuid4()}", json={"title": "x"}, headers=admin["headers"]
    )
    assert unknown.status_code == 404

    # Cancel: idempotent, stays readable, no further edits.
    assert (await client.delete(url, headers=admin["headers"])).status_code == 204
    assert (await client.delete(url, headers=admin["headers"])).status_code == 204
    got = (await client.get(url, headers=user["headers"])).json()
    assert got["is_cancelled"] is True and got["can_rsvp"] is False
    late = await client.patch(url, json={"title": "Back on"}, headers=admin["headers"])
    assert late.status_code == 409 and late.json()["error"]["code"] == "AMA_CANCELLED"
    ended = await _insert(db_session, host, "Old AMA", -5)
    resp = await client.delete(f"{API}/amas/{ended.id}", headers=admin["headers"])
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "AMA_ENDED"
    assert (
        await client.delete(f"{API}/amas/{uuid.uuid4()}", headers=admin["headers"])
    ).status_code == 404

    events = (
        await db_session.execute(
            select(ActivityEvent.event_type)
            .where(ActivityEvent.entity_id == uuid.UUID(ama["id"]))
            .order_by(ActivityEvent.id)
        )
    ).scalars()
    assert list(events) == [
        "community_ama_created",
        "community_ama_updated",
        "community_ama_updated",
        "community_ama_cancelled",
    ]


# ------------------------------------------------------------------ RSVPs


async def test_rsvp_flow(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, host, user = await _setup(client, db_session, "b")
    other = await _signup(client, "other-b@c10e.dev", role="jobseeker")
    ama = await _create(client, admin, host)
    url = f"{API}/amas/{ama['id']}/rsvp"

    on = await client.put(url, headers=user["headers"])
    assert on.status_code == 200, on.text
    assert on.json()["viewer_rsvped"] is True and on.json()["attendee_count"] == 1
    again = await client.put(url, headers=user["headers"])
    assert again.json()["attendee_count"] == 1
    both = await client.put(url, headers=other["headers"])
    assert both.json()["attendee_count"] == 2
    seen = (await client.get(f"{API}/amas/{ama['id']}", headers=admin["headers"])).json()
    assert seen["attendee_count"] == 2 and seen["viewer_rsvped"] is False
    off = await client.delete(url, headers=user["headers"])
    assert off.status_code == 200
    assert off.json()["viewer_rsvped"] is False and off.json()["attendee_count"] == 1
    assert (await client.delete(url, headers=user["headers"])).json()["attendee_count"] == 1
    assert await _rows(db_session, ama["id"]) == 1

    # Needs an active, verified account.
    row = await _user_row(db_session, user)
    row.email_verified_at = None
    await db_session.commit()
    assert (await client.put(url, headers=user["headers"])).status_code == 403
    row.email_verified_at = datetime.now(UTC)
    await db_session.commit()

    assert (
        await client.put(f"{API}/amas/{uuid.uuid4()}/rsvp", headers=user["headers"])
    ).status_code == 404

    # Cancelled: no new RSVPs; leaving is still allowed.
    await client.delete(f"{API}/amas/{ama['id']}", headers=admin["headers"])
    closed = await client.put(url, headers=user["headers"])
    assert closed.status_code == 409 and closed.json()["error"]["code"] == "AMA_CANCELLED"
    left = await client.delete(url, headers=other["headers"])
    assert left.status_code == 200 and left.json()["attendee_count"] == 0

    # Ended: nothing changes any more.
    ended = await _insert(db_session, host, "Ended AMA", -3)
    for method in ("put", "delete"):
        resp = await getattr(client, method)(f"{API}/amas/{ended.id}/rsvp", headers=user["headers"])
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "AMA_ENDED"
    # No audit rows for RSVPs (a user's own action).
    rsvp_events = (
        await db_session.execute(
            select(func.count()).where(ActivityEvent.user_id == uuid.UUID(user["id"]))
        )
    ).scalar_one()
    assert rsvp_events == 0


async def test_lists_and_cursor(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, host, user = await _setup(client, db_session, "c")
    later = await _create(client, admin, host, title="Later", **_window(72))
    soon = await _create(client, admin, host, title="Soon", **_window(24))
    mid = await _create(client, admin, host, title="Middle", **_window(48))
    live = await _insert(db_session, host, "Live now", -0.5, hours=2)
    past_old = await _insert(db_session, host, "Old", -72)
    past_new = await _insert(db_session, host, "Recent", -24)
    cancelled = await _create(client, admin, host, title="Called off", **_window(30))
    await client.put(f"{API}/amas/{cancelled['id']}/rsvp", headers=user["headers"])
    await client.put(f"{API}/amas/{mid['id']}/rsvp", headers=user["headers"])
    await client.delete(f"{API}/amas/{cancelled['id']}", headers=admin["headers"])

    async def ids(query: str) -> list[str]:
        resp = await client.get(f"{API}/amas{query}", headers=user["headers"])
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids("") == [str(live.id), soon["id"], mid["id"], later["id"]]
    assert await ids("?when=past") == [str(past_new.id), str(past_old.id)]
    assert await ids("?when=mine") == [cancelled["id"], mid["id"]]
    first = (await client.get(f"{API}/amas", headers=user["headers"])).json()["items"][0]
    assert first["is_live"] is True and first["can_rsvp"] is True

    seen: list[str] = []
    cursor = None
    while True:
        query = "?limit=1" + (f"&cursor={cursor}" if cursor else "")
        page = (await client.get(f"{API}/amas{query}", headers=user["headers"])).json()
        seen += [i["id"] for i in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == [str(live.id), soon["id"], mid["id"], later["id"]]
    page = (await client.get(f"{API}/amas?when=past&limit=1", headers=user["headers"])).json()
    nxt = (
        await client.get(
            f"{API}/amas?when=past&limit=1&cursor={page['next_cursor']}", headers=user["headers"]
        )
    ).json()
    assert [i["id"] for i in page["items"] + nxt["items"]] == [str(past_new.id), str(past_old.id)]
    wrong = await client.get(
        f"{API}/amas?when=upcoming&cursor={page['next_cursor']}", headers=user["headers"]
    )
    assert wrong.status_code == 422
    for bad in ("?when=all", "?limit=0", "?limit=51"):
        assert (await client.get(f"{API}/amas{bad}", headers=user["headers"])).status_code == 422


def _window(hours_ahead: float) -> dict[str, object]:
    starts = _at(hours_ahead)
    return {
        "starts_at": starts.isoformat(),
        "ends_at": (starts + timedelta(hours=1)).isoformat(),
    }


# ------------------------------------------------------------------ auth / limits


async def test_ama_routes_require_auth(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for method, path in (
        ("get", "/amas"),
        ("get", f"/amas/{some}"),
        ("post", "/amas"),
        ("patch", f"/amas/{some}"),
        ("delete", f"/amas/{some}"),
        ("put", f"/amas/{some}/rsvp"),
        ("delete", f"/amas/{some}/rsvp"),
    ):
        kwargs: dict[str, object] = {"json": {}} if method in ("post", "patch") else {}
        resp = await getattr(client, method)(f"{API}{path}", **kwargs)
        assert resp.status_code == 401, (method, path, resp.status_code)


async def test_rsvp_rate_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "COMMUNITY_RSVP_LIMIT", 2)
    admin, host, user = await _setup(client, db_session, "d")
    ama = await _create(client, admin, host)
    url = f"{API}/amas/{ama['id']}/rsvp"
    assert (await client.put(url, headers=user["headers"])).status_code == 200
    assert (await client.delete(url, headers=user["headers"])).status_code == 200
    assert (await client.put(url, headers=user["headers"])).status_code == 429


async def test_openapi_lists_ama_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    p = "/api/v1/community"
    assert set(paths[f"{p}/amas"]) == {"get", "post"}
    assert set(paths[f"{p}/amas/{{ama_id}}"]) == {"get", "patch", "delete"}
    assert set(paths[f"{p}/amas/{{ama_id}}/rsvp"]) == {"put", "delete"}


# ------------------------------------------------------------------ PostgreSQL


@pytest.mark.skipif(
    not TEST_DATABASE_URL.startswith("postgresql"), reason="requires real concurrent transactions"
)
async def test_concurrent_rsvps_match_rows(client: AsyncClient, db_session: AsyncSession) -> None:
    admin, host, user = await _setup(client, db_session, "z")
    ama = await _create(client, admin, host)
    url = f"{API}/amas/{ama['id']}/rsvp"
    others = [await _signup(client, f"rsvp{i}-z@c10e.dev") for i in range(4)]

    same = await asyncio.gather(*(client.put(url, headers=user["headers"]) for _ in range(6)))
    assert all(r.status_code == 200 for r in same), [r.text for r in same]
    many = await asyncio.gather(*(client.put(url, headers=o["headers"]) for o in others))
    assert all(r.status_code == 200 for r in many)
    offs = await asyncio.gather(*(client.delete(url, headers=user["headers"]) for _ in range(4)))
    assert all(r.status_code == 200 for r in offs)

    row = await db_session.get(CommunityAma, uuid.UUID(ama["id"]))
    assert row is not None
    await db_session.refresh(row)
    assert row.attendee_count == await _rows(db_session, ama["id"]) == 4
