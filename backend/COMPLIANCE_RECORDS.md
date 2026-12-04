# Step 15j: compliance records (backend phase A)

Three registers back the records tabs of `/admin/compliance`:
- **Processing records:** what personal data is processed, why, on which legal basis, who receives it and for how long.
- **Vendors:** sub-processors, with terms expiry and risk tier.
- **DPIAs:** impact assessments that one manager writes and a different manager decides.

Code: `app/services/compliance_service.py`; migration `0063_step15j_compliance`.

## API (12 operations)

Admin side only (`/api/v1/admin/compliance`, admin token, admin host only). Every GET needs analyst+ (`compliance.read`). Every POST and PATCH needs manager+ (`compliance.manage`) and a `reason`. There are no deletes.

| Method | Path | Notes |
|---|---|---|
| GET | `/processing-records` | Filters: `status`, `legal_basis`, `q` (activity, purpose, recipients or exact id), `limit` / `offset`. Sorted by activity. `counts` by status. |
| POST | `/processing-records` | `activity` (2–200), `legal_basis` (required), `purpose`, `subject_types`, `recipients`, `retention`, `region` (each ≤ 500), `status` (default `active`). |
| GET | `/processing-records/{id}` | With history. |
| PATCH | `/processing-records/{id}` | Any field. Retire with `status: retired`. |
| GET | `/vendors` | Filters: `status`, `risk_tier`, `terms_state` (`none`, `current`, `expiring`, `expired`), `q`, `limit` / `offset`. The `counts` include `terms_expiring`, `terms_expired` and `high_risk`; these three leave out terminated vendors. |
| POST | `/vendors` | `vendor` (2–200), `service`, `region`, `terms`, `terms_expires_on` (date), `risk_tier` (default `low`), `status` (default `active`). |
| GET | `/vendors/{id}` | With history. |
| PATCH | `/vendors/{id}` | Any field. Terminate with `status: terminated`. |
| GET | `/dpias` | Filters: `status`, `risk_level`, `review_overdue`, `q`, `limit` / `offset`. Newest change first. `counts` by status plus `review_overdue`. |
| POST | `/dpias` | `system_name`, `summary` (≤ 50,000), `risk_level`, `residual_risk`, `reviewer_id`, `next_review_on`, `status` (`draft` or `in_review`). You are recorded as the author. |
| GET | `/dpias/{id}` | With `summary`, `conditions` and history. |
| PATCH | `/dpias/{id}` | Edit, send to review, decide or reopen (rules below). |

## Rules

**Legal basis.** One of `consent`, `contract`, `legal_obligation`, `legitimate_interest`, `vital_interest` or `public_task`.

**Vendor terms state.** Computed from `terms_expires_on`. `expiring` means the terms end within 30 days (`TERMS_WARNING_DAYS`).

**DPIA lifecycle.**
- **Flow:** `draft` → `in_review` → `approved`, `approved_with_conditions` or `rejected`.
- **Deciding** is a PATCH with a decided `status`:
  - only from `in_review` (409 otherwise);
  - never by the author (409 `SELF_ACTION`);
  - approving needs a `residual_risk`;
  - `approved_with_conditions` needs `conditions`;
  - content edits cannot be combined with a decision (422).
- **On decision:** the decider becomes the reviewer and `decided_at` is set. The audit action is `compliance.dpia.decided`.
- **After a decision:**
  - only `reviewer_id` and `next_review_on` can change;
  - any other edit gives 409;
  - `status: in_review` reopens the assessment and clears the decision and conditions (the history keeps them).
- **`review_overdue`:** a decided DPIA whose `next_review_on` is in the past.
- **`reviewer_id`:** must be active support staff or above (422 otherwise).

**Common behaviour.**
- A write that changes nothing gives 409 `INVALID_STATE`.
- Server-owned fields give 422: ids, `created_by`, `decided_at`, timestamps, `terms_state` and `review_overdue`.
- The registers are platform-wide, not tied to an organization.

## Audit actions

All are in category `configuration` with permission `compliance.manage`:
- `compliance.processing_record.created` and `compliance.processing_record.updated`;
- `compliance.vendor.created` and `compliance.vendor.updated`;
- `compliance.dpia.created`, `compliance.dpia.updated` and `compliance.dpia.decided`.

An update logs only the changed keys. `summary` and `conditions` are logged as lengths.

## Tables (differences from `database/schema.sql`)

`data_processing_records`:
- **`legal_basis`:** NOT NULL, limited to the six values above. Free text cannot be filtered or checked.
- **Lengths:** text columns are capped (activity ≤ 200, other fields ≤ 500).
- **New index:** `(status, legal_basis)`.

`compliance_vendors`:
- **Added:** `terms_expires_on`.
- **`risk_tier`:** String + CHECK with the same values as the `risk_tier` enum.
- **New index:** `(status, risk_tier)`.

`dpia_assessments`:
- **Added:** `summary`, `conditions`, `created_by` (FK `admin_members`) and `decided_at`.
- **Status:** added `approved_with_conditions`. The default is `draft` instead of `in_review`.
- **New CHECKs:**
  - conditions are required for `approved_with_conditions`;
  - `decided_at` is required for decided statuses.
- **New index:** `(status, next_review_on)`.

## Legal flags (for review)

**`legal_basis` against the DPDP Act 2023.** The values follow GDPR Article 6. The DPDP Act has only two grounds: consent and "certain legitimate uses" (section 7). Under DPDP:
- `contract`, `legal_obligation`, `vital_interest` and `public_task` map to legitimate uses;
- `legitimate_interest` has no direct DPDP equivalent.

Confirm the vocabulary with counsel. Changing it is a CHECK plus an enum.

## Not in 15j

- Incidents, legal holds and trainings (other schema.sql tables, other sub-steps).
- Reminders for expiring terms or due reviews.
