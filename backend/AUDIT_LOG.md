# Admin audit log (Step 15b, backend)

Every admin action writes one row to `audit_events`. A row records who did it, what they did, the target, the before and after state, and the reason. Rows are hash-chained and append-only. Integrity checks re-verify the chain. CSV exports need a second admin to approve them.

## Write side: one helper

`app/services/audit_service.py`:

- `record_admin(db, ctx, action, *, target_type=, target_id=, target_field=, org_id=, case_id=, reason=, before=, after=, outcome=, permission=)` is for authenticated admin requests. `ctx` is the `AdminContext` from `CurrentAdmin` / `require_admin_level`, and it supplies the actor, level, session, IP, user agent, `X-Request-ID` and route template.
- `record(db, actor, action, ...)` is the base call. Use it with `audit_service.SYSTEM_CLI` (CLI scripts) or `actor_for_member(...)` (sign-in, before a context exists).
- The row is added and flushed in the **caller's transaction**. If the action rolls back, the audit row rolls back with it, and no id is used up.
- `action` must be an `AuditAction` member. The category comes from `ACTION_CATEGORY`, and a test fails if a new action has no category.
- Snapshots (`before`/`after`) are normalised and size-capped (`AUDIT_STATE_MAX_BYTES`). Keys that look like secrets (`password`, `secret`, `token`, `otp`, `code_hash`, `recovery_code`, `phone`, `authorization`, `cookie`, `api_key`) are stored as `[redacted]`.

**Rule for later sub-steps (BUILD_PLAN :652–:654):** every admin write calls `record_admin(...)` before its commit. Add the new `AuditAction` value and its category in the same change.

What is audited today:

| Action | Category |
|---|---|
| `admin.bootstrapped` | admin_action |
| `admin.session.login`, `admin.session.logout`, `admin.session.revoked` | security |
| `admin.mfa.enrolled`, `admin.mfa.reset` | security |
| `admin.mfa.recovery_code_used`, `admin.mfa.recovery_codes_regenerated` | security |
| `admin.profile.updated` | admin_action |
| `admin.staff.created`, `admin.staff.updated`, `admin.staff.revoked` | admin_action |
| `admin.access.denied` (refused by level; capped at 10 per minute per admin) | security |
| `readiness.signed_off`, `readiness.rejected` | verification |
| `audit.export.requested` / `approved` / `denied` | admin_action |
| `audit.export.downloaded` | sensitive_access |
| `audit.integrity.checked` | system |
| `verification.check_updated`, `verification.approved`, `verification.rejected`, `verification.revoked` (Step 15d) | verification |
| `verification.expired` (Step 15d, CLI, actor `system`) | verification |
| `verification.evidence_viewed` (Step 15d) | sensitive_access |
| `moderation.case.opened`, `moderation.case.updated`, `moderation.case.assigned`, `moderation.case.escalated`, `moderation.case.resolved` (Step 15e; `case_id` is set) | moderation |
| `moderation.report.dismissed` (Step 15e; target `user_report`, `case_id` is set) | moderation |
| `moderation.appeal.recorded`, `moderation.appeal.assigned`, `moderation.appeal.decided` (Step 15f; target `moderation_appeal`, `case_id` is the appealed case) | moderation |
| `dispute.opened`, `dispute.updated`, `dispute.resolved` (Step 15f; target `dispute`) | moderation |
| `policy.created`, `policy.updated`, `policy.rule.created`, `policy.rule.updated`, `policy.blocklist.created`, `policy.blocklist.updated` (Step 15g) | configuration |
| `fraud.detection.reviewed` (Step 15g; `case_id` set when a fraud case was opened or joined) | moderation |
| `security.alert.updated` (Step 15g; raising an alert is a system record and is not audited) | security |

Not audited:

- reads of the audit log;
- token refresh;
- failed sign-ins (these stay in `login_attempts`).

The 15a `admin_*` rows in `activity_events` were **not** backfilled.

## Chain and append-only

