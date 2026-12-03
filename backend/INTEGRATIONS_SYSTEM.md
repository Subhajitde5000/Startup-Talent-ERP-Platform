# Step 15m: integrations and system status (backend phase A)

Five records back `/admin/integrations` and `/admin/system`:
- **Integration providers:** third-party services the platform depends on (payments, identity, email and SMS, AI, storage, analytics), with status, quota use, the next secret rotation date and the fallback plan. The page's "credentials" and "failover" tabs are views of these fields (plan M3).
- **Webhook endpoints:** the platform's own incoming webhook routes per provider: path, signature scheme, a reference to where the signing secret is kept (never the secret itself) and delivery figures.
- **System services:** the platform's own services with tier, owning team, status and the latest SLO, latency and error figures.
- **System incidents:** outages and degradations (`INC-YYYY-xxxxxx`), from open to resolved.
- **System alerts:** alerts on a service, optionally linked to an incident, acknowledged and resolved by staff.

**Staff-kept records only (plan M2).** No job polls providers or receives monitoring data yet. Status, figures and alerts are entered by hand, and the API does not measure anything itself.

Code: `app/services/integrations_service.py` and `app/services/system_status_service.py`; routers `admin_integrations.py` and `admin_system.py`; migration `0066_step15m_integrations_sys`.

## API (22 operations)

Admin side only (admin token, admin host only). There are no deletes: disable or resolve instead. Every write needs a `reason` (3–500 characters) and counts against the shared admin write limit. Lists take `limit` (1–100, default 50), `offset` and `q`, and return `total` and `counts` (counts are over all rows, not just the filtered ones). Every detail includes its history, newest first.

**Integrations** (`/api/v1/admin/integrations`). GETs need analyst+ (`integrations.read`); writes need manager+ (`integrations.manage`).

| Method | Path | Notes |
|---|---|---|
| GET | `/providers` | Filters: `status`, `category`, `rotation_state` (`none`, `current`, `due_soon`, `overdue`), `fallback_enabled`, `q` (key, name or exact id). Sorted by name. `counts`: by status, plus `rotation_due_soon` and `rotation_overdue`. |
| POST | `/providers` | `provider_key`, `name` (2–200), `category`, `status` (default `active`), `quota_used_pct` (0–100, 2 decimals), `secret_rotation_due` (a date), `fallback_enabled` (default false), `fallback_strategy` (≤ 200). |
| GET | `/providers/{id}` | With `rotation_state`, `webhook_count` and history. |
| PATCH | `/providers/{id}` | Any field except `provider_key`. To take a provider out of use, set `status: disabled`. |
| GET | `/webhooks` | Filters: `provider_id`, `status`, `signature_scheme`, `q` (path or exact id). Sorted by path. `counts`: by status, plus `avg_delivery_rate_pct` over active endpoints that have a figure. |
| POST | `/webhooks` | `provider_id`, `endpoint_path`, `signature_scheme`, `secret_ref` (optional), `delivery_rate_pct` (0–100), `avg_latency_ms` (≥ 0), `status` (default `active`). |
| GET | `/webhooks/{id}` | With `provider` (`id`, `provider_key`, `name`), `secret_ref_set` and history. |
| PATCH | `/webhooks/{id}` | Any field except `provider_id`. `secret_ref: null` clears the reference. |

**System status** (`/api/v1/admin/system`). GETs need analyst+ (`system.read`). Incidents, alerts and service health need support+ (`system.operate`: the people on call). Adding a service or changing its name, tier or owner needs manager+ (`system.manage`).

