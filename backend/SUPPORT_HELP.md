# Step 15h: support tickets and help centre (backend phase A)

**Support tickets.** A signed-in user raises a ticket in the app and follows the conversation. Support staff triage, answer, add internal notes and resolve. Staff can claim the next ticket from the queue. The first-response SLA follows the priority.

**Help centre.** Public help articles are served on `/help` without sign-in. Internal runbooks (`audience = admin`) appear only on `/admin/help`. Managers write and publish both.

Every staff write is audited in the same transaction. Code: `app/services/support_service.py`, `app/services/help_service.py`; migration `0061_step15h_support`.

## API (16 operations)

Public (`/api/v1`, no token):

| Method | Path | Notes |
|---|---|---|
| GET | `/help/articles` | Published, non-internal articles. Filters: `q` (≤ 100 characters, title/summary), `topic`, `audience`, `limit` / `offset`. |
| GET | `/help/articles/{slug}` | One published article. Drafts, archived articles and runbooks give 404, so their slugs cannot be discovered. |

User side (`/api/v1`, normal user token; admin tokens get 401):

| Method | Path | Notes |
|---|---|---|
| GET | `/support/categories` | Active categories. |
| POST | `/support/tickets` | Body: `subject` (3–200), `body` (first message, 1–5000), optional `category_id` (active category), optional `organization_id` (an organization you are an active member of). Other values give 422. 409 `TICKET_LIMIT` when you already have `SUPPORT_MAX_OPEN_TICKETS` unresolved tickets. Rate limited. |
| GET | `/support/tickets` | Your own tickets only. Filters: `status`, `open_only`. |
| GET | `/support/tickets/{id}` | Your ticket and its thread. Internal notes and staff names are never returned. Anyone else's ticket gives 404. |
| POST | `/support/tickets/{id}/messages` | Reply. Moves `pending` or `resolved` back to `open`. `closed` is final (409). Rate limited. |

Admin side (`/api/v1/admin`, admin token, admin host only):

| Method | Path | Level |
|---|---|---|
| GET | `/support/tickets` | support+. Filters: `status`, `open_only`, `priority`, `category_id`, `sla` (`on_track`, `at_risk`, `breached`, `met`, `paused`), `assigned=me\|unassigned`, `requester_id`, `q`, `sort`, `limit` / `offset`. KPIs in `counts`. |
| POST | `/support/tickets/claim-next` | support+. Assigns you the oldest, most urgent unassigned ticket that is `new`, `open` or `escalated`. Uses `SKIP LOCKED` on PostgreSQL. |
| GET | `/support/tickets/{id}` | support+. Full thread (with notes) and history. |
| PATCH | `/support/tickets/{id}` | support+. Any of `status`, `priority`, `category_id`, `assignee_id`, plus `reason`. Assigning someone else needs manager+. |
| POST | `/support/tickets/{id}/messages` | support+. `body` and `internal` (default false). The first public reply sets `first_response_at`. |
| GET | `/support/categories` | support+. The same active categories requesters see, for the queue filter and re-categorising (added in phase B). |
| GET | `/help/articles` | analyst+. Every article, including drafts and runbooks. `counts` has `total`, `published`, `draft`, `archived`, `internal` and `by_topic` (non-archived articles per topic; added in phase B for the topic cards). |
| POST | `/help/articles` | manager+. Slugs are unique (409 `SLUG_TAKEN`). |
| GET | `/help/articles/{id}` | analyst+. |
| PATCH | `/help/articles/{id}` | manager+. Edit, publish or archive. A published article needs a body (422). |

## Rules

**Ticket statuses.**
- The statuses are `new`, `open`, `pending`, `on_hold`, `escalated`, `resolved` and `closed`.
- `closed` is final for everyone.

**SLA.**
- The first-response target is `SUPPORT_SLA_{URGENT,HIGH,NORMAL,LOW}_HOURS` after creation.
- The target is recomputed when the priority changes before the first reply.
- `sla_state` is computed on read:
  - `paused` while the ticket is pending;
  - `met` after the first reply;
  - `breached` past the target;
  - `at_risk` near the target.

**Self guard.** Staff cannot handle a ticket they raised themselves (409 `SELF_ACTION`).

**Audit privacy.** Message text is never copied into the audit log. The log keeps only the message id, its kind and its length. Article audits keep the body length, not the body.

**Server-owned fields.** The ticket number, requester, role, channel, SLA fields and `from_staff` are set by the server. Sending them gives 422.

**Categories.** Categories come from `scripts/bootstrap_support_categories.py`. The script is idempotent and runs in every environment, but categories are never inserted by a migration.

## Audit actions

`support.ticket.updated` and `support.ticket.replied` (claiming a ticket is recorded as `updated`). `help.article.created` and `help.article.updated`. All are in category `admin_action`.

## Tables (differences from `database/schema.sql`)

The full list is in `app/models/support.py`. In short:

`help_articles`:
- **Added:** `summary` and `updated_by`.
- **Dropped:** `view_count` and `helpful_count`.
- **Types:** `slug` is String(120) with the pattern `[a-z0-9-]`, instead of citext.
- **Default status:** `draft`.

`support_tickets`:
- **Statuses:** added `new` and `escalated`.
- **Dropped:** `sla_state`, which is computed.
- **Ticket number:** `TCK-YYYY-xxxxxx`.

`support_ticket_messages`:
- **Added:** `from_staff`.
- **Dropped:** `file_id` (no attachments yet).

## Configuration

- `SUPPORT_TICKET_LIMIT` / `SUPPORT_TICKET_WINDOW_SECONDS`: default 5 per hour.
- `SUPPORT_REPLY_LIMIT` / `SUPPORT_REPLY_WINDOW_SECONDS`: default 30 per hour.
- `SUPPORT_MAX_OPEN_TICKETS`: default 10.
- `SUPPORT_SLA_*_HOURS`: 2 / 4 / 24 / 72.

## Not in 15h

- Attachments.
- Email-to-ticket.
- Notifications to the requester.
- View and helpful counts on articles.
