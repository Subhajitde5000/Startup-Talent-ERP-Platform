# Step 15d — verifications

A user can ask for a verification of their own account. An organization owner or admin can ask for one for the organization. Support staff record the result of each check. A manager approves, rejects or revokes. Approvals expire after `VERIFICATION_VALIDITY_DAYS`, and a CLI job marks them expired.

## API (12 operations)

Applicant side (`/api/v1`, normal user token):

| Method | Path | Who |
|---|---|---|
| GET | `/users/me/verifications` | signed-in user (own requests only; no id in the path) |
| POST | `/users/me/verifications` | signed-in user |
| GET | `/organizations/{org_id}/verifications` | any active member (non-member, suspended or deleted org → 404) |
| POST | `/organizations/{org_id}/verifications` | owner or admin (member / viewer → 403, non-member → 404) |

The list endpoints also return `options`. These are the types the subject is eligible for, each with its check list, whether a new request can be sent now, and if not, why (`PENDING`, `VERIFIED` with `renewal_opens_at`, or `ROLE` for org members below owner/admin).

Admin side (`/api/v1/admin`, admin token, admin host only):

| Method | Path | Level |
|---|---|---|
| GET | `/verifications` | support+ (filters: `status`, `verification_type`, `subject_kind`, `category`, `risk`, `q`, `sla_breached`, `expiring_within_days` ≤ 90, `sort`, `limit`/`offset`) |
| GET | `/verifications/summary` | analyst+ |
| GET | `/verifications/{id}` | support+ (checks, subject snapshot, last 5 other requests of the subject) |
| GET | `/verifications/{id}/checks/{check_id}/evidence` | support+ (signed URL; audited as `sensitive_access`) |
| PATCH | `/verifications/{id}/checks/{check_id}` | support+ (`result`, `detail`, `reason`) |
| POST | `/verifications/{id}/approve` | manager+ (`reason`) |
| POST | `/verifications/{id}/reject` | manager+ (`reason`, `applicant_message`). This is also "request changes". |
| POST | `/verifications/{id}/revoke` | manager+ (`reason`, `applicant_message`) |

Fields added in phase B (the pages needed them; additive, no migration):

- List items and the detail have `subject_email`: the user's sign-in email, `null` for organization requests. It is used for the contact line on the queue drawer and the expiring page.
- The summary has `avg_turnaround_hours_7d`: the mean hours from submission to approve or reject, over decisions made in the last 7 days. It is `null` when there were none. Revocations are not counted.
- Each evidence block has `byte_size` and `uploaded_at` (the confirm time, else the reservation time). Both are `null` when the file is deleted.

Error codes (409 unless noted):

- `VERIFICATION_PENDING`: a request of this type is already open.
- `ALREADY_VERIFIED`: the type is current and outside the renewal window.
- `CHECKS_INCOMPLETE`: approval needs every check `passed` or `skipped`.
- `INVALID_STATE`: wrong status for the action, a no-op check update, or a deleted/suspended subject on approval.
- `SELF_ACTION`: staff reviewing their own request, or one for an organization they belong to.
- `EVIDENCE_DELETED` (404): the applicant deleted the file.
- `FILE_NOT_READY`: the file is not clean yet.

## Rules

Check list per type (fixed in code, `CHECK_TEMPLATES`; 📄 = file required at submission, `provider = manual`):

| Type | Subject | Eligible | Checks |
|---|---|---|---|
| identity | user | anyone | id_document📄, name_match, sanctions_screen |
| kyc | user | anyone | id_document📄, address_proof📄, pan_check, sanctions_screen |
| founder | user | `startup` role | id_document📄, founder_role_proof📄, sanctions_screen |
| mentor | user | `mentor` role | id_document📄, credentials_proof📄, professional_reference |
| investor | user | `investor` role | id_document📄, accreditation_proof📄, source_of_funds📄, sanctions_screen |
| company | organization | any type | registry_record📄, tax_registration📄, authorised_signatory📄, domain_email, sanctions_screen |
| dpiit | organization | `startup` | dpiit_certificate📄, registry_record📄 |
| investor | organization | `investor_firm` | same checks as the user investor type |

- **Evidence.**
  - A user attaches their own personal files (`personal/<user_id>/…`).
  - An organization attaches files of the same organization.
  - Files must be of kind document/image/legal/other, and ready and clean.
  - Another person's file, another org's file, a missing file, an unscanned file and a wrong-kind file all give the same 422 on `documents[i].file_id`.
- **Risk** is computed by the server and recomputed on every check change:
  - `high` if any check failed;
  - `medium` if the account is younger than 7 days, or the subject had a reject/revoke in the last 90 days;
  - `low` otherwise.
- **SLA:** `sla_due_at = submitted_at + VERIFICATION_SLA_HOURS`. `sla_breached` means pending and past due.
- **`users.verification`** is recomputed after submission, approve, reject, revoke and expiry:
  - `verified` if any request is current;
  - else `pending` if one is open;
  - else the latest outcome (`revoked` counts as `rejected`, or `expired`).

  The 15c manual override still works, but the next 15d event can overwrite it.
