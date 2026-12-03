"""Step 15q: admin analytics (GET /admin/analytics).

Covers 401 / user-token rejection; the range values (unknown -> 422) and
their boundaries (India time, financial quarters and year April-March,
previous period of the same length); the KPIs (registered, verified
startups and mentors, active in 28 days, activation within 7 days, M3
retention); the per-role funnel and each role's first key action (activity
events, an investor firm's saved search made after joining, a mentorship
that started); insights only with at least 10 cases in both periods; the
section figures; every level gets the same anonymous totals; the per-admin
rate limit (429).

Read-only and platform-wide: there is no organization scope or body.
"""

from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.activity import ActivityEvent
from app.models.investor_search import SavedSearch
from app.models.mentorship import Mentorship, MentorshipStatus
from app.models.organization import OrgRole, OrgType
from app.models.user import ReviewState, User, UserRole
from app.schemas.admin_insights import AdminAnalyticsRange
from app.services.admin_analytics_service import IST, period
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.verification_helpers import make_org, make_user

AN = f"{ADMIN}/analytics"


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


async def _get(client: AsyncClient, auth: AdminAuth, range_: str = "30-days") -> dict:
    resp = await client.get(AN, headers=auth.headers, params={"range": range_})
    assert resp.status_code == 200, resp.text
    return resp.json()


def _ago(days: float) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


async def _member(
    db: AsyncSession,
    email: str,
    role: UserRole,
    *,
    days_ago: float = 10,
    onboarded: bool = False,
    verified: bool = False,
    last_active_days: float | None = None,
) -> User:
    user = await make_user(db, email, roles=(role,), created_at=_ago(days_ago))
    user.onboarding_step = "completed" if onboarded else "profile"
    user.verification = ReviewState.verified if verified else ReviewState.unverified
    user.last_active_at = _ago(last_active_days) if last_active_days is not None else None
    await db.commit()
    return user


async def _event(db: AsyncSession, user: User, event_type: str, days_ago: float) -> None:
    db.add(
        ActivityEvent(
            user_id=user.id,
            event_type=event_type,
            summary="Something happened",
            created_at=_ago(days_ago),
        )
    )
    await db.commit()


# ---------------------------------------------------------------- access


async def test_requires_admin_token(client: AsyncClient, db_session: AsyncSession) -> None:
    assert (await client.get(AN)).status_code == 401
    user = await normal_user_headers(client, db_session, "member@example.com")
    assert (await client.get(AN, headers=user)).status_code == 401


async def test_range_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    for bad in ("365-days", "", "this-week"):
        resp = await client.get(AN, headers=analyst.headers, params={"range": bad})
        assert resp.status_code == 422, bad
    body = (await client.get(AN, headers=analyst.headers)).json()
    assert body["range"] == "30-days"  # default
    assert body["unavailable"] == ["platform_volume"]


async def test_rate_limited(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, settings
) -> None:
    monkeypatch.setattr(settings, "ADMIN_ANALYTICS_LIMIT", 2)
    analyst = await _admin(client, db_session, "analyst")
    for _ in range(2):
        assert (await client.get(AN, headers=analyst.headers)).status_code == 200
    resp = await client.get(AN, headers=analyst.headers)
    assert resp.status_code == 429
    # The limit is per admin.
    other = await _admin(client, db_session, "analyst", "-2")
    assert (await client.get(AN, headers=other.headers)).status_code == 200


# ---------------------------------------------------------------- periods


def _ist(y: int, m: int, d: int, h: int = 0, mi: int = 0) -> datetime:
    return datetime(y, m, d, h, mi, tzinfo=IST).astimezone(UTC)


def test_rolling_periods() -> None:
    now = datetime(2026, 11, 28, 6, 0, tzinfo=UTC)
    previous, start, end = period(AdminAnalyticsRange.last_7_days, now)
    assert end == now and start == now - timedelta(days=7)
    assert previous == now - timedelta(days=14)


