# Forma Backend: Detailed Build Plan (v2)

Stack: Python, FastAPI, async SQLAlchemy 2.0, Alembic, PostgreSQL.
Roles: startup member/founder, mentor, investor, job seeker, employer, admin.

## How to use this file

- Build one step at a time. Finish and test it before the next.
- Per step: migration, models, schemas, services, endpoints, tests, then check against the frontend.
- Table names below come from `database/schema.sql`. That file is a REFERENCE: read only the tables the step needs, write Alembic revisions for them, never run or paste the whole file.
- If a table is marked **GAP**, it is not in schema.sql. Tell me first, propose the table, then add it by migration.
- If the frontend and schema.sql disagree, tell me and propose a fix.
- Every step ends with "Done when". Tick it in PROGRESS.md.
- Size limit per agent session: about 5 tables, about 12 endpoints and about 3 frontend pages. If a step is bigger, it is split into sub-steps (Step 5 is already split into 5a to 5n). Give the agent one sub-step at a time, or use the full-step prompt (`PROMPT_RUN_FULL_STEP.md`), which runs a whole step's sub-steps in order with a checkpoint after each. Steps 5 and 7 to 15 are already split into sub-steps. Steps 4 and 6 are not split; split them if the agent's plan is too big: ask for the same split (tables, endpoints, pages per sub-step) before starting any of them.

Standard for every step (from AGENTS.md): thin routers, logic in services, separate Create/Update/Read schemas, object-level permission checks, paginated lists, consistent error format, tests for happy path, validation, authentication failure and authorization failure.

## Frontend wiring happens per step

The frontend currently uses only demo data. For every step that has pages, do the work in two phases: (A) backend, tested and approved, then (B) wire that step's pages to the API, remove their demo data, and move the old demo records into a dev-only seed script. Step 16 is then only the final sweep for anything left over. Rules are in AGENTS.md section 0B.

## Decisions already made

UUID primary keys. Multi-role users (`user_roles`). Startups, employers and investor firms are all `organizations`. Cloudflare R2 for files. Resend in production, Gmail SMTP or Mailpit locally (`EMAIL_PROVIDER` + one `send_email()`). Own JWT auth. Redis (Upstash) for rate limiting. Messaging by polling first. PostgreSQL full-text search first.

Still open: payment provider (Razorpay proposed), background jobs (FastAPI BackgroundTasks first, worker later).

---

## STEP 0: Paper review (no code)

Parts:
1. List every entity found in the frontend pages, grouped by role.
2. Compare with `database/schema.sql`: what matches, what is missing, what is extra.
3. Known gaps to confirm (see below).
4. Permission matrix: role vs action (create, read own, read others, update, delete) for each entity.
5. Status lifecycles: application stages, offer states, mentorship states, deal stages, connection states.
6. Visibility rules: what each role can see of the others (startup profile toggles, data room, investor notes).
7. Output: `docs/design.md`.

Known gaps in schema.sql to decide on: connections and blocks (Step 6), mentor availability slots and session reviews (Step 8), investor preferences and watchlist (Step 9), report tables for community posts beyond `user_reports`.

Done when: `docs/design.md` is reviewed and approved by me.

---

## STEP 1: Project foundation

Parts:
1. Backend folder structure and FastAPI app factory, `/api/v1`.
2. Config with pydantic-settings, `.env.example`, dev/test/prod settings.
3. Docker Compose: PostgreSQL, Redis, Mailpit.
4. Async engine and session dependency, base model (`id`, `created_at`, `updated_at`).
5. Alembic for async; first revision creates extensions (`pgcrypto`, `citext`) and the `set_updated_at` function; runs up and down.
6. Error format, exception handlers, request-ID middleware, JSON logging, CORS allow-list, health and readiness endpoints.
7. Email service: `send_email()` with providers `smtp`, `resend`, selected by `EMAIL_PROVIDER`.
8. Test setup: pytest, test database, fixtures. Ruff and mypy, pre-commit.

Done when: app starts with one command, health works, tests run, migration applies and reverses, a test email shows in Mailpit.

---

## STEP 2: Authentication and account security

Tables (schema.sql section 2, extract in `database/auth_schema.sql`): `users`, `user_roles`, `auth_sessions`, `email_verification_tokens`, `password_reset_tokens`, `login_attempts`. (`user_mfa_factors` and `admin_members` are deferred to Step 15a; do not create them now.)

Parts:
1. Register: email, password, chosen role (creates `users` and `user_roles`). Strength rules. No leaking whether an email exists.
2. Password hashing with argon2.
3. Login: issue short-lived access token and refresh token (stored hashed in `auth_sessions`).
4. Refresh rotation: each refresh creates a new session row and links the old one through `replaced_by_session_id`. Reuse of a revoked token revokes the whole chain.
5. Logout and logout everywhere.
6. Email verification: single-use expiring token, resend with cooldown. Unverified users get limited access.
7. Password reset: request, email, single-use expiring token, new password, revoke all sessions.
8. Change password and change email (needs current password).
9. Roles: add a role later (`/register/role` says users can), primary role, role dependencies `require_role(...)`, `get_current_user`.
10. Account states: pending, active, suspended, deactivated, deleted. Suspended users are rejected everywhere.
11. Brute-force protection: Redis rate limits per IP and per account, record attempts in `login_attempts`, generic error messages.
12. Admin auth is NOT part of this step (it is Step 15a). Self-registration must never grant the `admin` role: `POST /auth/register` accepts only startup, mentor, investor, jobseeker or employer, and assigns it immediately as the primary role.
13. Later: OAuth login (Google, LinkedIn), TOTP MFA for all users.

