# Step 15e: reports and moderation

Signed-in users report a user, an organization, a job or a mentoring-session review. Each report joins the active case about that subject, or opens a new one. Support staff work the queue: they triage, assign, escalate, dismiss single reports and resolve cases as dismissed or warned. Managers can also resolve by removing content or suspending. Every admin write is audited.

Appeals and disputes (Step 15f) are in `APPEALS_DISPUTES.md`. A confirmed fraud detection (Step 15g, `TRUST_POLICIES.md`) opens or joins a `fraud` case (source `automated_flag`, not counted as a report). Content scans (Step 10) will open `content` cases later.

## API (12 operations)

Reporter side (`/api/v1`, normal user token; admin tokens get 401):

| Method | Path | Who |
|---|---|---|
| POST | `/reports` | any signed-in user. Body: `target_type`, `target_id`, `category`, `description` (10 to 2000 characters). Returns a receipt only: `id`, target, `category`, `status`, `created_at`. |

Admin side (`/api/v1/admin`, admin token, admin host only):

| Method | Path | Level |
|---|---|---|
| GET | `/moderation/summary` | analyst+ (counts only) |
| GET | `/moderation/cases` | support+. Filters: `status`, `active_only`, `severity`, `priority`, `case_type`, `source`, `subject_type`, `assigned=me\|unassigned`, `assignee_id`, `sla=ok\|at_risk\|breached`. Also `q` (≤ 100 characters: subject label, or an exact case or subject id), `sort=created_desc\|sla_asc\|severity_desc`, `limit` / `offset`. |
| POST | `/moderation/cases` | support+. Opens a staff case: `subject_type`, `subject_id`, `severity`, `reason`. |
| GET | `/moderation/cases/{id}` | support+. Live subject state with a preview, the last 50 reports with each reporter, and the last 50 audit events of the case and its reports. |
| PATCH | `/moderation/cases/{id}` | support+. Body: `priority`, `severity`, `status` (one of `triaged`, `in_review`, `awaiting_info`) and/or `policy_id` (Step 15g; a trust policy id, `null` unlinks it, unknown is 422), plus `reason`. Escalated cases need manager+. |
| POST | `/moderation/cases/{id}/assign` | `assignee_id` (or null) and an optional `reason`. Support+ may take an unassigned case or drop their own. Assigning someone else or taking over a colleague's case needs manager+. |
| POST | `/moderation/cases/{id}/escalate` | support+ (`reason`) |
| POST | `/moderation/cases/{id}/resolve` | Body: `action`, `reason`, optional `note`. `dismissed` / `warned`: support+ (manager+ if the case is escalated). `removed` / `suspended`: manager+. |
| GET | `/reports` | support+. Filters: `status`, `category`, `severity`, `target_type`, `case_id`. Also `q` (subject label, reporter email, description, or an exact report or target id), `sort=created_desc\|severity_desc`, `limit` / `offset`. |
| GET | `/reports/{id}` | support+. The report, its reporter and its case. |
| POST | `/reports/{id}/dismiss` | support+ (`reason`). Closes this report only and lowers the case's `report_count`. |

The 15c `GET /admin/users/{id}` now also returns `open_reports`: the number of open reports about that account.

Error codes (409 unless noted):

- `TARGET_NOT_SUPPORTED` (422): the target is not a user, organization, job or review.
- `SELF_REPORT`: reporting yourself, an organization you are an active member of, its jobs, or your own review.
- `DUPLICATE_REPORT`: your earlier report about the same target is still open.
- `CASE_EXISTS`: there is already an active staff case about that subject.
- `INVALID_STATE`: the case is not active, the change is a no-op, or a job or review is already gone.
- `UNSUPPORTED_ACTION`: `removed` on a user or organization, or `suspended` on a job or review.
- `SELF_ACTION`: staff acting on a case about themselves, an organization they belong to, its jobs, or a review by or about them; or dismissing their own report.
- `ADMIN_ACCOUNT`: suspending an admin staff account. This guard comes from 15c.
- Hidden or unknown targets give **404** with the same message for both, so the endpoint cannot be used to check whether something exists.

## Rules

**Which targets a user can report:**

| Target | Visible to the reporter when | Self-report when |
|---|---|---|
| user | not deleted (suspended accounts can still be reported) | it is you |
| organization | active and not deleted | you are an active member |
| job | open, not deleted, and its organization is active; or you applied to it | you are an active member of its organization |
| review | not removed, and either public (consented, mentorship not deleted) or about you as the mentor | you wrote it |

