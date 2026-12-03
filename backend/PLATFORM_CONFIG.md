# Step 15l: platform configuration (backend phase A)

Three records back `/admin/config`, `/admin/config/new` and `/admin/settings`:
- **Feature flags:** one row per flag key, with its type, value, rollout percentage, environments, owning team and status.
- **Platform limits:** named quotas and throttles with a number or a text value, a unit, a scope and an owning team.
- **Admin preferences:** each admin's own console preferences (notification channels per category, theme, density, font size, contrast, motion).

**Registries only (plans L1 and L2).** Nothing in the application reads flags or limits yet. Changing a flag records and plans the change; it does not switch behaviour. The limits the API enforces today (rate limits, upload sizes and so on) stay in `app/core/config.py` and the environment.

Code: `app/services/platform_config_service.py` and `app/services/admin_preferences_service.py`; migration `0065_step15l_platform_config`.

## API (10 operations)

Admin side only (admin token, admin host only). There are no deletes.

**Flags and limits** (`/api/v1/admin/config`):
- Every GET needs analyst+ (`config.read`).
- Flag writes need manager+ (`flags.manage`).
- Limit writes need super admin (`limits.manage`). A limit change affects everyone on the platform once something reads it.
- Every write needs a `reason` (3–500 characters) and counts against the shared admin write limit.

| Method | Path | Notes |
|---|---|---|
| GET | `/flags` | Filters: `status`, `owner_team`, `flag_type`, `environment`, `q` (key, name, description or exact id), `limit` / `offset`. Sorted by key. The `counts` are by status, over all flags. |
| POST | `/flags` | `key`, `name` (2–200), `description` (≤ 2000), `flag_type` (default `boolean`), `value` (defaults by type: `false`, `0`, `""`, `{}`), `status` (`off` default, `on` or `staged`), `environments` (default `["production"]`), `rollout_pct` (0–100, default 0), `owner_team`. |
| GET | `/flags/{id}` | With history. |
| PATCH | `/flags/{id}` | Any field except `key`. To archive, send `status: archived` (final). |
| GET | `/limits` | Filters: `scope`, `owner_team`, `q` (key, label, unit or exact id), `limit` / `offset`. Sorted by key. |
| POST | `/limits` | `limit_key`, `label` (2–200), exactly one of `value_num` (≥ 0, up to 14 digits and 4 decimals) or `value_text` (≤ 200), `unit` (≤ 32), `scope` (default `global`), `owner_team`. |
| GET | `/limits/{id}` | With history. |
| PATCH | `/limits/{id}` | Any field except `limit_key`. |

