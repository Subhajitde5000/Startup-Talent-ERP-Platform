"""Admin dashboard, analytics and notifications (Step 15q): response bodies.

Everything here is read-only and computed on request. The only request
body is ``AdminNotificationsReadAll`` (empty, extra fields forbidden): the read
time is always the server's clock and always the caller's own row, so a
client can never set ``notifications_read_at`` or pick another admin.

Anonymous totals carry no names, emails or ids. The only named rows are
the "next task" items (support and above, the same people who can open
those queues) and the dashboard audit feed (actor display names, as on
/admin/audit for managers; your own actions otherwise).
"""

import enum
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from app.models.audit import AuditActorRole, AuditCategory, AuditOutcome
from app.schemas.admin import _Strict
from app.schemas.system_status import ServiceRead

# ------------------------------------------------------------ notifications


class AdminAttentionSeverity(enum.StrEnum):
    critical = "critical"
    medium = "medium"
    low = "low"


class AdminNotificationTab(enum.StrEnum):
    """The tabs of /admin/notifications (``system`` shows under "All")."""

    approvals = "approvals"
    security = "security"
    queues = "queues"
    compliance = "compliance"
    system = "system"


class AdminNotification(BaseModel):
    # Stable per source and state, e.g. ``queues.support.breached``.
    key: str
    category: AdminNotificationTab
    severity: AdminAttentionSeverity
    title: str
    detail: str
    count: int
    link: str
    # When the newest matching record entered this state (never in the
    # future). Unread when later than the admin's "Mark all read" time.
    occurred_at: datetime
    unread: bool


class AdminNotificationPage(BaseModel):
    items: list[AdminNotification]
    # Items per tab, plus ``all``; over what this admin may see.
    counts: dict[str, int]
    unread: int
    read_at: datetime | None
    generated_at: datetime


class AdminNotificationsReadAll(_Strict):
    """Empty on purpose: the time is the server's, the row is yours."""


# ------------------------------------------------------------ queues


class AdminQueueKey(enum.StrEnum):
    verifications_startup = "verifications_startup"
    verifications_mentor = "verifications_mentor"
    verifications_investor = "verifications_investor"
    verifications_employer = "verifications_employer"
    verifications_other = "verifications_other"
    moderation = "moderation"
    support = "support"
    data_requests = "data_requests"


class AdminQueueCard(BaseModel):
    key: AdminQueueKey
    # Open items now.
    count: int
    # Open items assigned to you; null where the queue has no assignee
    # (verifications).
    assigned_to_me: int | None
    oldest_waiting_since: datetime | None
    # Due time of the item due next, and the length of that item's window
    # in hours (for the progress bar: elapsed share of the window).
    next_due_at: datetime | None
    target_hours: float | None
    breached: int
    at_risk: int
    link: str


# ------------------------------------------------------------ dashboard


AdminNextUpKind = Literal[
    "verification",
    "moderation_case",
    "support_ticket",
    "appeal",
    "dispute",
    "data_request",
    "ai_review",
]


class AdminNextUpItem(BaseModel):
    kind: AdminNextUpKind
    id: UUID
    queue: str
    title: str
    # Applicant name snapshot, ticket subject, dispute title or AI review
    # category; null when the record has none.
    subject: str | None
    priority: str | None
    waiting_since: datetime
    due_at: datetime | None
    target_hours: float | None
    assigned_to_me: bool
    link: str


class AdminDashboardKpis(BaseModel):
    # Not deleted, holding at least one non-admin role.
    platform_users: int
    new_users_7d: int
    open_jobs: int
    # Verified, active employer organizations with at least one open job.
    verified_employers_hiring: int
    # Sum over the queue cards, and how many of those are past or near SLA.
    open_tasks: int
    open_tasks_near_sla: int


class AdminRoleShare(BaseModel):
    role: str
    count: int
    # Share of all non-admin role holdings (a person with two roles counts
    # in both), one decimal.
    pct: float


class AdminActivityItem(BaseModel):
    id: int
    created_at: datetime
    actor_name: str | None
    actor_role: AuditActorRole
    category: AuditCategory
    action: str
    target_type: str | None
    target_id: UUID | None
    outcome: AuditOutcome


class AdminActivityFeed(BaseModel):
    # ``platform``: the latest audit events (manager and above, like
    # /admin/audit); ``own``: only your own actions.
    scope: Literal["platform", "own"]
    items: list[AdminActivityItem]


class AdminDashboard(BaseModel):
    kpis: AdminDashboardKpis
    queues: list[AdminQueueCard]
    # Null below support (nothing an analyst can work on).
    next_up: list[AdminNextUpItem] | None
    # The most urgent notifications (critical and medium), at most 6.
    alerts: list[AdminNotification]
    role_distribution: list[AdminRoleShare]
    services: list[ServiceRead]
    services_total: int
    activity: AdminActivityFeed
    # Cards with no data source yet: ``platform_volume`` and ``payouts``
    # (Step 14).
    unavailable: list[str]
    generated_at: datetime


# ------------------------------------------------------------ analytics


class AdminAnalyticsRange(enum.StrEnum):
    last_7_days = "7-days"
    last_30_days = "30-days"
    last_90_days = "90-days"
    this_quarter = "this-quarter"
    this_year = "this-year"


class AdminAnalyticsKpis(BaseModel):
    registered_accounts: int
    verified_startups_pct: float | None
    verified_mentors_pct: float | None
    # Signed in or refreshed a session in the last 28 days.
    active_28d: int
    # Of the users who signed up in the range, those whose first key action
    # came within 7 days of signing up; null when nobody signed up.
    activation_pct: float | None
    activation_cohort: int
    # Of the users who signed up 90-180 days ago, those active in the last
    # 28 days; null when there are none.
    retention_m3_pct: float | None
    retention_m3_cohort: int


class AdminFunnelRow(BaseModel):
    role: str
    registered: int
    profile_completed: int
    verified: int
    first_key_action: int


class AdminAnalyticsInsight(BaseModel):
    key: str
    type: Literal["positive", "warning"]
    text: str


class AdminAnalyticsSectionKey(enum.StrEnum):
    startups = "startups"
    mentors = "mentors"
    investors = "investors"
    jobs = "jobs"
    marketplace_health = "marketplace-health"


class AdminSectionMetric(BaseModel):
    key: str
    label: str
    # Null when there is nothing to divide by.
    value: float | None
    unit: Literal["count", "percent", "hours", "ratio"]
    # Whether the figure covers the selected range (else: now / all time).
    in_range: bool


class AdminAnalyticsSection(BaseModel):
    key: AdminAnalyticsSectionKey
    metrics: list[AdminSectionMetric]


class AdminAnalytics(BaseModel):
    range: AdminAnalyticsRange
    start: datetime
    end: datetime
    # The equal-length period before ``start`` that the insights compare to.
    previous_start: datetime
    kpis: AdminAnalyticsKpis
    funnel: list[AdminFunnelRow]
    insights: list[AdminAnalyticsInsight]
    sections: list[AdminAnalyticsSection]
    # ``platform_volume`` (Step 14).
    unavailable: list[str]
    generated_at: datetime
