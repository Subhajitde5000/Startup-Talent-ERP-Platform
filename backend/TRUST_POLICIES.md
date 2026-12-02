# Step 15g: trust policies, fraud detections and security alerts (backend phase A)

Two parts, two migrations:

- `0059_step15g_policies`: the policy registry, its rules and blocklists, plus the `moderation_cases.policy_id` link.
- `0060_step15g_fraud_alerts`: the fraud detection review queue and security alerts.

Every admin write is audited in the same transaction.

## Part 1: policies, rules and blocklists

Code: `app/services/policy_service.py`, `app/routers/admin_policies.py`.

### API (`/api/v1/admin`, 12 operations, no deletes)

| Method | Path | Level |
|---|---|---|
| GET | `/policies` | support+. Filters: `status`, `severity`, `category`, `surface`, `q` (≤ 100 characters), `sort=updated_desc\|title_asc\|severity_desc`, `limit` (≤ 100) / `offset`. Returns registry-wide `counts`. |
| POST | `/policies` | manager+. Body: `title`, `version` (default `1.0`), `category`, `severity`, `effective_date`, `summary`, `surfaces`, `actions`, `owner_id` (an active admin of support level or higher; anything else is 422 on the field), `reason`. |
| GET | `/policies/{id}` | support+. The policy, its rules and its history. |
| PATCH | `/policies/{id}` | manager+. Any of the fields above, plus `status` (`draft`, `active`, `retired`). |
| GET | `/policy-rules` | support+. Filters: `policy_id`, `state`, `rule_type`, `surface`, `q`. |
| POST | `/policies/{id}/rules` | manager+. Body: `name`, `rule_type`, `surface`, `severity`, `action`, `state`, and either `pattern` or `blocklist_id`. |
| PATCH | `/policy-rules/{id}` | manager+. |
| GET | `/blocklists` | support+. Filters: `category`, `q`. Each item shows the first 5 entries (`examples`), `entry_count` and `rule_count` (the rules that use it). |
| POST | `/blocklists` | manager+. Body: `name`, `category`, `entries`. |
| GET | `/blocklists/{id}` | support+. All entries and the history. |
| PATCH | `/blocklists/{id}` | manager+. |
| POST | `/policies/evaluate` | support+. Body: `text` (1 to 5000 characters), optional `surface`. Rate limit: `POLICY_EVALUATE_LIMIT` per `POLICY_EVALUATE_WINDOW_SECONDS` per admin (default 30 per minute). |

`PATCH /moderation/cases/{id}` (15e) also accepts `policy_id`. An unknown id gives 422 and `null` unlinks the policy. The case detail shows `policy` as `{id, title, version}`.

### Rules

**Editing (D8).**
- Policies are edited in place, and the audit log keeps every earlier state.
- `version` is a label that staff change when the text changes; `title` + `version` is unique (409 `DUPLICATE_POLICY`).
- Nothing is deleted: a policy is `retired` and a rule is `paused`.

**Rule types (D9).** Only `keyword` and `blocklist` rules run.
- A keyword `pattern` is up to 50 phrases, one per line.
- A `blocklist` rule matches the entries of its list.
- Matching is case-insensitive and on whole words.
- The matcher is built only from `re.escape`-d phrases, so text typed by staff is never compiled as a regular expression.
- `regex`, `classifier` and `heuristic` rules are descriptions for a later engine. They stay `draft`: making one active gives 422 `RULE_NOT_EXECUTABLE`, and a database CHECK backs this up.

**Surfaces.** A rule's `surface` must be one of its policy's `surfaces`. Null means all of them.

**Blocklists.**
- Up to 1000 entries of up to 120 characters each.
- Entries are trimmed, lower-cased and de-duplicated.
- `name` is unique (409 `DUPLICATE_BLOCKLIST`).
- A list used by a rule cannot be removed: there is no delete, and the foreign key is RESTRICT.

**Evaluate (D10).** `evaluate` checks text against the active rules of active policies and returns the matches. It is the only consumer: no product surface calls it yet, and nothing is stored, enforced or counted.

### Tables (differences from `database/schema.sql`)

- **Hit statistics dropped:** `trust_policies.hit_count`, `policy_rules.hits_30d` and `precision_pct`. Nothing evaluates live content yet, so these numbers would be made up.
- **Arrays and enums → JSON and text + CHECK:**
  - `surfaces` is a fixed list (job_posting, screening_question, message, offer_letter, assessment, profile, mentorship_session, applicant_note, data_room, review);
  - `actions` holds `policy_action` values;
  - `rule_type` is a fixed list.
- **Length limits:** `category` is free text up to 60 characters; `version` up to 20; `title` up to 200; `summary` up to 4000.
- **Added:** `policy_rules.blocklist_id`.
- **Blocklist columns:**
  - `policy_blocklists.examples` becomes `entries` (JSON);
  - `entry_count` is computed, not stored;
  - `last_updated` is `updated_at`.
- **Case link:** `moderation_cases.policy_id`, nullable, ON DELETE SET NULL, indexed.

