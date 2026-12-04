# Step 15k: compliance operations (backend phase A)

Four records back the operations tabs of `/admin/compliance`:
- **Incidents:** personal-data breaches and other compliance incidents, with the 72-hour regulator notification clock.
- **Legal holds:** preservation holds on a user, organization, support ticket, moderation case or data request.
- **Trainings:** policies and trainings staff must complete, with a reported completion and a renewal date.
- **Calendar:** dated obligations (audits, filings, reviews) with an owner.

`GET /overview` adds the counts for the summary strip.

Code: `app/services/compliance_ops_service.py`; migration `0064_step15k_compliance_ops`. The 15j registers are in `COMPLIANCE_RECORDS.md`.

## API (15 operations)

Admin side only (`/api/v1/admin/compliance`, admin token, admin host only).
- Every GET needs analyst+ (`compliance.read`).
- `POST /incidents` needs support+ (`compliance.incidents.report`), because the clock starts when the platform becomes aware.
- Every other POST and PATCH needs manager+ (`compliance.manage`).
- Every write needs a `reason` (3–500 characters) and counts against the shared admin write limit.
- There are no deletes.

| Method | Path | Notes |
|---|---|---|
| GET | `/overview` | Open incidents by severity, overdue and due-soon clocks, active holds, calendar overdue and due within 30 days, trainings below 90% or past renewal, and the 15j warnings (DPIA reviews overdue, vendor terms expiring or expired). |
| GET | `/incidents` | Filters: `status`, `severity`, `incident_type`, `clock_state`, `q` (reference, summary or exact id), `limit` / `offset`. Newest `aware_at` first. The `counts` are by status, plus `clock_overdue` and `clock_due_soon`. |
| POST | `/incidents` | `incident_type`, `severity` (default `medium`), `aware_at` (with time zone, not in the future), `subject_count` (≥ 0), `notification_required`, `summary` (≤ 2000). Created `open`, with you as `reported_by`. |
| GET | `/incidents/{id}` | With history. |
| PATCH | `/incidents/{id}` | Edit, change status, record `regulator_notified_at`, or close (rules below). |
| GET | `/legal-holds` | Filters: `status`, `target_type`, `target_id`, `requested_by`, `q` (reference, scope, hold reason or exact id), `limit` / `offset`. Newest first. The `counts` are by status. |
| POST | `/legal-holds` | `scope` (label, 2–200), `target_type`, `target_id`, `hold_reason` (3–1000), `requested_by`. Placed `active` by you. |
| GET | `/legal-holds/{id}` | With history. |
| POST | `/legal-holds/{id}/release` | Body: `reason` only. A hold is released once; there is no PATCH. |
| GET | `/trainings` | Filters: `status`, `below_target`, `renewal_overdue`, `q`, `limit` / `offset`. Sorted by title. The `counts` are by status, plus `below_target` and `renewal_overdue`. |
| POST | `/trainings` | `title` (2–200), `scope` (≤ 120), `completion_pct` (0–100, two decimals), `status` (default `active`), `renew_on` (date). |
| PATCH | `/trainings/{id}` | Any field. To retire one, send `status: retired`. |
| GET | `/calendar` | Filters: `status`, `item_type`, `owner_id`, `overdue`, `due_from` / `due_to` (inclusive; 422 if reversed), `q`, `limit` / `offset`. Soonest first. The `counts` are by status, plus `overdue` and `due_next_30_days`. |
| POST | `/calendar` | `due_date`, `title`, `item_type`, `owner_id`. Created `upcoming`. |
| PATCH | `/calendar/{id}` | Edit, mark `done` or `waived`, or reopen with `upcoming`. |

## Rules

**Incident status.**
- **Flow:** `open` → `investigating` → `contained` → `closed`. `open` can also jump to `contained` or `closed`, and `contained` can go back to `investigating`.
- **Never back to `open`.** `closed` is final: any write to a closed incident gives 409 `INVALID_STATE`, as does a move that isn't allowed.
- **On closing:** `closed_at` is set and the audit action is `compliance.incident.closed`.

**Regulator clock.**
- With `notification_required`, the server sets `notification_clock_due` = `aware_at` + 72 hours. It is recomputed when `aware_at` or `notification_required` changes.
- **`clock_state`** is one of:
  - `not_required`
  - `running`
  - `due_soon` (under 24 hours left)
  - `overdue`
  - `notified` (`regulator_notified_at` is set)
  - `closed`
- **`regulator_notified_at`:**
  - has a time zone
  - is not in the future and not before `aware_at`
  - only applies when notification is required (422 otherwise)
  - must be cleared before `notification_required` can be turned off (422)
