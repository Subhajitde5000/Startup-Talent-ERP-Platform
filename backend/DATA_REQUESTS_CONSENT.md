# Step 15i: data requests and consent (backend phase A)

**Data requests.** This is one queue for two kinds of request:
- **Rights requests** come from a person: `access`, `erasure`, `rectification`, `portability`, `restriction` or `objection`.
- **Authority requests** come from police, a regulator or a court: `law_enforcement`, `regulatory_inquiry` or `legal_process`.

Self-service erasure requests from `/users/me/delete-request` (Step 3a) land here. Staff record requests received outside the product. Each request has a deadline, an assignee and a status, and a manager closes it.

**Consent.** Managers draft and publish versioned consent notices. Signed-in users accept or withdraw. Every decision is an append-only row.

Code: `app/services/data_request_service.py`, `app/services/consent_service.py`; migration `0062_step15i_data_req_consent`.

## API (12 operations)

User side (`/api/v1`, normal user token; admin tokens get 401):

| Method | Path | Notes |
|---|---|---|
| GET | `/consents` | Active notices, each with your latest decision on that exact version. `decision: null` means you have not decided, for example after a new version. Optional `language`. |
| POST | `/consents/{id}` | Body `{accepted: bool}` only; `ip`, `user_agent` and `user_id` in the body give 422. Only an active notice can be decided (404 otherwise). Repeating your current decision adds no row. Rate limited (`CONSENT_CHANGE_*`). |

Admin side (`/api/v1/admin`, admin token, admin host only):

| Method | Path | Level |
|---|---|---|
| GET | `/data-requests` | support+. Filters: `status`, `open_only`, `overdue`, `request_type`, `kind=rights\|authority`, `assigned=me\|unassigned`, `data_subject_id`, `q` (subject label, linked email, authority or exact id), `sort=due_asc\|received_desc\|priority_desc`, `limit` / `offset`. `counts` are queue-wide: `open`, `overdue`, `due_within_7_days`, `authority_open`, `unassigned`, `closed_last_30_days`. |
| POST | `/data-requests` | support+ for rights requests; manager+ for authority requests. Body: `request_type`, `data_subject_id` and/or `data_subject_label`, `scope`, `priority`, `authority`, `due_at`, `reason`. |
| GET | `/data-requests/{id}` | support+. Adds `scope`, `rejection_reason`, `inventory` (live record counts per area for the linked account) and `history` (audit rows). |
| PATCH | `/data-requests/{id}` | support+. Any of `status` (`received`, `verifying`, `in_progress`), `priority`, `authority`, `data_subject_id`, `data_subject_label`, `scope`, `assignee_id`; `due_at` needs manager+. Support may take or release a request themselves; assigning someone else or taking over a colleague's request needs manager+. |
| POST | `/data-requests/{id}/close` | manager+. `outcome` (`fulfilled`, `rejected` or `expired`) plus `note` (required unless fulfilled; stored as `rejection_reason`). |
| GET | `/consents` | analyst+. Every version, with `stats` (`accepted`, `withdrawn`, `decided`, `opt_in_rate` %), computed from each user's latest decision. Filters: `status`, `key`, `language`. |
| POST | `/consents` | manager+. A draft: `key` (`^[a-z][a-z0-9_]{1,63}$`), `title`, `version`, `language` (default `en`), `body` (≤ 50,000). |
| GET | `/consents/{id}` | analyst+. With the body. |
| PATCH | `/consents/{id}` | manager+. Edit a draft; `status: active` publishes it; `status: retired` retires it; `mark_audited: true` stamps `last_audited_at` (active only). |

## Rules

**Deadlines.**
- A rights request is due `DATA_REQUEST_DUE_DAYS` (default 30) after receipt. The server sets it, and sending `due_at` gives 422.
- An authority request takes `due_at` from the notice. It must be in the future and at most 365 days ahead.
- A manager may move a deadline; the reason goes to the audit row.
- `overdue` and `days_left` are computed.