**Your preferences** (`/api/v1/admin/me/preferences`, next to `/admin/me`):
- Any active admin, for their own row only. There is no admin id in the route, so nobody can read or change someone else's.
- Like `PATCH /admin/me`: no `reason` is asked, a change is audited, and a request that changes nothing writes nothing (200, no audit row).

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/me/preferences` | `notifications` (one entry per category with `in_app`, `email`, `push`, `locked`), `theme`, `density`, `font_scale`, `high_contrast`, `reduce_motion`, `updated_at` (null until your first change; the defaults apply until then). |
| PATCH | `/admin/me/preferences` | Send only what changes. Notifications per category and channel, e.g. `{"notifications": {"approvals": {"email": true}}}`. |

## Rules

**Keys.**
- `key` and `limit_key`: 2–63 characters of lowercase letters, digits and hyphens, not starting or ending with a hyphen.
- Unique: 409 `KEY_TAKEN`.
- Fixed after creation: they are not in the update bodies (422).

**Flag values.** The value must match `flag_type` (422 on `value`):
- `boolean`: `true` or `false`.
- `number`: a finite number (not a boolean).
- `string`: up to 500 characters.
- `json`: an object or an array, up to 8 KB.

Changing `flag_type` needs a `value` of the new type in the same request, unless the current value already fits.

**Flag environments.** A non-empty list of `development`, `staging` and `production`, each at most once. They are returned in that order whatever order they were sent in.

**Flag status.**
- `off`, `on`, `staged` or `archived`.
- A new flag cannot start `archived`.
- Archiving has its own audit action (`config.flag.archived`). `archived` is final: any later write gives 409 `INVALID_STATE`.
- No rule ties `status` to `rollout_pct` (the page shows staged flags at 0%).

**Limit values.**
- Exactly one of `value_num` / `value_text` at all times (422).
- To switch, send the new one and null the other in the same request, e.g. `{"value_text": "unlimited", "value_num": null}`.

**Preferences.**
- **Categories:** `security`, `escalations`, `sla_breaches`, `approvals`, `maintenance` (display order).
- **Locked:** `security` and `escalations` are always on, on every channel. Turning them off gives 422; sending `true` is accepted and changes nothing.
- **Defaults:** SLA breaches in-app and email; approvals and maintenance in-app only. Theme `system`, density `comfortable`, font size `default`, high contrast and reduce motion off.
- **Values:** `theme` is `system`, `light` or `dark`; `density` is `comfortable` or `compact`; `font_scale` is `small`, `default` or `large`.

**Common.**
- Server-set: `changed_by` (flags) and `updated_by` (limits) are the admin making the change; ids and timestamps. Sending any of them is a 422.
- A flag or limit write that changes nothing gives 409 `INVALID_STATE`.
- `owner_team` is one of `product`, `platform`, `security`, `trust`, `ai_quality`, `payments`, `identity`, `hiring`, `data` (shared with Step 15m system services).

## Audit actions

| Action | Category | Permission |
|---|---|---|
| `config.flag.created`, `config.flag.updated`, `config.flag.archived` | `configuration` | `flags.manage` |
| `config.limit.created`, `config.limit.updated` | `configuration` | `limits.manage` |
| `admin.preferences.updated` | `admin_action` | `admin.profile.manage_own` |

An update logs only the changed keys. Flag values are logged as they are (secret-looking keys inside a JSON value are redacted by the audit helper, as everywhere). Preference changes are logged with your admin account as the target, under the column names (e.g. `approvals_email`).

## Tables (differences from `database/schema.sql`)

`feature_flags`:
- **`key`:** the database checks length (2–63) and lowercase; the API checks the full pattern. SQLite (the test database) has no regex operator, so the full pattern is not a CHECK, as with help-article slugs.
- **`environments`:** a sorted, comma-separated string instead of `text[]`. Its CHECK lists the seven valid sets, so an empty list or an unknown environment cannot be stored, and the same CHECK works on PostgreSQL and SQLite.
- **`value`:** `json` instead of `jsonb`, like every other JSON column in this codebase. Checked against `flag_type` by the API.
- **Added:** `owner_team` (the page shows and filters by the owning team), with a CHECK.
- **New CHECKs:** `flag_type` (the `flag_kind` values, as String + CHECK instead of a PostgreSQL enum), `owner_team`, `environments`.
- `name` is capped at 200 characters and `description` at 2000.
- **Added index:** `(status, owner_team)` for the list filters.

`platform_limits`:
- **`platform_limit_has_value`:** now "exactly one" of `value_num` / `value_text`. schema.sql allowed both, leaving it unclear which one applies.
- **Added CHECK:** `value_num` ≥ 0 (a negative quota or throttle has no meaning).
- **Added:** `owner_team`, with a CHECK.
- **`limit_key`:** the same key rule as flags.
- `label` and `value_text` are capped at 200, `unit` at 32.

`admin_preferences` (new, not in schema.sql):
- The settings page needs somewhere to keep notification and display choices.
- One row per admin (`admin_id` is the primary key, FK `admin_members` ON DELETE CASCADE).
- One boolean column per optional category and channel (nine columns) instead of a JSON document, so every value has a type and a NOT NULL. The two locked categories have no columns.
- CHECKs on `theme`, `density` and `font_scale`.

## Not in 15l

- **Freeze windows and maintenance tab:** deferred (plan L4). schema.sql has no table for them.
- **"Config drift" on the summary strip:** there is one environment's database, so nothing to compare. The strip's active and staged flag counts come from the flag list `counts`.
- **Nothing reads flags or limits yet** (plans L1 and L2): no evaluation endpoint, no SDK, no per-user rollout bucketing, no cache.
- **Other settings sections** (work preferences, delegation, wellbeing, on-call, my audit trail): no backend in this step. Profile, access, security keys and sessions already come from `/admin/me` (15a).
- **Notifications are not sent:** the preferences are stored, but there is no admin notification delivery yet (Step 15q).
