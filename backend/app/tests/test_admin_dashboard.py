"""Step 15q: admin dashboard (GET /admin/dashboard).

Covers 401 / user-token rejection; the totals every level sees (users and
new users, open jobs, verified organizations hiring, open tasks and those
near or past their SLA, the member role split); the queue cards
(verifications by audience, moderation, support, data requests: counts,
assigned to me, breached / at risk, next due); the next tasks (null for
analysts; for support and above only items assigned to you or to nobody,
soonest due first, at most five; AI reviews only for managers); the alert
strip (critical and medium notifications the caller may see); the service
health cards from 15m; the activity feed (platform-wide for managers and
above, own actions otherwise); "—" cards listed as unavailable; no name or
email in the analyst view.

Read-only and platform-wide: there is no organization scope or body.
"""

import uuid
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job import JobStatus
from app.models.organization import OrgType
from app.models.user import UserRole
from app.models.verification import VerificationType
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
    firing_alert,
    overdue_case,
    secret_user,
    service,
)
from app.tests.moderation_helpers import make_job, user_by_email
from app.tests.verification_helpers import make_org, make_user, make_verification

DASH = f"{ADMIN}/dashboard"


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


async def _get(client: AsyncClient, auth: AdminAuth) -> dict:
    resp = await client.get(DASH, headers=auth.headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _card(body: dict, key: str) -> dict:
    return next(c for c in body["queues"] if c["key"] == key)


async def test_requires_admin_token(client: AsyncClient, db_session: AsyncSession) -> None:
    assert (await client.get(DASH)).status_code == 401
    user = await normal_user_headers(client, db_session, "member@example.com")
    assert (await client.get(DASH, headers=user)).status_code == 401


async def test_empty_platform(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    body = await _get(client, analyst)
    assert body["next_up"] is None
    assert body["alerts"] == [] and body["services"] == [] and body["services_total"] == 0
    assert body["unavailable"] == ["platform_volume", "payouts"]
    assert body["kpis"]["open_jobs"] == 0 and body["kpis"]["open_tasks"] == 0
    assert [c["key"] for c in body["queues"]] == [
        "verifications_startup",
        "verifications_mentor",
        "verifications_investor",
        "verifications_employer",
        "verifications_other",
        "moderation",
        "support",
        "data_requests",
    ]
    assert all(c["count"] == 0 for c in body["queues"])
    assert [r["role"] for r in body["role_distribution"]] == [
        "jobseeker",
        "startup",
        "investor",
        "mentor",
        "employer",
    ]


async def test_totals(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    old = datetime.now(UTC) - timedelta(days=60)
    await make_user(db_session, "old@example.com", roles=(UserRole.mentor,), created_at=old)
    await make_user(db_session, "new@example.com", roles=(UserRole.jobseeker,), created_at=None)
    verified = await make_org(db_session, "Verified Co")
    verified.verified_at = datetime.now(UTC)
    unverified = await make_org(db_session, "Unverified Co")
    await db_session.commit()
    await make_job(db_session, verified)
    await make_job(db_session, verified, title="Second")
    await make_job(db_session, unverified)
    await make_job(db_session, verified, status=JobStatus.draft)
    await make_job(db_session, verified, deleted=True)

    body = await _get(client, analyst)
    kpis = body["kpis"]
    # The analyst admin account counts as a user too (not deleted).
    assert kpis["platform_users"] == 3 and kpis["new_users_7d"] == 2
    assert kpis["open_jobs"] == 3 and kpis["verified_employers_hiring"] == 1
    roles = {r["role"]: r for r in body["role_distribution"]}
    assert roles["mentor"]["count"] == 1 and roles["jobseeker"]["count"] == 1
    assert roles["mentor"]["pct"] == 50.0


async def test_queue_cards(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    me = (await user_by_email(db_session, support.email)).id
    await overdue_case(db_session, assigned_to=me)
    await case_due_in(db_session, 2)  # at risk (normal priority: 72 h window)
    await case_due_in(db_session, 20)
    startup = await make_org(db_session, "Seed Startup", type=OrgType.startup)
    mentor = await make_user(db_session, "mentor@example.com", roles=(UserRole.mentor,))
    await make_verification(db_session, org=startup, vtype=VerificationType.company)
    await make_verification(
        db_session,
        user=mentor,
        vtype=VerificationType.mentor,
        submitted_at=datetime.now(UTC) - timedelta(hours=60),
    )
    await make_verification(db_session, user=mentor, vtype=VerificationType.identity)

    body = await _get(client, support)
    mod = _card(body, "moderation")
    assert mod["count"] == 3 and mod["assigned_to_me"] == 1
    assert mod["breached"] == 1 and mod["at_risk"] == 1
    assert mod["next_due_at"] is not None and mod["target_hours"] == 72.0
    assert _card(body, "verifications_startup")["count"] == 1
    mentors = _card(body, "verifications_mentor")
    assert mentors["count"] == 1 and mentors["breached"] == 1
    assert mentors["assigned_to_me"] is None and mentors["target_hours"] == 48.0
    assert _card(body, "verifications_other")["count"] == 1
    assert body["kpis"]["open_tasks"] == 6
    assert body["kpis"]["open_tasks_near_sla"] == 3


async def test_next_up_by_level(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")
    other = await _admin(client, db_session, "support", "-2")
    me = (await user_by_email(db_session, support.email)).id
    them = (await user_by_email(db_session, other.email)).id
    mine = await overdue_case(db_session, assigned_to=me, hours_late=1)
    free = await overdue_case(db_session, hours_late=3)
    theirs = await overdue_case(db_session, assigned_to=them, hours_late=5)

    assert (await _get(client, analyst))["next_up"] is None
    items = (await _get(client, support))["next_up"]
    ids = [i["id"] for i in items]
    assert ids == [str(free.id), str(mine.id)]  # soonest due first
    assert str(theirs.id) not in ids
    first = items[0]
    assert first["kind"] == "moderation_case" and first["assigned_to_me"] is False
    assert first["link"] == f"/admin/moderation/{free.id}"
    assert items[1]["assigned_to_me"] is True


async def test_next_up_caps_at_five(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    for h in range(7):
        await overdue_case(db_session, hours_late=h + 1)
    assert len((await _get(client, support))["next_up"]) == 5


async def test_alerts_follow_level(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")
    await overdue_case(db_session)
    await firing_alert(db_session)
    assert [a["key"] for a in (await _get(client, analyst))["alerts"]] == ["system.alerts.critical"]
    keys = {a["key"] for a in (await _get(client, support))["alerts"]}
    assert keys == {"system.alerts.critical", "queues.moderation.breached"}


async def test_services(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    for i in range(8):
        await service(db_session, f"svc-{i}", tier=1 + i % 3)
    body = await _get(client, analyst)
    assert body["services_total"] == 8 and len(body["services"]) == 6
    tiers = [s["tier"] for s in body["services"]]
    assert tiers == sorted(tiers)
    assert {"service_key", "status", "open_alerts"} <= set(body["services"][0])


async def test_activity_scope(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    # Each admin writes one audit event of their own.
    for auth in (support, manager):
        resp = await client.post(f"{ADMIN}/notifications/read-all", headers=auth.headers)
        assert resp.status_code == 200
    own = (await _get(client, support))["activity"]
    assert own["scope"] == "own"
    assert {i["actor_name"] for i in own["items"]} == {
        (await user_by_email(db_session, support.email)).display_name
    }
    platform = (await _get(client, manager))["activity"]
    assert platform["scope"] == "platform"
    names = {i["actor_name"] for i in platform["items"]}
    assert len(names) >= 2 and len(platform["items"]) <= 8


async def test_analyst_view_has_no_personal_data(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    analyst = await _admin(client, db_session, "analyst")
    await secret_user(db_session)
    await overdue_case(db_session)
    await make_verification(
        db_session,
        user=await make_user(db_session, f"x{uuid.uuid4().hex[:4]}@example.com"),
        applicant_name=SECRET_NAME,
    )
    resp = await client.get(DASH, headers=analyst.headers)
    assert resp.status_code == 200
    assert SECRET_NAME not in resp.text and SECRET_EMAIL not in resp.text


async def test_next_up_verification_link(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    mentor = await make_user(db_session, "m2@example.com", roles=(UserRole.mentor,))
    v = await make_verification(db_session, user=mentor, vtype=VerificationType.mentor)
    items = (await _get(client, support))["next_up"]
    assert [i["kind"] for i in items] == ["verification"]
    assert items[0]["link"] == f"/admin/verifications/mentor/{v.id}"
    assert items[0]["target_hours"] == 48.0


def test_openapi_schema_names_do_not_collide() -> None:
    """15q schemas keep their own names, so the generated frontend types keep
    the startup dashboard's ``DashboardActivityItem`` unprefixed."""
    from app.main import create_app

    schemas = create_app().openapi()["components"]["schemas"]
    assert "DashboardActivityItem" in schemas
    for name in (
        "AdminDashboard",
        "AdminActivityItem",
        "AdminActivityFeed",
        "AdminAnalytics",
        "AdminNotificationPage",
    ):
        assert name in schemas
    assert not [n for n in schemas if n.startswith("app__schemas__admin_insights")]
