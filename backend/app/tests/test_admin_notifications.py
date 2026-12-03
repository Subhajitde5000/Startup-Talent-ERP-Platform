"""Step 15q: admin notifications (/admin/notifications, /read-all).

Covers 401 / user-token rejection; the feed is worked out on request from
the earlier steps' tables, one item per source and state with a count and
no names, emails or ids; what each level sees (system and compliance for
everyone, queues and security from support, approvals from manager, audit
export approvals super admin only and never your own request); the tab
filter and the per-tab counts; the 15l in-app switches (approvals, SLA
breaches and maintenance can be switched off, security and escalations
cannot); "Mark all read" (server time, own row only, audited, a later
change is unread again, another admin is unaffected); mass assignment on
the read-all body (every field rejected).

There is no organization here: notifications are per admin, and the only
write touches the caller's own preferences row.
"""

import uuid
from datetime import datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.compliance_ops import ComplianceIncident
from app.models.platform_config import AdminPreferences
from app.models.support import TicketStatus
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.insights_helpers import (
    SECRET_EMAIL,
    SECRET_NAME,
    case_due_in,
    dpia_in_review,
    export_request,
    firing_alert,
    now,
    overdue_case,
    overdue_data_request,
    secret_user,
    security_alert,
)
from app.tests.moderation_helpers import events, user_by_email
from app.tests.support_helpers import ticket_row
from app.tests.verification_helpers import make_verification

NO = f"{ADMIN}/notifications"
READ_ALL = f"{NO}/read-all"


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


async def _feed(client: AsyncClient, auth: AdminAuth, **params: str) -> dict:
    resp = await client.get(NO, headers=auth.headers, params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _id(db: AsyncSession, auth: AdminAuth):  # noqa: ANN202
    return (await user_by_email(db, auth.email)).id


def _keys(body: dict) -> set[str]:
    return {i["key"] for i in body["items"]}


async def _everything(db: AsyncSession, requester_id) -> None:
    """One source per tab."""
    user = await secret_user(db)
    await firing_alert(db)  # system
    await overdue_data_request(db, user)  # compliance
    await overdue_case(db)  # queues
    await security_alert(db)  # security
    await dpia_in_review(db)  # approvals (manager)
    await export_request(db, requester_id)  # approvals (super, not the requester)


# ---------------------------------------------------------------- access


@pytest.mark.parametrize(("method", "path"), [("GET", NO), ("POST", READ_ALL)])
async def test_requires_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str
) -> None:
    assert (await client.request(method, path)).status_code == 401
    user = await normal_user_headers(client, db_session, "member@example.com")
    assert (await client.request(method, path, headers=user)).status_code == 401


