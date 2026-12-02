# Step 15f: appeals and disputes (backend phase A)

**Appeals.** A person or organization affected by a 15e moderation decision can ask once, within 30 days, for the decision to be looked at again. A manager who did not make the original decision upholds or overturns it. An overturn undoes what the decision changed.

**Disputes.** A disagreement between two parties, such as an unpaid mentorship or a withdrawn offer, is recorded by support staff. Staff mediate it and a manager resolves it with an outcome. No money moves, because there is no escrow (D6).

Every admin write is audited in the same transaction. Code: `app/services/appeal_service.py`, `app/services/dispute_service.py`; migration `0058_step15f_appeals_disputes`.

## API (12 operations)

User side (`/api/v1`, normal user token; admin tokens get 401):

| Method | Path | Who |
|---|---|---|
| GET | `/moderation/decisions` | Signed-in user. Lists decisions about you or your removed reviews: `action`, `categories`, `resolved_at`, `appealable`, `appeal_deadline` and your `appeal` with its outcome and `decision_note`. Dismissed cases are not listed. With `?organization_id=`, it lists the organization's decisions instead (owner/admin only: 404 for non-members, 403 for members and viewers) plus `active_disputes`. |
| POST | `/appeals` | Body: `case_id`, `reason` (20 to 4000 characters). 5 per user per day. |

Admin side (`/api/v1/admin`, admin token, admin host only):

| Method | Path | Level |
|---|---|---|
| GET | `/appeals` | support+. Filters: `status`, `outcome`, `priority`, `assigned=me\|unassigned`, `q` (≤ 100 characters), `sort=created_desc\|created_asc\|priority_desc`, `limit` (≤ 100) / `offset`. Returns registry-wide `counts` (`total`, `pending`, `upheld`, `overturned`). |
| POST | `/appeals` | support+. Records an appeal received outside the product (for example by email from a suspended user, D2). Body: `case_id`, `statement`, `reason`. |
| GET | `/appeals/{id}` | support+. The appeal, the case resolution and enforcement, `reversal`, and history. |
| POST | `/appeals/{id}/assign` | support+ may take an unassigned appeal or drop their own; assigning others needs manager+. Assigning an `open` appeal moves it to `in_review`. |
| POST | `/appeals/{id}/decide` | manager+. Body: `outcome` (`upheld` \| `overturned`), optional `decision_note` (shown to the appellant), `reason`. |
| GET | `/disputes` | support+. Filters: `status`, `context_type`, `party_id`, `assigned`, `q`, `sort=created_desc\|created_asc\|deadline_asc\|amount_desc`, `limit` / `offset`. Returns `counts` (`total`, `active`, `overdue`, `resolved`). |
| POST | `/disputes` | support+. Body: `title`, `claimant` / `respondent` (`{type: user\|organization, id}`), optional `context_type` (`offer`, `hire`, `mentorship`, `deliverable`) + `context_id`, `amount` + `currency` (3 upper-case letters, default INR), `details`, `deadline`, `reason`. |
| GET | `/disputes/{id}` | support+. |
| PATCH | `/disputes/{id}` | support+. Any of `title`, `status` (`open`, `in_review`, `awaiting_info`), `deadline` (null clears it), `amount`, `currency`, `details`, `assignee_id`, plus `reason`. Support staff may only take or drop the dispute themselves. |
| POST | `/disputes/{id}/resolve` | manager+. Body: `outcome` (`claimant_favoured`, `respondent_favoured`, `split`, `withdrawn`), `resolution`, `reason`. |

## Rules

**Who may appeal (D1).**
- The user the decision was about.
- The author of a removed review.
- An active owner or admin of an organization whose profile or job was acted on. Members and viewers get 403.
- Anyone else gets 404, the same as an unknown case, so case ids cannot be probed.

**Which decisions can be appealed.**
- Only resolved `warned`, `removed` or `suspended` decisions, never `dismissed`.
- Only once, within `APPEAL_WINDOW_DAYS`.
- Errors (409): `NOT_APPEALABLE`, `APPEAL_WINDOW_CLOSED`, `APPEAL_EXISTS`.

**Server-copied fields.** The server copies `original_decision`, `priority`, the appellant and the organization from the case. A client that sends them gets 422, because every input forbids extra keys.

**Overturn (D3).** An overturn restores what the decision changed:
- a suspended user or organization is restored through the 15c code, which writes its own audit row;
- a removed job goes back to its earlier status;
- a hidden review is shown again and the mentor rating is recomputed.

What happened is kept in `reversal`. Anything that can no longer be reversed (a deleted account, a job closed since) is recorded but not forced. The case keeps its resolution and history.

**Self guards.**
- The manager who made the original decision cannot decide its appeal.
- Nobody handles an appeal or dispute about themselves, their organization, or one they are a party to (409 `SELF_ACTION`).

**Disputes.**
- **Sides:** each side is exactly one user or one organization, and the two sides must differ.
- **Context:** with a context, the two parties must be its two sides, in either order:
  - offer and hire: the employer organization and the candidate;
  - mentorship and deliverable: the startup organization and the mentor.
- **Unknown references:** unknown or deleted parties or contexts give 422 on the field, never 404.
- **Finality:** a resolved dispute is final (409 `INVALID_STATE`).
- **Audit organization:** the audit `org_id` is the claimant organization, otherwise the respondent organization.

**Notifications and audit.**
- No notifications are sent (D4). Appellants read the outcome in `GET /moderation/decisions`.
- An appeal filed by the user themselves is not an admin action and is not audited, like 15e reports.

## Audit actions

`moderation.appeal.recorded`, `moderation.appeal.assigned`, `moderation.appeal.decided`, `dispute.opened`, `dispute.updated`, `dispute.resolved`. All are in category `moderation`.

## Tables (differences from `database/schema.sql`)

`moderation_appeals`:
- **`original_case_id`:** NOT NULL + UNIQUE, ON DELETE RESTRICT (schema.sql has it nullable with SET NULL). An appeal without its decision means nothing.
- **`original_decision`:** holds the 15e resolution action, copied by the server.
- **`status` and `outcome`:** `status` is `open/in_review/resolved`; `outcome` is `upheld/overturned`.
- **Added:** `organization_id`, `recorded_by`, `assigned_to`, `decided_by`, `decided_at`, `decision_note` and `reversal` (JSON).
- **Dropped:** `submitted_at`, which is the same as `created_at`.

`disputes`:
- **Dropped:**
  - `parties`, which is built from the party columns;
  - `escrow_status`, because there is no escrow until Step 14.
- **Added:**
  - `claimant_org_id` / `respondent_org_id` (one user or organization per side);
  - `context_type` + `context_id`;
  - `resolution_outcome`, `resolved_by`, `resolved_at`, `created_by`.
- **Column naming:** the `reason` column is exposed as `details` in the API.
- **Types:**
  - `amount` is Numeric(14,2);
  - `status` is `open/in_review/awaiting_info/resolved`.

## Configuration

- `APPEAL_SUBMIT_LIMIT` / `APPEAL_SUBMIT_WINDOW_SECONDS`: default 5 per day per user.
- `APPEAL_WINDOW_DAYS`: default 30.
- Admin writes share the 15a `ADMIN_WRITE_LIMIT`.

## Not in 15f

- Disputes filed by users (D5).
- Escrow and payments (D6).
- Notifications (D4).
- Seed data and the frontend (phase B).