- A notifiable incident cannot close until `regulator_notified_at` is set: 409 `NOTIFICATION_MISSING`.

**Legal holds.**
- **Target:** `target_type` is one of `user`, `organization`, `support_ticket`, `moderation_case`, `data_request` or `other`. The `target_id` must exist for that type (422 on `target_id`). It must be left out for `other`.
- **Requested by:** one of `legal`, `compliance`, `regulator`, `law_enforcement` or `court`.
- **Server-set:** `placed_by`, `placed_at`, `released_by` and `released_at`.
- **Release:** a second release gives 409 `INVALID_STATE`.
- **Records only.** Nothing deletes data automatically yet, so a hold blocks nothing. Erasure requests (15i) do not check holds.

**Trainings.**
- `completion_pct` is reported by an admin; per-person completion is not tracked.
- `below_target` means active with completion under 90%.
- `renewal_overdue` means active with `renew_on` in the past.

**Calendar.**
- `item_type` is one of `statutory_audit`, `regulatory_filing`, `contractual`, `technical_review`, `internal_review` or `other`.
- The owner must be active support staff or above (422 on `owner_id`).
- `overdue` is computed: upcoming and the due date has passed (due today is not overdue).
- `completed_at` is set when the item becomes `done` or `waived`, and cleared when it is reopened.

**Common behaviour.**
- A write that changes nothing gives 409 `INVALID_STATE`.
- Server-owned fields give 422: ids, references, `reported_by`, `notification_clock_due`, `closed_at`, `placed_by`, `placed_at`, `released_by`, `released_at`, `completed_at`, the computed fields and timestamps.
- Statuses can only be set at creation where listed.
- These records are platform-wide, not tied to an organization.
- References use the shared generator (`app/services/reference_numbers.py`, also used for 15h ticket numbers): `CI-YYYY-xxxxxx` and `HOLD-YYYY-xxxxxx`.

## Audit actions

| Action | Category | Permission |
|---|---|---|
| `compliance.incident.reported` | `security` | `compliance.incidents.report` |
| `compliance.incident.updated`, `compliance.incident.closed` | `security` | `compliance.manage` |
| `compliance.legal_hold.placed`, `compliance.legal_hold.released` | `admin_action` | `compliance.manage` |
| `compliance.training.created`, `compliance.training.updated` | `configuration` | `compliance.manage` |
| `compliance.calendar.created`, `compliance.calendar.updated` | `configuration` | `compliance.manage` |

An update logs only the changed keys. The incident `summary` is logged as a length.

## Tables (differences from `database/schema.sql`)

`compliance_incidents`:
- **Added:**
  - `reference` (unique)
  - `notification_required`
  - `regulator_notified_at`
  - `reported_by` (FK `admin_members`)
- **`incident_type`:** limited to five values (was free text).
- **`status`:** a new set (`open`, `investigating`, `contained`, `closed`) instead of `case_status`. The moderation states don't fit, and the page needs "contained".
- **`notification_clock_due`:** computed by the server.
- **New CHECKs:**
  - the clock is present exactly when notification is required
  - a notification time only exists when required
  - `closed_at` is present exactly when closed
  - a notifiable incident is notified before it closes
  - `subject_count` ≥ 0
- `summary` is capped at 2000 characters.

`legal_holds`:
- **Added:** `reference` (unique), `target_type`, `target_id` and `released_by`.
- **`reason`:** renamed `hold_reason`. Every admin write already takes an audit `reason`, and one request body can't carry both.
- **`requested_by`:** limited to five values (was free text).
- **Status:** `expired` dropped. There is no expiry date, so nothing could ever set it.
- **New CHECKs:**
  - `target_id` is absent exactly for `other`
  - `released_at` is present exactly when released

`compliance_trainings`:
- **`status`:** limited to `active` / `retired` (schema.sql had no CHECK).
- **`completion_pct`:** checked to 0–100.

`compliance_calendar`:
- **`item_type`:** required and limited to six values (was nullable free text).
- **Stored status:** `upcoming`, `done`, `waived`. `overdue` is computed, so no job is needed to keep it current. The due-date index covers `upcoming`.
- **Added:** `completed_at`.

## Not in 15k

- **`compliance_reports`:** deferred (plan K4). No report generator exists, and admin-generated files have no download access model.
- **Posture areas, the area dossier and the retention tab:** schema.sql has no table for them (plan K5).
- **No enforcement or tracking yet:**
  - holds do not block deletion (plan K2)
  - there is no per-person training tracking
  - there are no reminders for clocks, renewals or due dates