@pytest.mark.parametrize(
    ("now", "quarter", "year"),
    [
        # 28 Nov 2026, 11:30 IST: Q3 of FY 2026-27.
        (_ist(2026, 11, 28, 11, 30), _ist(2026, 10, 1), _ist(2026, 4, 1)),
        # 15 Feb 2027: Q4 (Jan-Mar) of FY 2026-27.
        (_ist(2027, 2, 15), _ist(2027, 1, 1), _ist(2026, 4, 1)),
        # 1 Apr 2027 00:10 IST is still 31 Mar in UTC, but already the new year.
        (_ist(2027, 4, 1, 0, 10), _ist(2027, 4, 1), _ist(2027, 4, 1)),
        # 31 Mar 2027 23:50 IST: last day of FY 2026-27.
        (_ist(2027, 3, 31, 23, 50), _ist(2027, 1, 1), _ist(2026, 4, 1)),
    ],
)
def test_financial_periods(now: datetime, quarter: datetime, year: datetime) -> None:
    previous, start, end = period(AdminAnalyticsRange.this_quarter, now)
    assert start == quarter and end == now and previous == start - (now - start)
    assert period(AdminAnalyticsRange.this_year, now)[1] == year


# ---------------------------------------------------------------- KPIs and funnel


async def test_kpis_and_funnel(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    # Startup: onboarded, verified, first key action 2 days after signing up.
    founder = await _member(
        db_session, "founder@example.com", UserRole.startup, onboarded=True, verified=True
    )
    await _event(db_session, founder, "round_created", days_ago=8)
    # A key event of another role does not count for a startup.
    founder2 = await _member(db_session, "founder2@example.com", UserRole.startup)
    await _event(db_session, founder2, "application_submitted", days_ago=8)
    # Jobseeker: first application 9 days after signing up (not activated).
    seeker = await _member(db_session, "seeker@example.com", UserRole.jobseeker, days_ago=20)
    await _event(db_session, seeker, "application_submitted", days_ago=11)
    # Mentor: a mentorship that started 3 days after signing up.
    mentor = await _member(
        db_session, "mentor@example.com", UserRole.mentor, verified=True, last_active_days=1
    )
    startup = await make_org(db_session, "Mentee Co", type=OrgType.startup)
    startup.verified_at = datetime.now(UTC)
    db_session.add(
        Mentorship(
            mentor_id=mentor.id,
            startup_org_id=startup.id,
            status=MentorshipStatus.active,
            started_on=_ago(7).date(),
        )
    )
    # Investor: their firm saved a search after they joined.
    investor = await _member(db_session, "investor@example.com", UserRole.investor)
    firm = await make_org(
        db_session,
        "Fund One",
        type=OrgType.investor_firm,
        members=((investor, OrgRole.owner),),
    )
    db_session.add(SavedSearch(investor_org_id=firm.id, name="Seed fintech", created_at=_ago(9)))
    # Signed up before the range: not in the funnel.
    await _member(db_session, "old@example.com", UserRole.startup, days_ago=45)
    # Retention cohort (90-180 days ago): one active in 28 days, one not.
    await _member(
        db_session, "kept@example.com", UserRole.jobseeker, days_ago=120, last_active_days=3
    )
    await _member(
        db_session, "gone@example.com", UserRole.jobseeker, days_ago=150, last_active_days=60
    )
    await make_org(db_session, "Unverified Startup", type=OrgType.startup)
    await db_session.commit()

    body = await _get(client, analyst)
    kpis = body["kpis"]
    assert kpis["registered_accounts"] == 9  # 8 members + the analyst
    assert kpis["active_28d"] == 3  # mentor, kept and the signed-in analyst
    assert kpis["verified_startups_pct"] == 50.0 and kpis["verified_mentors_pct"] == 100.0
    # Cohort: founder, founder2, seeker, mentor, investor; activated: founder,
    # mentor (3 days), investor (1 day).
    assert kpis["activation_cohort"] == 5 and kpis["activation_pct"] == 60.0
    assert kpis["retention_m3_cohort"] == 2 and kpis["retention_m3_pct"] == 50.0

    funnel = {row["role"]: row for row in body["funnel"]}
    assert funnel["startup"] == {
        "role": "startup",
        "registered": 2,
        "profile_completed": 1,
        "verified": 1,
        "first_key_action": 1,
    }
    assert funnel["jobseeker"]["registered"] == 1 and funnel["jobseeker"]["first_key_action"] == 1
    assert funnel["mentor"]["first_key_action"] == 1
    assert funnel["investor"]["first_key_action"] == 1
    assert funnel["employer"]["registered"] == 0

    # Nobody signed up in the last 7 days.
    week = await _get(client, analyst, "7-days")
    assert week["kpis"]["activation_cohort"] == 0 and week["kpis"]["activation_pct"] is None


async def test_old_saved_search_is_not_a_first_action(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    analyst = await _admin(client, db_session, "analyst")
    investor = await _member(db_session, "late@example.com", UserRole.investor, days_ago=5)
    firm = await make_org(
        db_session, "Fund Two", type=OrgType.investor_firm, members=((investor, OrgRole.member),)
    )
    db_session.add(SavedSearch(investor_org_id=firm.id, name="Made before", created_at=_ago(20)))
    await db_session.commit()
    funnel = {row["role"]: row for row in (await _get(client, analyst))["funnel"]}
    assert funnel["investor"]["registered"] == 1 and funnel["investor"]["first_key_action"] == 0


async def test_every_level_sees_the_same_totals(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    analyst = await _admin(client, db_session, "analyst")
    owner = await _admin(client, db_session, "super_admin")
    await _member(db_session, "a@example.com", UserRole.startup, verified=True)
    a, b = await _get(client, analyst), await _get(client, owner)
    for body in (a, b):
        body.pop("generated_at"), body.pop("start"), body.pop("end"), body.pop("previous_start")
    assert a == b


# ---------------------------------------------------------------- insights and sections


async def test_insights_need_ten_cases_per_period(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    analyst = await _admin(client, db_session, "analyst")
    for i in range(9):
        await _member(
            db_session, f"now{i}@example.com", UserRole.startup, days_ago=3, verified=True
        )
        await _member(db_session, f"before{i}@example.com", UserRole.startup, days_ago=10)
    assert (await _get(client, analyst, "7-days"))["insights"] == []

    await _member(db_session, "now9@example.com", UserRole.startup, days_ago=3)
    await _member(db_session, "before9@example.com", UserRole.startup, days_ago=10, verified=True)
    insights = (await _get(client, analyst, "7-days"))["insights"]
    assert [i["key"] for i in insights] == ["signup_to_verified"]
    # 90% now (9 of 10) against 10% before (1 of 10).
    assert insights[0]["type"] == "positive"
    assert "90.0%" in insights[0]["text"] and "10.0%" in insights[0]["text"]


async def test_sections(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    await make_org(db_session, "New Startup", type=OrgType.startup, created_at=_ago(3))
    body = await _get(client, analyst)
    sections = {s["key"]: {m["key"]: m for m in s["metrics"]} for s in body["sections"]}
    assert list(sections) == ["startups", "mentors", "investors", "jobs", "marketplace-health"]
    assert sections["startups"]["new_startups"]["value"] == 1
    assert sections["startups"]["new_startups"]["in_range"] is True
    assert sections["startups"]["startup_orgs"]["in_range"] is False
    assert sections["startups"]["verified_startups_pct"]["value"] == 0.0
    # Nothing to divide by: null, never a made-up number.
    assert sections["mentors"]["session_completion_pct"]["value"] is None
    assert sections["mentors"]["verified_mentors_pct"]["value"] is None
