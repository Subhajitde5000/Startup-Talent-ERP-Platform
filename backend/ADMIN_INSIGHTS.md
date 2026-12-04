# Step 15q: admin dashboard, analytics and notifications (backend phase A)

Three read-only views over the earlier steps' tables back `/admin/dashboard`, `/admin/analytics` and `/admin/notifications`:
- **Dashboard:** platform totals, queue cards, the caller's next tasks, the alert strip, the member role split, service health (15m) and recent audit activity.
- **Analytics:** anonymous totals over a date range: accounts, verification, activity, activation, retention, a per-role funnel, insights compared with the previous period, and per-area figures.
- **Notifications:** what needs the caller's attention, worked out on each request from the queues, security, compliance, approvals and system status.

Nothing is copied or stored. The only write is "Mark all read", which keeps one time per admin on `admin_preferences` (15l).

Code:
- `app/services/admin_attention_service.py`: queue cards, notifications, next tasks, mark-all-read.
- `app/services/admin_dashboard_service.py` and `app/services/admin_analytics_service.py`.
- `app/routers/admin_insights.py` and `app/schemas/admin_insights.py`.
- Migration `0070_step15q_notifications_read`.

## API (4 operations)

Admin side only (admin token, admin host only), under `/api/v1/admin`.

| Method | Path | Level | Notes |
|---|---|---|---|
| GET | `/dashboard` | analyst+ | What is inside depends on the level; see below. |
| GET | `/analytics` | analyst+ | `range`: `7-days`, `30-days` (default), `90-days`, `this-quarter` or `this-year`; anything else is a 422. Rate limited per admin: `ADMIN_ANALYTICS_LIMIT` (30) per `ADMIN_ANALYTICS_WINDOW_SECONDS` (60), then 429. |
| GET | `/notifications` | analyst+ | `category`: one of `approvals`, `queues`, `system`, `security`, `compliance` (else 422). `counts` covers every tab, plus `all`, whatever `category` filters. `unread` counts all tabs. |
| POST | `/notifications/read-all` | analyst+ | No body, or `{}`. Any field (`read_at`, `admin_id`, `notifications_read_at`…) is a 422. Sets your own read time to the server's current time and returns the feed. Counts against the shared admin write limit. Audited. |

Capabilities, all analyst level, module "Dashboard & analytics": `dashboard.read`, `analytics.read` and `notifications.read` (the last one is marked as writing, for read-all).

The feeds have no `limit` / `offset` because they are bounded:
- Notifications: one item per source and state, at most about 30.
- Dashboard: next tasks at most 5, alerts at most 6, activity at most 8, services at most 6 (plus `services_total`).

Full lists stay on each queue's own paginated page.

## Who sees what

| | analyst | support | manager | super |
|---|---|---|---|---|
| Dashboard totals, queue cards, role split, services | ✓ | ✓ | ✓ | ✓ |
| Dashboard `next_up` | `null` | ✓ | ✓ (also AI reviews) | ✓ |
| Dashboard `activity` | own actions | own actions | whole platform | whole platform |
| Analytics (same figures for every level) | ✓ | ✓ | ✓ | ✓ |
| Notifications: system, compliance | ✓ | ✓ | ✓ | ✓ |
| Notifications: queues, security | | ✓ | ✓ (also AI reviews overdue) | ✓ |
| Notifications: approvals | | | ✓ | ✓ (also audit exports) |
| Mark all read (own row only) | ✓ | ✓ | ✓ | ✓ |

- Totals and notifications are counts only. They never carry a user's name, email or id; tests check that a seeded name and email never appear.
- The only named rows are the `next_up` items and the activity feed:
  - `next_up` is for support and above, the people who may open those queues. It has a subject label, ticket subject or applicant name.
  - The activity feed shows actor display names. The whole platform is shown only to managers and above, the same people who may read `/admin/audit`.
- A super admin never sees their own audit-export request as an approval, because it needs a second approver.
- The same goes for DPIAs and AI reviews you created or opened yourself.

## Notifications

Each item covers one source in one state:
- `key`, for example `queues.moderation.breached`;
- `category` (the tab) and `severity` (`critical` / `medium` / `low`);
- `title` and `detail`, with no personal data;
- `count`;
- `link`, the list page that shows those records;
- `occurred_at` and `unread`.

Items are sorted most severe first, then newest first.

`occurred_at` is when the newest matching record entered that state, capped at now. For example:
- a breach: its due time;
- "at risk": the due time minus a quarter of its window;
- "due within 72 hours": the due time minus 72 hours;
- a new alert or detection: when it was created.

An item is unread when `occurred_at` is later than your read time. So "Mark all read" clears the feed, and the next breach or alert makes its item unread again.