`post`, `comment` and `message` wait for Step 10 and messaging. `application`, `offer` and `document` are private objects and are not accepted yet.

**Severity, priority and SLA** (`app/models/moderation.py`):

| Category | Severity |
|---|---|
| scam, impersonation | high |
| harassment, discrimination, privacy | medium |
| spam, inappropriate, misleading, no_show, confidentiality_breach, other | low |

| Severity | Priority | SLA window |
|---|---|---|
| critical | critical | 1 h |
| (manual or escalation) | urgent | 4 h |
| high | high | 24 h |
| medium | normal | 72 h |
| low, info | low | 7 days |

- **New cases:** a new case gets the report's severity, the matching priority, and an SLA due time of creation time plus the window.
- **Reports joining a case:** a report that joins an active case adds one to `report_count`. It can only raise the case's severity and priority, and it pulls the due time in if the new window ends sooner.
- **Priority changed through PATCH:** the due time becomes creation time plus the new window.
- **Escalation:** raises the priority one step and pulls the due time in.
- **SLA state:** worked out when the case is read, for active cases only. `breached` means past the due time. `at_risk` means less than 25% of the priority's window is left. `ok` covers everything else.

**One active case per subject and case type.** A partial unique index enforces this. If two first reports arrive at the same moment, the second one joins the case the first opened (tested on PostgreSQL). Once a case is resolved, the next report opens a new case.

**Resolve:**

| Action | Applies to | Effect | `enforcement` |
|---|---|---|---|
| dismissed | any | decision recorded | `null` |
| warned | any | decision recorded; **no notice is sent** (no notification system yet) | `{"notice_sent": false}` |
| suspended | user | 15c suspension: same guards, sessions ended, `user.suspended` audit row (permission `moderation.enforce`) | `{"user_status_before", "sessions_ended"}` |
| suspended | organization | 15c suspension, `org.suspended` audit row | `{"org_status_before"}` |
| removed | job | open or paused jobs are closed (`closed_at` set) | `{"job_status_before", "job_closed"}` |
| removed | review | soft-deleted; the mentor's stored rating is recomputed | `{"review_hidden": true}` |

- **Reports resolved with the case:** the case's open reports become `resolved`. Reports dismissed earlier stay `closed`.
- **Atomic:** the suspension, the case change and the audit rows commit together, or not at all.
- **For 15f:** `enforcement` is what an appeal will use to undo the decision.

## Tables (differences from `database/schema.sql`)

Migration `0057_step15e_moderation`, approved in the 15e plan:

`moderation_cases`:

- **Enum-like columns:** text + CHECK instead of PostgreSQL enums (15b/15d convention). The values are the schema.sql values, with the exceptions below.
- **`case_type`:** CHECK `user_report` / `content` / `fraud` / `staff`. `appeal` and `dispute` are dropped because they get their own tables in 15f.
- **`source`:** CHECK `user_report` / `automated_flag` / `provider_alert` / `staff`.
- **`policy_id` → `trust_policies`:** left out until 15g builds that table.
- **`resolution`:** replaced by `resolution_action` (CHECK) plus `resolution_note`.
- **Added `enforcement`** (JSON).
- **Added CHECKs:** `report_count >= 0`, and a resolved case must have `resolved_at` and `resolution_action`.
- **Partial unique index:** one active case per (`subject_type`, `subject_id`, `case_type`).
- **Added index:** (`assigned_to`, `status`), for the "assigned to me" queue.

`user_reports`:

- **`category`:** a CHECK list instead of free text.
- **`description`:** NOT NULL.
- **Added `dismiss_reason`.**
- **Partial unique index:** one open report per (`reporter_id`, `target_type`, `target_id`).
- **Added index:** `case_id`.

Seed data for the admin pages comes with phase B (frontend wiring); there is none in this phase.

## Configuration

`REPORT_SUBMIT_LIMIT` / `REPORT_SUBMIT_WINDOW_SECONDS` (default 10 per hour per user). Admin writes share the 15a `ADMIN_WRITE_LIMIT` (30 per 60 seconds).

## Not in 15e

- Appeals and disputes: done in 15f (`APPEALS_DISPUTES.md`). The summary now also returns `pending_appeals` and `open_disputes`.
- Step 10 content scans and `post` / `comment` / `message` targets.
- `trust_policies` and policy links: done in 15g (`TRUST_POLICIES.md`); the case detail shows `policy`.
- Warning notices and notifications.
- An SLA scheduler (SLA state is worked out when read).
- A "my reports" list for users.
- Report-level severity edits (severity is changed on the case).
- Seed data and the frontend (phase B).