| Method | Path | Level | Notes |
|---|---|---|---|
| GET | `/summary` | analyst | `overall_status`, `services` (counts by status), `tier1_not_operational`, `open_incidents`, `open_incidents_by_severity`, `firing_alerts`, `acknowledged_alerts`. |
| GET | `/services` | analyst | Filters: `status`, `tier`, `owner`, `q` (key, name or exact id). Sorted by tier, then name. Each item has `open_alerts`. |
| POST | `/services` | manager | `service_key`, `name`, `tier` (1–3, default 1), `owner`, and optionally the starting health: `status` (default `operational`), `slo_attainment`, `p95_ms`, `error_rate_pct`. |
| GET | `/services/{id}` | analyst | With history. |
| PATCH | `/services/{id}` | manager | `name`, `tier`, `owner` only. |
| PATCH | `/services/{id}/health` | support | `status`, `slo_attainment`, `p95_ms`, `error_rate_pct` (null clears a figure). `checked_at` becomes now. |
| GET | `/incidents` | analyst | Filters: `state`, `severity`, `open=true` (all unresolved), `q` (reference, title, affected or exact id). Newest started first. |
| POST | `/incidents` | support | `title`, `severity` (default `medium`), `state` (default `open`, cannot be `resolved`), `affected` (≤ 200), `impact` (≤ 1000), `started_at` (default now, not in the future, with a time zone). |
| GET | `/incidents/{id}` | analyst | With `opened_by`, `alert_count` and history. |
| PATCH | `/incidents/{id}` | support | Any field. Sending `state: resolved` resolves it. |
| GET | `/alerts` | analyst | Filters: `state`, `severity`, `service_id`, `incident_id`, `open=true`, `q` (rule or exact id). Newest started first. |
| POST | `/alerts` | support | `service_id`, `rule` (2–200), `severity` (default `medium`), `incident_id` (optional), `started_at` (default now, not in the future). Always created `firing`. |
| GET | `/alerts/{id}` | analyst | With `service`, `incident` (`id`, `reference`, `state`), who acknowledged and resolved it and when, and history. |
| PATCH | `/alerts/{id}` | support | `rule`, `severity`, `state`, `incident_id` (null unlinks). |

## Rules

**Keys.**
- `provider_key` and `service_key` follow the 15l key rule: 2–63 characters of lowercase letters, digits and hyphens, not starting or ending with a hyphen.
- Unique: 409 `KEY_TAKEN`.
- Fixed after creation: they are not in the update bodies (422).

**Providers.**
- `category`: `payments`, `identity`, `communications`, `ai`, `storage`, `analytics`, `other`.
- `status`: `active`, `degraded`, `disabled`, `failed`.
- `rotation_state` is computed from `secret_rotation_due`: `none` (no date), `overdue` (the date has passed), `due_soon` (within 30 days, inclusive) or `current`.
- `fallback_strategy` is required while `fallback_enabled` is true. This is checked on create and on the result of an update: enabling fallback without a strategy gives 422 on `fallback_enabled`, and clearing the strategy while enabled gives 422 on `fallback_strategy`.

**Webhook endpoints.**
- `endpoint_path` is one of the platform's own routes: `/webhooks/` followed by lowercase letters and digits in segments joined by `-`, `_` or `/` (no trailing slash, no empty segments, ≤ 200 characters). Unique: 409 `KEY_TAKEN`.
- `provider_id` must be an existing provider (422 on `provider_id`) and is fixed after creation.
- `signature_scheme`: `hmac_sha256` or `jwt_rs256`.
- `status`: `active`, `paused`, `disabled`.
- **`secret_ref` is write-only.** It must look like a reference (`scheme:location`, e.g. `vault:kv/integrations/payments`, ≤ 200 characters, no spaces), so a pasted raw secret is rejected. Reads return only `secret_ref_set`. The audit log stores it as `[redacted]`.

**Services.**
- `status`, best to worst: `operational`, `maintenance`, `degraded`, `partial_outage`, `major_outage`.
- `owner` is one of the 15l teams (`product`, `platform`, `security`, `trust`, `ai_quality`, `payments`, `identity`, `hiring`, `data`).
- `slo_attainment` 0–100 with 2 decimals; `error_rate_pct` 0–100 with 3 decimals; `p95_ms` 0–3,600,000.
- Health has its own route and level, so support can record an outage without being able to rename the service. Neither body accepts the other's fields (422).

**Incidents.**
- `severity` is the page's SEV scale: SEV1 = `critical`, SEV2 = `high`, SEV3 = `medium`.
- `state`: `open`, `investigating`, `identified`, `monitoring`, `resolved`. Any move between the four unresolved states is allowed.
- Resolving sets `resolved_at` and has its own audit action. `resolved` is final: any later write gives 409 `INVALID_STATE`.
- `reference` (`INC-YYYY-xxxxxx`), `opened_by`, `resolved_at` and `alert_count` are server-set.

**Alerts.**
- Moves: `firing` → `acknowledged` → `resolved`, or `firing` → `resolved`. Any other move gives 409 `INVALID_STATE`. `resolved` is final.
- Acknowledging stamps `acknowledged_by` and `acknowledged_at`; resolving stamps `resolved_by` and `resolved_at`. These are always the admin making the change.
- `service_id` must exist (422 on `service_id`) and is fixed. A linked `incident_id` must exist (422 on `incident_id`).

