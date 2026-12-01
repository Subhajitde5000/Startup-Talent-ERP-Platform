# Step 15c — users and organizations in the admin console (backend phase A)

Backend per the approved plan (decisions D2–D6 and D15). There are no new tables and no migration. Alembic head stays at `0055_step15b_audit_log`. The pages `/admin/users`, `/admin/users/[userId]` and `/admin/organizations/[orgId]` are **not wired yet** (phase B).

## API (`/api/v1/admin`, 14 operations)

Every route needs an admin-console session (15a). A user token gets 401. Every write needs a `reason` (3–500 characters) and writes one `audit_events` row with before/after state (15b).

| # | Method | Route | Level | Notes |
|---|---|---|---|---|
| 1 | GET | `/users` | support+ | `q` matches email, name, the name of an organization the user belongs to, or the exact id (≤ 100 chars); filters `role`, `status`, `verification`, `is_admin`; `limit` 1–100, `offset`. Deleted accounts only appear with `status=deleted`. |
| 2 | GET | `/users/summary` | support+ | Totals, sign-ups in the last 7 days, 2FA rate, suspended, per role and per status counts, active organizations. Deleted accounts are never counted. |
| 3 | GET | `/users/{user_id}` | support+ | Profile, roles, memberships, live sessions (max 20, never token hashes), the latest 10 data requests (read only). |
| 4 | POST | `/users/{user_id}/suspend` | support+ | `active` or `pending` → `suspended`. Ends every session. |
| 5 | POST | `/users/{user_id}/restore` | support+ | `suspended` → `active` (or `pending` if the email was never verified). |
| 6 | POST | `/users/{user_id}/force-logout` | support+ | Ends every refresh session. |
| 7 | POST | `/users/{user_id}/sessions/{session_id}/revoke` | support+ | The session must be live and belong to that user, otherwise 404. |
| 8 | POST | `/users/{user_id}/verification` | manager+ | `state`: `verified`, `rejected` or `unverified`. Manual override of `users.verification`. |
| 9 | POST | `/users/{user_id}/delete` | super_admin | Soft delete: status `deleted`, `deleted_at`, sessions ended. `confirm_email` must match the account (case-insensitive), otherwise 422. |
| 10 | GET | `/organizations` | support+ | `q` matches name, slug or the exact id; filters `type`, `status`, `verified`; paginated; active member count. Deleted organizations are left out. |
| 11 | GET | `/organizations/{org_id}` | support+ | Organization fields, `open_jobs` count, plus active members (with their account `verification`) (owners first, at most 100; the total is `member_count`). |
| 12 | POST | `/organizations/{org_id}/suspend` | manager+ | `active` → `suspended`. |
| 13 | POST | `/organizations/{org_id}/restore` | manager+ | `suspended` → `active`. |
| 14 | POST | `/organizations/{org_id}/verification` | manager+ | `verified: true` sets `verified_at` to now; `false` clears it. |

New 409 codes: `ADMIN_ACCOUNT` (the target is active admin staff: use `/admin/staff`) and `INVALID_STATE` (deleted account, or a change that changes nothing). Acting on yourself returns `SELF_ACTION`.

## Permission levels

| Capability key | analyst | support | manager | super_admin |
|---|---|---|---|---|
| `users.read`: view users, organizations and the summary | | ✓ | ✓ | ✓ |
| `users.manage`: suspend, restore, force logout, revoke a session | | ✓ | ✓ | ✓ |
| `users.verify`: user and organization verification | | | ✓ | ✓ |
| `orgs.manage`: suspend or restore an organization | | | ✓ | ✓ |
| `users.delete`: soft-delete an account | | | | ✓ |

The keys also appear in `GET /admin/me` → `permissions`. A refusal for a too-low level is 403 and is audited as `admin.access.denied`.

## Audit actions

`user.suspended`, `user.restored`, `user.deleted`, `org.suspended`, `org.restored` (category `admin_action`); `user.sessions.revoked`, `user.session.revoked` (`security`); `user.verification.set`, `org.verification.set` (`verification`). The new target types are `user`, `organization` and `auth_session`. Organization rows also carry `org_id`. These are text columns in the database, so nothing needed a migration.

## Behaviour notes

- **Suspension** takes effect on the user's next request: `get_current_user` already refuses suspended accounts (403 `ACCOUNT_SUSPENDED`). A suspended organization already returns 404 on its workspace routes through the existing `startup_org_or_404` / `org_access` checks.
- **Force logout** ends refresh sessions only. An access token that was already issued keeps working until it expires (`ACCESS_TOKEN_EXPIRE_MINUTES`, 15 by default). Suspend if the user must be stopped immediately.
- **Delete** does not wipe personal data and cannot be undone from the console. Fulfilling an erasure request is Step 15i. The email stays on the row, so the address cannot be registered again.
- Verification here is a manual override. In 15d, approving a verification request writes the same columns.
- Writes share the 15a admin write limit (`ADMIN_WRITE_LIMIT` per `ADMIN_WRITE_WINDOW_SECONDS`, 30 per 60 s by default) → 429.
- Request bodies reject unknown fields (422), so `status`, `deleted_at`, `verified_at` and the like can never be set directly.

## Not in 15c

- **Not in the API yet:** plan tier (Step 14) and open moderation cases (15e).
- **Not built:**
  - resetting 2FA for ordinary users (they have no MFA factors yet);
  - a CSV export of the user list;
  - undeleting an account.
- **Frontend wiring:** phase B. The users page audit link should use `/admin/audit?target=<userId>`.

## Run it

```bash
cd backend
pytest app/tests/test_admin_users.py                     # SQLite
FORMA_TEST_DATABASE_URL=postgresql+asyncpg://... pytest app/tests/test_admin_users.py
ENVIRONMENT=development python scripts/seed_dev.py        # adds 3 demo accounts (15c)
```