| Tab | Key | Severity | Rule |
|---|---|---|---|
| queues | `queues.verifications.breached` | critical | pending verifications past `sla_due_at` |
| queues | `queues.moderation.breached` / `.at_risk` | critical / medium | active cases past `sla_due_at` / under 25 % of the window left (15b rules) |
| queues | `queues.support.breached` / `.at_risk` | critical / medium | open tickets with no staff reply past / near `sla_target_at`. `pending` pauses the SLA (15h rules). |
| queues | `queues.disputes.overdue` / `.due_soon` | critical / medium | active disputes past `deadline` / due within 2 days |
| queues | `queues.ai_reviews.overdue` (manager+) | medium | waiting reviews past `sla_deadline` |
| security | `security.alerts.high` / `.other` | critical / medium | open or acknowledged security alerts, high or critical severity / the others |
| security | `security.fraud.open` | medium | fraud detections `open` or `in_review` |
| compliance | `compliance.data_requests.overdue` / `.due_soon` | critical / medium | open data requests past `due_at` / due within 72 hours |
| compliance | `compliance.incidents.clock_urgent` / `.clock_running` | critical / medium | incidents that need a regulator notice not yet sent, not closed: clock passed or under 24 hours away / further away |
| compliance | `compliance.calendar.overdue` / `.due_soon` | critical / medium | `upcoming` calendar items past due / due within 7 days |
| compliance | `compliance.vendors.expiring` | low | vendors not terminated whose terms ended or end within 30 days |
| approvals | `approvals.audit_exports` (super) | medium | pending audit exports requested by someone else |
| approvals | `approvals.dpia` | medium | DPIAs `in_review` not written by you |
| approvals | `approvals.opportunities` / `.content` | low | opportunities / content items `under_review` |
| approvals | `approvals.ai_reviews` | low | `open` AI reviews not opened by you, waiting to be claimed |
| system | `system.alerts.{critical,high,medium}` | critical / medium / low | firing system alerts by severity |
| system | `system.incidents.open` | worst open severity | system incidents not resolved |

**Your 15l settings.** A tab follows your in-app setting:

| Tab | 15l setting | Can be switched off? |
|---|---|---|
| approvals | `approvals` | yes |
| queues | `sla_breaches` | yes |
| system | `maintenance` | yes |
| security | `security` | no (locked on) |
| compliance | `escalations` | no (locked on) |

A tab that is switched off is left out of the items, the counts and the dashboard alert strip.

The dashboard `alerts` are the critical and medium notifications the caller would get, at most six.

## Dashboard

- **`kpis`:**
  - `platform_users`: accounts not deleted, staff included, as on the 15a user summary;
  - `new_users_7d`;
  - `open_jobs`: open and not deleted;
  - `verified_employers_hiring`: organizations with `verified_at` set that have an open job;
  - `open_tasks`: the sum of the queue cards;
  - `open_tasks_near_sla`: breached plus at risk on those cards.
- **`queues`** (in this order):
  - verifications by who they are for: `startup` / `mentor` / `investor` / `employer` / `other`. The organization's type decides; otherwise mentor and investor checks go to their own card, founder and DPIIT checks go to startup, and individual identity and KYC checks go to other;
  - `moderation`, `support`, `data_requests`.
  - Each card has:
    - `count`;
    - `assigned_to_me` (null for verifications, which have no assignee);
    - `oldest_waiting_since`;
    - `next_due_at` and `target_hours` (the window of the item due next);
    - `breached` and `at_risk`.
  - Data requests count as at risk within 72 hours of `due_at`.
- **`next_up`** (support+): up to five items assigned to you or to nobody, soonest due first.
  - Sources: verifications, moderation cases, support tickets (not `pending`), appeals, disputes, data requests, and for managers AI reviews they may claim or have claimed.
  - Each item has `kind`, `id`, `queue`, `title`, `subject`, `priority`, `waiting_since`, `due_at`, `target_hours`, `assigned_to_me` and `link`, the frontend detail route:

    | Kind | Link |
    |---|---|
    | verification | `/admin/verifications/{type}/{id}` |
    | moderation case | `/admin/moderation/{id}` |
    | support ticket | `/admin/support/{id}` |
    | appeal | `/admin/appeals?id={id}` |
    | dispute | `/admin/disputes?id={id}` |
    | data request | `/admin/data-requests/{id}` |
    | AI review | `/admin/ai-quality/reviews/{id}` |

- **`role_distribution`:** distinct accounts per member role (jobseeker, startup, investor, mentor, employer) with their share. Admins are left out.
- **`services`:** the first six 15m services by tier then name, in the 15m `ServiceRead` shape, plus `services_total`.
- **`activity`:** `scope` (`platform` or `own`) and the latest 8 audit events (time, actor name and role, category, action, target, outcome).
- **`unavailable`:** `["platform_volume", "payouts"]`. Those cards have no data source before Step 14, so the page shows "—".