## Part 2: fraud detections and security alerts

Code:
- `app/services/fraud_service.py` (staff side);
- `app/services/security_alert_service.py` (producer, depends on models only so the sign-in code can import it);
- `app/routers/admin_fraud.py`.

### API (`/api/v1/admin`, 5 operations)

| Method | Path | Level |
|---|---|---|
| GET | `/fraud-detections` | support+. Filters: `status`, `open_only`, `threat_type`, `min_score` (0 to 100), `target_id`, `q` (target label, or an exact detection or target id), `sort=risk_desc\|detected_desc`, `limit` / `offset`. Returns registry-wide `counts` (`total`, `open`, `high_risk_open` (score ≥ 80), `confirmed`, `false_positive`). |
| GET | `/fraud-detections/{id}` | support+. Includes `review_note`, `reviewed_by` and history. |
| POST | `/fraud-detections/{id}/review` | support+. Body: `outcome` (`confirmed` \| `false_positive`), optional `note` (≤ 4000), `reason`. |
| GET | `/security-alerts` | support+. Filters: `status`, `active_only`, `severity`, `alert_type`, `user_id`, `limit` / `offset`. Newest activity first. Returns `counts` (`total`, `open`, `acknowledged`, `critical_active`). |
| PATCH | `/security-alerts/{id}` | manager+. Body: `status` (`acknowledged`, `resolved`, `false_positive`), `reason`. |

### Fraud detection rules

- **No detector yet.** Detections are written by a detector, and none exists yet (D13). Target, score, signals and automated action can never be set through the API: every input forbids extra keys (422).
- **`confirmed`** with a user, organization, job or review target that still exists opens or joins the active 15e case of type `fraud`:
  - source is `automated_flag`;
  - severity comes from the score: ≥ 90 critical, ≥ 75 high, ≥ 50 medium, otherwise low;
  - it does not count as a report;
  - the detection keeps `case_id`.

  Enforcement remains a human decision on that case. Other targets (a cluster, an endpoint, a deleted account) are closed without a case.
- **`false_positive`** closes the detection only.
- **Final.** A reviewed detection cannot be reviewed again (409 `INVALID_STATE`).
- **Self guard.** Nobody reviews a detection about themselves or their organization (409 `SELF_ACTION`).

### Security alert rules

**Producers (D13).** Two are wired, each in the same transaction as the sign-in event:

| `alert_type` | Raised when | Severity |
|---|---|---|
| `refresh_token_reuse` | A rotated user refresh token is used again (`POST /auth/refresh`). A token revoked by sign-out or expiry is not an alert. | high |
| `admin_refresh_token_reuse` | A rotated admin refresh token is used again (`POST /admin/auth/refresh`). | critical |

The alert holds the user, the IP and the session id. It never holds a token.

**Repeats.** A repeat of an `open` or `acknowledged` alert of the same type for the same user increments `occurrences` and `last_seen_at` instead of adding a row.

**Status changes.**
- `resolved` and `false_positive` are final (409 `INVALID_STATE`). A new occurrence opens a new alert.
- Setting the current status again also gives 409.
- Nobody changes an alert about themselves (409 `SELF_ACTION`).

**Audit.** Raising an alert is a system record, not an admin action, so it is not audited. Staff changes to an alert are audited.

### Tables (differences from `database/schema.sql`)

`fraud_detections`:
- **Fixed lists:** `threat_type` is a fixed list (synthetic_identity, account_takeover, credential_stuffing, forged_document, payment_fraud, fake_funding, scam_job, referral_abuse, location_spoofing, other).
- **Target:** `target_type` uses the 15e targets, or null.
- **Score and signals:** `risk_score` is 0 to 100 (CHECK); `signals` is a JSON list.
- **Added:**
  - `outcome`, `review_note`, `case_id`;
  - CHECK: `resolved` ⇔ `outcome` and `reviewed_at` are set.

`security_alerts`:
- **Fixed lists:** `alert_type` is a fixed list (refresh_token_reuse, admin_refresh_token_reuse, brute_force, impossible_travel, other).
- **`ip`:** inet becomes String(45).
- **Added:** `resolved_by`, `status_reason`, `occurrences`, `last_seen_at`.
- **Indexes:**
  - a partial index for the open queue;
  - a lookup index for repeat detection.

## Audit actions

| Action | Category |
|---|---|
| `policy.created`, `policy.updated`, `policy.rule.created`, `policy.rule.updated`, `policy.blocklist.created`, `policy.blocklist.updated` | configuration |
| `fraud.detection.reviewed` (`case_id` set when a case was opened or joined) | moderation |
| `security.alert.updated` | security |

Blocklist audits summarise the entries (the count, plus the phrases added and removed) instead of copying up to 1000 phrases twice.

## Not in 15g

- A content-scanning engine, live enforcement or hit statistics (D10).
- Execution of regex, classifier or heuristic rules (D9).
- A fraud detector (D13).
- Brute-force or impossible-travel producers.
- Seed data and the frontend (phase B, D12).