async def test_empty_feed(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    body = await _feed(client, analyst)
    assert body["items"] == [] and body["unread"] == 0 and body["read_at"] is None
    assert body["counts"] == {
        "all": 0,
        "approvals": 0,
        "queues": 0,
        "system": 0,
        "security": 0,
        "compliance": 0,
    }


# ---------------------------------------------------------------- levels


async def test_each_level_sees_its_tabs(client: AsyncClient, db_session: AsyncSession) -> None:
    requester = await _admin(client, db_session, "super_admin", "-requester")
    await _everything(db_session, await _id(db_session, requester))
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    other_super = await _admin(client, db_session, "super_admin")

    base = {"system.alerts.critical", "compliance.data_requests.overdue"}
    ops = base | {"queues.moderation.breached", "security.alerts.high"}
    approvals = ops | {"approvals.dpia"}
    assert _keys(await _feed(client, analyst)) == base
    assert _keys(await _feed(client, support)) == ops
    assert _keys(await _feed(client, manager)) == approvals
    assert _keys(await _feed(client, other_super)) == approvals | {"approvals.audit_exports"}
    # Never your own export request: it needs a second super admin.
    assert _keys(await _feed(client, requester)) == approvals


async def test_items_are_counts_without_personal_data(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    await overdue_case(db_session)
    await overdue_case(db_session, hours_late=5)
    await security_alert(db_session)
    resp = await client.get(NO, headers=support.headers)
    assert resp.status_code == 200
    assert SECRET_NAME not in resp.text and SECRET_EMAIL not in resp.text
    item = next(i for i in resp.json()["items"] if i["key"] == "queues.moderation.breached")
    assert item["count"] == 2 and item["severity"] == "critical"
    assert item["link"] == "/admin/moderation" and item["unread"] is True
    assert "2 moderation cases are past SLA" == item["title"]
    # occurred_at: when the latest of them breached (2 hours ago).
    occurred = datetime.fromisoformat(item["occurred_at"].replace("Z", "+00:00"))
    assert abs(occurred - (now() - timedelta(hours=2))) < timedelta(minutes=1)


async def test_severity_order_and_at_risk(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    await security_alert(db_session, severity="low")  # medium item
    await overdue_case(db_session)  # critical
    # Normal priority has a 72 h window (moderation 15b): 2 h left is at risk.
    await case_due_in(db_session, 2)
    body = await _feed(client, support)
    severities = [i["severity"] for i in body["items"]]
    assert severities == sorted(severities, key=["critical", "medium", "low"].index)
    assert {"queues.moderation.at_risk", "security.alerts.other"} <= _keys(body)


async def test_category_filter_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    await overdue_case(db_session)
    await security_alert(db_session)
    await firing_alert(db_session)
    body = await _feed(client, support, category="security")
    assert _keys(body) == {"security.alerts.high"}
    assert body["counts"]["all"] == 3
    assert body["counts"]["security"] == body["counts"]["queues"] == body["counts"]["system"] == 1
    bad = await client.get(NO, headers=support.headers, params={"category": "payments"})
    assert bad.status_code == 422


# ---------------------------------------------------------------- 15l switches


async def test_in_app_switches(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    await overdue_case(db_session)
    await firing_alert(db_session)
    await dpia_in_review(db_session)
    await security_alert(db_session)
    off = {
        "notifications": {
            "sla_breaches": {"in_app": False},
            "approvals": {"in_app": False},
            "maintenance": {"in_app": False},
        }
    }
    resp = await client.patch(f"{ADMIN}/me/preferences", headers=manager.headers, json=off)
    assert resp.status_code == 200, resp.text
    body = await _feed(client, manager)
    assert _keys(body) == {"security.alerts.high"}
    # Security cannot be switched off (15l locked category).
    locked = {"notifications": {"security": {"in_app": False}}}
    resp = await client.patch(f"{ADMIN}/me/preferences", headers=manager.headers, json=locked)
    assert resp.status_code == 422


# ---------------------------------------------------------------- read-all


async def test_mark_all_read(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    other = await _admin(client, db_session, "support", "-2")
    await overdue_case(db_session)
    await security_alert(db_session, created_at=now() - timedelta(minutes=10))
    assert (await _feed(client, support))["unread"] == 2

    resp = await client.post(READ_ALL, headers=support.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["unread"] == 0 and body["read_at"] is not None
    assert all(not i["unread"] for i in body["items"]) and len(body["items"]) == 2

    support_id = await _id(db_session, support)
    row = (
        await db_session.execute(
            select(AdminPreferences)
            .where(AdminPreferences.admin_id == support_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    assert row.notifications_read_at is not None
    audit = await events(db_session, "admin.notifications.read")
    assert len(audit) == 1
    assert audit[0].actor_id == support_id and audit[0].target_id == support_id
    assert audit[0].permission == "notifications.read"
    assert audit[0].before_state == {"notifications_read_at": None}

    # Another admin's feed is untouched.
    assert (await _feed(client, other))["unread"] == 2

    # Something new afterwards is unread again.
    await security_alert(db_session, severity="critical")
    again = await _feed(client, support)
    assert again["unread"] == 1
    assert [i["key"] for i in again["items"] if i["unread"]] == ["security.alerts.high"]


async def test_mark_all_read_twice_and_with_empty_body(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    analyst = await _admin(client, db_session, "analyst")
    first = await client.post(READ_ALL, headers=analyst.headers, json={})
    assert first.status_code == 200, first.text
    second = await client.post(READ_ALL, headers=analyst.headers)
    assert second.status_code == 200
    assert second.json()["read_at"] >= first.json()["read_at"]
    assert len(await events(db_session, "admin.notifications.read")) == 2


@pytest.mark.parametrize(
    "body",
    [
        {"read_at": "2020-01-01T00:00:00Z"},
        {"notifications_read_at": "2099-01-01T00:00:00Z"},
        {"admin_id": "00000000-0000-4000-8000-000000000001"},
        {"unread": 0},
    ],
)
async def test_read_all_rejects_every_field(
    client: AsyncClient, db_session: AsyncSession, body: dict
) -> None:
    support = await _admin(client, db_session, "support")
    resp = await client.post(READ_ALL, headers=support.headers, json=body)
    assert resp.status_code == 422, resp.text
    row = await db_session.scalar(
        select(AdminPreferences).where(AdminPreferences.admin_id == await _id(db_session, support))
    )
    assert row is None
    assert await events(db_session, "admin.notifications.read") == []


async def test_read_all_cannot_touch_another_admin(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    victim = await _admin(client, db_session, "manager")
    victim_id = await _id(db_session, victim)
    resp = await client.post(READ_ALL, headers=support.headers, json={"admin_id": str(victim_id)})
    assert resp.status_code == 422
    resp = await client.post(f"{READ_ALL}?admin_id={victim_id}", headers=support.headers)
    assert resp.status_code == 200
    row = await db_session.scalar(
        select(AdminPreferences).where(AdminPreferences.admin_id == victim_id)
    )
    assert row is None


# ---------------------------------------------------------------- more sources


async def test_support_and_verification_breaches(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    requester = await secret_user(db_session)
    await ticket_row(db_session, requester, sla_target_at=now() - timedelta(hours=1))
    # Waiting on the requester pauses the SLA (15h): not a breach.
    await ticket_row(
        db_session,
        requester,
        status=TicketStatus.pending,
        sla_target_at=now() - timedelta(hours=1),
    )
    await make_verification(db_session, user=requester, submitted_at=now() - timedelta(hours=50))
    items = {i["key"]: i for i in (await _feed(client, support))["items"]}
    assert items["queues.support.breached"]["count"] == 1
    assert items["queues.verifications.breached"]["count"] == 1
    assert items["queues.verifications.breached"]["link"] == "/admin/verifications"


async def test_regulator_clock(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")

    def incident(ref: str, due_in: timedelta, notified: bool = False) -> ComplianceIncident:
        return ComplianceIncident(
            id=uuid.uuid4(),
            reference=ref,
            incident_type="personal_data_breach",
            severity="high",
            aware_at=now() - timedelta(hours=72) + due_in,
            status="investigating",
            notification_required=True,
            notification_clock_due=now() + due_in,
            regulator_notified_at=now() if notified else None,
        )

    db_session.add_all(
        [
            incident("INC-1", timedelta(hours=10)),
            incident("INC-2", timedelta(hours=-2)),
            incident("INC-3", timedelta(hours=50)),
            incident("INC-4", timedelta(hours=5), notified=True),
        ]
    )
    await db_session.commit()
    items = {i["key"]: i for i in (await _feed(client, analyst))["items"]}
    assert items["compliance.incidents.clock_urgent"]["count"] == 2
    assert items["compliance.incidents.clock_urgent"]["severity"] == "critical"
    assert items["compliance.incidents.clock_running"]["count"] == 1