- Each row stores `prev_hash` (the previous row's `row_hash`, or 64 zeros for row 1) and `row_hash`. `row_hash` is the SHA-256 of a canonical JSON of every column.
- The `id` is the previous id + 1, assigned under `pg_advisory_xact_lock(0x15BA0D17)`. Ids therefore have no gaps, and a missing id means a deleted row.
- On PostgreSQL, the trigger function `audit_append_only()` refuses UPDATE, DELETE and TRUNCATE on `audit_events` and `audit_integrity_checks`.
- None of this stops a database superuser who disables the triggers and re-hashes the rows. The checks will catch such a rewrite only behind an older check's anchor. Anchoring outside the database is not built.

## Read side (`/api/v1/admin`)

| Method | Path | Who |
|---|---|---|
| GET | `/audit/events` | manager+ (full log) |
| GET | `/audit/events/{id}` | manager+ (adds snapshots, IP, device, hashes) |
| GET | `/me/audit-events` | any admin, own events only |
| GET | `/audit/summary` | manager+ |
| POST | `/audit/integrity-checks` | manager+; `{"mode": "full"}` needs super_admin |
| GET | `/audit/integrity-checks` | manager+ |
| POST | `/audit/exports` | manager+ |
| GET | `/audit/exports` | manager+ (`mine`, `status` filters) |
| POST | `/audit/exports/{id}/approve` | super_admin, not the requester (409 `SELF_ACTION`) |
| POST | `/audit/exports/{id}/deny` | super_admin, not the requester; reason required |
| GET | `/audit/exports/{id}/download` | requester only (others get 404); 410 `EXPORT_EXPIRED` |

List filters: `category`, `outcome`, `action`, `actor_id`, `target_type`, `target_id`, `org_id`, `q` (literal, case-insensitive; matches action, reason or request id), `from` (inclusive) and `to` (exclusive). The window can be at most `AUDIT_SEARCH_MAX_DAYS` long. Responses are paginated with `limit` (1–100) and `offset`.

**Integrity checks:**

- *Incremental* (default) starts from the last `ok` check's anchor. It first confirms that the anchor row still has the stored hash, then verifies the newer rows.
- *Full* re-verifies from id 1.
- Results:
  - `ok`;
  - `gaps`: ids are missing;
  - `failed`: a hash or link does not match.

**Exports** (CSV only):

- The scope is the same filter set as the list. The window is at most `AUDIT_EXPORT_MAX_DAYS`, and a `to` in the future is cut to now.
- If more than `AUDIT_EXPORT_MAX_ROWS` rows match, the request is refused.
- Approval writes the CSV to storage under `admin/audit-exports/{id}/`. It creates a `files` row with no organization, so the user file API never serves it.
- Download returns a short signed URL (`AUDIT_EXPORT_URL_TTL_SECONDS`).
- After `AUDIT_EXPORT_TTL_DAYS` the export expires and the file is marked deleted.
- Cells starting with `=`, `+`, `-`, `@`, a tab or a carriage return are prefixed with `'`, so spreadsheets don't run them as formulas.

## Run it

```bash
cd backend
../.venv/bin/alembic upgrade head        # 0055_step15b_audit_log

# Chain check from the shell or cron. Exit 0 = ok, 1 = gaps, 2 = failed.
../.venv/bin/python scripts/verify_audit_chain.py          # incremental
../.venv/bin/python scripts/verify_audit_chain.py --full   # every row
# Example cron (hourly incremental, nightly full):
# 0 * * * *  cd /srv/forma/backend && ../.venv/bin/python scripts/verify_audit_chain.py || alert
# 30 3 * * * cd /srv/forma/backend && ../.venv/bin/python scripts/verify_audit_chain.py --full || alert
```

**Settings** (`.env.example`):

- `AUDIT_STATE_MAX_BYTES`, `AUDIT_SEARCH_MAX_DAYS`;
- `AUDIT_EXPORT_MAX_DAYS`, `AUDIT_EXPORT_MAX_ROWS`, `AUDIT_EXPORT_TTL_DAYS`, `AUDIT_EXPORT_URL_TTL_SECONDS`;
- the rate limits `AUDIT_READ_*`, `AUDIT_EXPORT_REQUEST_*`, `AUDIT_EXPORT_DECISION_*`, `AUDIT_EXPORT_DOWNLOAD_*` and `AUDIT_INTEGRITY_*`.

## Console page (phase B)

- `/admin/audit` (and the `/admin/events` alias) is for manager level and above. It has the KPIs, the explorer and category tabs, an event drawer (before/after, IP, device, hashes), integrity checks (full check for super admins only), and export requests (request, review, download).
- Analyst and support admins see a "no access" notice there. Their own events are on the `/admin/profile` "Recent Operator Audit Trail" tab (`GET /admin/me/audit-events`).
- Deep links: `/admin/audit?actor=<uuid>` and `?target=<uuid>`. Values that are not ids are ignored.
- Dev seed (`scripts/seed_dev.py`, development only): if the log is empty, it writes about 9 real events through `audit_service.record()`, plus one pending and one denied export request and one integrity check.

## Not in 15b

- Security alerts (15g) and the coverage and anomaly widgets.
- PDF export, a scheduler for checks, and anchoring outside the database.
- A user-side audit trail.
- A retention policy: rows are kept forever. This needs a legal/DPDP review.
