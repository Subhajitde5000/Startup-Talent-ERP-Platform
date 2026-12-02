# Step 15a — admin accounts and access (backend phase A)

Backend per the approved plan (A1–A15, G4 = no staff UI yet). **Frontend wiring (phase B) is done:** `/admin/login`, `/admin/profile`, `/admin/profile/edit` and the "My access" / sessions parts of `/admin/staff` use this API through `frontend/lib/api/client.ts` and the admin auth context. Staff management (create, change level, revoke, reset MFA) still has no UI: use the API or `scripts/bootstrap_admin.py`. Schema: Alembic revision `0054_step15a_admin_access` (`0053_step8g_mentor_agreements` → `0054`).

## How it works

1. **Password step**: `POST /api/v1/admin/auth/login` checks the email and password of an **active admin member**, then the member's IP allow-list. It never returns tokens. It returns a 5-minute MFA challenge. On the first sign-in (or after an MFA reset) the response also carries a new TOTP secret, once, as an `otpauth://` URI for the QR code plus the base32 text.
2. **MFA step**: `POST /api/v1/admin/auth/mfa/verify` takes the challenge and a 6-digit TOTP code. Once enrolled, a single-use recovery code like `abcde-fghij` also works. Only then is an **admin session** (`auth_sessions.kind = 'admin'`) created. Completing enrollment also returns 10 recovery codes, once.
3. **Tokens**: the access token (10 min, never longer than the member's idle timeout) is signed with `ADMIN_JWT_SECRET` and carries its own audience and type. Keep it in memory only. The refresh token is **only** an `HttpOnly; Secure; SameSite=Strict` cookie, `forma_admin_refresh`, scoped to `Path=/api/v1/admin/auth`.
4. **Every request** re-reads the session row, the account, the `admin_members` row and the IP allow-list. Revoking a session or a member, or resetting MFA, therefore takes effect on the next request, not when the access token expires.
5. **Session end**: `POST /admin/auth/refresh` rotates the cookie. Reusing a rotated token revokes the whole chain. Refresh is refused after `admin_members.session_ttl_min` idle minutes (5–480, default 30), or after the absolute cap `ADMIN_SESSION_MAX_HOURS` (default 8; rotation never extends it). After that, a full password + MFA sign-in is needed.

**User and admin credentials are walled off.** A user token on an admin route gets 401. An admin token on a user route gets 401 (different secret, type and audience). `/auth/login` refuses admin accounts with the generic "Invalid email or password." (logged as `admin_account_user_login`). `/auth/refresh` refuses admin sessions, and user sessions owned by an active admin.

## API (`/api/v1/admin`, 14 operations)

| # | Method | Route | Who | Notes |
|---|---|---|---|---|
| 1 | POST | `/auth/login` | public | `mfa_required` or `mfa_enrollment_required` (+ `otpauth_uri`, `secret`) |
| 2 | POST | `/auth/mfa/verify` | challenge | Sets the refresh cookie; `recovery_codes` only at enrollment |
| 3 | POST | `/auth/refresh` | cookie | Rotates; idle + absolute expiry; reuse detection |
| 4 | POST | `/auth/logout` | cookie | 204; revokes the session and clears the cookie |
| 5 | GET | `/me` | any level | Profile, level, allow-list, ttl, MFA status, capability list |
| 6 | PATCH | `/me` | any level | `display_name`, `title` (= `users.headline`), `department`, `emergency_phone`, `avatar_initials` |
| 7 | GET | `/me/sessions` | any level | Own live admin sessions, paginated, `is_current` |
| 8 | DELETE | `/me/sessions/{id}` | any level | Own sessions only; anyone else's → 404 |
| 9 | POST | `/me/mfa/recovery-codes` | any level | Needs a current TOTP code; old unused codes stop working |
| 10 | GET | `/staff` | manager+ | `level`, `status=active\|revoked\|all`, `q`, `limit` ≤ 100, `offset` |
| 11 | POST | `/staff` | super_admin | New **dedicated** account (email must be unused → 409 `EMAIL_IN_USE`); emails a single-use set-password link |
| 12 | PATCH | `/staff/{user_id}` | super_admin | `permission_level`, `department`, `ip_allowlist`, `session_ttl_min`; sets `last_review_at` |
| 13 | POST | `/staff/{user_id}/revoke` | super_admin | Reason required; ends access, admin role and sessions (final in 15a) |
| 14 | POST | `/staff/{user_id}/reset-mfa` | super_admin | Reason required; wipes factors and sessions; next sign-in re-enrolls |

Also changed: readiness `POST /organizations/{org_id}/readiness/{criterion_id}/sign-off` and `/reject` now need an **admin-console session at manager level or above** (A11). The legacy `user_roles.admin` row alone no longer works (401).

Errors use the usual `{error: {code, message, details}}` shape. New codes: `INVALID_MFA_CODE` (401), `ADMIN_IP_NOT_ALLOWED` (403), `SELF_ACTION`, `LAST_SUPER_ADMIN`, `ADMIN_REVOKED`, `EMAIL_IN_USE` (409).

## Permission levels

| Capability | analyst | support | manager | super_admin |
|---|---|---|---|---|
| Own profile, sessions, recovery codes | ✓ | ✓ | ✓ | ✓ |
| View staff list | | | ✓ | ✓ |
| Readiness sign-off / reject | | | ✓ | ✓ |
| Create admins, change levels, revoke, reset MFA | | | | ✓ |
| See other admins' emergency phone | | | | ✓ |
| Users and organizations (Step 15c, see `ADMIN_USERS.md`): view, suspend/restore, force logout | | ✓ | ✓ | ✓ |
| Verify users and organizations, suspend organizations (15c) | | | ✓ | ✓ |
| Delete a user account (15c, soft delete) | | | | ✓ |
| Verification queue totals (Step 15d, see `VERIFICATIONS.md`) | ✓ | ✓ | ✓ | ✓ |
| Verification queue, request detail, evidence download, record check results (15d) | | ✓ | ✓ | ✓ |
| Approve, reject or revoke a verification (15d) | | | ✓ | ✓ |
| Moderation queue totals (Step 15e, see `MODERATION.md`) | ✓ | ✓ | ✓ | ✓ |
| Moderation cases and user reports (with reporter); open, update, self-assign, escalate; dismiss a report; resolve as dismissed or warned (15e) | | ✓ | ✓ | ✓ |
| Resolve as removed or suspended, assign cases to others, change or resolve escalated cases (15e) | | | ✓ | ✓ |
| Appeals: read, record one received outside the product, self-assign (Step 15f, see `APPEALS_DISPUTES.md`) | | ✓ | ✓ | ✓ |
| Disputes: record, read, update, self-assign (15f) | | ✓ | ✓ | ✓ |
| Decide appeals (not your own decision), resolve disputes, assign either to others (15f) | | | ✓ | ✓ |
| Trust policies, rules and blocklists: read, test text with `evaluate` (Step 15g, see `TRUST_POLICIES.md`) | | ✓ | ✓ | ✓ |
| Create and edit policies, rules and blocklists (15g) | | | ✓ | ✓ |
| Fraud detections: read and review; security alerts: read (15g) | | ✓ | ✓ | ✓ |
| Acknowledge, resolve or dismiss security alerts (15g) | | | ✓ | ✓ |

Guards: nobody can change their own level, revoke themselves or reset their own MFA in the console (409 `SELF_ACTION`). The last active super_admin can never be demoted or revoked (409 `LAST_SUPER_ADMIN`). Editing your own IP allow-list must keep your current IP inside it (422). A `user_id` that is not an admin member gets 404.

## Tables (differences from `database/schema.sql`)

- `admin_members`:
  - `mfa_required` was **dropped**: MFA is always required.
  - `permission_level` is a VARCHAR + CHECK instead of a PG enum, as in earlier steps.
  - `ip_allowlist` is a JSON list of CIDR strings (at most 20) instead of `inet[]`, which keeps it portable to SQLite.
  - `session_ttl_min` has a CHECK of 5–480 and means the idle timeout.
  - Also has `revoked_at`.
  - `user_id` FK uses RESTRICT.
- `user_mfa_factors`:
  - `kind` is limited to `totp` and `recovery_code`.
  - New column `code_hash` (SHA-256 of a recovery code). A CHECK ties each kind to its column.
  - `secret_encrypted` holds AES-256-GCM (`v1:` prefix), with the user id bound as AAD.
  - On a TOTP row, `last_used_at` is the last accepted time step, so a code cannot be replayed.
  - Partial unique index: one live TOTP per user.
  - `users.two_factor_enabled` is kept in sync.
- `auth_sessions.kind`: new column, `user` | `admin` (default `user`).

## Security notes

- **Rate limits**:
  - password step: 10 per 15 min per IP, 5 per 15 min per account;
  - MFA: 5 per challenge and 10 per 15 min per account;
  - refresh: 30 per min per IP;
  - admin writes: 30 per min per admin.
- **Generic failures**: "no such user", "not an admin", "revoked" and "wrong password" all get the same 401. One argon2 verification always runs, so timing does not tell them apart either. Failures go to `login_attempts` with `admin_*` reasons.
- **Client IP**: `X-Forwarded-For` / `X-Forwarded-Host` are believed only when the direct peer is in `TRUSTED_PROXY_IPS`, which is **empty by default**. This also now applies to the user auth router, data-room view logging and the job-discovery rate-limit key (before, auth trusted the header from anyone).
- **Host policy**: when `ADMIN_ALLOWED_HOSTS` is set, every admin route answers 404 on any other host.
- **Audit**: every admin action (sign-in, MFA, staff changes, bootstrap CLI, refused requests) writes a hash-chained row to `audit_events` (Step 15b, see `backend/AUDIT_LOG.md`). Staff edits store before/after; revoke and reset store the reason. Emergency phone numbers are never written to the audit data. The 15a rows in `activity_events` were not copied over.
- **Production refuses to start** if `ADMIN_JWT_SECRET` is the default or equals `JWT_SECRET`, if `MFA_ENCRYPTION_KEY` is the default, or if `ADMIN_ALLOWED_HOSTS` is empty. `MFA_ENCRYPTION_KEY` must be base64 of exactly 32 bytes in every environment.

## Run it

```bash
cd backend
pip install -r requirements.txt            # adds cryptography==50.0.2, pyotp==2.12.2
../.venv/bin/alembic upgrade head           # 0054_step15a_admin_access

# First super admin (refused once any active admin exists). Password from a
# hidden prompt, or FORMA_ADMIN_PASSWORD for non-interactive deploys.
../.venv/bin/python scripts/bootstrap_admin.py create --email ops@forma.app --name "Ops Lead"
# Break-glass: lost authenticator AND recovery codes.
../.venv/bin/python scripts/bootstrap_admin.py reset-mfa --email ops@forma.app
```

Audit chain check (cron-friendly, exit 0 = ok, 1 = gaps, 2 = failed): `../.venv/bin/python scripts/verify_audit_chain.py [--full]`. Details are in `backend/AUDIT_LOG.md`.

**Dev seed** (`scripts/seed_dev.py`, password `Forma-Dev-2026!`): `admin@forma.dev` (super_admin), `admin-manager@forma.dev`, `admin-support@forma.dev` and `admin-analyst@forma.dev`. No MFA is seeded: the first sign-in shows the secret to add to an authenticator app.

**Settings** (`.env.example`): `ADMIN_JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `ADMIN_ALLOWED_HOSTS`, `TRUSTED_PROXY_IPS`, `ADMIN_ACCESS_TOKEN_EXPIRE_MINUTES`, `ADMIN_SESSION_MAX_HOURS`, `ADMIN_MFA_CHALLENGE_MINUTES`, `ADMIN_SETUP_LINK_HOURS`, `ADMIN_COOKIE_SECURE`, plus the `ADMIN_*_LIMIT` / `*_WINDOW_SECONDS` rate limits.

## Not in 15a

- WebAuthn/passkeys, SSO, SMS codes.
- The audit page (15b phase B); user and organization management (15c).
- Avatar upload; restoring a revoked admin.
- A staff management page (G4); staff changes go through the API or the bootstrap CLI.
- Gaps left for later: G1 elevation log, G2 `password_changed_at`, G3 metrics, G5 SSO/keys disabled.