**Authority requests.**
- They need a manager and an `authority`. A DB CHECK enforces `authority`.
- The subject never sees them: `/users/me/delete-request` now only looks at rights requests, so an authority request neither shows up nor blocks the user's own erasure request.

**Inventory and snapshot.**
- The detail counts what the platform holds about the linked account, per area: account, memberships, applications, saved jobs, job alerts, resumes, practice sessions, mentorships, files, support tickets, consent decisions, reports filed and sign-in sessions.
- `records_identified` snapshots the total when the request moves to `in_progress` and again when it is closed.

**No export or erasure here (I4).**
- Closing records the decision only.
- Erasure is the 15c delete-user action.
- Export packages are a later step.

**Self guard.** Nobody records or works a request about themselves (409 `SELF_ACTION`).

**Closed is final.** A closed request gives 409 `INVALID_STATE` on any further change.

**References.**
- An unknown or deleted `data_subject_id` gives 422.
- `assignee_id` must be active support staff or above (422 otherwise).
- Requests are platform-wide, not tied to an organization.

**Consent notices.**
- A notice starts as a draft.
- Publishing needs a body. It retires the active version with the same `key` and language, and writes two audit rows.
- At most one active version per `(key, language)`. A partial unique index enforces this.
- An active notice cannot be edited (409): publish a new version instead. What a user agreed to is always the stored text.
- Retired is final. A duplicate `(key, version, language)` gives 409 `VERSION_EXISTS`.

**User consent decisions.**
- They are append-only: never updated or deleted.
- The server writes `ip` (from `client_ip()`, which honours trusted proxies) and `user_agent` (capped at 255 characters).
- They are not audited, because the row is the record.

## Audit actions

`data_request.created`, `data_request.updated` and `data_request.closed` are in category `admin_action`. Their permission is `data_requests.manage` or `data_requests.decide`, depending on what the write needed.

`consent.record.created` and `consent.record.updated` are in category `configuration`. The body is logged as `body_length` only.

## Tables (differences from `database/schema.sql`)

`data_requests` (exists since 3a; altered here):
- **Request types:** `request_type` widened to varchar(32). Added `law_enforcement`, `regulatory_inquiry` and `legal_process`.
- **New CHECK** `data_requests_authority_check`.
- **Assignee:** `assigned_to` now has its FK to `admin_members.user_id` (SET NULL). The migration clears any value that is not an admin member first.
- **New index** `data_requests_assignee_idx`.
- **Downgrade:** refuses to run while authority requests exist.

`consent_records`:
- **Added:**
  - `key`, a stable machine name;
  - `body`, the notice text, without which there is no proof of what was agreed;
  - `published_at`.
- **Dropped:** `opt_in_rate`, which is computed.
- **`language`:** NOT NULL with default `en`, because NULLs never collide in a unique index.
- **Unique key:** `(key, version, language)` instead of `(title, version, language)`.
- **New partial unique index:** one active version per key and language.

`user_consents`:
- **Types:** `ip` is String(45) instead of inet; `user_agent` is String(255).
- **Notice FK:** ON DELETE RESTRICT instead of CASCADE, so a notice cannot take its consent proof with it.
- **New index:** `(consent_id, user_id, accepted_at DESC)` for the opt-in figures.

## Configuration

- `DATA_REQUEST_DUE_DAYS`: default 30.
- `CONSENT_CHANGE_LIMIT` / `CONSENT_CHANGE_WINDOW_SECONDS`: default 30 per hour per user.

## Legal flags (for review, not decided by code)

- **The 30-day default.** The DPDP Act 2023 and its Rules set response timelines, and they may differ from GDPR's one month. Confirm the value with counsel; it is one setting.
- **Storing IP and user agent on each consent decision.** These are personal data in their own right. They need a retention period, which is not implemented.
- **Authority requests.** Whether and when the subject may be told is a legal decision. The API never shows these requests to the subject.

## Not in 15i

- Export packages.
- Automatic erasure on close.
- Notifying the subject.
- Identity verification workflow.
- Retention purge of consent rows.