**Summary.**
- `overall_status` is the worst status among tier-1 services, or null when there are none. Tier 2 and 3 services do not change it.
- `open_incidents` counts every unresolved state.

**Common.**
- Server-set fields (ids, timestamps, `checked_at`, computed fields, the people fields) are rejected if sent (422).
- A write that changes nothing gives 409 `INVALID_STATE`.
- An unknown id in the path gives 404.

## Audit actions

| Action | Category | Permission |
|---|---|---|
| `integration.provider.created`, `integration.provider.updated` | `configuration` | `integrations.manage` |
| `integration.webhook.created`, `integration.webhook.updated` | `configuration` | `integrations.manage` |
| `system.service.created`, `system.service.updated` | `system` | `system.manage` |
| `system.service.health_updated` | `system` | `system.operate` |
| `system.incident.opened`, `system.incident.updated`, `system.incident.resolved` | `system` | `system.operate` |
| `system.alert.raised`, `system.alert.updated`, `system.alert.acknowledged`, `system.alert.resolved` | `system` | `system.operate` |

An update logs only the changed fields, with before and after values.

## Tables (differences from `database/schema.sql`)

`integration_providers`:
- **`provider_key`:** the 15l key rule, fixed after creation. The database checks length and lowercase; the API checks the full pattern (SQLite has no regex operator).
- **`category`:** limited to the seven values above, with a CHECK (schema.sql had free text).
- **`quota_text` → `quota_used_pct`** (0–100) and **`rotation` → `secret_rotation_due`** (a date). Both can then be sorted, filtered and warned on, and "credentials expiring" is computed rather than typed.
- **Added:** `fallback_strategy` (the failover tab), required while `fallback_enabled` (CHECK `integration_fallback_valid`).
- **Added index:** `(status, category)`.

`webhook_endpoints`:
- **`endpoint_url` → `endpoint_path`:** these are the platform's own routes (`/webhooks/...`), not external URLs. Unique.
- **`provider_id`:** NOT NULL with RESTRICT instead of CASCADE. There are no deletes, and an endpoint must never disappear silently with its provider.
- **Added:** `signature_scheme` (the page shows it).
- `secret_ref` is write-only in the API.
- **Added CHECKs:** `delivery_rate_pct` 0–100, `avg_latency_ms` ≥ 0, path shape, scheme, status.

`system_services`:
- **`service_key`:** the key rule, fixed after creation.
- **`status`:** String + CHECK instead of the `service_status` enum. `tier` is checked to 1–3.
- **`owner`:** required and limited to the 15l teams.
- **`error_rate_pct`:** numeric(6,3), because schema.sql's (5,3) cannot hold 100.
- **Added CHECKs:** `slo_attainment` and `error_rate_pct` 0–100, `p95_ms` ≥ 0.
- `checked_at` is set by the server.

`system_incidents`:
- **Added:** `reference` (unique) and `opened_by` (FK `admin_members`, SET NULL).
- **`severity`:** limited to `critical`, `high`, `medium` (SEV1–3).
- **`resolved_at`:** set by the server, present exactly when resolved (CHECK `incident_resolved_at_valid`).
- `affected` capped at 200 characters, `impact` at 1000.
- **Added index:** partial index on unresolved incidents.

`system_alerts`:
- **`service_id`:** NOT NULL with RESTRICT (schema.sql had it nullable with CASCADE). An alert is always about a service, and there are no deletes.
- **`severity`:** limited to SEV1–3.
- **Added:** `acknowledged_by`, `acknowledged_at`, `resolved_by` (server-set). `resolved_at` is present exactly when resolved, and an acknowledged alert always has `acknowledged_at` (CHECKs).
- **Added indexes:** `(state, started_at)`, `service_id`, `incident_id`.

## Not in 15m

- **`webhook_events`** (plan M1): created in Step 14c, where incoming webhooks are received and stored. Delivery figures here are typed in until then.
- **Nothing is measured** (plan M2): no provider polling, no health checks, no monitoring feed.
- **Status-page and maintenance tabs:** schema.sql has no tables for them.
- **"Uptime (30d)" on the summary strip:** needs status history over time. Only the current status is kept.
- **The page's "Mitigating" incident state:** not a separate state. It is open for decision (see the report); the five schema.sql states are kept.
