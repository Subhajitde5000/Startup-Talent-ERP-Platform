"""Step 15n: opportunities (/admin/opportunities).

Covers 401 / user-token rejection on every route; levels (analysts read;
support creates and edits drafts and listings under review; only managers
make a listing live, pause or archive it, or change a live or paused one);
create (reference, stage order, defaults, audit row); validation (https
link, currency, stages, past deadline, a new listing cannot start live,
lengths) and mass assignment (every server-owned field is a 422); status
moves (allowed / refused, archived is final and its own audit action, a
listing cannot go live after its deadline); nothing-changed 409; 404; list
filters and counts (including the computed "expired"); history.

Opportunities are platform-wide (no organization and no references to
other records), so there is no cross-organization case: the only
cross-reference is the creator, which the server sets.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.opportunities import Opportunity
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, user_by_email

OP = f"{ADMIN}/opportunities"
REASON = {"reason": "Grant listing review"}


def _today():
    return datetime.now(UTC).date()


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _opp(**extra) -> dict:
    return {
        **REASON,
        "name": "DPIIT Seed Fund Scheme",
        "category": "government_grant",
        "provider": "Startup India",
        "support_summary": "Up to INR 50 lakh for proof of concept",
        "grant_amount": "5000000",
        "stages": ["prototype", "idea"],
        "deadline": str(_today() + timedelta(days=30)),
        "verification_source": "dpiit",
        "url": "https://seedfund.startupindia.gov.in",
        "description": "Financial assistance for proof of concept and prototypes.",
        **extra,
    }


async def _post(client, body: dict, auth: AdminAuth) -> dict:
    resp = await client.post(OP, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _patch(client, oid: str, body: dict, auth: AdminAuth):
    return await client.patch(f"{OP}/{oid}", json={**REASON, **body}, headers=auth.headers)


async def _count(db: AsyncSession) -> int:
    return int(await db.scalar(select(func.count()).select_from(Opportunity)) or 0)


async def _audit_total(db: AsyncSession) -> int:
    return int(
        await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.target_type == "opportunity")
        )
        or 0
    )


async def _set_deadline(db: AsyncSession, oid: str, days: int) -> None:
    await db.execute(
        update(Opportunity)
        .where(Opportunity.id == uuid.UUID(oid))
        .values(deadline=_today() + timedelta(days=days))
    )
    await db.commit()


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", OP, None),
    ("POST", OP, _opp()),
    ("GET", f"{OP}/{_ID}", None),
    ("PATCH", f"{OP}/{_ID}", {**REASON, "name": "Other name"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")

    # Analyst: read only.
    assert (await client.get(OP, headers=analyst.headers)).status_code == 200
    resp = await client.post(OP, json=_opp(), headers=analyst.headers)
    assert resp.status_code == 403
    assert await _count(db_session) == 0

    # Support: create and edit a draft, send it for review.
    made = await _post(client, _opp(), support)
    assert made["created_by"]["id"] == str((await user_by_email(db_session, support.email)).id)
    for auth in (analyst, support, manager):
        resp = await client.get(f"{OP}/{made['id']}", headers=auth.headers)
        assert resp.status_code == 200
    resp = await _patch(client, made["id"], {"name": "Renamed scheme"}, analyst)
    assert resp.status_code == 403
    resp = await _patch(client, made["id"], {"status": "under_review"}, support)
    assert resp.status_code == 200, resp.text

    # Support cannot make it live, pause or archive it.
    for target in ("active", "archived"):
        resp = await _patch(client, made["id"], {"status": target}, support)
        assert resp.status_code == 403, target
    # Manager can.
    resp = await _patch(client, made["id"], {"status": "active"}, manager)
    assert resp.status_code == 200 and resp.json()["status"] == "active"

    # A live listing: support can no longer edit it at all.
    for body in ({"name": "Sneaky edit"}, {"status": "paused"}):
        resp = await _patch(client, made["id"], body, support)
        assert resp.status_code == 403, body
    resp = await _patch(client, made["id"], {"name": "Manager edit"}, manager)
    assert resp.status_code == 200
    # Denied attempts did not change the row or write an audit row.
    acts = [e.action for e in await events(db_session, "opportunity.updated")]
    assert len(acts) == 3  # under_review, active, manager edit


# ----------------------------------------------------------------- create


async def test_create_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    body = await _post(client, _opp(provider="  Startup India  "), support)
    assert body["reference"].startswith(f"OPP-{datetime.now(UTC).year}-")
    assert body["stages"] == ["idea", "prototype"]  # stored in stage order
    assert body["status"] == "draft" and body["currency"] == "INR"
    assert body["provider"] == "Startup India"
    assert body["grant_amount"] == "5000000.00"
    assert body["is_expired"] is False
    assert len(body["history"]) == 1

    [row] = await events(db_session, "opportunity.created")
    assert row.category == "admin_action" and row.permission == "opportunities.edit"
    assert row.target_type == "opportunity" and str(row.target_id) == body["id"]
    assert row.reason == REASON["reason"]
    after = row.after_state or {}
    assert after["reference"] == body["reference"]
    assert after["stages"] == ["idea", "prototype"]
    assert after["grant_amount"] == "5000000.00"  # same form as later rows
    assert after["description_length"] == len(_opp()["description"])
    assert "description" not in after

    # Straight to review is allowed; minimal body works.
    minimal = {
        **REASON,
        "name": "Kerala Startup Mission Grant",
        "category": "state_seed_fund",
        "support_summary": "Idea grant",
        "stages": ["idea"],
        "verification_source": "state_government",
        "status": "under_review",
    }
    other = await _post(client, minimal, support)
    assert other["status"] == "under_review" and other["deadline"] is None
    assert other["reference"] != body["reference"]


async def test_create_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    bad: list[dict[str, Any]] = [
        {"reason": "no"},
        {"name": "X"},
        {"name": "x" * 201},
        {"support_summary": "   "},
        {"category": "lottery"},
        {"verification_source": "self"},
        {"url": "http://example.com"},
        {"url": "https://"},
        {"url": "javascript:alert(1)"},
        {"currency": "inr"},
        {"currency": "RUPEE"},
        {"grant_amount": "-1"},
        {"grant_amount": "1.234"},
        {"stages": []},
        {"stages": ["idea", "idea"]},
        {"stages": ["unicorn"]},
        {"description": "d" * 4001},
        {"deadline": str(_today() - timedelta(days=1))},
        {"status": "active"},
        {"status": "archived"},
        # server-owned fields
        {"id": str(uuid.uuid4())},
        {"reference": "OPP-2026-AAAAAA"},
        {"created_by": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"updated_at": "2026-01-01T00:00:00Z"},
        {"is_expired": True},
        {"referred_count": 5},
    ]
    for extra in bad:
        resp = await client.post(OP, json=_opp(**extra), headers=support.headers)
        assert resp.status_code == 422, (extra, resp.text)
    for missing in ("name", "category", "support_summary", "stages", "verification_source"):
        body = _opp()
        body.pop(missing)
        resp = await client.post(OP, json=body, headers=support.headers)
        assert resp.status_code == 422, missing
    assert await _count(db_session) == 0
    assert await _audit_total(db_session) == 0
    # Deadline today is fine.
    await _post(client, _opp(deadline=str(_today())), support)


# ----------------------------------------------------------------- update


async def test_status_moves(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    made = await _post(client, _opp(), manager)
    oid = made["id"]

    # Not allowed from draft.
    resp = await _patch(client, oid, {"status": "paused"}, manager)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    # draft -> active (manager may skip review), active -> paused -> active.
    for target in ("active", "paused", "active"):
        resp = await _patch(client, oid, {"status": target}, manager)
        assert resp.status_code == 200, (target, resp.text)
    # active -> draft is not a move.
    resp = await _patch(client, oid, {"status": "draft"}, manager)
    assert resp.status_code == 409
    # Archive: its own action, final.
    resp = await _patch(client, oid, {"status": "archived"}, manager)
    assert resp.status_code == 200
    [arch] = await events(db_session, "opportunity.archived")
    assert arch.target_field == "status" and arch.permission == "opportunities.publish"
    assert (arch.before_state or {})["status"] == "active"
    for body in ({"status": "active"}, {"name": "Revived"}):
        resp = await _patch(client, oid, body, manager)
        assert resp.status_code == 409, body
    detail = (await client.get(f"{OP}/{oid}", headers=manager.headers)).json()
    assert [h["action"] for h in detail["history"]][:2] == [
        "opportunity.archived",
        "opportunity.updated",
    ]


async def test_deadline_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    made = await _post(client, _opp(), manager)
    oid = made["id"]
    # Setting a past deadline is refused.
    resp = await _patch(client, oid, {"deadline": str(_today() - timedelta(days=2))}, manager)
    assert resp.status_code == 422
    # A draft whose deadline passed cannot be made live ...
    await _set_deadline(db_session, oid, -3)
    resp = await _patch(client, oid, {"status": "active"}, manager)
    assert resp.status_code == 422
    assert resp.json()["error"]["details"][0]["loc"] == ["body", "deadline"]
    # ... unless a new deadline comes with it, or the deadline is cleared.
    resp = await _patch(
        client,
        oid,
        {"status": "active", "deadline": str(_today() + timedelta(days=10))},
        manager,
    )
    assert resp.status_code == 200 and resp.json()["is_expired"] is False
    # A live listing past its deadline shows as expired (computed).
    await _set_deadline(db_session, oid, -1)
    detail = (await client.get(f"{OP}/{oid}", headers=manager.headers)).json()
    assert detail["status"] == "active" and detail["is_expired"] is True
    # Pausing it is still fine; re-activating needs a new deadline.
    assert (await _patch(client, oid, {"status": "paused"}, manager)).status_code == 200
    assert (await _patch(client, oid, {"status": "active"}, manager)).status_code == 422
    resp = await _patch(client, oid, {"status": "active", "deadline": None}, manager)
    assert resp.status_code == 200 and resp.json()["deadline"] is None


async def test_update_fields_audit_and_validation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    made = await _post(client, _opp(), support)
    oid = made["id"]
    resp = await _patch(
        client,
        oid,
        {"stages": ["growth", "early_revenue"], "grant_amount": None, "currency": "USD"},
        support,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["stages"] == ["early_revenue", "growth"] and body["grant_amount"] is None
    [upd] = await events(db_session, "opportunity.updated")
    assert upd.target_field == "currency,grant_amount,stages"
    assert (upd.before_state or {})["grant_amount"] == "5000000.00"
    assert (upd.after_state or {})["stages"] == ["early_revenue", "growth"]
    assert upd.permission == "opportunities.edit"

    # Same-length new description is still a change; same text is not.
    same_len = "x" * len(_opp()["description"])
    resp = await _patch(client, oid, {"description": same_len}, support)
    assert resp.status_code == 200
    resp = await _patch(client, oid, {"description": same_len}, support)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    resp = await _patch(client, oid, {"currency": "USD"}, support)
    assert resp.status_code == 409

    before = await _audit_total(db_session)
    bad: list[dict[str, Any]] = [
        {},
        {"name": None},
        {"category": None},
        {"stages": None},
        {"status": None},
        {"support_summary": None},
        {"url": "ftp://files.example.com"},
        {"stages": []},
        {"id": str(uuid.uuid4())},
        {"reference": "OPP-2026-ZZZZZZ"},
        {"created_by": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"updated_at": "2026-01-01T00:00:00Z"},
        {"is_expired": False},
    ]
    for extra in bad:
        resp = await _patch(client, oid, extra, support)
        assert resp.status_code == 422, (extra, resp.text)
    resp = await client.patch(f"{OP}/{oid}", json={"name": "No reason"}, headers=support.headers)
    assert resp.status_code == 422
    assert await _audit_total(db_session) == before
    # Optional fields can be cleared.
    resp = await _patch(client, oid, {"url": None, "provider": None}, support)
    assert resp.status_code == 200 and resp.json()["url"] is None

    missing = uuid.uuid4()
    assert (await client.get(f"{OP}/{missing}", headers=support.headers)).status_code == 404
    resp = await _patch(client, str(missing), {"name": "Ghost"}, support)
    assert resp.status_code == 404
    assert (await client.get(f"{OP}/not-a-uuid", headers=support.headers)).status_code == 422


# ----------------------------------------------------------------- list


async def test_list_filters_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    a = await _post(client, _opp(name="Alpha Grant"), manager)
    b = await _post(
        client,
        _opp(
            name="Beta Accelerator",
            category="global_accelerator",
            provider="Y Combinator",
            stages=["growth"],
            verification_source="partner",
        ),
        manager,
    )
    c = await _post(client, _opp(name="Gamma Incubator", category="regional_incubator"), manager)
    for oid in (a["id"], b["id"]):
        assert (await _patch(client, oid, {"status": "active"}, manager)).status_code == 200
    await _set_deadline(db_session, a["id"], -1)

    async def ids(**params) -> list[str]:
        resp = await client.get(OP, params=params, headers=analyst.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids() == [c["id"], b["id"], a["id"]]  # newest first
    assert set(await ids(status="active")) == {a["id"], b["id"]}
    assert await ids(category="global_accelerator") == [b["id"]]
    assert await ids(verification_source="partner") == [b["id"]]
    assert await ids(stage="growth") == [b["id"]]
    assert set(await ids(stage="idea")) == {a["id"], c["id"]}
    assert await ids(expired="true") == [a["id"]]
    assert set(await ids(expired="false")) == {b["id"], c["id"]}
    assert await ids(q="combinator") == [b["id"]]
    assert await ids(q=b["reference"].lower()) == [b["id"]]
    assert await ids(q=c["id"]) == [c["id"]]
    assert await ids(q="100%") == []

    page = (await client.get(OP, params={"limit": 1}, headers=analyst.headers)).json()
    assert page["total"] == 3 and len(page["items"]) == 1
    assert page["counts"] == {
        "draft": 1,
        "under_review": 0,
        "active": 2,
        "paused": 0,
        "archived": 0,
        "expired": 1,
    }
    for params in ({"status": "expired"}, {"limit": 0}, {"limit": 101}, {"q": "q" * 101}):
        resp = await client.get(OP, params=params, headers=analyst.headers)
        assert resp.status_code == 422, params