- **`organizations.verified_at`** is set when a `company` request is approved. It is cleared when that request is revoked or expires, unless another company verification of the org is still current. Unverified organizations' jobs are **not** hidden (plan D11).
- **Server-owned fields.** Clients never write status, risk, applicant name/region snapshots, SLA, submitter, reviewer, expiry, subject ids, the check list, provider or `checked_*`. Every input forbids extra keys, so sending one gives a 422.
- **Applicant view.** The applicant never sees risk, the internal `decision_reason`, the reviewer, or a check's provider/detail. They see `applicant_message`.
- **Audit.** Every admin write calls `audit_service.record_admin` in the same transaction. The category is `verification`, the target is `verification`, and the reason plus before/after state are stored. Evidence downloads are `verification.evidence_viewed` (`sensitive_access`). Expiry is `verification.expired` with actor `system` / `source_app=cli`. Reads are not audited.
- **Applicant submissions** go to the activity log (`verification_submitted`).
- **Emails** go out on approve, reject, revoke and expiry, as a background task after the commit. They go to the user, or to the org's active owners and admins. The internal reason is never included.

## Limits

- Submissions: `VERIFICATION_SUBMIT_LIMIT` per `VERIFICATION_SUBMIT_WINDOW_SECONDS` per user (5 per hour by default).
- Admin writes: the shared admin write limit (`ADMIN_WRITE_LIMIT`, 30 per 60 s).
- Evidence downloads: `FILE_DOWNLOAD_LIMIT` per admin.
- Size limits:
  - at most 10 documents;
  - `reason` 3–500 characters;
  - `applicant_message` and `detail` up to 1000 characters (trimmed);
  - `q` up to 100 characters;
  - `limit` up to 100 (admin) or 50 (applicant).

## Tables (differences from `database/schema.sql`)

`verifications`:

- `checks_passed`, `checks_total` and `checks_summary` are dropped. They are counted from `verification_checks` when read, so they can never go stale.
- `status` is text + CHECK (`pending/verified/rejected/expired/revoked`) instead of `review_state`: a request is never "unverified", and a revoked approval needs its own state.
- `risk` is text + CHECK.
- Added:
  - `submitted_by`;
  - `decision_reason` (internal);
  - `applicant_message`;
  - a CHECK that exactly one subject is set;
  - a CHECK that a decided row has `reviewed_at`.
- Partial unique indexes allow one pending request per subject and type. There are subject + `created_at DESC` indexes for history lists, and the schema.sql queue/type/expiry indexes.

`verification_checks`:

- Added `updated_at`, `checked_by` and a unique key (`verification_id`, `check_name`).
- `evidence_file_id` uses ON DELETE SET NULL. The verification FK uses CASCADE.

Gap: there are no CIN/GSTIN/PAN columns. Reviewer findings go in the check `detail`.

## Run it

```bash
cd backend
alembic upgrade head                         # 0056_step15d_verifications
python -m pytest app/tests/test_verifications_user.py app/tests/test_verifications_admin.py
# Expire due approvals (idempotent; run daily from cron). Prints the count.
../.venv/bin/python scripts/expire_verifications.py
# 15 2 * * * cd /srv/forma/backend && ../.venv/bin/python scripts/expire_verifications.py
```

## Frontend (phase B)

| Page | Data |
|---|---|
| `/admin/verifications` | Analyst+ sees the KPI cards (summary). Support+ sees the pending queue (SLA first), tab counts per `category`, server search, the drawer with real checks. Managers get Quick Approve / Reject (reason dialog, optional applicant message). "Auto-screening pass rate" shows "—": there is no automated screening. |
| `/admin/verifications/[type]/[id]` | Support+: detail, record check results (result, finding, reason), open evidence through the audited signed link. Managers: approve / request changes / reject on pending, revoke on current verifications. `[type]` is the verification type; the page loads by id. No CIN, incorporation date or numeric risk score (not stored); the risk tier is shown as a word. |
| `/admin/verifications/expiring` | Support+: current verifications expiring within 30 days, soonest first. "Send Notice" and "Dispatch All Reminders" are disabled: reminders are not built. The applicant is e-mailed when the verification expires. |
| `/employer/trust` | Only the verification part: the Verification & Compliance tab (latest request per type with its checks, the applicant message after a rejection, a request/renew button for owners and admins, read-only with the reason for members and viewers), the header label, the Overview verified box, "Verification Renewal" and the sidebar "Trust Tier". Everything else on the page belongs to 15e/15f/15g and still uses demo data. |

Dev seed: `seed_step15d` in `scripts/seed_dev.py` (only when `ENVIRONMENT=development`, and only when the table is empty). It creates 4 pending requests (an employer request with SLA breached and failed tax checks, a startup ready to approve, an investor firm and a mentor in review), 4 verifications expiring in 10–25 days (one is Northstar Health, the `employer@forma.dev` org) and 1 old rejection. Evidence is linked only when the subject already owns a ready, clean file (Step 4 samples need R2). Otherwise the document check shows "no file available".

## Not in 15d

- No "Send Notice" reminder endpoint (the buttons are disabled).
- No outside KYC vendors or webhooks.
- No in-app notifications.
- No scheduler (cron runs the CLI).
- No appeals (15f).