## Analytics

**Ranges.**
- `7-days`, `30-days` and `90-days` end now.
- `this-quarter` and `this-year` start at midnight India time on the first day of the financial quarter or year. The year runs April to March; the quarters are Apr–Jun, Jul–Sep, Oct–Dec and Jan–Mar.
- `previous_start` begins the period of the same length just before `start`. The insights compare against it.

**KPIs.**
- `registered_accounts`: not deleted, staff included.
- `verified_startups_pct`: startup organizations with `verified_at` set.
- `verified_mentors_pct`: mentor accounts whose verification is `verified`.
- `active_28d`: `last_active_at` in the last 28 days. A signed-in admin counts too.
- `activation_pct` / `activation_cohort`: of the accounts created in the range, those whose first key action came within 7 days of signing up.
- `retention_m3_pct` / `retention_m3_cohort`: of the accounts created 90–180 days ago, those active in the last 28 days.
- Shares are null when there is nothing to divide by.

**First key action, by role.**

| Role | First key action |
|---|---|
| startup | `round_created`, `mentorship_requested`, `invite_created` or `data_room_changed` activity |
| employer | `job_published` activity |
| investor | `deal_created` or `shortlist_added` activity, or a saved search of one of their firms created after they signed up (saved searches have no author) |
| jobseeker | `application_submitted` activity |
| mentor | a mentorship of theirs that started (`started_on`) |

A key event of another role does not count; for example, a startup account submitting an application is not a startup's first key action.

**Funnel.** One row per member role, over the accounts created in the range: `registered` → `profile_completed` (`onboarding_step = 'completed'`) → `verified` (account verification) → `first_key_action` (ever).

**Insights.** Each is left out when either period has fewer than 10 cases. `type` is `positive` when the figure moved the right way.
- `signup_to_verified`: share of new accounts now verified.
- `session_completion`: completed sessions out of those scheduled in the period that reached a final state.
- `jobs_without_applicants`: share of jobs posted at least 14 days ago with no application in their first 14 days. Lower is better.

**Sections.** Each metric has `key`, `label`, `value` (null when there is nothing to divide by), `unit` (`count` / `percent` / `hours` / `ratio`) and `in_range` (false means now or all time).

| Section | Metrics |
|---|---|
| `startups` | startups, verified %, new startups, open rounds, rounds created |
| `mentors` | mentors, verified %, active mentorships, sessions completed, session completion % |
| `investors` | investor firms, deals added, startups shortlisted, data room requests, approved % |
| `jobs` | open jobs, jobs posted, applications, hires (not cancelled) |
| `marketplace-health` | mentorship requests, accepted %, disputes, moderation cases and support tickets opened |

`unavailable`: `["platform_volume"]` (Step 14).

## Audit action

| Action | Category | Permission | Target |
|---|---|---|---|
| `admin.notifications.read` | `admin_action` | `notifications.read` | `admin_member` = yourself, field `notifications_read_at`, before / after times |

Each call writes one row; marking read twice writes two. The GETs write nothing.

## Tables (differences from `database/schema.sql`)

- **`admin_preferences.notifications_read_at`** (timestamptz, nullable) is the only schema change (migration 0070). The row is created on first use, the same way as the 15l preferences.
- **No admin `notifications` table.** schema.sql's `notifications` table (line 1446) is the user-facing inbox of Step 12. Admin notifications are worked out from the source tables on read, so:
  - they cannot go stale or disagree with the queues;
  - there is nothing to fan out, retry or clean up.

  The cost is that read state is one time per admin, not per item.
- **No views.** `v_job_funnel`, `v_startup_readiness`, `v_investor_pipeline`, `v_round_progress` and `v_unread_notifications` (lines 2939–3001) are not created.
  - The figures are plain aggregate queries in the service, which run on both SQLite and PostgreSQL.
  - The views either answer per-organization questions that earlier steps already serve, or depend on the Step 12 table.
- **`activity_events`** already exists (Step 3d, migration 0015) and is only read here.
- **Revision id:** `0070_step15q_notifications_read`. `alembic_version.version_num` is `varchar(32)`, so a longer id fails on PostgreSQL.

## Not in 15q

- No email or push delivery, and no per-item read or dismiss. The page's ✕ and Acknowledge buttons become links (plan D11).
- No CSV export endpoint. The analytics page builds its CSV from the response (D10).
- No money figures (platform volume, payouts) before Step 14.
- No organization scope: admins see the whole platform. The cross-org rules are the level rules above, and read-all only ever touches the caller's own row.

## Tests

- `app/tests/test_admin_notifications.py`, `test_admin_dashboard.py` and `test_admin_analytics.py`.
- Shared factories: `app/tests/insights_helpers.py`.
- The analyst capability set in `test_admin_staff.py` gained the three keys.