Endpoints (examples): `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all`, `/auth/verify-email`, `/auth/resend-verification`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password`, `/users/me/roles`, `GET /users/me`.

Tests: wrong password, expired token, reused refresh token, unverified user, suspended user, wrong role, rate limit hit, attempt to self-register as admin.

Done when: register, verify, login, refresh, logout and reset all work, and protected routes reject wrong roles.

---

## STEP 3: Profiles, organizations and onboarding

Tables: `users` (profile fields), `skills`, `organizations`, `organization_members`, `organization_invites`, `talent_profiles`, `talent_profile_skills`, `mentor_profiles`, `startup_profiles` (created in Step 5), `user_readiness`.
Note: schema.sql has no separate generic `profiles` table and no `investor_profiles` or `employer_profiles`; employers and investor firms are organizations. Investor preferences are a **GAP** (Step 9).

Parts:
1. Edit own profile: name, avatar, handle, phone, locale, timezone.
2. Organizations: create (startup, employer, investor firm), edit, logo, slug, verification status.
3. Members and invites: invite by email, accept, roles (owner, admin, member, viewer), remove, transfer ownership.
4. Job seeker profile: headline, summary, experience, availability, salary expectation, skills, searchable flag.
5. Mentor profile: expertise, sectors, languages, fee, capacity, accepting requests.
6. Skills lookup with search and suggestions.
7. Onboarding: steps per role (`onboarding_step`), completeness score.
8. Privacy settings, notification preferences stub, delete account request.
9. Public view vs private view (separate Read schemas).

Endpoints (examples): `GET/PATCH /users/me`, `POST /organizations`, `GET/PATCH /organizations/{id}`, `POST /organizations/{id}/invites`, `POST /invites/{token}/accept`, `GET/PATCH /talent-profile/me`, `GET/PATCH /mentor-profile/me`, `GET /skills?q=`.

Done when: every role can finish onboarding, orgs and invites work, and permission checks stop outsiders.

### Sub-step 3d: Team management completion (startup `/startup/team`; same API serves employer and investor teams)

Steps 3b and 5c wired the basics (member list, invites, role change, remove, public toggle, task count). The team page still has actions that only change local screen state or show a toast, so it is not finished. Do this as its own sub-step, backend first, then frontend. About 0 to 1 new tables, 7 endpoints, 1 page. If this is too large, split it into 3d-1 (items 1 to 5, 8) and 3d-2 (the rest).

Backend:
1. **Deactivate and reactivate access.** The page has "Deactivate access" (single and bulk) that only changes local state. `member_status` already has `deactivated`. Add `POST /organizations/{id}/members/{user_id}/deactivate` and `/reactivate`. A deactivated member loses access to the organization immediately (every org permission check must treat it as not a member), keeps their history, and counts as not active in the team size. The last active owner can never be deactivated or removed. Only owner and admin can do it, and an admin cannot deactivate an owner.
2. **Resend invite.** The page's "Resend invite" is only a toast. Add `POST /organizations/{id}/invites/{invite_id}/resend`: issue a new token (the old one stops working, tokens stay hashed and single use), extend the expiry, send the email through `send_email()`, rate-limit it per invite and per organization.
3. **Invite email and message.** Today the accept link is only copied to the clipboard. Send the invite email (`send_email()` in a background task). The invite form also has a personal message and a "public" toggle: there is no `message` column on `organization_invites` and `is_public` lives on the member. Propose a small nullable `message` column (length-limited) and carry `is_public` into the new member on accept, or drop those two fields. Tell me before building.
4. **Bulk actions.** Bulk deactivate and bulk remove run as one request each (`POST /organizations/{id}/members/bulk` with an action and a list of up to 50 user ids), in one transaction, all-or-nothing, each target checked against the same rules as the single actions (last owner, role hierarchy, same organization). Invites can be bulk revoked the same way.
5. **Last active.** Update `last_active_at` on the member row, throttled (for example at most once every few minutes per member) so it does not write on every request. The table's "Last active" column reads it.
6. **Open roles card.** The "Open roles 3" card is demo data. Return `open_jobs_count` from 7a once it exists; until then hide the card or show an empty state, not a fake number.
7. **Roles at a glance and permissions modal.** This is static content. Keep it static, but it must match the real rules in the code (owner, admin, member, viewer). Add one test that fails if the permission table in the code and the text on the page diverge, or put the permission matrix in one shared place.
8. **Audit.** Role change, deactivate, reactivate, remove, ownership transfer and invite resend write to the audit log. (If the audit table from 15b is not built yet, write to `activity_events` or log structured events and move them later; tell me which.)
9. **Team export.** The CSV export is built in the browser from the loaded list. That is fine for the visible list; for large teams add `GET /organizations/{id}/members/export` (admin and owner only, no private fields such as phone).
10. Members endpoint filters and sort: role, status, department, text search on name and email, sort by name, joined, last active; paginated. The page currently filters in the browser, which breaks above one page of results.

11. **Removing a member must unassign their tasks.** The remove dialog promises "Their tasks will be unassigned". Today the backend only counts tasks. In the same transaction as remove (and deactivate, decide which), set `tasks.assignee_id` to null for that organization's tasks, and add a test. Comments and history stay.
12. **Make owner and transfer ownership.** The page lets an owner pick "Owner" in the role dropdown and has no transfer button, but the backend moves ownership only through `POST /organizations/{id}/transfer-ownership`. Decide one flow: either the dropdown calls transfer (with a confirmation, owner only, and the old owner becomes admin), or "Owner" is removed from the dropdown and a "Transfer ownership" action is added. Tell me which before building. Role change must never create a second owner by accident.
13. **Member profile drawer data.** The drawer shows bio, LinkedIn, tasks assigned, last active, joined and "public" status. `users.linkedin_url` exists but is not in the members response, so the "LinkedIn profile is not connected" toast is fake. Return `linkedin_url` (only when the member is public or the caller is an org member) and wire the link. Check that no private user field (phone, email of non-members) leaks through the members response.
14. **Message button (card and drawer).** Both "Message" buttons only show a toast. Direct messages are Step 11. In 3d, hide the button or leave it disabled with a clear label; wire it in Step 11. Add that to Step 11's page list.
15. **Founder badge and invite acceptance.** `is_founder` is shown as a badge; only the organization creator can have it and no endpoint may set it. Inviting an email that already has an account, or that is already a member, must give a clear error code, not a duplicate.

Security tests: viewer and member cannot manage the team; cross-organization IDs are rejected; an admin cannot touch an owner; a deactivated member gets 403 or 404 on every organization endpoint; the last owner is protected on every path (deactivate, remove, role change, bulk); the old invite token fails after resend; mass-assignment cannot set `status`, `is_founder`, `joined_at` through a normal update.

Frontend: wire the page's deactivate, reactivate, resend, bulk actions, server-side filters and sorting, "Last active", and the open roles card. Remove the local-only state changes. Show errors from the API (for example "You cannot remove the last owner").

Coverage of `/startup/team` (one file, `team/team-directory.jsx`, about 1,070 lines). Every control and the item that owns it:

| Control on the page | Owner |
|---|---|
| Member list, table and card views, search | 3b done, item 10 for server-side filters |
| Filters (role, status, department), sort | item 10 |
| Invite dialog (emails, title, department, role, message, public toggle, max 20) | 3b done, items 3 and 15 |
| Pending invites list, revoke | 3b done |
| Resend invite (menu and pending card) | item 2 |
| Change access role (table and drawer) | 3b done, item 12 for Owner |
| Edit title and department | 3b done |
| Public on profile toggle | 3b done |
| Task count per member | 5c done |
| Last active, joined | item 5 |
| Deactivate and reactivate (menu, drawer, bulk) | item 1, item 4 |
| Remove (single, bulk) and task unassignment | 3b done for single, items 4 and 11 |
| Member drawer (bio, LinkedIn, activity) | item 13 |
| Message button | item 14, Step 11 |
| Export CSV | item 9 |
| Open roles card, "Need more people?" links | item 6 |
| Roles at a glance, permissions modal | item 7 |

Done when: every button on `/startup/team` calls the API, nothing on the page changes only in local state, and the tests above pass.

---

## STEP 4: Files and media

**Status: deferred.** Step 5 does not need Step 4, so Step 5 can be built first. Build Step 4 before anything that must store real files (hire documents in 7h, data room in 9g, and any resume file upload in 7c). When it is built, add a short follow-up that wires uploads into the places listed under "Waiting for Step 4" in Step 5.

Tables: `files`. (Data room tables come in Step 9.)

Parts:
1. R2 integration (S3-compatible).
2. Upload flow: request signed upload URL, upload direct, confirm.
3. Validation by `kind` (logo, resume, pitch deck, financial model, legal, image): type, size, safe key names.
4. Private downloads with short-lived signed URLs after a permission check.
5. `scan_status` workflow (pending, clean, infected); scanner hook can be stubbed.
6. Cleanup of abandoned uploads (scheduled).
7. Avatar and logo thumbnails.

Done when: avatar, logo, resume and pitch deck upload and download with permission checks.

---

## STEP 5: Startup workspace (split into 5a to 5n)

**Do not give the agent "Step 5" as one task. Give it one sub-step at a time ("Do Step 5c only").** The whole startup section of the frontend (`/startup/*`) is about six steps of work, not one, so this step covers only the startup's own workspace. The rest of the `/startup/*` routes belong to later steps (see the route map below).

Already done in Step 3 (do not redo): team directory basics (the rest is sub-step 3d), member and invite management, startup organization create/edit (name, summary, website, city, founded year), founder profile, account settings. The team directory uses `organization_members`; there is no separate startup members table.

Step 4 (files) is deferred and is **not a blocker** for Step 5. Anything that needs an upload (logo, pitch deck, documents list) stays on demo data or is hidden until Step 4 is built; see "Waiting for Step 4" below.

### Sizing rule for every sub-step

Per agent session: at most about 5 tables, about 12 endpoints, and about 3 frontend pages. Backend first (phase A), then I approve, then frontend wiring (phase B) for that sub-step only. If the agent's plan is bigger than this, ask it to split.

### Rules for every sub-step (security and correctness)

- Every row belongs to an organization (`org_id`). Every endpoint checks that the caller is an active member of that organization with a sufficient role: viewer reads only, member edits content, admin and owner manage.
- IDOR and cross-organization checks, with a test for each: a task's `milestone_id`, `assignee_id`, label and readiness item must belong to the same organization as the task. An assignee must be an active member. A label or milestone from another organization is rejected.
- Server-controlled fields are never writable by the startup: `mentor_verified`, `readiness_score`, `signed_off_by`, `signed_off_at`, metric `source` values `mentor_verified` and `admin_verified`. Add a mass-assignment test for each.
- Only the startup organization type can have a startup profile. Soft-deleted organizations and suspended organizations return 404.
- All list endpoints are paginated with whitelisted sort and filter fields. Free-text fields have length limits. Rate-limit comment and metric writes.
- Single source of truth: `organizations` already holds name, summary, website, city and founded year. Do not duplicate them in `startup_profiles` (the `location` and `founded_on` columns in `schema.sql` duplicate them; tell me and drop them from the migration unless you have a reason). Team size is computed from members, not stored.
- Reference data (readiness criteria, default labels) is created by an idempotent bootstrap command, not by guessing in migrations. Old demo records go into the dev seed script (`backend/scripts`), never into migrations.

### Sub-steps

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **5a** Startup profile and visibility | Startup profile, stage, visibility settings, public read | `startup_profiles` | 6 | `/startup/profile`, startup onboarding flow, `/startup/stage` (stage selector only) |
| **5b** Milestones | Create, edit, status, progress, soft delete | `milestones` | 5 | milestone panel inside tasks and dashboard |
| **5c** Tasks (core) | Board, columns, drag reorder, assignee, due date, priority, filters, task counts per member | `tasks` | 8 | `/startup/tasks` (labels and comments come in 5d) |
| **5d** Task labels and comments | Labels per organization, attach and detach, comments | `task_labels`, `task_label_links`, `task_comments` | 7 | `/startup/tasks` (labels, comments) |
| **5e** Metrics | Enter metrics, latest values, history, source labels | `startup_metrics` | 5 | `/startup/analytics` Overview and Journey tabs, dashboard metric cards |
| **5f** Readiness | Criteria, evidence, submit, score, sign-off | `readiness_criteria`, `startup_readiness` (+ foreign key from `tasks.readiness_id`) | 7 | `/startup/readiness` (this page lives inside `mentors/mentor-app.jsx`), dashboard readiness card |
| **5g** Dashboard summary | One read-only summary endpoint built from 5a to 5f | none (view or queries) | 1 | `/startup/dashboard` |
| **5h** Discovery and public startup page | Startup list with filters, public profile, respects visibility | none | 3 | consumers are wired in Steps 7, 8 and 9 |
| **5i** Stage criteria and progress | Exit criteria per stage on the stage pages, stage change history (for "time in stage"), rules for moving to the next stage; connect to readiness rows by stage | `readiness_criteria` stage rows (reference data), new `startup_stage_history` (GAP, propose first) | 6 | /startup/stage, /startup/stage/idea, /prototype, /early-revenue, /growth, /mature |
| **5j** Stage tools (GAP) | Track the 25 stage tools (5 per stage): status, progress, notes; one generic table instead of 25 tables | new `stage_tool_progress` (propose first) | 6 | tool panels on /startup/stage/* |
| **5k** Analytics: business tab (GAP) | MRR trend, customers and retention, sales funnel, unit economics, additional metrics; extend the allowed metric keys and decide where funnel stages live | extends `startup_metrics` keys (propose), maybe a funnel table | 6 | /startup/analytics (Business tab) |
| **5l** Analytics: market tab (GAP) | Market size (TAM, SAM, SOM) with sources and a competitor list | new market-size fields or table and `startup_competitors` (propose first) | 7 | /startup/analytics (Market tab: market size, competitors) |
| **5m** Analytics: journey tab and leftovers (build after Steps 7, 8, 9) | Stage progress and time in stage, readiness breakdown, mentor impact, investor and hiring funnels, workspace usage, peer benchmarks, investor landscape | none (aggregates) | 4 | /startup/analytics (Journey tab and remaining cards) |
| **5n** Step 5 test pass | End-to-end check of 5a to 5l (and 5m once it is built), remove leftover demo data | none | 0 | all pages above |

Order matters: 5a to 5l in order, then 5n. 5b comes before 5c because tasks link to milestones. 5f comes after 5c because it adds the foreign key from tasks to readiness items. 5i comes after 5f because the stage criteria use the readiness items. 5g reads everything else. **5m is the exception: build it after Steps 7, 8 and 9**, because its funnels and mentor numbers come from them.

#### 5a Startup profile and visibility

Backend:
1. `startup_profiles` (primary key `org_id`): tagline, stage, sector, business model, problem, solution, traction summary, TAM text, visibility settings.
2. Create on demand for a startup organization. Endpoints for read and update by organization members, and a public read (`/public/startups/{slug}`) that returns only what the visibility settings allow.
3. Visibility values: `private`, `mentors`, `mentors_and_investors`, `public`, plus the per-section toggles (summary, traction, team, funding, round, readiness).
4. Stage mapping decision (tell me before building): the frontend uses idea, prototype, early-revenue, scaling and also has a `mature` page; the schema enum is idea, prototype, early_revenue, growth, mature. Map `scaling` to `growth`, and confirm.
5. Gaps to decide: the profile page share toggle "contacts" has no column (add `contacts_public` or drop the toggle). The onboarding flow collects revenue range, funding status, pitch deck, DPIIT recognition and ecosystem goals, which have no columns. Propose small nullable columns, or defer the ones that need files or are not needed yet.
6. The profile page "documents" list needs files: leave it on demo data until Step 4.

Done when: a founder can save the full startup profile, change visibility, and an outsider sees only what the toggles allow.

#### 5b Milestones

`milestones` with name, target date, owner (must be an org member), status (`on_track`, `at_risk`, `off_track`, `achieved`, `missed`), progress 0 to 100, soft delete. Progress is set manually now; it can be derived from tasks later (say so in the plan, do not build it silently).

Done when: milestones can be created, edited, listed and deleted by members, and cross-organization access is rejected.

#### 5c Tasks (core)

`tasks`: title, description, status, priority, milestone, assignee, due date, completion time, display order. UI has 4 columns (To do, In progress, In review, Done); the enum also has `blocked`, so keep it and map it.
1. CRUD, move between columns, reorder within a column (stable ordering, no full renumbering on every drag, handle concurrent moves).
2. Filters (assignee, status, priority, milestone, due this week, assigned to me) and pagination.
3. The team directory shows a task count per member: add that count to the members response here.
4. The `tasks.readiness_id` column is created now without its foreign key (added in 5f). The UI task has a "criterion" link that looks like stage checklist text (for example "Prototype: MVP scope defined"). Tell me how you plan to map it; do not invent it silently.

Done when: the task board works for members, assignees are validated, and cross-organization access is rejected.

#### 5d Task labels and comments

`task_labels`, `task_label_links`, `task_comments`: unique label name per organization, attach and detach, comment create, edit own, delete own, admins can delete any. Comments are soft-deleted. Rate-limit comments. Labels are per organization.

Done when: labels and comments work on the board, and a label from another organization cannot be attached.

#### 5e Metrics

`startup_metrics`: allowed keys are mrr, arr, customers, burn, runway_months, growth_mom, headcount, active_users. Unique per organization, key and period. Endpoints: upsert a metric value, latest value per key, history range, delete a mistaken entry.
- The `source` is `startup_reported` when the startup enters it. Verified sources are server-only.
- The analytics page shows much more than these 8 keys (the Business, Market and Journey tabs are 5k, 5l and 5m). Wire only the Overview and Journey tabs and the parts that map to these metrics.
- The "Revenue vs burn" and "MRR trend" charts read from history.

Done when: a founder enters monthly metrics, the dashboard and analytics read the latest and history values, and verified sources cannot be set by the startup.

#### 5f Readiness

`readiness_criteria` (reference data, the 6 criteria the page shows) and `startup_readiness` (per organization and criterion: status, evidence, score, sign-off).
1. Bootstrap the criteria with an idempotent command.
2. Startup side: view criteria, add evidence, submit for review. Status flow: `not_started`, `in_progress`, `submitted`, `signed_off`, `rejected`.
3. Score: percent of signed-off criteria (the `v_startup_readiness` view or an equivalent query), cached into `startup_profiles.readiness_score` and recomputed on change.
4. Sign-off: only the platform admin for now (a user with the `admin` role created by the bootstrap command from 15a, or a dev-seeded admin until then; the full admin hardening arrives in 15a). **Mentor sign-off is switched on in Step 8**, because it needs the mentorship relationship. Do not let any startup member sign off.
5. Add the foreign key from `tasks.readiness_id` and wire the task link.
6. The `/startup/readiness` page is rendered inside `mentors/mentor-app.jsx`, which also contains mentor pages for Step 8. Wire only the readiness page and leave the rest on demo data.

Done when: evidence can be submitted, a sign-off changes the score, and a startup member cannot sign off or edit the score.

#### 5g Dashboard summary

One read-only endpoint for `/startup/dashboard`: my tasks (due, overdue), milestone progress, readiness score, latest metrics (MRR, burn, runway), recent activity from the startup's own data. Cards that depend on later steps (mentor feedback, investor interest, data room views, hiring) stay on demo data or are hidden until those steps (8, 9, 7).

Done when: the dashboard loads real data for the cards that have a source, and shows empty states (not fake numbers) for the rest.

#### 5h Discovery and public startup page

Startup list with filters (stage, sector, location, text search), pagination, and the public startup read. Respect `profile_visibility` and the per-section toggles: an outsider never sees private sections, and viewer role (mentor, investor, other) decides what is visible. This is the shared read used by job seeker, mentor and investor discovery later. The consumer pages (`jobseeker/startups`, mentor and investor startup lists) are wired in Steps 7, 8 and 9, not here.

Done when: discovery returns only what each caller may see, with tests for each visibility value.

#### 5i Stage criteria and progress

Backend:
1. The stage pages show about 5 exit criteria per stage (25 in total, for example "At least 10 customer interviews logged, with insights summarized"). The task board also links to these items. Decide in the plan whether they are `readiness_criteria` rows with a `stage` (the schema has that column) or are separate from the 6 readiness items on `/startup/readiness`. There must be one source of truth, not two lists. Bootstrap them with an idempotent command.
2. Status per criterion comes from `startup_readiness` (5f). The startup submits evidence; mentor sign-off is switched on in 8f.
3. Stage history: record every change of `startup_profiles.stage` (who, when) so "time in stage" works. Propose `startup_stage_history` first.
4. The UI says a stage change applies immediately and mentor review is tracked separately. Keep that, but a stage change must never change sign-offs, and the history must be written in the same transaction.
5. The `growth` and `mature` pages use different headings ("Growth readiness"); confirm the stage mapping from 5a.

Done when: every stage page shows its exit criteria with real status and a stage change is recorded in history.

#### 5j Stage tools (GAP)

The 5 stages have 5 tools each (for example Idea canvas, Interview tracker, Market sizing, Co-founder search, Customer persona). Today the UI shows every tool as "Available in your workspace" with a generic panel; none of it is saved.
1. Do not build 25 tools. Propose one generic `stage_tool_progress` table (organization, stage, tool key validated against a fixed list, status, progress 0 to 100, notes, small size-limited JSON data, updated by). Evidence file links wait for Step 4.
2. Tools that need real structure (interview tracker, market sizing, customer persona) are not built here. In the plan, say which ones the frontend really needs and propose one table per tool; each becomes its own later sub-step. Market sizing must share its data with 5l, not duplicate it.
3. Co-founder search is a people-matching feature (discovery and outreach). Leave it on demo data or hide it until the connections and search steps (6 and 13).

Done when: each tool shows its saved status and notes, and no tool invents numbers.

#### 5k Analytics: business tab (GAP)

The Business tab shows MRR trend, revenue vs burn, customers and retention, sales funnel, unit economics (CAC, LTV, payback) and additional metrics. 5e already stores 8 metric keys.
1. Propose the extra metric keys (for example churn, CAC, LTV, net revenue retention, conversion) as an additive change to the allowed keys, with the same source rules as 5e (verified sources are server-only).
2. Sales funnel: decide whether stage counts are metrics with keys per stage or a small funnel table. Propose before building.
3. Calculated values (LTV to CAC ratio, payback) are computed by the service, never entered by the client, and carry the source `calculated`.
4. The "Data completeness" and "Data sources" cards read which keys exist and their source.

Done when: the Business tab shows real entered and calculated numbers, and empty states for missing data.

#### 5l Analytics: market tab (GAP)

1. Market size (TAM, SAM, SOM) with sources and assumptions. `startup_profiles.tam_text` is only free text today; propose columns or a small table, shared with the Market sizing tool in 5j.
2. Competitor list (name, website, positioning, strengths, weaknesses, pricing note, last reviewed). Propose `startup_competitors`.
3. Visibility: market data follows the traction and summary visibility toggles from 5a.
4. Not here: industry signals (admin content, 15p, or leave static), peer benchmarks and investor landscape (5m).

Done when: a founder can save market size and competitors, and visibility toggles are enforced.

#### 5m Analytics: journey tab and leftovers (build after Steps 7, 8 and 9)

Read-only aggregates: stage progress and time in stage (5i), readiness breakdown (5f), mentor impact (Step 8), investor and hiring funnels (Steps 9 and 7), workspace usage, peer benchmarks, investor landscape.
- Peer benchmarks and investor landscape are anonymous aggregates only, with a minimum group size (for example 10 startups) so no single startup is identifiable. Propose the rule in the plan.
- Funnel numbers count only the startup's own data.
- Industry signals stay static or come from admin content (15p).

Done when: every card on the Journey tab has a real source or a clear empty state.

#### 5n Step 5 test pass

Log in as a founder, a team member, a viewer, a mentor and an investor, and click through every wired page from 5a to 5l (and 5m after it is built). Check there is no leftover demo data on wired pages, and that unwired cards are clearly empty or hidden.

### Route map: every `/startup/*` page and the sub-step that wires it

| Route group | File | Sub-step |
|---|---|---|
| `/startup/profile` | `startup-profile.jsx` | 5a |
| `/startup/stage` and `/startup/stage/{idea,prototype,early-revenue,growth,mature}` | `stage-page.jsx` | 5a (stage selector), 5i (criteria, history), 5j (tools) |
| `/startup/tasks` | `tasks-page.jsx` | 5b, 5c, 5d |
| `/startup/analytics` | `analytics-page.jsx` | 5e (Overview), 5k (Business), 5l (Market), 5m (Journey) |
| `/startup/readiness` | inside `mentors/mentor-app.jsx` | 5f (8f adds mentor sign-off) |
| `/startup/dashboard` | `startup-dashboard.jsx` | 5g |
| `/startup/team` | `team/team-directory.jsx` | basics done in 3b and 5c; the rest is 3d |
| `/startup/settings`, `/startup/user-profile` (and `/edit`), `/startup/founder-profile` | | done in Step 3 |
| `/startup/hiring`, `/startup/hiring/jobs/new`, `/startup/hiring/[jobId]`, `/startup/hiring/[jobId]/applicants/[applicantId]` | `hiring/hiring-app.jsx` | 7r |
| `/startup/hiring/interviews`, `/startup/hiring/offers` | `hiring/hiring-app.jsx` | 7s |
| `/startup/hiring/talent`, `/startup/hiring/requests/new`, `/startup/hiring/employer-page` | `hiring/hiring-app.jsx` | 7t |
| `/startup/mentors/find`, `/startup/mentors/find/[mentorId]` | `mentors/mentor-app.jsx` | 8a |
| `/startup/mentors/requests` | `mentors/mentor-app.jsx` | 8b |
| `/startup/sessions`, `/startup/sessions/[sessionId]` | `mentors/mentor-app.jsx` | 8d |
| `/startup/mentors` (overview), `/startup/mentors/[mentorshipId]` | `mentors/mentor-app.jsx` | 8j |
| `/startup/mentors/[mentorshipId]/billing` | `mentors/mentor-app.jsx` | 14h |
| `/startup/rounds`, `/startup/rounds/[roundId]` | `investors/investor-app.jsx` | 9a |
| `/startup/investors/discover`, `/startup/investors/[investorId]` | `investors/investor-app.jsx` | 9b |
| `/startup/investors/pipeline` | `investors/investor-app.jsx` | 9e |
| `/startup/meetings` | `investors/investor-app.jsx` | 9f |
| `/startup/data-room` | `investors/investor-app.jsx` | 9g (needs Step 4) |
| `/startup/data-room/requests` | `investors/investor-app.jsx` | 9h |
| `/startup/investors` (hub), `/startup/investors/settings` | `investors/investor-app.jsx` | 9m |
| `/startup/messages` | `investors/investor-app.jsx` | Step 11 |
| `/startup/community` | `community` | Step 10 |

The three big shared files (`mentor-app.jsx`, `investor-app.jsx`, `hiring-app.jsx`) hold several pages each. In each sub-step wire only that sub-step's pages and leave the others on demo data.

### Waiting for Step 4

Logo upload, pitch deck and documents list on the profile page, onboarding pitch deck upload, "share analytics report" export, evidence file links on stage tools and readiness. Keep these on demo data or hidden. When Step 4 is built, add a short "wire uploads" follow-up for these places.

### Still undecided

- Co-founder search (people matching) on the Idea stage: waits for the connections and search steps (6 and 13).
- Industry signals on the Market tab: static, or admin content (15p).
- Specialized stage tools (interview tracker, market sizing, customer persona): each needs its own table proposal in 5j; build one at a time and only if the frontend needs real data.

---

## STEP 6: Connections and blocks (**GAP**: not in schema.sql)

Build only if the frontend needs connections. Tell me first and propose tables.

Parts:
1. Send, accept, decline, cancel connection request.
2. Which role pairs may connect.
3. Block and unblock; what blocking hides (profiles, messages, community).
4. Inbox and outbox, mutual connections.
5. Daily limits and duplicate prevention.

Done when: connections work between allowed pairs and blocks are respected by profiles, messaging and community.

---

## STEP 7: Hiring: employer side and job seeker side (split into 7a to 7u)

Employer and job seeker pages share the same tables, so both sides are built together in the order a real hiring flow runs. **Do not give the agent "Step 7" as one task; give it one sub-step at a time.** Already done in Step 3: employer organization profile and settings, job seeker profile and settings, talent profile and skills, readiness score.

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), organization and ownership checks on every row, cross-organization reference tests, server-controlled fields that clients never write, mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend phase A first, then I approve, then frontend phase B for that sub-step only.

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **7a** Jobs (employer) | Create, edit, publish, pause, close and archive jobs; salary and equity ranges; job visibility. Jobs belong to an organization of type employer or startup (startups hire too) | `jobs`, `job_skills`, `job_benefits` | 10 | /employer/jobs/new, /employer/jobs/[jobId]/edit, /employer/jobs/[jobId] (job details), /employer/hiring |
| **7b** Job search and company pages (job seeker) | Search with filters and pagination, job detail, company page, startups that are hiring | none new (reads 7a, Step 3 and 5h) | 5 | /jobseeker/jobs, /jobseeker/jobs/[jobId], /jobseeker/companies/[companyId], /jobseeker/startups |
| **7c** Apply and my applications | Apply with profile, cover note and screening answers; duplicate and deadline checks; withdraw; stage history visible to the applicant | `job_applications`, `application_stage_events` | 8 | /jobseeker/jobs/[jobId]/apply, /jobseeker/applications, /jobseeker/applications/[applicationId] |
| **7d** Applicant pipeline (employer) | Applicants per job with filters, applicant detail, stage changes with history, private notes, reject reasons, blind-review mode | `application_notes` (uses 7c tables) | 9 | /employer/jobs/[jobId] (applicants), /employer/jobs/[jobId]/applicants/[applicantId] |
| **7e** Scorecards and compare | Scorecard templates and criteria, scores per applicant, side-by-side compare | `scorecards`, `scorecard_criteria`, `application_scores` | 8 | /employer/jobs/[jobId]/compare, scoring panel on the applicant page |
| **7f** Interviews | Schedule, participants, feedback, reschedule, cancel; applicant view | `interviews`, `interview_participants`, `interview_feedback` | 10 | /employer/interviews, /jobseeker/interviews |
| **7g** Offers | Create and send offers, approval, accept, decline, expire, decline reasons, applicant compare | `job_offers`, `offer_decline_reasons` | 10 | /employer/offers, /employer/offers/[offerId], /jobseeker/offers, /jobseeker/offers/[offerId], /jobseeker/offers/compare |
| **7h** Hires and onboarding | Turn an accepted offer into a hire; onboarding templates and checklist; hire documents (documents need Step 4) | `hires`, `onboarding_templates`, `onboarding_template_items`, `hire_onboarding_items`, `hire_documents` | 12 | /employer/hires, /employer/hires/[hireId], /employer/templates (onboarding part) |
| **7i** Hiring requests and approvals | Request a role, approve or reject, convert an approved request into a job | `hiring_requests` | 6 | /employer/requests/new, request list in /employer/hiring |
| **7j** Talent search and shortlists | Search job seekers who opted in, filters, shortlists, privacy rules, outreach limits | `talent_shortlists`, `talent_shortlist_members` | 9 | /employer/talent |
| **7k** Message templates | Reusable messages (rejection, interview invite, offer follow-up) | `message_templates` | 5 | /employer/templates (message part) |
| **7l** Employer dashboard, analytics and activity | Read-only: hiring funnel, time to hire, activity feed | view `v_job_funnel`, `activity_events` | 5 | /employer/dashboard, /employer/analytics, /employer/activity |
| **7m** Saved jobs and alerts (job seeker) | Save and unsave jobs, saved searches as alerts (delivery is Step 12) | `saved_jobs`, `job_alerts` | 8 | /jobseeker/saved, /jobseeker/alerts |
| **7n** Resume builder | Resumes, sections, versions, ordering, duplicate and delete | `resumes`, `resume_experiences`, `resume_education`, `resume_skills` | 12 | /jobseeker/resumes, /jobseeker/resumes/new, /jobseeker/resumes/[resumeId] |
| **7o** ATS check and tailor | Score a resume against a job, tailoring suggestions | `resume_ats_runs` | 4 | /jobseeker/resumes/[resumeId]/ats, /jobseeker/resumes/[resumeId]/tailor |
| **7p** Practice interviews (core) | Drill catalogue, sessions, transcript turns, history | `practice_drills`, `practice_sessions`, `practice_transcript_turns` | 9 | /jobseeker/practice, /new, /drills, /history, /[sessionId] |
| **7q** Practice scoring and report | Scoring against the rubric and the session report | none new (uses 7p) | 3 | /jobseeker/practice/[sessionId]/report, /jobseeker/practice/rubric |
| **7r** Startup hiring: jobs and applicants | Wire the startup hiring pages to the APIs from 7a and 7d: hiring overview, job editor, job detail with applicants, applicant detail. Mostly frontend; fix small API gaps only | none new (uses 7a, 7c, 7d) | 3 | /startup/hiring, /startup/hiring/jobs/new, /startup/hiring/[jobId], /startup/hiring/[jobId]/applicants/[applicantId] |
| **7s** Startup hiring: interviews and offers | Wire the startup interviews and offers pages to 7f and 7g | none new (uses 7f, 7g) | 2 | /startup/hiring/interviews, /startup/hiring/offers |
| **7t** Startup hiring: talent search, requests and employer page | Wire talent search (7j), hiring requests (7i) and the startup's public employer page (organization page plus its open jobs) | none new (uses 7i, 7j, Step 3 and 7b) | 3 | /startup/hiring/talent, /startup/hiring/requests/new, /startup/hiring/employer-page |
| **7u** Job seeker dashboard and Step 7 test pass | Job seeker dashboard from 7a to 7q, then a click-through of every employer, startup hiring and job seeker page above | none | 1 | /jobseeker/dashboard, then all pages from 7a to 7t |

Build the sub-steps in this order. A sub-step marked GAP has no table in `schema.sql`: propose the table in the plan and wait for my answer; do not invent it.

Notes:
- **7a**: job status flow (`draft`, `open`, `paused`, `closed`) and who may publish (owner, admin, or a member with the hiring permission). Jobs of suspended or unverified organizations are not shown in search (verification arrives in 15d; until then use the organization status only).
- **7c**: attaching a resume file needs Step 4. Until then the applicant applies with the profile and, once 7n exists, a builder resume.
- **7d**: the applicant's private data (phone, email, salary expectation) is visible only to the job's organization members and only after the application exists. Blind-review mode hides name, photo and school.
- **7g and 7i**: the UI shows several approvers, but `hiring_requests` and offers have one `approver_id`. Propose a small approval table or settle on one approver, and wait for my answer.
- **7h**: needs Step 4 for documents. If Step 4 is not built yet, build the checklist part and leave documents for later.
- **7j**: only job seekers with `is_searchable` and `profile_public` appear. Respect `hide_current_employer`. Rate-limit contact and exports.
- **7o and 7q**: use rule-based scoring first. Sending resume text or interview answers to an AI provider needs a decision on provider, cost and user consent (DPDP) before it is built.
- **Startup hiring (7r to 7t):** the startup role has its own hiring pages (`/startup/hiring/*`, one 1,500-line file `startup/hiring/hiring-app.jsx` with inline demo jobs and candidates). They use the same API as the employer pages, because a startup is an organization. Wire only what those pages show; do not add the extra employer features (scorecards, hires, templates) to the startup UI. In 7a to 7j every hiring endpoint must accept both organization types (employer and startup) and check the caller's membership of that organization.
- Not part of Step 7: `/employer/billing` (Step 14), `/employer/trust` (15d), messages (Step 11), community (Step 10), profile and settings (done in Step 3).

---

## STEP 8: Mentors (split into 8a to 8k)

**Do not give the agent "Step 8" as one task; give it one sub-step at a time.** Already done in Step 3: mentor profile and settings.

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), organization and ownership checks on every row, cross-organization reference tests, server-controlled fields that clients never write, mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend phase A first, then I approve, then frontend phase B for that sub-step only.

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **8a** Mentor directory (startup view) | Search and filter mentors, public mentor page, mentor suggestions for a startup | none new (reads Step 3 mentor profiles) | 4 | /startup/mentors/find, /startup/mentors/find/[mentorId] |
| **8b** Mentorship requests | A startup requests a mentor, the mentor accepts or declines, one active mentorship per pair, end a mentorship | `mentorships` | 9 | /mentor/requests, /mentor/startups (list), /mentor/discover, /startup/mentors/requests |
| **8c** Availability slots (GAP, only if the UI needs it) | Mentor weekly availability with timezone, so sessions can be booked into free slots | new `mentor_availability` (propose first) | 6 | availability section in /mentor/profile/edit and the booking step in sessions |
| **8d** Sessions | Schedule, confirm, reschedule, cancel, complete with summary and action items, no-show; no double booking | `mentoring_sessions`, `session_attendees` | 11 | /mentor/sessions, /mentor/sessions/[sessionId], /startup/sessions, /startup/sessions/[sessionId] |
| **8e** Deliverables | Create, assign, submit and review deliverables with a status flow; link to readiness items | `mentor_deliverables` | 7 | /mentor/deliverables, deliverables in /startup/mentors |
| **8f** Mentor readiness sign-off | Switch on mentor sign-off for the readiness items from 5f; only a mentor with an active mentorship; revoke | none new (uses 5f and 8b) | 3 | /mentor/startups/[mentorshipId]/readiness, /startup/readiness (sign-off status) |
| **8g** Agreements | Terms (fee, equity, cadence), send, sign by each side, versions | `mentor_agreements` | 7 | /mentor/agreements, /mentor/agreements/[agreementId], agreement card in /startup/mentors/[mentorshipId] |
| **8h** Earnings records | Record per completed session (gross, commission, TDS, net) and summaries; payouts are paid in 14f | `mentor_earnings` | 4 | /mentor/earnings (read-only until 14f) |
| **8i** Reviews and ratings (GAP) | Participants review a session once, mentor rating is recomputed; propose the table first | new `session_reviews` (propose first) | 5 | review prompt after a session, rating on mentor cards |
| **8j** Mentor workspace, dashboard and impact | Mentorship workspace, health indicator, dashboard and derived impact numbers | none | 5 | /mentor/startups/[mentorshipId], /mentor/startups/[mentorshipId]/startup, /mentor/dashboard, /mentor/impact, /startup/mentors (overview), /startup/mentors/[mentorshipId] (workspace) |
| **8k** Step 8 test pass | Click through as a mentor, a founder, a team member and an outsider | none | 0 | all pages above |

Build the sub-steps in this order. A sub-step marked GAP has no table in `schema.sql`: propose the table in the plan and wait for my answer; do not invent it.

Notes:
- **Shared file:** the startup-side mentor pages (`/startup/mentors/*`, `/startup/sessions/*`, `/startup/readiness`) live inside `startup/mentors/mentor-app.jsx` (about 1,400 lines). In each sub-step wire only the page that belongs to it and leave the rest on demo data.
- **8b**: confirm what `/mentor/discover` shows (startups looking for mentors is assumed) and reuse the 5h startup list instead of building a second one.
- **8c and 8i**: do not build until the plan shows the frontend really needs them. If slots are needed, build 8c before 8d.
- **8f**: only a mentor with an active mentorship in that startup can sign off; startup members never can. Cross-organization tests are mandatory.
- **8g**: money fields are `NUMERIC`, never float; amounts come from the session records, not from the client.
- **Startup-side mentor payments** (`/startup/mentors/[mentorshipId]/billing`: agreement, payments and receipts, session credits, payment method) belong to Step 14 (sub-step 14h), not here.
- Not part of Step 8: events (Step 10), messages (Step 11), profile and settings (done in Step 3), `/mentor/earnings` payout actions (14f).

---

## STEP 9: Investors, rounds and data room (split into 9a to 9n)

**Do not give the agent "Step 9" as one task; give it one sub-step at a time.** Already done in Step 3: investor organization profile and settings.

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), organization and ownership checks on every row, cross-organization reference tests, server-controlled fields that clients never write, mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend phase A first, then I approve, then frontend phase B for that sub-step only.

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **9a** Funding rounds (startup) | Create and edit a round (target, instrument, valuation, dates), status, progress against target | `funding_rounds` | 7 | /startup/rounds, /startup/rounds/[roundId] |
| **9b** Investor directory (startup view) | Startup searches and filters investors, public investor page; uses the investor organization profile and, once 9d exists, investor preferences | none new (reads Step 3 organizations, 9d) | 4 | /startup/investors/discover, /startup/investors/[investorId] |
| **9c** Startup discovery (investor view) | Search startups with filters, startup detail respecting visibility and round toggles; compare stays client-side | none new (reads 5h and 9a) | 4 | /investor/discover, /investor/startups/[startupId], /investor/compare |
| **9d** Preferences, saved searches and shortlist (GAP) | Investor preferences (sectors, stage, ticket size), saved searches, shortlist; propose tables first | new `investor_preferences`, `saved_searches` (propose first) | 10 | /investor/searches, /investor/shortlist, preferences in profile edit |
| **9e** Pipeline | Investor deal board with stages, probability, ticket size, next step, stage history, private notes; the startup sees its own investor list without private notes | `investor_deals` | 10 | /investor/pipeline, /startup/investors/pipeline |
| **9f** Requests, introductions and meetings (GAP) | Intro, meeting and information requests between investors and startups; propose the model first | propose first (maybe `investor_deals` stages plus messages) | 7 | /investor/requests, /investor/meetings, /startup/meetings |
| **9g** Data room core (needs Step 4) | Folders, documents stored as files, visibility level per document, versions | `data_rooms`, `data_room_folders`, `data_room_documents` (uses `files` from Step 4) | 12 | /startup/data-room |
| **9h** Data room access, NDA and audit | Access requests (approve, deny, revoke, expire), NDA tracking, every view logged | `data_room_access_requests`, `document_views` | 10 | /startup/data-room/requests, /investor/data-rooms, /investor/data-rooms/[startupId], /investor/data-rooms/[startupId]/nda |
| **9i** Offers | Offers with versions and counters; accept, decline, expire | `investor_offers` | 10 | /investor/offers, /investor/offers/new, /investor/offers/[offerId], offers shown to the startup |
| **9j** Commitments and portfolio | Commitments with status and funding progress; portfolio holdings | `commitments`, `portfolio_holdings` | 10 | /investor/commitments, /investor/commitments/[commitmentId], /investor/portfolio, /investor/portfolio/[startupId] |
| **9k** Diligence (GAP) | Diligence checklist and notes per startup; no table exists, propose first | new table or derive from data room and notes (propose first) | 6 | /investor/startups/[startupId]/diligence |
| **9l** Investor dashboard, insights and activity | Read-only aggregates and activity feed | `activity_events` | 4 | /investor/dashboard, /investor/insights, /investor/activity |
| **9m** Startup investor hub and visibility settings | Startup's investor overview (read-only aggregates from 9a to 9j) and the visibility settings page, which reuses the profile visibility API from 5a | none (uses 5a and 9a to 9j) | 4 | /startup/investors (hub), /startup/investors/settings |
| **9n** Step 9 test pass | Click through as an investor, a founder, a team member, an investor without access and an outsider | none | 0 | all pages above |

Build the sub-steps in this order. A sub-step marked GAP has no table in `schema.sql`: propose the table in the plan and wait for my answer; do not invent it.

Notes:
- **Shared file:** the startup-side investor pages (`/startup/investors/*`, `/startup/rounds/*`, `/startup/data-room/*`, `/startup/meetings`, `/startup/messages`) live inside `startup/investors/investor-app.jsx` (about 1,650 lines). In each sub-step wire only the page that belongs to it.
- **Step 4 must be built before 9g.** Data room documents are files.
- **Confidentiality (every sub-step):** investor private notes and pipeline data are never visible to the startup. A startup's financials, round details and data room are visible only to investors it has approved. An investor without approved access can never read a data room file, with a test for it.
- **9d, 9f, 9k** have no tables in `schema.sql`. Do not invent tables; propose them in the plan and wait.
- **9i and 9j**: money fields are `NUMERIC` with a currency code. Statuses change only through the defined transitions, never by a free-form update.
- **9m**: the visibility settings page must call the same API as the profile page (5a), not a second copy of the settings.
- Not part of Step 9: events (Step 10), messages (Step 11, including `/startup/messages` and `/investor/messages`), billing (Step 14), profile and settings (done in Step 3).

---

## STEP 10: Community and events (split into 10a to 10m)

**Do not give the agent "Step 10" as one task; give it one sub-step at a time** (or use the full-step prompt, which runs them in order). The community is one shared space for all six roles. It is a single page shell (`app/community/community-shell.jsx`, about 750 lines) made of small components: `community-sidebar`, `community-feed`, `community-post-card`, `community-right-rail`, `compose-modal`, `thread-drawer`, `report-modal`, `connect-modal`, `community-header`, plus the post page `/community/posts/[postId]`. Every role's community page (`/community`, `/community/[role]`, `/startup/community`, `/mentor/community`, `/investor/community`, `/employer/community`, `/jobseeker/community`, `/admin/community`) renders the same shell. Each sub-step below wires only its own components.

Events are separate pages: `/mentor/events` and `/investor/events` (list and detail). The `/admin/events` page is **not** community events: it shows the audit explorer and belongs to 15b.

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), ownership and membership checks on every row, cross-user and cross-role tests (IDOR), server-controlled fields that clients never write, mass-assignment tests, cursor pagination on feeds, and demo records moved to the dev seed script. Backend first (phase A), then I approve, then frontend wiring (phase B) for that sub-step only.

### How the system works (design to confirm in the 10a plan)

1. **Spaces.** Open topic spaces (for all verified members) and role lounges (only some roles), driven by `allowed_roles` (empty means every role), `allowed_post_types` and `anonymous_allowed`. Spaces are reference data created by an idempotent bootstrap command and managed by admin. A user sees and posts only in spaces their role allows. Users with several roles post as their **active role**, checked against `user_roles`; the demo "persona" switcher in the shell disappears, the persona is the logged-in user.
2. **Posts and comments.** Plain text with length limits, escaped on display. Soft delete only. Status flow `draft`, `published`, `flagged`, `hidden`, `removed`. Counters (helpful votes, comment count, member count) are updated in the same transaction as the change, never trusted from the client.
3. **Anonymous posting.** The schema says `author_id` is NULL when a post is anonymous. That would make abuse impossible to follow up. Recommendation: always store the author, set `is_anonymous`, never return the author in any public response, and let only moderation staff look it up through an audited admin action. Confirm in the 10b plan.
4. **Server-controlled labels.** Expert badges ("Verified Mentor", "Verified Solution"), verified marks and accepted answers are never set by the client. Expert label comes from the author's verified role. Only the post author or a moderator can accept an answer, and only one per post.
5. **Safety before publishing.** The text is scanned on the server before it is published (the frontend has `analyzePostCompliance`: unsolicited securities pitches, personal data such as phone, PAN, Aadhaar and UPI, upfront fee job scams, commercial spam). Verdict `block` stops publishing, `flag` publishes as flagged for review, `allow` publishes. The client-side check is only a preview; the server is authoritative. Reports go to `user_reports` and the moderation queue (15e).
6. **Feed that stays fast.** Cursor pagination only (never offset), keyset on `(created_at, id)`, the existing partial indexes, no counting of the whole table, and a load test with at least 100,000 seeded posts. Tabs: For You, Following spaces, Unanswered Q&A, Top this week, and Reported (moderators and admin only). Trending is a documented, simple score (votes and comments within a time window), not an unexplained formula.
7. **Respect other steps.** No cold messaging or unsolicited connect from community (see the connect modal rules). Notifications for replies, mentions, accepted answers, moderation outcomes, AMA and event reminders go through `notify()` from Step 12. Search comes from Step 13e. Mute, suspension and ban come from the admin user management (15c); a suspended user cannot post, comment or react.
8. **Abuse limits.** Rate limits per user per minute and per day for posts, comments, reactions and reports, tighter for new accounts; duplicate post detection; link and mention limits; reactions are one per user, kind and target.

### Sub-steps

| Sub-step | Scope | Tables | About endpoints | Frontend (phase B) |
|---|---|---|---|---|
| **10a** Spaces and membership | List spaces the caller may see, space detail with rules, join, leave and follow, per-space moderators and hosts, member counts; bootstrap command for the starting spaces and role lounges; admin create, edit, archive | `community_spaces`, `community_space_members` | 9 | `community-sidebar` (topic spaces, role lounges, joined state) |
| **10b** Posts | Create, edit own (time limit), soft delete, tags, stage badge, anonymous option when the space allows it, pin and lock (moderators). Decide the post type mapping: the compose box has Discussion, Question, Milestone, Poll, Looking For and Resource, but the `post_type` enum is discussion, question, showcase, announcement, poll, ama. Propose a mapping (for example Milestone to showcase) or small additive enum values, and say what you chose | `community_posts` (+ additive enum values, propose first) | 9 | `compose-modal` (everything except poll and scan panel), `community-post-card`, `/community/posts/[postId]` (post body) |
| **10c** Comments | Nested comments (depth limit), edit and delete own, accepted answer, server-assigned expert label, counters | `community_comments` | 8 | `thread-drawer`, comments on `/community/posts/[postId]` |
| **10d** Reactions, bookmarks and views | Helpful and other reactions (one per user and target), bookmark and bookmarked list, deduplicated and throttled view counting | `community_reactions`, `community_post_views` | 7 | helpful and bookmark buttons on the post card and post page, bookmarks view |
| **10e** Feed and discovery | Feed tabs (For You, Following, Unanswered, Top this week), by space, by tag, trending tags, "unanswered questions" card, cursor pagination, performance test with 100k posts | none | 6 | `community-feed`, right rail question and tag cards, `/community`, `/community/[role]` and the six role community pages |
| **10f** Polls (GAP) | The poll post needs options and votes; there are no tables. Propose `community_poll_options` and `community_poll_votes` (one vote per user, close time, results visible after voting or when closed) | new tables (propose first) | 4 | poll part of `compose-modal`, poll voting on the post card |
| **10g** Pre-publication scan and reports | Server-side scan with stored result and matched rules, verdict flow, reporting a post or comment with the categories the report dialog offers, report limits, report status back to the reporter | `moderation_scans`, `user_reports` (shared with 15e) | 5 | scan panel in `compose-modal`, `report-modal`, report buttons on card and post page |
| **10h** Community moderation | Hide, remove with reason, restore, lock, pin; reported-posts view for moderators and admin; mute and ban hooks; every action audit-logged; the case workflow itself is 15e | none new (uses 15e cases and audit) | 8 | moderator menu on card and post page, the Reported tab, `/admin/community` |
| **10i** AMAs and RSVPs | Schedule an AMA (verified hosts only), list upcoming, RSVP and cancel, attendee counts, reminders through Step 12; the calendar link stays client-side | `community_amas`, `community_rsvps` | 6 | `community-right-rail` (Scheduled AMAs) |
| **10j** Events core | Hosts create, edit, publish and cancel events (format, access open, invite, paid or members, capacity, time, location or link); upcoming list with filters; event detail respecting access; meeting link shown only to registered users | `events` | 9 | `/mentor/events`, `/investor/events`, `/mentor/events/[eventId]`, `/investor/events/[eventId]` (listing and detail) |
| **10k** Event registration | Register, cancel, waitlist and automatic promotion, capacity enforced safely under concurrent requests (no overbooking), attended and no-show marking, my registrations, mentor "recommend event to a startup" (a Step 12 notification, not a table). Paid events call the billing flow in Step 14; until then show them as not bookable | `event_registrations` | 8 | register modals, my registrations, recommend modal, cancel |
| **10l** Connect from community (needs Steps 6 and 11) | Connect or message from a community profile, with the rule that founders and candidates cannot cold-message investors. If Steps 6 and 11 are not built, hide the button and leave this unticked | none (uses 6 and 11) | 2 | `connect-modal` |
| **10m** Step 10 test pass | Posts, comments, reactions, polls, reports and moderation as every role; role lounge access; anonymous posts never reveal the author; 100k-post feed timing; event capacity race test | none | 0 | all pages above |

Build in this order. A GAP or "propose first" item has no table in `schema.sql`: propose it in the plan and wait for my answer. If a sub-step needs a step that is not built yet, build the rest and leave that sub-step unticked with the reason.

Notes:
- **Security tests (every sub-step):** a user cannot read a lounge or post their role may not see; cannot post as a role they do not hold; cannot set expert labels, accepted flags, counters, pin or lock; cannot edit or delete another person's content; suspended users are blocked; anonymous author data never appears in any response; the meeting link of an event is not returned to unregistered users.
- **Counters and races:** helpful vote, comment count and event attendee count use database constraints or row locks, with a concurrency test.
- **Reference data:** spaces, role lounges and the compliance rules are created by the bootstrap command, not by guessing in migrations. Old demo posts go to the dev seed script.
- **Search:** the full-text index on posts already exists in `schema.sql`; Step 13e uses it. Do not build a second search here.
- **Admin:** `/admin/community` is the same shell in admin mode, so 10h wires its Reported tab; moderation cases, appeals and policy management are in 15e, 15f and 15g.
- Not part of Step 10: direct messages (Step 11), live chat rooms, video hosting for events or AMAs (a link only), event ticket payments (Step 14), the admin audit explorer.

---

## STEP 11: Messaging (split into 11a to 11l)

**Do not give the agent "Step 11" as one task; give it one sub-step at a time** (or use the full-step prompt, which runs them in order). There is one messaging system for all roles. The pages `/startup/messages`, `/investor/messages`, `/mentor/messages` and `/jobseeker/messages` are the four inboxes; the employer has no inbox page today, only "Message" buttons (see 11j).

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), ownership and membership checks on every row, cross-user and cross-organization tests (IDOR), server-controlled fields that clients never write, mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend first (phase A), then I approve, then frontend wiring (phase B) for that sub-step only.

### How the system works (design to confirm in the 11a plan)

1. **Threads and messages.** A thread has members (users). Messages belong to a thread. Thread kinds in the schema: `direct`, `startup_investor`, `mentor`, `offer`, `support`, `system`. A thread can carry a **context** (`context_type` and `context_id`: an application, offer, mentorship, deal) so the page can show the right side panel and links.
2. **No cold messaging.** A user can start a thread only when a relationship exists: an application, an offer, a mentorship or mentorship request, an accepted investor request or data room access, a hire, a support case, or (if Step 6 is built) a connection. The rule matrix lives in one place in code and has tests. This is the main spam and harassment protection.
3. **User threads or organization threads (decision for the 11a plan).** The startup inbox shows investor conversations for the startup. Recommendation: threads are between users, and each org-side thread also records the `org_id`; owners and admins of that organization can be added as members, normal members cannot read it unless added. Tell me before building.
4. **Privacy.** Messages are private. Platform admins cannot browse them. Access happens only through a user's report or a legal request, is limited to the reported thread, and is written to the audit log (15b, 15e). Soft delete only; erasure follows the data request flow (15i).
5. **Plain text only.** Bodies are length-limited plain text, escaped on display, no HTML. Links are allowed but not auto-previewed. File messages use Step 4 files and only files with `scan_status = clean`.
6. **Unread counts and polling.** Unread per thread = messages after the member's `last_read_at` from other people. Endpoints: thread list with unread counts and `updated_since`, messages with `after` cursor, and a small total-unread count for the badge. Polling first (every few seconds while a thread is open, slower in the background). WebSocket later.
7. **Safe sending.** Idempotency key on send so a retry never duplicates a message; rate limits per user per minute and per day, stricter for new accounts; duplicate and flood detection; the sender is always the logged-in user (never taken from the request); system messages can only be created by server code.
8. **Notifications.** A new message creates a `new_message` event in Step 12. The in-app notification is immediate; the email is sent only if the message stays unread for a few minutes, is grouped (not one email per message), and respects mute and preferences.

### Sub-steps

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **11a** Threads and members | Create a thread (kind, subject, context, members), list my threads (filters, cursor pagination), get a thread, mute, leave, per-user archive; the relationship rule matrix from point 2. Propose an additive `archived_at` on `message_thread_members` (the pages have an Archived tab) | `message_threads`, `message_thread_members` | 8 | none yet |
| **11b** Messages and unread counts | Send (idempotent), list with cursor, edit own message (time limit), delete own (soft, placeholder), mark read, per-thread and total unread, `updated_since` polling | `messages`, `message_receipts` | 8 | none yet |
| **11c** Blocks, reports and abuse limits | Block and unblock a user (a blocked user cannot start or continue a thread), report a message or thread (goes to the moderation queue, 15e), rate limits, flood and duplicate detection. Blocks are shared with Step 6: if Step 6 is not built, create the minimal block table here and let Step 6 reuse it | `user_blocks` (GAP, propose first), uses reports from 15e | 6 | block and report menu in every inbox |
| **11d** Context threads and system messages | Open the thread for a given context (offer, application, mentorship, deal) or return the existing one; a helper that other steps call to post a system message ("Offer sent", "Session booked"); card and offer message kinds; the context panel links each inbox shows (startup detail, diligence, meetings, data room, offer) are returned only if the viewer may see them | none | 4 | context panels in the inboxes |
| **11e** Attachments (needs Step 4) | File messages: attach, validate type and size, only clean files, signed download after a membership check | `files` (Step 4) | 3 | attach button in every inbox |
| **11f** Startup inbox | Startup to investors (and mentors) conversations; the Message buttons from the team page (3d); "mark investor as passed" calls the pipeline (9e), not messages | none | 0 to 2 | `/startup/messages` (inside `startup/investors/investor-app.jsx`), Message buttons on `/startup/team` |
| **11g** Investor inbox | Investor to startup conversations with the context panel (startup, diligence, meetings, data room, offer); "recorded" notices | none | 0 to 2 | `/investor/messages`, message entry points on startup, offer and pipeline pages |
| **11h** Mentor inbox | Tabs (All, Startups, Sessions, Sign-offs, Admin and support, Unread, Archived); the "Insert" menu (task, deliverable, session, readiness item) inserts a card message; "Save as private mentor note" is not a message: propose a small `mentor_notes` table or hide it | `mentor_notes` (GAP, propose first) | 2 to 4 | `/mentor/messages`, Message buttons in mentor pages |
| **11i** Job seeker inbox | Conversations with employers and founders only after an application, interview or offer exists | none | 0 to 2 | `/jobseeker/messages`, message links on applications, interviews and offers |
| **11j** Employer messaging | The employer has no inbox page. Wire the Message buttons (applicant, interviews, offers, hire "Messages" tab) to threads. Decide with me: build a full `/employer/messages` inbox (recommended, same page shape as the others) or only the contextual panels | none | 0 to 2 | applicant, offer, interview and hire pages, optional `/employer/messages` |
| **11k** Conversation search and filters | Search my conversations (participant names, subject, message text, only in threads I belong to), filters (unread, archived, kind). Search text never leaves the user's own threads | none (Postgres full text on `messages`, propose the index) | 2 | search boxes and tabs in all inboxes |
| **11l** Step 11 test pass | Two users chat for every pair of roles that is allowed; blocked, outsider and cold-message attempts are refused; unread counts are right; report works; no admin can read a thread without a report | none | 0 | all pages above |

Build in this order. A GAP or "propose first" item has no table in `schema.sql`: propose it in the plan and wait for my answer. If a sub-step needs a step that is not built yet (11e needs Step 4, 11f to 11j need the context features of Steps 7 to 9), build the rest and leave that sub-step unticked with the reason.

Notes:
- **Shared file:** `/startup/messages` is a page inside `investor-app.jsx` (about 1,650 lines, also used by investor and rounds pages). Wire only the messages page in 11f and leave the rest on demo data.
- **Support:** `kind = support` threads connect a user to an admin ticket (15h). The help center tickets pages (`/help/tickets`) belong to 15h, not here. Admin-side support replies use this system.
- **Moderation:** a reported message becomes a case in 15e; the case viewer shows only the reported thread, with the access audit-logged.
- **Notifications:** unread message counts stay separate from the notification bell. Wire the `new_message` event in 12a to 12c when they exist.
- Not part of Step 11: live typing and presence, voice or video, group channels, scheduled messages, message reactions.

---

## STEP 12: Notifications and email (split into 12a to 12j)

**Do not give the agent "Step 12" as one task; give it one sub-step at a time** (or use the full-step prompt). Goal: every active user of every role (startup, mentor, investor, job seeker, employer and admin) gets (1) a notification inside the portal and (2) a status email to their registered email address, like a standard platform. One system serves all roles, so it is built once, centrally, and every other step only calls it.

**Build 12a, 12b and 12c early** (right after Step 5 and the admin core), not at the end. Steps 7 to 11, 14 and 15 all produce events, and it is cheaper to call `notify()` while writing each feature than to go back and add it later. 12d onwards can wait until the pages exist.

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend first (phase A), then I approve, then frontend wiring (phase B).

### How the system works (design to confirm in the 12a plan)

1. **One entry point.** Services never create notification rows or send emails themselves. They call `notify(event_key, recipients, context)` from a central service. The service looks up the event in a code-level **event catalog**, builds the in-app notification, checks the recipient's preferences, and queues the email. This replaces the one-off `status_notification_service` (see 12g).
2. **Same transaction, then background.** The in-app row and an email job are written in the same database transaction as the business change (if the change rolls back, no notification exists). The email is sent later by a worker, never inside the request (AGENTS.md section 5). This is the outbox pattern: `notifications` (what the user sees) plus `notification_deliveries` and `background_jobs` (what has to be sent).
3. **Recipients are resolved on the server, never from the client.** Examples: "the assignee", "all active owners and admins of org X", "the investor who made the offer", "all admin staff on the payout approval list". Only active, non-deleted users with a verified email are recipients. Suspended or deactivated users get nothing, and a user who is no longer a member of the organization stops receiving its events.
4. **Two kinds of message.**
   - *Optional* (task assigned, new applicant, community reply): the user can switch off the email and/or in-app channel per category.
   - *Mandatory / transactional* (security alerts, password changed, account suspended, verification result, payment receipts, legal and data request notices): in-app always, email always, no opt-out. The preference screen shows them as locked.
5. **Email content is a status, not the data.** Emails say what happened and give a link ("Your application to Acme was moved to Interview. View it"). They never contain private details such as salary figures, round amounts, data room contents, message text or personal data of other people. The user logs in to see the detail. Admin emails are even shorter (no names, no amounts).
6. **Users with several roles.** Every notification carries the `role` it belongs to, so the `/notifications` page tabs (Startup, Mentor, Investor, Employer, Job Seeker, Admin) and the bell in each role's header show the right ones. The email names the role ("As a mentor on Forma...").
7. **Nothing is lost silently.** Delivery has status (`queued`, `sent`, `delivered`, `bounced`, `failed`), attempts with backoff, and a dead state after the last retry that admins can see (15m).
8. **Polling first.** The header bell polls a small unread-count endpoint (for example every 60 seconds and on tab focus). Live push (SSE or WebSocket) comes later.

### Event catalog (the list of what notifies whom)

This table is the starting list. The agent turns it into the code-level catalog in 12a and each later step adds its own rows. "Mandatory" = cannot be switched off.

| Role | Events (category) |
|---|---|
| All roles | Account and security (new sign-in, password changed, email changed, MFA changes; mandatory), invitation to an organization, someone joined or left my team, new message (Step 11), report or moderation outcome on my content, data request status (mandatory), subscription and payment receipts (mandatory) |
| Startup | Task assigned, due soon, overdue; task comment or mention; milestone status change; readiness item submitted, signed off or rejected; mentor request accepted or declined; investor access request, offer received, commitment confirmed; new applicant, interview scheduled; verification result (mandatory) |
| Mentor | New mentorship request; session scheduled, rescheduled, cancelled, reminder; deliverable submitted; agreement sent or signed; review received; earnings recorded and payout status (mandatory); community answer or mention |
| Investor | Access request approved or declined; new document in a data room I can see; offer status change; commitment status; startup I follow updated its round or traction; diligence request; verification result (mandatory) |
| Employer | New application; candidate moved stage; interview scheduled or changed; offer accepted or declined; hire completed; job expiring; billing and seat limits (mandatory); verification result (mandatory) |
| Job seeker | Application status change; interview invitation and reminder; offer received; job alert matches (digest, 7m); profile viewed by employer (if allowed); practice results; message from employer or founder |
| Admin | Approval needed (verification, payout maker/checker, refund); queue near or past SLA; security events on admin accounts (mandatory); compliance deadlines such as the 72-hour clock (mandatory); system and worker health; escalations. Stricter rules in 12e |

### Sub-steps

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **12a** Event catalog and in-app core | `notify()` service, event catalog, recipient resolution, create notifications, list (cursor pagination, filters by role, category, unread), unread count, mark read, mark all read, archive or delete, clear all. Propose small additive columns: `event_key`, `org_id`, `entity_type`, `entity_id`, `dedupe_key`, `deleted_at`/`archived_at`, `metadata` (the frontend has delete and clear, `notifications` has no soft-delete column) | `notifications` (+ additive columns, propose first), `v_unread_notifications` | 8 | none yet (backend only) |
| **12b** Email outbox, worker and templates | Background worker that sends queued emails with retries, backoff, dead state; `send_email()` stays the single provider switch (smtp, resend, console, memory); HTML and plain-text templates with one shared layout; template per event; `from` address, reply-to, footer; send only to verified emails; per-user and global rate limit so a bug cannot send thousands of mails | `notification_deliveries`, `background_jobs`, `message_templates` (system templates only) | 3 (admin and internal) | none |
| **12c** Preferences and unsubscribe | One preference model for all roles: category x channel (in-app, email). Category list comes from the event catalog; mandatory categories locked. Signed one-click unsubscribe link in optional emails (and `List-Unsubscribe` header), resubscribe page. Map the existing keys from Step 3 (`email_alerts`, investor and mentor slugs) into the catalog categories with a migration, do not leave two systems | `notification_preferences` (exists) | 5 | none yet |
| **12d** Bell and notifications page | Wire the bell dropdown used by all six headers (`notification-dropdown.jsx`) and the full `/notifications` page: role tabs, category pills, unread filter, search, mark read, mark all, delete, clear all, deep links to `action_url`. Remove the `localStorage` store in `lib/notifications-data.js` | none | 2 (polling count, mark) | `/notifications`, bell in startup, mentor, investor, employer, job seeker headers; help-center notifications widget |
| **12e** Admin notifications, escalation and broadcasts | Admin-only categories (approvals, security, queues and SLAs, compliance, system); severity (critical, medium, low); critical items also email every admin on the relevant list and re-notify if not acknowledged; only admin staff can see them; platform announcements to all active users or one role (fan-out in batches by the worker, admin-only, audited, preview and confirm step) | maybe `notification_broadcasts` (propose first) | 6 | `/admin/notifications` (different data shape today: severity, approvals, queues), admin bell |
| **12f** Preference screens per role | Wire the notification settings of every role to 12c: investor, mentor, job seeker (email alerts and instant or weekly digest toggles), startup, employer, admin (emergency dispatch rules) | none | 0 to 2 | `/investor/settings`, `/mentor/settings`, `/jobseeker/settings`, `/startup/settings`, `/employer/settings`, `/admin/settings` (notifications section) |
| **12g** Wire events from steps already built | Replace `status_notification_service` (it emails the whole team on every task or milestone change, which is noisy) with `notify()`: invite sent and accepted, member joined, removed or deactivated (3d), task assigned or commented, milestone changes, readiness submit and sign-off, password and security mails from Step 2 moved to templates. Each later step adds its own events as it is built | none | 0 | none (behaviour change) |
| **12h** Digests and grouping | Daily or weekly digest email per user (opt-in or default for noisy categories), grouping many similar events into one ("5 new applicants for Designer"), quiet hours optional, job alert digests handed over to 7m | `notification_digests` (propose) or jobs only | 3 | digest options in settings (12f) |
| **12i** Bounces, complaints and suppression | Provider webhook (Resend) with signature check, idempotent, raw event stored; bounced or complained addresses are suppressed so we stop sending, and the user sees "your email address is not receiving mail" in-app. If `webhook_events` from 14c does not exist yet, create it here and let 14c reuse it | `email_suppressions` (propose), `webhook_events` | 3 | warning banner in settings |
| **12j** Step 12 test pass | End-to-end for every role: do an action, check the in-app notification, the email in Mailpit, the preference opt-out, the mandatory ones, a bounced address, a suspended user | none | 0 | all pages above |

Build in this order. GAP and "propose first" items have no table in `schema.sql`: propose the change in the plan and wait for my answer.

Notes:
- **Worker decision (ask me in 12b):** AGENTS.md left the background approach open. Recommendation: a small separate worker process that polls `background_jobs` with `SELECT ... FOR UPDATE SKIP LOCKED` (no new infrastructure, safe with several workers), started by Docker Compose; Redis queues or a managed queue only if volume demands it. FastAPI `BackgroundTasks` alone is not enough because a restart loses queued mail.
- **Idempotency:** `dedupe_key` (for example `task_assigned:<task>:<user>:<version>`) so a retried request or a double click never produces two notifications or two emails.
- **Security:** a user reads and changes only their own notifications (IDOR test with two users); the `action_url` must be an internal relative path (no open redirect, no `javascript:` links); template variables are escaped (no HTML injection from user-entered titles); email header injection is prevented in subject and recipient; unsubscribe tokens are signed and scoped to one user and category; bulk sends are rate-limited; PII is masked in logs; no tokens or secrets in emails other than the one-time link the email exists for.
- **Privacy:** DPDP: optional emails honour opt-out immediately, mandatory emails are limited to security, legal and transactional topics, and data export and erasure (Step 15 data requests) include a user's notifications.
- **Deliverability (production):** verified sending domain with SPF, DKIM and DMARC, a separate address for transactional mail (`noreply@`), bounce handling (12i). Tell me what must be configured in DNS; do not guess.
- **Admin accounts:** admin staff are users with the `admin` role and an `admin_members` row (15a). 12e uses that list for escalation. Admin email content is minimal and never includes personal data; admin notifications are never shown to non-admin roles.
- **Other steps:** Step 11 (messages) creates `new_message` events and its unread counts stay separate from notification counts. Step 10 (community) emits reply, mention and moderation events. Step 14 emits payment and plan events. Step 15 emits the admin events. Add the events to each of those steps when they are split.
- Not part of Step 12: live push or WebSocket delivery, SMS and mobile push (the enum has `push` and `sms`; leave them disabled), the job alert matching logic itself (7m), the marketing newsletter.

---

## STEP 13: Search and discovery (split into 13a to 13h)

**Do not give the agent "Step 13" as one task; give it one sub-step at a time** (or use the full-step prompt). Today the frontend has two kinds of search: a search box on almost every list page, and a global search box in each role's header (and the community header). The list-page boxes belong to their own feature (each list endpoint accepts a `q` filter, built in Steps 5 to 11). Step 13 owns the shared search engine, ranking, autocomplete and the global search.

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), ownership and membership checks on every row, cross-user and cross-organization tests (IDOR), server-controlled fields that clients never write, mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend first (phase A), then I approve, then frontend wiring (phase B) for that sub-step only.

### How the system works (design to confirm in the 13a plan)

1. **PostgreSQL first.** Full-text search with a generated `tsvector` column plus a GIN index per searchable table (startups, jobs, mentors, investors, talent, community posts), and trigram indexes (`pg_trgm`) for typo-tolerant name search and autocomplete. No external search engine until measurements show a need. Tests that use SQLite must be marked: search tests run on PostgreSQL only.
2. **Visibility is checked at query time, not index time.** The index only finds candidates; every query joins the same visibility rules the detail pages use (profile visibility, `is_searchable`, `profile_public`, published and open status, not suspended, not deleted, not blocked). If a user turns visibility off, the next search already hides them. A search result must never reveal a field the detail page would hide, including in the snippet.
3. **One filter pattern.** Each entity has a whitelisted set of filters and sorts (sector, stage, city, remote, salary range, skills, verified). Unknown filters are rejected, not ignored.
4. **Ranking.** Relevance first, then verified status, then recency, with simple documented weights. Ranking never uses private data (for example a startup's readiness score) unless the viewer may see it.
5. **Autocomplete.** Skills (exists from Step 3), sectors, cities, tags, and names of people and organizations the viewer may see, with a short minimum length, debounce, rate limit and a small result cap.
6. **Abuse and cost control.** Query length limit, rate limits per user and per IP for anonymous public search, pagination cap (no deep paging), query timeout, and no wildcard-only queries.
7. **Measure.** Record p50 and p95 latency and result counts per search type, and check query plans (`EXPLAIN`) before accepting any sub-step.

### Sub-steps

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **13a** Search foundation | Extension and migration for `pg_trgm`, `tsvector` columns and GIN indexes on startups, mentors, talent profiles and organizations; the shared visibility helper; query parsing (safe, no raw `to_tsquery` from user input); filter and sort whitelist framework; autocomplete for sectors, cities and tags (skills already exist) | none new (additive columns and indexes) | 5 | none yet |
| **13b** Startup and investor search | Ranked search for startups (investor, mentor and job seeker views) and for investors and mentors-as-investors directory; replaces the simple filters from 5h and 9b with the shared engine | none | 4 | `/investor/discover`, `/startup/investors/discover`, `/mentor/discover`, `/jobseeker/startups` |
| **13c** Job and talent search | Ranked job search (job seeker) and talent search (employer and startup hiring) on top of 7b and 7j; skills match, salary, remote, freshness; talent only if `is_searchable` | none (indexes on jobs) | 4 | `/jobseeker/jobs`, `/employer/talent`, `/startup/hiring/talent` |
| **13d** Mentor and people search | Mentor directory search with expertise, sector, language, fee and availability filters (8a); user and organization mention autocomplete for team, messages and tasks; people the viewer may see only | none | 4 | `/startup/mentors/find`, mention and member pickers |
| **13e** Community search (needs Step 10) | Search posts, questions and tags with the existing `community_posts` full-text index; respects space visibility and moderation state | none | 3 | community header search and results |
| **13f** Global search in the headers | One endpoint `GET /search?q=` that returns grouped results (top few per type) for the entity types the caller's role may search: startup header (people, tasks, jobs, investors, mentors), investor header (startups, deals, documents), mentor header (startups, sessions, deliverables), employer header (candidates, jobs), job seeker header (roles, startups, practice topics). Recent searches per user. Results show only what the caller may see | `recent_searches` (GAP, optional, propose first) | 4 | search box in startup, investor, mentor, employer, job seeker headers |
| **13g** Admin global search | Staff-only search across users, organizations, cases, tickets, payments and audit entries with masked personal data; every search of personal data is audit-logged; admin per-page search boxes stay in their own Step 15 pages | none | 3 | `/admin` header search |
| **13h** Search test pass and performance | Seed enough rows to measure, p95 targets, `EXPLAIN` checks, visibility tests for every entity (private, mentors-only, suspended, deleted, blocked), abuse limits, relevance spot checks with sample queries | none | 0 | all pages above |

Build in this order. 13e needs Step 10 and 13c needs 7b and 7j; if a needed step is not built, build the rest and leave that sub-step unticked with the reason.

Notes:
- **Security tests (every sub-step):** a private or suspended startup never appears; a non-searchable talent profile never appears; an outsider cannot find a closed job or draft; snippets and counts do not leak hidden fields; the total count of a filtered result does not reveal hidden records.
- **Per-page search boxes** (for example "Search tasks, labels, people", "Search deliverables") are filters on those lists and belong to the sub-step that builds the list. Do not rebuild them here.
- **Index maintenance:** generated columns keep the index current automatically; if a trigger or job is needed, say so in the plan. Soft-deleted rows must drop out immediately.
- Not part of Step 13: an external search engine, semantic or AI search, search analytics dashboards, saved searches (7m and 9d own them).

---

## STEP 14: Billing, plans, payments and payouts (split into 14a to 14i)

Billing is large and risky, so it is built in small slices with the payment provider decided first. **Give the agent one sub-step at a time.**

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), organization and ownership checks on every row, cross-organization reference tests, server-controlled fields that clients never write, mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend phase A first, then I approve, then frontend phase B for that sub-step only.

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **14a** Plans and entitlements (admin catalogue) | Plans, entitlements per plan, promotions and billing products, managed by admin | `plans`, `entitlements`, `plan_entitlements`, `promotions`, `billing_products` | 14 | /admin/plans, /admin/plans/new, /admin/plans/[id] |
| **14b** Subscriptions and usage gating | Subscribe, upgrade, cancel; usage meters; feature gating helper used by other steps | `subscriptions`, `usage_meters` | 9 | plan and usage sections of /employer/billing and /investor/billing |
| **14c** Checkout, invoices and payments | Create checkout, invoices with tax math and numbering, payments only from verified provider webhooks, saved payment methods (tokens only) | `invoices`, `invoice_lines`, `payments`, `payment_methods` (+ `webhook_events`) | 12 | checkout and invoice list in /employer/billing and /investor/billing |
| **14d** Refunds and dunning | Refund requests and approval, failed-payment retries | `refunds`, `dunning_attempts` | 7 | refund actions in /admin/billing |
| **14e** Credits and spending controls | Credit wallets and transactions, spending limits | `credit_wallets`, `credit_transactions`, `spending_controls` | 9 | credits sections in billing pages |
| **14f** Mentor payouts | Payout batches and holds with maker/checker approval, linked to mentor earnings | `payout_batches`, `payout_holds` | 10 | /admin/payouts, /admin/payouts/batches/[id], payout status in /mentor/earnings |
| **14g** Reconciliation and admin billing | Match payments to provider settlements, admin billing overview | `reconciliation_records` | 5 | /admin/billing |
| **14h** Mentorship payments (startup side, GAP) | The startup pays its mentor: agreement summary, payments and receipts, session credits, payment method. `schema.sql` has no link between a payment or invoice and a mentorship or session, so propose one (for example a `mentorship_id` or `session_id` on invoice lines) | a link column or table (propose first); uses `payments`, `credit_wallets`, `mentor_earnings` | 8 | /startup/mentors/[mentorshipId]/billing |
| **14i** Step 14 test pass | Buy a plan, pay, refund, run a payout batch with two different admins, pay a mentor from the startup side | none | 0 | all pages above |

Build the sub-steps in this order. A sub-step marked GAP has no table in `schema.sql`: propose the table in the plan and wait for my answer; do not invent it.

Notes:
- **Decision before 14c:** payment provider (Razorpay proposed). Verify the provider signature before processing any webhook, make handlers idempotent and store the raw event. Amounts and statuses come from the verified webhook, never from the client. Never store card numbers or CVV.
- **`webhook_events`** belongs to Step 15m in `schema.sql`, but 14c needs it. Create it in 14c; 15m only adds the admin screens.
- **14f**: the person who creates a payout batch can never approve it (maker/checker), with a test. Admin accounts must exist first (15a).
- **14h** needs 8g (earnings), 14c (payments) and 14e (credits) first. The platform must not hold or move a mentor's money outside the payout flow in 14f.
- Admin pages `/admin/plans`, `/admin/billing` and `/admin/payouts` are covered here, not in Step 15.

---

## STEP 15: Admin console, trust and safety, support, compliance (split into 15a to 15r)

The admin console has about 57 route files, so it is split into 18 sub-steps. **Do not give the agent "Step 15" as one task; give it one sub-step at a time.** Everything runs on the admin subdomain with the stricter admin auth policy.

Rules from Step 5 apply to every sub-step here: the sizing rule (about 5 tables, 12 endpoints, 3 pages), organization and ownership checks on every row, cross-organization reference tests, server-controlled fields that clients never write, mass-assignment tests, paginated lists, and demo records moved to the dev seed script. Backend phase A first, then I approve, then frontend phase B for that sub-step only.

| Sub-step | Scope | Tables | About endpoints | Frontend pages (phase B) |
|---|---|---|---|---|
| **15a** Admin accounts and access | Admin login on the separate admin subdomain policy, MFA, IP allow-list, short sessions, permission levels, first-admin bootstrap command (no public sign-up) | `admin_members`, `user_mfa_factors` | 14 | /admin/login, /admin/profile, /admin/profile/edit, /admin/staff |
| **15b** Audit log | One audit helper used by every admin action (who, what, target, before and after, reason); audit list, export, integrity checks | `audit_events`, `audit_integrity_checks`, `audit_export_requests` | 8 | /admin/audit |
| **15c** Users and organizations | Search, view, suspend, restore, force logout, verify, delete requests; organization list and detail | none new | 12 | /admin/users, /admin/users/[userId], /admin/organizations/[orgId] |
| **15d** Verifications | Verification requests per user or organization, checks, approve, reject, expiry; user-facing submission | `verifications`, `verification_checks` | 12 | /admin/verifications, /admin/verifications/[type]/[id], /admin/verifications/expiring, /employer/trust (submission) |
| **15e** Reports and moderation | User reports, moderation cases with queue, assignment, SLA and resolution (content scans come from Step 10) | `moderation_cases`, `user_reports` | 12 | /admin/moderation, /admin/moderation/[caseId], /admin/reports |
| **15f** Appeals and disputes | User appeals of moderation decisions, disputes between parties | `moderation_appeals`, `disputes` | 10 | /admin/appeals, /admin/disputes, appeal part of /employer/trust |
| **15g** Trust policies and fraud | Policies, rules, blocklists, fraud detections, security alerts | `trust_policies`, `policy_rules`, `policy_blocklists`, `fraud_detections`, `security_alerts` | 14 | /admin/policies, /admin/fraud |
| **15h** Support and help centre | Help articles, ticket categories, tickets and replies; user-facing ticket creation | `help_articles`, `support_ticket_categories`, `support_tickets`, `support_ticket_messages` | 14 | /admin/support, /admin/support/[ticketId], /admin/help, /help |
| **15i** Data requests and consent | Access, correction and erasure requests with deadlines; consent records | `data_requests` (started in Step 3), `consent_records`, `user_consents` | 10 | /admin/data-requests, /admin/data-requests/[id] |
| **15j** Compliance records | Records of processing, vendors, DPIA assessments | `data_processing_records`, `compliance_vendors`, `dpia_assessments` | 10 | /admin/compliance (records tabs), /admin/compliance/[id] |
| **15k** Compliance operations | Incidents, legal holds, trainings, calendar, compliance reports | `compliance_incidents`, `legal_holds`, `compliance_trainings`, `compliance_calendar`, `compliance_reports` | 12 | /admin/compliance (operations tabs) |
| **15l** Platform configuration | Feature flags, platform limits, settings | `feature_flags`, `platform_limits` | 9 | /admin/config, /admin/config/new, /admin/settings |
| **15m** Integrations, webhooks and system status | Integration providers, webhook endpoints and events (admin screens), service status, incidents, alerts | `integration_providers`, `webhook_endpoints`, `system_services`, `system_incidents`, `system_alerts` (`webhook_events` from 14c) | 12 | /admin/integrations, /admin/system |
| **15n** Opportunities and matching | Opportunities (grants, programs), applications, matching rules, fairness metrics | `opportunities`, `opportunity_applications`, `matching_rules`, `fairness_metrics` | 14 | /admin/opportunities, /admin/opportunities/new, /admin/opportunities/[id], /admin/matching |
| **15o** AI quality | AI models and review queue | `ai_models`, `ai_reviews` | 8 | /admin/ai-quality, /admin/ai-quality/reviews/[id] |
| **15p** Content and templates | Platform content with versions, platform templates | `content_items`, `content_versions` | 10 | /admin/content, /admin/templates, /admin/templates/new, /admin/templates/[id] |
| **15q** Admin dashboard, analytics and notifications | Read-only aggregates from every earlier step, admin notifications | `activity_events` (if not yet created), views | 5 | /admin/dashboard, /admin/analytics, /admin/notifications |
| **15r** Step 15 test pass | Click through every admin page as each permission level; check that normal user tokens are rejected everywhere | none | 0 | all admin pages |

Build the sub-steps in this order. A sub-step marked GAP has no table in `schema.sql`: propose the table in the plan and wait for my answer; do not invent it.

Notes:
- **Order:** build 15a, 15b and 15c early (right after Step 5, see the build order at the end) so admin sign-off, verification and suspension exist before other steps need them. 15d to 15q can wait until their data exists.
- **15a rules:** no public route can create an admin. The first admin comes from a bootstrap command. Admin tokens have a shorter lifetime, require MFA, and are rejected on normal user routes (and the reverse). Every later sub-step writes to the audit log from 15b.
- **Every admin sub-step:** permission level per endpoint (analyst, support, manager, super admin), an audit event for every write, and a test that a normal user token and a lower permission level are rejected.
- **Dependencies:** 15e needs content from Step 10, 15d needs Step 4 for document checks, 15m reuses the webhook table from 14c, 15q needs everything else.
- **Covered elsewhere:** `/admin/plans`, `/admin/billing`, `/admin/payouts` (Step 14), `/admin/community` and `/admin/events` (Step 10).
- **No backend needed:** `/admin/manual` is static documentation (about 850 lines plus a 2,800-line data file). `/admin/dashbord` is a typo route and can be removed. The five-line pages `/admin/configuration`, `/admin/events`, `/admin/organizations`, `/admin/rubrics` and `/admin/staff` are aliases; confirm in the plan what each re-exports.

---

## STEP 16: Connect the frontend (final sweep)

By now most pages are already wired step by step. This step catches what is left: remaining mock imports, unused demo files, mismatched fields, and a full end-to-end check.

Parts:
1. Export OpenAPI and generate a typed client for Next.js.
2. API client: base URL, token handling, automatic refresh, error mapping.
3. Replace mock data role by role (auth first).
4. Loading, empty and error states on every page.
5. Fix field and permission mismatches.
6. End-to-end check of each role's main journey.

Done when: every page uses the real API.

---

## STEP 17: Hardening and quality

Parts:
1. Security review: object-level permission on every endpoint, uploads, headers, dependency audit, secrets scan.
2. Performance: EXPLAIN slow queries, fix N+1, review indexes, pool tuning.
3. Load test login, feeds, search, messages.
4. Authorization test sweep (wrong role and wrong owner on every route).
5. Data integrity and retention review.
6. Backup and restore test.
7. Privacy: data export, deletion, PII masking in logs.
8. Error tracking (Sentry) and monitoring.

---

## STEP 18: Deployment

Parts:
1. Production Dockerfile (multi-stage, non-root).
2. dev, staging, production environments with separate secrets.
3. Managed PostgreSQL with backups.
4. Migrations in the release process.
5. CI: lint, type check, tests, build, deploy.
6. HTTPS, main domain and admin subdomain, CORS and cookie settings.
7. Domain email setup (SPF, DKIM, DMARC) and switch `EMAIL_PROVIDER` to Resend.
8. Monitoring, uptime checks, rollback plan, launch checklist.

---

## Order summary and recommended build order

Step numbers: 0 Paper review, 1 Foundation, 2 Auth, 3 Profiles and organizations, 4 Files, 5 Startup workspace (5a to 5n), 6 Connections, 7 Hiring (7a to 7u), 8 Mentors (8a to 8k), 9 Investors and data room (9a to 9n), 10 Community and events (10a to 10m), 11 Messaging (11a to 11l), 12 Notifications and email (12a to 12j), 13 Search (13a to 13h), 14 Billing (14a to 14i), 15 Admin console (15a to 15r), 16 Frontend final sweep, 17 Hardening, 18 Deployment.

Recommended build order, because of dependencies:
1. Steps 0 to 3 (3d team management still open) and Step 5 (5a to 5n, in progress).
2. **Admin core: 15a, 15b, 15c.** Admin accounts, the audit log, and user and organization management. Many later steps need an admin (readiness sign-off, verification, suspension), and every admin action must be audited from the start.
2b. **Notifications core: 12a, 12b, 12c.** Build these right after the admin core, so every later step can call `notify()` while it is written. 12d to 12j come after the pages exist.
3. **Step 4 (files).** Needed by 7h (hire documents), 9g (data room) and uploads such as logos and decks.
4. **Step 7** (employer and job seeker hiring), then **Step 8** (mentors), then **Step 9** (investors). Within each, follow the sub-step order. 8f needs 5f; 9g needs Step 4.
5. Step 6 (connections) only if the frontend needs it, then Step 10, Step 11, 12d to 12j, and Step 13.
6. **Step 14** (billing), with the payment provider decided before 14c.
7. The rest of the admin console: 15d to 15r, once the data they manage exists.
8. Steps 16, 17, 18.

Pause for a real frontend click-through at the end of each step (the "test pass" sub-step). Use the same two prompts for every sub-step: "Do <sub-step> backend phase only", then "Do <sub-step> frontend wiring".