# Step 15n: opportunities and matching (backend phase A)

Three records back `/admin/opportunities` (with `/new` and `/[id]`) and `/admin/matching`:
- **Opportunities:** grants, accelerators, incubators and seed funds that the platform shows to startups. Each has a category, the stages it accepts, who vouches for it, a deadline and a status.
- **Matching rules:** the registry of ranking weights and exposure caps for each ranked surface (investor discover, job recommendations, mentor matching, job search).
- **Fairness metrics:** measurements that staff record (a value with a unit, and/or a note) with an ok / watch / breach status. Rows are append-only.

**Matching is a registry only (plan N2).** No ranking code reads these rows yet. Changing or calibrating a weight records and plans the change; it does not re-rank anything. Nothing computes fairness metrics either: each row is what a person measured.

**No startup side yet.** Nothing outside the admin console reads opportunities. `opportunity_applications` (referrals) is deferred, so there is no "referred founders" count.

Code: `app/services/opportunities_service.py` and `app/services/matching_service.py`; migration `0067_step15n_opportunities`.

## API (9 operations)

Admin side only (admin token, admin host only). There are no deletes. Every write needs a `reason` (3–500 characters) and counts against the shared admin write limit.

**Opportunities** (`/api/v1/admin/opportunities`):
- Every GET needs analyst+ (`opportunities.read`).
- Support+ may create listings and edit them while they are `draft` or `under_review` (`opportunities.edit`).
- Manager+ is needed to move a listing to `active`, `paused` or `archived`, or to change a listing that is `active` or `paused` (`opportunities.publish`). A support admin trying either gets 403. Those listings are what startups would see.

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/opportunities` | Filters: `status`, `category`, `verification_source`, `stage`, `expired` (true/false: has the deadline passed), `q` (name, provider, reference or exact id), `limit` / `offset`. Newest first. `counts` are by status over all listings, plus `expired` = active listings past their deadline. |
| POST | `/admin/opportunities` | `name` (2–200), `category`, `provider` (≤ 200), `support_summary` (2–200, required), `grant_amount` (≥ 0, 2 decimals, optional), `currency` (3 capital letters, default `INR`), `stages` (1–5 startup stages), `deadline` (optional, not in the past), `verification_source`, `url` (https, ≤ 500), `description` (≤ 4000), `status` (`draft` default, or `under_review`). |
| GET | `/{id}` | The listing plus its audit history (newest first). |
| PATCH | `/{id}` | Any of the create fields, plus `status`. At least one field. The required fields cannot be set to null. |

**Matching** (`/api/v1/admin/matching`):
- Every GET needs analyst+ (`matching.read`).
- Every write needs manager+ (`matching.manage`).

| Method | Path | Notes |
|---|---|---|
| GET | `/rules` | Filters: `surface`, `status`, `kind`, `q` (key, name, description or exact id), `limit` / `offset`. Sorted by surface, then key. `counts` by status over all rules. |
| POST | `/rules` | `key`, `name` (2–200), `surface`, `kind` (`weight` default, or `cap`), `weight` (0–100, 2 decimals), `status` (`draft` default, `active` or `paused`), `description` (≤ 2000), `fairness_check` (≤ 200). |
| GET | `/rules/{id}` | The rule plus its audit history. |
| PATCH | `/rules/{id}` | Any field except `key`. |
| POST | `/rules/calibrate` | `{reason, rules: [{id, weight}, …]}` with 1–50 rules, each at most once. See the calibrate rules below. Returns the rules in the order sent, plus `changed`. |
| GET | `/fairness-metrics` | Filters: `metric_key`, `surface`, `status`, `limit` / `offset`. `items` are the measurements, newest `measured_at` first, paged. `latest` is the newest measurement of each metric under the same filters (not paged). |
| POST | `/fairness-metrics` | `metric_key`, `label` (2–200), `surface` (optional), `status` (`ok` default, `watch`, `breach`), `value` + `unit` (`percent` or `count`; both or neither), `note` (≤ 300), `measured_at` (with a timezone, default now, not in the future). |

## Rules

**Opportunity status moves.**

| From | Allowed to |
|---|---|
| `draft` | `under_review`, `active`, `archived` |
| `under_review` | `draft`, `active`, `archived` |
| `active` | `paused`, `archived` |
| `paused` | `active`, `under_review`, `archived` |
| `archived` | nothing (final) |

- Any other move gives 409 `INVALID_STATE`.
- Archiving has its own audit action (`opportunity.archived`). Any write to an archived listing gives 409.
- A new listing can only start as `draft` or `under_review` (422 otherwise).
- A manager may publish straight from `draft`. Review is a convention, not enforced.

**Deadlines and "expired".**
- A deadline that is set (on create or update) cannot be before today (UTC): 422 at `deadline`.
- A listing cannot be made `active` while its deadline has passed: 422 at `deadline`. Send a new deadline, or `null`, in the same request.
- "Expired" is not a status. `is_expired` on every read, the `expired` filter and `counts.expired` are computed from the deadline. A live listing whose deadline passes stays `active` and shows as expired. Nothing pauses it automatically.

**Stages.** One or more of `idea`, `prototype`, `early_revenue`, `growth`, `mature`, each at most once. They are returned in that order whatever order they were sent in.

**Matching rule keys.** These follow the same rule as 15l flag keys: 2–63 lowercase letters, digits and hyphens, with no hyphen at either end. Keys are unique (409 `KEY_TAKEN`) and fixed after creation.

**Calibrate.**
- All or nothing. Every id must be an existing rule; otherwise 422 at `rules.<i>.id` and nothing changes.
- A rule whose weight is already the one sent is skipped. Each rule that changes gets its own audit row (`matching.rule.calibrated`, field `weight`) in the same transaction. If none changes: 409 `INVALID_STATE`.
- No rule says that the weights of a surface must add up to 100. Caps and weights are different things, and the page shows both.

**Fairness metrics.**
- Rows are append-only. To correct a measurement, record a new one.
- A `percent` value is at most 100. A `count` has no upper limit. Values cannot be negative.
- `latest` picks the newest `measured_at` for each `metric_key`. If two rows have the same instant, the one recorded last wins. A measurement backfilled with an older `measured_at` does not replace the latest.

**Common.**
- Server-set: `reference` (`OPP-YYYY-XXXXXX`), `created_by`, `updated_by`, `recorded_by`, `is_expired`, ids and timestamps. Sending any of them gives 422 (every body forbids extra fields).
- Decimals are returned as strings with their full scale (`"35.00"`, `"5000000.00"`, `"42.8000"`).
- A write that changes nothing gives 409 `INVALID_STATE`.
- Everything here is platform-wide: no organization column and no references to other users' records. The only client-supplied references are the rule ids in a calibration, and they must exist.

## Audit actions

| Action | Category | Permission |
|---|---|---|
| `opportunity.created`, `opportunity.updated`, `opportunity.archived` | `admin_action` | `opportunities.edit`, or `opportunities.publish` when the change needed a manager |
| `matching.rule.created`, `matching.rule.updated`, `matching.rule.calibrated` | `configuration` | `matching.manage` |
| `matching.fairness.recorded` | `configuration` | `matching.manage` |

An update logs only the changed keys. The opportunity description is logged as its length (`description_length`), not its text. A new text of the same length is logged as `description_changed`.

## Tables (differences from `database/schema.sql`)

`opportunities`:
- **Added `reference`** (`OPP-YYYY-XXXXXX`, unique) so staff can quote a listing.
- **`category`:** one of the six categories the page offers (`government_grant`, `biotech_healthtech_grant`, `global_accelerator`, `regional_incubator`, `state_seed_fund`, `non_dilutive_award`), with a CHECK, instead of free text.
- **`stage` became `stages`:** most programmes accept several stages. It is a sorted, comma-separated string whose CHECK lists all 31 valid sets, the same pattern as 15l flag environments.
- **`verification_state review_state` became `verification_source`** (`government`, `partner`, `state_government`, `dpiit`). The page shows who vouches for the listing; the review workflow is `status`.
- **`status`:** `draft`, `under_review`, `active`, `paused`, `archived`. `expired` is dropped because it is computed from the deadline; a stored copy would go stale every midnight.
- **Added `support_summary`** (required): many listings are not one amount ("Up to INR 50 lakh + mentoring"). `grant_amount` stays as the optional "up to" number, with a CHECK ≥ 0.
- **`currency`:** CHECK that it is 3 characters and upper case. `url` is limited to https and 500 characters, checked by the API.
- **Dropped `referred_count`:** it needs `opportunity_applications`, which is deferred.
- **Index:** `(status, deadline)` for all statuses, instead of the partial `WHERE status = 'active'` (SQLite tests, and the list filters use every status).

`opportunity_applications`: **not created** (deferred). There is no startup apply or referral flow to fill it.

`matching_rules`:
- **Added `key`** (unique slug, fixed) and **`kind`** (`weight` / `cap`). The page has both ranking weights and exposure caps.
- **`surface`:** one of the four ranked surfaces that exist in the product, with a CHECK. schema.sql's comment listed `jobs`, `investors` and `mentors`, but job search and job recommendations are different surfaces.
- **`weight`:** a percentage, 0–100 with 2 decimals, `numeric(5,2)`. schema.sql allowed any number ≥ 0 with no unit, while the page shows percentages.
- **Added `updated_by`.** `fairness_check` is capped at 200 characters.

`fairness_metrics`:
- **Added `metric_key`** (slug) **and `label`.** schema.sql's single `metric` text made it impossible to group a series of measurements.
- **Added `value` + `unit`** (`percent` / `count`, both or neither, percent ≤ 100, ≥ 0), **`note`** and **`recorded_by`**.
- `status` (`ok` / `watch` / `breach`), `surface` (optional) and `measured_at` are kept.
- **Added index** `(metric_key, measured_at)` for the latest-per-metric query.

## Not in 15n

- **Startup-facing opportunities and referrals:** no startup page lists opportunities yet. The "Grants & incubators" tile on `/startup/stage` is static. Without `opportunity_applications`, "referred founders" shows "—".
- **Ranking does not read the rules (plan N2):** investor discover, job recommendations, mentor matching and job search keep their current filters. The page's "deploy", "simulate", "sandbox" and DPDP controls have nothing behind them and are removed in phase B.
- **No computed fairness metrics:** no job measures exposure or proxies. Staff record what they measured.
- **No automatic expiry:** a live listing past its deadline is shown as expired, not paused.
