"""Admin analytics (Step 15q): platform totals over a date range.

Anonymous counts and shares only, the same for every admin level (plan
D5). Rate limited per admin (``ADMIN_ANALYTICS_LIMIT`` per
``ADMIN_ANALYTICS_WINDOW_SECONDS``) because one call runs a few dozen
aggregate queries.

Ranges (D7): the last 7 / 30 / 90 days end now; "this quarter" and "this
year" start at midnight India time on the first day of the financial
quarter / year (April to March). Insights compare with the period of the
same length just before ``start``.

Definitions:
- registered: accounts that are not deleted (all time);
- active (28 days): ``users.last_active_at`` in the last 28 days;
- first key action, per role:
  startup  - round_created, mentorship_requested, invite_created or
             data_room_changed activity;
  employer - job_published activity;
  investor - deal_created or shortlist_added activity, or a saved search
             of one of their firms created after they signed up;
  jobseeker- application_submitted activity;
  mentor   - a mentorship of theirs that started (``started_on``);
- activation: of the accounts created in the range, the share whose first
  key action came within 7 days of signing up;
- M3 retention: of the accounts created 90-180 days ago, the share active
  in the last 28 days;
- funnel (accounts created in the range, per role): registered ->
  onboarding completed -> account verified -> first key action (ever).
Insights are left out when either period has fewer than 10 cases.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.exceptions import rate_limited
from app.models.activity import ActivityEvent, ActivityEventType
from app.models.appeal import Dispute
from app.models.data_room_access import DataRoomAccessRequest
from app.models.funding_round import FundingRound, RoundStatus
from app.models.hire import Hire, HireStatus
from app.models.investor_deal import InvestorDeal
from app.models.investor_search import SavedSearch, ShortlistEntry
from app.models.job import Job
from app.models.job_application import JobApplication
from app.models.mentorship import Mentorship, MentorshipStatus
from app.models.moderation import ModerationCase
from app.models.organization import MemberStatus, Organization, OrganizationMember, OrgType
from app.models.session import MentoringSession, SessionStatus
from app.models.support import SupportTicket
from app.models.user import AccountStatus, ReviewState, User, UserRole, UserRoleRow
from app.schemas.admin_insights import (
    AdminAnalytics,
    AdminAnalyticsInsight,
    AdminAnalyticsKpis,
    AdminAnalyticsRange,
    AdminAnalyticsSection,
    AdminAnalyticsSectionKey,
    AdminFunnelRow,
    AdminSectionMetric,
)
from app.services.rate_limiter import rate_limiter

IST = ZoneInfo("Asia/Kolkata")
UNAVAILABLE = ["platform_volume"]
ACTIVE_DAYS = 28
ACTIVATION_DAYS = 7
RETENTION_FROM_DAYS = 90
RETENTION_TO_DAYS = 180
NO_APPLICANT_DAYS = 14
MIN_SAMPLE = 10
_E = ActivityEventType
MEMBER_ROLES = [
    UserRole.startup,
    UserRole.mentor,
    UserRole.investor,
    UserRole.jobseeker,
    UserRole.employer,
]
KEY_EVENTS: dict[UserRole, list[str]] = {
    UserRole.startup: [
        _E.round_created.value,
        _E.mentorship_requested.value,
        _E.invite_created.value,
        _E.data_room_changed.value,
    ],
    UserRole.employer: [_E.job_published.value],
    UserRole.investor: [_E.deal_created.value, _E.shortlist_added.value],
    UserRole.jobseeker: [_E.application_submitted.value],
    UserRole.mentor: [],
}
_ALL_KEY_EVENTS = sorted({e for events in KEY_EVENTS.values() for e in events})
_DAYS = {
    AdminAnalyticsRange.last_7_days: 7,
    AdminAnalyticsRange.last_30_days: 30,
    AdminAnalyticsRange.last_90_days: 90,
}
_ACCEPTED = [MentorshipStatus.active, MentorshipStatus.paused, MentorshipStatus.completed]
_SESSION_FINAL = [SessionStatus.completed, SessionStatus.cancelled, SessionStatus.no_show]


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _ist_midnight(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=IST).astimezone(UTC)


def period(choice: AdminAnalyticsRange, now: datetime) -> tuple[datetime, datetime, datetime]:
    """(previous_start, start, end) for a range; ``end`` is now."""
    if choice in _DAYS:
        start = now - timedelta(days=_DAYS[choice])
    else:
        today = now.astimezone(IST).date()
        if choice == AdminAnalyticsRange.this_year:
            # Financial year: 1 April to 31 March.
            first = date(today.year if today.month >= 4 else today.year - 1, 4, 1)
        else:
            # Financial quarters (Apr-Jun, Jul-Sep, Oct-Dec, Jan-Mar) are the
            # calendar quarters.
            first = date(today.year, 3 * ((today.month - 1) // 3) + 1, 1)
        start = _ist_midnight(first)
    return start - (now - start), start, now


def _pct(part: int, whole: int) -> float | None:
    return round(100 * part / whole, 1) if whole else None


def _in(column: Any, start: datetime, end: datetime) -> ColumnElement[bool]:
    return and_(column >= start, column < end)


async def _count(db: AsyncSession, model: Any, *conds: ColumnElement[bool]) -> int:
    return int(await db.scalar(select(func.count()).select_from(model).where(*conds)) or 0)


def _live_user() -> ColumnElement[bool]:
    return User.status != AccountStatus.deleted


def _has_role(role: UserRole) -> ColumnElement[bool]:
    return (
        select(UserRoleRow.user_id)
        .where(
            UserRoleRow.user_id == User.id,
            UserRoleRow.role == role,
            UserRoleRow.revoked_at.is_(None),
        )
        .exists()
    )


# ------------------------------------------------------------------ cohorts


@dataclass
class _Member:
    created_at: datetime
    roles: set[UserRole]
    onboarded: bool
    verified: bool
    first_action: dict[UserRole, datetime]


async def _cohort(db: AsyncSession, start: datetime, end: datetime) -> dict[uuid.UUID, _Member]:
    """Accounts created in [start, end) with their member roles and the
    time of their first key action per role (if any)."""
    members: dict[uuid.UUID, _Member] = {}
    rows = await db.execute(
        select(User.id, User.created_at, User.onboarding_step, User.verification, UserRoleRow.role)
        .join(UserRoleRow, UserRoleRow.user_id == User.id)
        .where(
            _live_user(),
            _in(User.created_at, start, end),
            UserRoleRow.revoked_at.is_(None),
            UserRoleRow.role.in_(MEMBER_ROLES),
        )
    )
    for uid, created, step, verification, role in rows.all():
        m = members.get(uid)
        if m is None:
            m = members[uid] = _Member(
                _aware(created),
                set(),
                step == "completed",
                str(verification) == ReviewState.verified.value,
                {},
            )
        m.roles.add(UserRole(role))
    if not members:
        return members
    cohort_ids = (
        select(User.id).where(_live_user(), _in(User.created_at, start, end)).scalar_subquery()
    )

    def note(uid: uuid.UUID, role: UserRole, at: datetime | None) -> None:
        m = members.get(uid)
        if m is None or at is None or role not in m.roles:
            return
        at = _aware(at)
        if role not in m.first_action or at < m.first_action[role]:
            m.first_action[role] = at

    events = await db.execute(
        select(ActivityEvent.user_id, ActivityEvent.event_type, func.min(ActivityEvent.created_at))
        .where(
            ActivityEvent.user_id.in_(cohort_ids),
            ActivityEvent.event_type.in_(_ALL_KEY_EVENTS),
        )
        .group_by(ActivityEvent.user_id, ActivityEvent.event_type)
    )
    for event_uid, event_type, first in events.all():
        if event_uid is None:
            continue
        for role, names in KEY_EVENTS.items():
            if event_type in names:
                note(event_uid, role, first)

    searches = await db.execute(
        select(OrganizationMember.user_id, func.min(SavedSearch.created_at))
        .join(SavedSearch, SavedSearch.investor_org_id == OrganizationMember.org_id)
        .join(User, User.id == OrganizationMember.user_id)
        .where(
            OrganizationMember.user_id.in_(cohort_ids),
            OrganizationMember.status == MemberStatus.active,
            SavedSearch.created_at >= User.created_at,
        )
        .group_by(OrganizationMember.user_id)
    )
    for uid, first in searches.all():
        note(uid, UserRole.investor, first)

    started = await db.execute(
        select(Mentorship.mentor_id, func.min(Mentorship.started_on))
        .where(Mentorship.mentor_id.in_(cohort_ids), Mentorship.started_on.is_not(None))
        .group_by(Mentorship.mentor_id)
    )
    for uid, first_day in started.all():
        if first_day is not None:
            note(uid, UserRole.mentor, datetime.combine(first_day, time.min, tzinfo=UTC))
    return members


def _activated(m: _Member) -> bool:
    limit = m.created_at + timedelta(days=ACTIVATION_DAYS)
    return any(at <= limit for at in m.first_action.values())


def _funnel(members: dict[uuid.UUID, _Member]) -> list[AdminFunnelRow]:
    rows = []
    for role in MEMBER_ROLES:
        group = [m for m in members.values() if role in m.roles]
        rows.append(
            AdminFunnelRow(
                role=role.value,
                registered=len(group),
                profile_completed=sum(1 for m in group if m.onboarded),
                verified=sum(1 for m in group if m.verified),
                first_key_action=sum(1 for m in group if role in m.first_action),
            )
        )
    return rows


# ------------------------------------------------------------------ KPIs


async def _verified_startups(db: AsyncSession) -> tuple[int, int]:
    live = (Organization.type == OrgType.startup, Organization.deleted_at.is_(None))
    total = await _count(db, Organization, *live)
    verified = await _count(db, Organization, *live, Organization.verified_at.is_not(None))
    return verified, total


async def _verified_mentors(db: AsyncSession) -> tuple[int, int]:
    mentors = (_live_user(), _has_role(UserRole.mentor))
    total = await _count(db, User, *mentors)
    verified = await _count(db, User, *mentors, User.verification == ReviewState.verified)
    return verified, total


async def _kpis(
    db: AsyncSession,
    now: datetime,
    members: dict[uuid.UUID, _Member],
    startups: tuple[int, int],
    mentors: tuple[int, int],
) -> AdminAnalyticsKpis:
    active_since = now - timedelta(days=ACTIVE_DAYS)
    registered = await _count(db, User, _live_user())
    active = await _count(db, User, _live_user(), User.last_active_at >= active_since)
    retention_cohort = (
        _live_user(),
        _in(
            User.created_at,
            now - timedelta(days=RETENTION_TO_DAYS),
            now - timedelta(days=RETENTION_FROM_DAYS),
        ),
    )
    retained_n = await _count(db, User, *retention_cohort)
    retained = await _count(db, User, *retention_cohort, User.last_active_at >= active_since)
    activated = sum(1 for m in members.values() if _activated(m))
    return AdminAnalyticsKpis(
        registered_accounts=registered,
        verified_startups_pct=_pct(*startups),
        verified_mentors_pct=_pct(*mentors),
        active_28d=active,
        activation_pct=_pct(activated, len(members)),
        activation_cohort=len(members),
        retention_m3_pct=_pct(retained, retained_n),
        retention_m3_cohort=retained_n,
    )


# ------------------------------------------------------------------ insights


async def _session_completion(db: AsyncSession, start: datetime, end: datetime) -> tuple[int, int]:
    """(completed, finished) for sessions scheduled in the period that
    reached a final state."""
    s = MentoringSession
    row = (
        await db.execute(
            select(
                func.count(),
                func.count().filter(s.status == SessionStatus.completed),
            ).where(_in(s.scheduled_at, start, end), s.status.in_(_SESSION_FINAL))
        )
    ).one()
    return int(row[1] or 0), int(row[0] or 0)


async def _no_applicant_jobs(db: AsyncSession, start: datetime, end: datetime) -> tuple[int, int]:
    """(without applicants, judged) for jobs posted in the period at least
    14 days ago: those with no application in their first 14 days."""
    cutoff = min(end, _now() - timedelta(days=NO_APPLICANT_DAYS))
    if cutoff <= start:
        return 0, 0
    jobs = (
        await db.execute(
            select(Job.id, Job.posted_at).where(
                Job.deleted_at.is_(None),
                Job.posted_at.is_not(None),
                _in(Job.posted_at, start, cutoff),
            )
        )
    ).all()
    if not jobs:
        return 0, 0
    first = {
        job_id: _aware(at)
        for job_id, at in (
            await db.execute(
                select(JobApplication.job_id, func.min(JobApplication.created_at))
                .where(JobApplication.job_id.in_([j[0] for j in jobs]))
                .group_by(JobApplication.job_id)
            )
        ).all()
        if at is not None
    }
    window = timedelta(days=NO_APPLICANT_DAYS)
    empty = 0
    for job_id, posted in jobs:
        applied = first.get(job_id)
        if posted is not None and (applied is None or applied > _aware(posted) + window):
            empty += 1
    return empty, len(jobs)


def _verified_share(members: dict[uuid.UUID, _Member]) -> tuple[int, int]:
    return sum(1 for m in members.values() if m.verified), len(members)


def _compare(
    key: str,
    label: str,
    now_pair: tuple[int, int],
    before_pair: tuple[int, int],
    higher_is_better: bool,
) -> AdminAnalyticsInsight | None:
    if now_pair[1] < MIN_SAMPLE or before_pair[1] < MIN_SAMPLE:
        return None
    current = 100 * now_pair[0] / now_pair[1]
    before = 100 * before_pair[0] / before_pair[1]
    diff = round(current - before, 1)
    if diff == 0:
        trend = "unchanged from"
    else:
        trend = f"{'up' if diff > 0 else 'down'} {abs(diff):g} points from"
    good = diff >= 0 if higher_is_better else diff <= 0
    return AdminAnalyticsInsight(
        key=key,
        type="positive" if good else "warning",
        text=f"{label} is {current:.1f}% ({trend} {before:.1f}% in the previous period).",
    )


async def _insights(
    db: AsyncSession,
    previous_start: datetime,
    start: datetime,
    end: datetime,
    members: dict[uuid.UUID, _Member],
) -> list[AdminAnalyticsInsight]:
    before = await _cohort(db, previous_start, start)
    found = [
        _compare(
            "signup_to_verified",
            "Sign-up to verified conversion",
            _verified_share(members),
            _verified_share(before),
            True,
        ),
        _compare(
            "session_completion",
            "Mentoring session completion",
            await _session_completion(db, start, end),
            await _session_completion(db, previous_start, start),
            True,
        ),
        _compare(
            "jobs_without_applicants",
            f"The share of new jobs with no applicant in {NO_APPLICANT_DAYS} days",
            await _no_applicant_jobs(db, start, end),
            await _no_applicant_jobs(db, previous_start, start),
            False,
        ),
    ]
    return [i for i in found if i is not None]


# ------------------------------------------------------------------ sections


Unit = Literal["count", "percent", "hours", "ratio"]


def _m(key: str, label: str, value: float | None, unit: Unit, in_range: bool) -> AdminSectionMetric:
    return AdminSectionMetric(key=key, label=label, value=value, unit=unit, in_range=in_range)


async def _sections(
    db: AsyncSession,
    start: datetime,
    end: datetime,
    startups: tuple[int, int],
    mentors: tuple[int, int],
) -> list[AdminAnalyticsSection]:
    session_done, session_final = await _session_completion(db, start, end)
    requested = await _count(db, Mentorship, _in(Mentorship.created_at, start, end))
    decided = await _count(
        db,
        Mentorship,
        _in(Mentorship.created_at, start, end),
        Mentorship.status != MentorshipStatus.requested,
    )
    accepted = await _count(
        db, Mentorship, _in(Mentorship.created_at, start, end), Mentorship.status.in_(_ACCEPTED)
    )
    access_in_range = _in(DataRoomAccessRequest.created_at, start, end)
    access_decided = await _count(
        db, DataRoomAccessRequest, access_in_range, DataRoomAccessRequest.status != "pending"
    )
    access_approved = await _count(
        db, DataRoomAccessRequest, access_in_range, DataRoomAccessRequest.status == "approved"
    )
    open_jobs = await _count(db, Job, Job.status == "open", Job.deleted_at.is_(None))
    applications = await _count(db, JobApplication, _in(JobApplication.created_at, start, end))
    return [
        AdminAnalyticsSection(
            key=AdminAnalyticsSectionKey.startups,
            metrics=[
                _m("startup_orgs", "Startups", startups[1], "count", False),
                _m("verified_startups_pct", "Verified startups", _pct(*startups), "percent", False),
                _m(
                    "new_startups",
                    "New startups",
                    await _count(
                        db,
                        Organization,
                        Organization.type == OrgType.startup,
                        Organization.deleted_at.is_(None),
                        _in(Organization.created_at, start, end),
                    ),
                    "count",
                    True,
                ),
                _m(
                    "rounds_open",
                    "Open funding rounds",
                    await _count(db, FundingRound, FundingRound.status == RoundStatus.open),
                    "count",
                    False,
                ),
                _m(
                    "rounds_created",
                    "Funding rounds created",
                    await _count(db, FundingRound, _in(FundingRound.created_at, start, end)),
                    "count",
                    True,
                ),
            ],
        ),
        AdminAnalyticsSection(
            key=AdminAnalyticsSectionKey.mentors,
            metrics=[
                _m("mentors", "Mentors", mentors[1], "count", False),
                _m("verified_mentors_pct", "Verified mentors", _pct(*mentors), "percent", False),
                _m(
                    "active_mentorships",
                    "Active mentorships",
                    await _count(db, Mentorship, Mentorship.status == MentorshipStatus.active),
                    "count",
                    False,
                ),
                _m(
                    "sessions_completed",
                    "Sessions completed",
                    await _count(
                        db,
                        MentoringSession,
                        MentoringSession.status == SessionStatus.completed,
                        _in(MentoringSession.completed_at, start, end),
                    ),
                    "count",
                    True,
                ),
                _m(
                    "session_completion_pct",
                    "Session completion",
                    _pct(session_done, session_final),
                    "percent",
                    True,
                ),
            ],
        ),
        AdminAnalyticsSection(
            key=AdminAnalyticsSectionKey.investors,
            metrics=[
                _m(
                    "investor_firms",
                    "Investor firms",
                    await _count(
                        db,
                        Organization,
                        Organization.type == OrgType.investor_firm,
                        Organization.deleted_at.is_(None),
                    ),
                    "count",
                    False,
                ),
                _m(
                    "deals_created",
                    "Deals added to pipelines",
                    await _count(db, InvestorDeal, _in(InvestorDeal.created_at, start, end)),
                    "count",
                    True,
                ),
                _m(
                    "shortlist_added",
                    "Startups shortlisted",
                    await _count(db, ShortlistEntry, _in(ShortlistEntry.created_at, start, end)),
                    "count",
                    True,
                ),
                _m(
                    "data_room_requests",
                    "Data room access requests",
                    await _count(db, DataRoomAccessRequest, access_in_range),
                    "count",
                    True,
                ),
                _m(
                    "data_room_approval_pct",
                    "Data room requests approved",
                    _pct(access_approved, access_decided),
                    "percent",
                    True,
                ),
            ],
        ),
        AdminAnalyticsSection(
            key=AdminAnalyticsSectionKey.jobs,
            metrics=[
                _m("open_jobs", "Open jobs", open_jobs, "count", False),
                _m(
                    "jobs_posted",
                    "Jobs posted",
                    await _count(db, Job, Job.deleted_at.is_(None), _in(Job.posted_at, start, end)),
                    "count",
                    True,
                ),
                _m("applications", "Applications", applications, "count", True),
                _m(
                    "hires",
                    "Hires",
                    await _count(
                        db,
                        Hire,
                        _in(Hire.created_at, start, end),
                        Hire.status != HireStatus.cancelled,
                    ),
                    "count",
                    True,
                ),
            ],
        ),
        AdminAnalyticsSection(
            key=AdminAnalyticsSectionKey.marketplace_health,
            metrics=[
                _m("mentorship_requests", "Mentorship requests", requested, "count", True),
                _m(
                    "mentorship_acceptance_pct",
                    "Mentorship requests accepted",
                    _pct(accepted, decided),
                    "percent",
                    True,
                ),
                _m(
                    "disputes_opened",
                    "Disputes opened",
                    await _count(db, Dispute, _in(Dispute.created_at, start, end)),
                    "count",
                    True,
                ),
                _m(
                    "moderation_cases_opened",
                    "Moderation cases opened",
                    await _count(db, ModerationCase, _in(ModerationCase.created_at, start, end)),
                    "count",
                    True,
                ),
                _m(
                    "support_tickets_opened",
                    "Support tickets opened",
                    await _count(db, SupportTicket, _in(SupportTicket.created_at, start, end)),
                    "count",
                    True,
                ),
            ],
        ),
    ]


async def enforce_limit(ctx: AdminContext) -> None:
    settings = get_settings()
    if not await rate_limiter.check(
        f"admin_analytics:{ctx.user.id}",
        settings.ADMIN_ANALYTICS_LIMIT,
        settings.ADMIN_ANALYTICS_WINDOW_SECONDS,
    ):
        raise rate_limited()


async def analytics(
    db: AsyncSession, ctx: AdminContext, choice: AdminAnalyticsRange
) -> AdminAnalytics:
    await enforce_limit(ctx)
    now = _now()
    previous_start, start, end = period(choice, now)
    members = await _cohort(db, start, end)
    startups = await _verified_startups(db)
    mentors = await _verified_mentors(db)
    return AdminAnalytics(
        range=choice,
        start=start,
        end=end,
        previous_start=previous_start,
        kpis=await _kpis(db, now, members, startups, mentors),
        funnel=_funnel(members),
        insights=await _insights(db, previous_start, start, end, members),
        sections=await _sections(db, start, end, startups, mentors),
        unavailable=UNAVAILABLE,
        generated_at=now,
    )
