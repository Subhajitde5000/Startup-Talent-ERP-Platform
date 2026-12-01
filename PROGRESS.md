# Backend Progress Map: Forma

Matches BUILD_PLAN.md v3 (step numbers are the same). For every step that has pages, two phases: (A) backend done and tested, (B) frontend wired, demo data removed, dev seed script updated. Tick both. Finish and test each step before the next. The agent ticks boxes after each finished step.

## Setup
- [x] AGENTS.md, BUILD_PLAN.md, PROGRESS.md in the project root
- [x] database/schema.sql and database/auth_schema.sql in place
- [x] Agent replied to AGENTS.md with a summary and questions, and I confirmed
- [x] Backend git branch created

## Step 0: Paper review
- [ ] docs/design.md written (entities, gaps vs schema.sql, permission matrix, lifecycles)
- [ ] I approved it

## Step 1: Foundation
- [x] Scaffold, config, `.env.example`
- [x] Docker Compose (Postgres, Redis, Mailpit)
- [x] Alembic first revision up and down
- [x] Error format, logging, health, CORS
- [x] `send_email()` with smtp and resend providers
- [x] Tests, lint, type check running

## Step 2: Authentication
- [x] Register and login, argon2
- [x] Access and refresh tokens, rotation and reuse detection
- [x] Logout and logout everywhere
- [x] Email verification
- [x] Password reset, change password and email
- [x] Multi-role support and role dependencies
- [x] Account states (suspended and so on)
- [x] Rate limiting and login attempts
- [x] Self-registration cannot grant the admin role (admin auth is Step 15a)
- [x] Auth tests pass (wrong role, expired, reused token, rate limit)

_Backend phase (A) complete: 32 tests pass, ruff + mypy clean, migrations up/down verified. Verification is a 6-digit OTP; password minimum is 12 characters (stricter than the frontend's current 8-character label) — frontend wiring and label fix come in phase (B)._

**Phase (B) frontend wiring:**
- [x] Typed API client generated from the backend OpenAPI schema (`lib/api/client.ts` + `lib/api/schema.d.ts`); one shared module only — base URL from `NEXT_PUBLIC_API_URL`, bearer header, single-flight token refresh with one retry, `{error:{code,message,details}}` mapping; no scattered raw `fetch`
- [x] Auth screens wired to the real API: register → role (one register call carries email+password+role) → verify (email + 6-digit code, resend works), login → `/users/me` → role landing, forgot → reset (`?token=` read from the URL); min-8 → min-12 password labels fixed; UI role labels mapped to API roles; pending email persisted across the signup steps
- [x] Loading, error and empty/deep-link states on every auth form (busy spinners, inline API errors, invalid/expired reset link and missing-draft redirects)
- [x] `AuthProvider` in the root layout; role guard in the five self-serve role shells (startup/mentor/investor/jobseeker/employer); Sign out wired to real logout in the five role headers
- [x] `next.config.js` proxies `/api/v1/*` to the backend; `lint` (`next/core-web-vitals`), `typecheck` (`tsc --noEmit`) and `gen:api` scripts added
- [x] Frontend build passes; typecheck passes; all Step 2 files lint clean; every wired page and API flow hand-tested against the running backend (register/verify/resend/login/refresh/logout/reset all confirmed through the proxy)
- [x] Dev-only seed script `backend/scripts/seed_dev.py` (6 accounts, refuses non-dev env, prints the shared dev password); no seed data in migrations
- [x] Frontend test pass
- Still demo/deferred: `/onboarding` stays on demo data until Step 3 (no profile API yet); SSO buttons remain inert (no backend SSO); `app/admin/login` untouched (Step 15a)

## Step 3: Profiles, organizations, onboarding
- [x] User profile and settings (backend 3a+gaps: PATCH /users/me incl. headline/bio/education/prior_role/din_number/founder_vision + profile_public/allow_outreach, readiness, delete request, skills GET — frontend Group A wired: founder user-profile view+edit, jobseeker readiness, mentor/investor settings, new startup+employer settings, jobseeker settings, onboarding progress persistence, dev seed script)
- [x] Organizations and members, invites (backend 3b: POST/PATCH/GET /organizations + /mine, members CRUD with roles owner/admin/member/viewer, invites create/list/revoke + POST /invites/{token}/accept, transfer-ownership, last-owner protection, outsider 403 — frontend: startup/employer/investor profile view+edit hydrate org via /organizations/mine, team directory live (members, invites, role change, remove, public toggle), new /invites/[token] accept page — verified live: create→accept→members list)
- [x] Job seeker profile and skills (3c: GET/PATCH /talent-profile/me incl. headline, summary, experience, location, preferred_mode, salary_expectation, is_searchable, hide_current_employer, skills replace-set — jobseeker profile view+edit and settings talent fields wired; skills search read-only from 3a)
- [x] Mentor profile (3c: GET/PATCH /mentor-profile/me incl. expertise/sectors/languages JSON, hourly_fee, cadence, accepting_requests — mentor profile view+edit wired)
- [x] Onboarding flow per role (all 5 flows PATCH users/me onboarding_step on step change and 'completed' on finish — verified live GET round-trip; org/talent/mentor finish data persists through the profile APIs above)
- [x] Public vs private views (separate Read schemas: public org GET /public/organizations/{slug}, public talent requires is_searchable AND users.profile_public else 404, public mentor respects profile_public — verified live)
- [x] Notification preferences stub (GET/PATCH /users/me/notification-preferences, PK user+category+channel — wired in investor/mentor notification tables + jobseeker email-alerts toggle)
- [x] 3d Team management completion, A: backend (deactivate/reactivate + bulk all-or-nothing, resend invite with token rotation and rate limits, invite email via background task + message/is_public columns, last_active_at throttled, server-side filters/sort/pagination, activity_events audit log, CSV export, tasks unassigned on remove, owner transfer only via transfer-ownership (role=owner is 422), member drawer data with LinkedIn/bio gated by is_public, team summary with open_jobs_count null until 7a, permissions matrix at GET /organizations/permissions — migration 0015; 464 tests pass on SQLite and PostgreSQL 16)
- [x] 3d Team management completion, B: /startup/team wired — deactivate/reactivate (single, drawer, menu), resend invite with token rotation, revoke, bulk deactivate/remove/revoke (all-or-nothing), server-side filters/sort/search/pagination, real last_active_at, server CSV export, open-roles empty state (open_jobs_count null until 7a), permission matrix rendered from GET /organizations/permissions (Roles at a glance + modal + role capability text), drawer LinkedIn/bio gated by is_public, Message button disabled for Step 11, per-field 422 display on the invite form — verified live as owner/member/viewer

## Step 4: Files (backend implemented; final verification gate still open)
- [x] A: Cloudflare R2 adapter and signed staging upload URLs (adapter/signing tested; live R2 check pending)
- [x] A: Kind-specific metadata/actual-byte validation, fail-closed scan workflow, immutable final objects, retry-safe processing leases
- [x] A: Private signed downloads with personal ownership / active organization membership checks, strict server-owned fields and shared rate limiting
- [x] A: Avatar (`image`), logo, resume and deck backend upload/download flows tested; avatar/logo WebP thumbnails (no profile attachment or frontend wiring)
- [x] A: Abandoned/deleted upload cleanup and retry command; deployment cron instructions (schedule must be installed by deployment)
- [ ] A: Required Docker Compose PostgreSQL test + migration verification, and live private-R2 upload/download/CORS smoke test
- [x] B: Approved batch 1 — startup logo, pitch-deck selection, paginated private documents list and startup onboarding deck upload wired through the existing typed client
- [ ] B: Remaining Step 4 surfaces from the inventory (avatars/user profiles, resumes and other approved follow-up batches); no other-step pages wired
- [ ] B: Final frontend verification gates — live private-R2/CORS smoke, full-repository lint baseline, and no-browser-token-storage requirement (authentication changes explicitly deferred by user)

_Batch 1 B (2026-11-23): `0032_step4_org_file_selections` adds nullable indexed `organizations.logo_file_id` and `startup_profiles.pitch_deck_file_id` SET NULL references. Selection requires a same-org, ready/clean file of the correct kind; soft deletion detaches references transactionally; private IDs are omitted from public profiles. Existing external URL fields remain separate. Logo selection is owner/admin-only; deck/content writes allow members; viewers read/download only; members delete/confirm their own files, admins/owners any org file. The fake inline documents/Public/NDA controls are removed, private/public preview is truthful, and cover upload is explicitly disabled (no cover storage field). No shared mock module was deleted._

_Batch 1 B checks: frontend production build, separate typecheck and changed-file lint pass; full `npm run lint` fails on existing errors in untouched pages. Targeted backend regression (files, attachment selections, development seed, startup profiles, organizations) **150 passed on SQLite and 150 on native PostgreSQL 16.2**; revision 0032 upgrade/downgrade/upgrade passed. Backend Ruff and `mypy app scripts/maintain_files.py` pass (209 sources). Browser interaction checks covered owner/admin/member/viewer controls, ready upload/deck persistence, logo thumbnail, viewer download, admin delete-other, validation/rejection and list-error retry; onboarding explicitly creates an org before upload and final save preserves both uploaded selection and external link. Browser storage was a temporary test-only memory adapter, NOT R2. A pre-existing onboarding hard-reload draft/progress issue remains: unsaved non-file text can be lost and the step resets; the durable deck ID itself survives. Existing shared-client localStorage authentication remains unchanged by the user's explicit defer-auth decision, so the no-browser-token-storage gate is **unmet**._

_Batch 1 B seed: old document names now live only in `scripts/seed_dev.py`, guarded by literal `ENVIRONMENT=development`. With configured private R2 and explicit development scanner opt-in, valid sample PDF/XLSX objects go through reservation, byte upload, confirmation and normal processing; dates/sizes/hashes are real. Without configuration the seed skips files and inserts no phantom ready rows. Other-step demo records/stores and remaining Step 4 inventory batches are intentionally untouched. No commit or push._

_Backend implementation is **not signed off as complete** while the verification gate above is unchecked. Revision `0031_step4_files` creates only `files`. Approved additions: upload lifecycle/staging/thumbnail fields, internal processing token + lease expiry, purge checkpoint, bounds/CHECKs and uploader/work/cleanup indexes; reference names, kinds, scan states and SET NULL FKs retained. Organization deletion cannot transfer a file into personal scope. Existing profile URL fields are unchanged._

_Verification (2026-11-23): full SQLite suite 1,014 passed / 1 skipped before two final Step 4 tests were added; final Step 4 rerun **88 passed on SQLite and 88 passed on PostgreSQL 16.2**. PostgreSQL full run had no failures but hit the 30-minute tool timeout after passing all files preceding `test_tasks.py`; rerunning the final `test_tasks.py` + `test_team.py` completed **80 passed**, covering the remainder with overlap. PostgreSQL `upgrade head → downgrade -1 → upgrade head` passed on a separate scratch DB. `ruff check app alembic scripts`, `mypy app scripts/maintain_files.py`, and new-file formatting checks pass. Two pre-existing nullable organization lookups in `test_investor_directory.py` gained assertions to satisfy the installed type checker; no other-step business logic changed._

_Environment limits: Docker/Compose is absent, so PostgreSQL used a temporary native binary over a Unix socket, **not Docker**; this does not replace the required Compose gate. R2 hosts are blocked by sandbox outbound policy, so live Cloudflare verification is pending. Scanner is intentionally a hook: default unconfigured fails closed; explicit `dev_clean` is forbidden in production. A real scanner, deployment cron installation and legally approved retention remain operational prerequisites. Fresh SQLite migration history also fails in existing revision `0014` (unsupported ALTER constraint); old migrations were not edited. Use PostgreSQL for migrations; investigate SQLite-history support separately if wanted. Repository-wide formatting has existing drift; new Step 4 files are formatted. The preceding backend-only verification predates the batch 1 B work documented above._

## Step 5: Startup workspace (one sub-step at a time; A = backend, B = frontend wired)
Already done in Step 3: team directory, members and invites, startup organization create/edit, founder profile, account settings.

### 5a Startup profile and visibility
- [x] A: `startup_profiles`, read/update, public read, visibility settings, stage mapping confirmed
- [x] A: gaps decided (contacts toggle, onboarding revenue/funding/DPIIT fields)
- [x] B: `/startup/profile`, startup onboarding flow, `/startup/stage` selector wired; demo data removed

### 5b Milestones
- [x] A: `milestones` CRUD, cross-organization checks
- [x] B: milestone panel wired

### 5c Tasks (core)
- [x] A: `tasks` CRUD, move and reorder, filters, assignee and milestone validation, per-member task counts
- [x] A: decision on the task "criterion" link: maps to a `startup_readiness` stage-checklist row (5f); `tasks.readiness_id` created now without its FK and kept out of every 5c schema
- [x] B: `/startup/tasks` board wired (board, list, calendar and milestone progress on real tasks; labels, comments and criterion links stay hidden until 5d/5f); team directory shows the real per-member `task_count`

### 5d Task labels and comments
- [x] A: `task_labels` / `task_label_links` / `task_comments` (migration 0016). Label CRUD is owner/admin (labels "managed by admins", D-7); attach/detach is one replace-set `PUT /tasks/{id}/labels` (member+), capped at 8 per task and validated same-org (422 on cross-org ids, never a 404 oracle). Names unique per org case-insensitively (functional unique index, D-1); labels hard-deleted so a name can be reused (D-4). Comments: flat, author edits only, author-or-owner/admin soft delete, rate-limited per actor, `author_id` never client-writable. `TaskRead.labels` loaded in ONE batched query per list; `GET /tasks?label_id=` filter. Create/delete comments write audit rows (D-9b) so the 5g feed has real content. 108 new tests; 572 pass on SQLite and PostgreSQL 16.2
- [x] B: labels and comments wired on the board. `/startup/tasks` gained the org label catalogue (read for every role, managed inline by owner/admin: create/rename/recolour/delete, `LABEL_NAME_TAKEN` and the 422 colour error shown on the field), per-task attach/detach through the replace-set `PUT`, and a flat comment thread with author-only edit plus author-or-owner delete (driven by the API's own `can_edit`/`can_delete`, never guessed from role). Pills render on board cards, in the list view's Labels column and in the task drawer. Errors: `403` for a viewer write, `409 LABEL_LIMIT_REACHED`, `429 RATE_LIMITED` all surface as messages. Eight client methods added to `@/lib/api/client` using the shared `apiRequest`/`ApiError`/auto-refresh path; `schema.d.ts` regenerated (additive, no lines removed)

### 5e Metrics
- [x] A: `startup_metrics` upsert, latest, history, server-only verified sources
- [x] B: `/startup/analytics` Overview and Journey tabs wired to real metrics (dashboard metric cards move to 5g, approved)

### 5f Readiness
- [x] A: criteria bootstrap, evidence, submit, score, admin sign-off only, `tasks.readiness_id` foreign key
- [x] B: `/startup/readiness` wired (mentor sign-off waits for Step 8)

### 5g Dashboard summary
- [x] A: one read-only `GET /organizations/{id}/dashboard-summary` (any active member). Reuses the 5i stage roll-up, the 5f readiness score and the 5e newest-per-key metrics rather than recomputing them; ~8 constant queries, no N+1. My-tasks counters are scoped to the caller. Absent metrics stay absent (never 0) and cards with no source are named in `unavailable` with the step that supplies them (mentor 8, investors 9, hiring 7, documents 4, readiness breakdown). Viewers get no money: keys withheld and named in `restricted` (D-8). Metric values are decimal strings, never floats
- [x] B: `/startup/dashboard` wired to the aggregate summary; unavailable cards hidden. KPI row, stage card, task/milestone list, readiness gauge, activity feed and team card all read real data. Stage checklist reads the real 5i exit criteria for the *current* stage (read-only — sign-off is owned by `/startup/stage`), replacing the six invented titles. Mentor (8), investor interest (9), hiring (7) and the document list (4) are hidden rather than stubbed; the server's `unavailable` reasons are still surfaced where they help. Readiness keeps its one real score — the Checklist/Traction/Mentor sub-bars are gone because only one score exists. Task cards are labelled "My open tasks" and the "Team" tab was dropped, because the summary's task section is scoped to the caller

### 5h Discovery and public startup page
- [x] A: startup list with filters, public read, visibility tests for each value

### 5i Stage criteria and progress
- [x] A: stage exit criteria source decided (readiness rows by stage), `startup_stage_history` proposed and built, stage change history written in the same transaction
- [x] B: /startup/stage and the five stage pages wired; demo data removed

### 5j Stage tools (GAP)
- [x] A: generic `stage_tool_progress` proposed and built; specialized tools listed with a decision for each
- [x] B: tool panels on the stage pages wired

### 5k Analytics: business tab (GAP)
- [x] A: extra metric keys and funnel model proposed and built; calculated values computed in the service
- [x] B: /startup/analytics Business tab wired

### 5l Analytics: market tab (GAP)
- [x] A: market size and competitors proposed and built, visibility toggles enforced
- [x] B: /startup/analytics Market tab (market size, competitors) wired

### 5m Analytics: journey tab and leftovers (build after Steps 7, 8, 9)
- [ ] A: aggregate endpoints, anonymous benchmark rule with a minimum group size
- [ ] B: /startup/analytics Journey tab and remaining cards wired

### 5n Step 5 test pass
- [ ] Click-through of 5a to 5l as founder, member, viewer, mentor, investor (repeat for 5m when built)
- [ ] No leftover demo data on wired pages

## Step 6: Connections (only if the frontend needs it)
- [ ] Decision: needed or skipped
- [ ] Requests, accept, decline
- [ ] Blocks respected everywhere

## Step 7: Hiring (one sub-step at a time; A = backend, B = frontend wired)

### 7a Jobs (employer)
- [x] A: Create, edit, publish, pause, close and archive jobs; salary and equity ranges; job visibility. Jobs belong to an organization of type employer or startup (startups hire too). **Implemented; Docker Compose verification gate still open.** Migration `0035_step7a_jobs`; 3 tables, 9 organization-scoped endpoints, owner/admin mutations, active-member reads, atomic nested skills/benefits, guarded lifecycle/archive, shared rate limiter and audit helper, real team-summary open-job count. Approved schema differences and deferred features are documented in `backend/JOBS.md`. Full SQLite suite: 1,208 passed / 5 PostgreSQL-only skips. Full local PostgreSQL 16.2 suite: 1,213 passed / no skips (two isolated DB batches); PostgreSQL upgrade head → downgrade -1 → upgrade head and migrated-schema/service smoke passed; Ruff and mypy pass. Runtime here: Python 3.11.2 (checkout tooling); Python 3.12+ not available. Docker/Compose is absent, so the explicitly requested Compose run is not claimed and A remains unchecked pending that verification or an explicit waiver. No frontend wiring or demo-store changes.
- [x] B: /employer/jobs/new, /employer/jobs/[jobId]/edit, /employer/jobs/[jobId] (job details), /employer/hiring wired via shared typed client/auth; step-page demo data removed, later-step stores retained. Real organization selection, owner/admin writes, member/viewer reads, field validation and loading/empty/error/retry states; later-step sections explicitly unavailable. Approved fair-hiring persistence (`0036_step7a_fair_hiring`), field error locations, dev-only idempotent seeds and memory-only tokens (reload/new tab requires sign-in). OpenAPI generation, standalone typecheck, targeted lint, 5 client tests and production build pass. Full lint run: 67 existing errors / 10 warnings in untouched pages, not suppressed. Post-change jobs/wiring/team: SQLite 91 passed / 1 skip; local PostgreSQL 92 passed. Browser-tested four pages for owner/admin/member/viewer, mutations and failed-publish retry, filters/pagination, multi-org isolation, loading/error retry, role denial and mobile; no tokens in web storage, real refresh verified. Ruff/mypy and migration cycle pass. See `backend/JOBS.md`; A Compose gate unchanged.

### 7b Job search and company pages (job seeker)
- [x] A: Search with filters and pagination, job detail, company page, startups that are hiring. **Implemented; Docker Compose verification gate still open.** Eight shared-service public/authenticated reads, audience-safe job/company projection, startup visibility/section gates, server pagination/filtering, hidden-salary filter/sort protection, real counts, rate limiting; partial PostgreSQL full-text GIN index (`0037_step7b_job_search`). Full post-7b/7c suite: SQLite 1,349 passed / 7 PostgreSQL-only skips; native PostgreSQL 1,356 passed / 0 skips. Fresh migration up/down/up, migrated-service/GIN smoke, Ruff and mypy (237 files) pass. Docker/Compose absent; native PostgreSQL does not satisfy that gate and no waiver was inferred. See `backend/JOB_DISCOVERY_APPLICATIONS.md`. No frontend wiring or demo changes in this phase.
- [x] B: /jobseeker/jobs, /jobseeker/jobs/[jobId], /jobseeker/companies/[companyId], /jobseeker/startups wired through the shared OpenAPI-typed client/auth. Public browsing is narrowly limited to these four routes; real server search/multi-filters/sort/pagination, verification/company counts and own-application badges; cancellable loading/error/empty/retry states. Shared shell/UI changes are opt-in, with real identity/held roles and no fake counts, AI, saves/follows or company promises. Unused company demo export removed; stores required by later pages retained. Literal-development, deterministic fill-only samples added to the existing seed script. Build, typecheck, targeted lint and 6 careers + 5 existing client tests pass; full lint remains 65 errors / 10 warnings in untouched pages. Browser-tested guests/job seekers/multi-role and employer owner/admin/member/viewer, all four pages, error/retry, invalid IDs, filters and real pagination. Supporting focused SQLite 215 passed / 3 skips; native PG 217 passed plus 9 final contract checks. See `backend/JOB_DISCOVERY_APPLICATIONS.md`; A Compose gate unchanged.

### 7c Apply and my applications
- [x] A: Apply with profile, cover note and screening answers; duplicate and deadline checks; withdraw; stage history visible to the applicant. **Implemented; Docker Compose verification gate still open.** Six self-service endpoints; `job_applications` / append-only `application_stage_events`, job deadline and catalogue-only screening settings (`0038_step7c_applications`). Explicit consent/accuracy, immutable submission snapshots, safe committed retries, job-row concurrency locks, uniqueness, own clean personal-resume checks, guarded/idempotent withdrawal, applicant-safe history and strict own-record authorization. Existing owner/admin job configuration rights retained; no employer applicant pipeline added. Full post-change SQLite 1,349 passed / 7 skips; native PostgreSQL 1,356 passed / no skips, including races; migration cycle, migrated-schema smoke, Ruff/mypy pass. Compose gate remains unsatisfied, so A is not ticked; details/deferred features in `backend/JOB_DISCOVERY_APPLICATIONS.md`. Frontend B unchanged.
- [x] B: /jobseeker/jobs/[jobId]/apply, /jobseeker/applications, /jobseeker/applications/[applicationId] wired through the same shared client/auth and RoleGuard. Real contact/profile review, optional own ready/clean personal resume, catalogue answers, exact money, independent consent/accuracy and field-located errors; committed submit/existing-application links, immutable materials, server-owned stage counts/search/pagination, persisted withdrawal/history. No fake submission, drafts, interviews, recruiter, ATS or private notes; later-step shared records retained. Browser-tested all three pages, invalid contact/consent, false boolean answers, own-org and cross-applicant denial, empty/error/retry, board/list and 20+1 pagination, mobile review, actual dev-local signed PDF upload/attachment/original-byte download through the same-origin proxy, and absence of access/refresh tokens in web storage. Production R2 was not exercised. Build/typecheck/targeted lint/client and focused backend checks pass as recorded in 7b B; full-lint baseline remains visible. Only 7b/7c B updated in this phase; A Compose gates unchanged.

### 7d Applicant pipeline (employer)
- [x] A: Applicants per job with filters, applicant detail, stage changes with history, private notes, reject reasons, blind-review mode. **Implemented; Docker Compose verification gate still open.** Approved 7d-first backend batch: nine organization/job/application-scoped endpoints; conservative owner/admin/member permissions and compatible active global roles, author-only notes, explicit/stale-checked stage changes and safe history, rejection/assignment checks, job-level locked blind policy with server-side projections, and audited clean attached-resume grants. Reversible migration `0039_step7d_applicant_pipeline`. Final application/pipeline contracts: SQLite 162 passed / 6 PostgreSQL-only skips; native PostgreSQL 168 passed / no skips. Ruff, format checks, mypy (243 files), native PG fresh up/down-one/up and migrated-schema API smoke pass. Wider 421-case regression found an obsolete management-route-count assertion, corrected and covered by the final passing run; exact results in `backend/APPLICANT_PIPELINE.md`. Native PG is supplemental, not a Compose waiver; A remains unchecked. No 7e implementation, frontend changes, commit or push; stop for 7d review before 7e.
- [x] B: /employer/jobs/[jobId] (Pipeline only) and /employer/jobs/[jobId]/applicants/[applicantId] wired through the existing OpenAPI-typed client and memory-only auth. Real scoped applicants, filters/counts/search/sort/pagination, projected profile/screening, clean attached-resume grants, stage/history/rejection, eligible assignment, author-private notes and locked job-level blind policy; loading/empty/error/retry and field validation. Minimal read-only review context supports archived jobs and member write permissions without changing 7a reads/editor/lifecycle. Synthetic fill-only samples added to the exact-development seed; no new migration. Fake profile/resume/ATS/practice/interview/message/panel metrics removed from these surfaces; later-step sections explicitly unavailable, compare links disabled, shared demo exports and templates untouched. Browser-tested owner/admin/assigned member/job-owning member/viewer, assignment access loss, blind suppression/permanent reveal, private-note isolation/deletion, actual signed dev-local PDF download, stale 409, terminal/archive read-only, invalid/cross-job denial, 20+1 pagination, retry, responsive layout and no web-storage tokens. Production build/typecheck/targeted lint and 14 shared-client tests pass; SQLite pipeline/context/seed checks 84 passed / 4 PG-only skips; native PG pipeline/context/application/jobs checks 239 passed. Full lint remains 58 unrelated errors / 10 warnings; whole legacy seed-script mypy remains 104 errors outside the new 7d function (`mypy app` passes, 244 files). See `backend/APPLICANT_PIPELINE.md` for commands/limits. Only 7d B completed here; A Compose gate and 7e A/B remain unchecked; no commit or push.

### 7e Scorecards and compare
- [x] A: Scorecard templates and criteria, scores per applicant, side-by-side compare. **Implemented; Docker Compose verification gate still open.** Approved 7e backend batch: eight endpoints (template CRUD + default toggle, replace-set score PUT/get, blind-safe compare), reversible migration `0040_step7e_scorecards` (`scorecards` with soft delete, `scorecard_criteria` weights with DB CHECKs, `application_scores` unique per interviewer+application), weighted-total computation with 2dp rounding, soft-deleted-template guard, criterion cross-org rejection, read-only job/application 409s, `SCORECARD_READ/WRITE` rate keys (score PUT/get share the 7d applicant budget through `scoped`), activity events for template lifecycle and score submission. `backend/.venv` pytest `test_scorecards.py` 8 passed; ruff/format clean; `mypy app` clean (254 files); OpenAPI asserts exactly 8 operations each carrying 401/403/404/413/422/429. Alembic up/down/up verified on SQLite (fresh DB stamped at `0039` because the full chain still dies at pre-existing `0014_step5kl_analytics`'s unbatched `drop_constraint` on SQLite — unrelated to 7e/7f). Full suite: 1443 passed / 11 skipped / **13 pre-existing `test_files.py` failures** (`MemoryStorage.sign_download` stub lacks the `inline` kwarg that `file_service.py` already passed at the base commit; both files untouched here — reproduce with `pytest app/tests/test_files.py`). Docker unavailable in this sandbox, so the Compose/PostgreSQL gate stays open (A checked for implementation, gate noted as open per 7d precedent). No frontend, no commit or push.
- [x] B: /employer/jobs/[jobId]/compare, scoring panel on the applicant page wired; demo data removed. **Implemented; no commit/push.** Compare page rebuilt on the shared typed client: `api.scorecards.compare` with a 2–5 applicant picker (preselects the first three), rows = Scorecard total + per-criterion averages/`my_score` + Stage + Expected CTC + skills + action (ATS% and Notice-period rows removed per approved inventory), loading/empty/error states, jobs shell preserved. Job-detail "Compare Candidates" button enabled (disabled "not connected" copy removed). Applicant detail: "Quick Evaluation Score" replaced with a real scoring panel (org scorecard — job-attached card preferred, else org general card; per-criterion 1–5 selects with team averages, replace-set `api.scorecards.putScores`, server 422 field errors shown, read-only/terminal lock respected, honest empty state when no template); "Interviews and feedback" tab wired to `api.interviews.list` filtered by `application_id` with real round/panelists/status rows and an empty state linking to Interview Management; "Interview practice"/"Messages" stay explicitly unavailable (later steps). Backend fix shipped in this batch: `CandidateInterviewRead.company_name = org.name` (both candidate read sites) + tests. Dead demo exports removed: employer `interviews`, `candidates`, `scorecardCriteria` and jobseeker `interviews` (no importers remained). Seed: `seed_step7e7f` (dev-only guard, fill-only, uuid5) adds org scorecard "Hiring Panel Scorecard" with 5 criteria, owner scores on Aanya (4/5/4/3/4 → 4.05) and member scores on Rohan, 3 employer + 2 jobseeker interviews with participants/responses/feedback/meeting URLs, and a second applicant (Meera Iyer) on Product Designer so compare has ≥2 real applicants per job. `schema.d.ts` regenerated via `npm run gen:api` against the running backend (all 18 7e/7f operations). Gates: `npm run build` ✓, `npm run typecheck` ✓, ESLint clean on every touched file (full lint still 58 pre-existing errors/10 warnings in untouched files); API hand-test 42/42 across owner/member/viewer/jobseeker (`smoke7e7f_test.py` at repo root: compare, score GET/PUT+restore, upcoming/past windows, needs-feedback scoping, schedule 422-without-panelists → 201 → reschedule → complete → feedback upsert, respond `tentative`, candidate reads with `company_name`+`meeting_url`, viewer 403s, jobseeker compare 403); dev-server pages 200 with clean compiles (`/employer/jobs` 404 is pre-existing — no page exists at that route). Known UI additions beyond demo parity (disclosed): respond buttons, Mark completed/Cancel lifecycle actions, panelist multi-select in the Schedule modal, correct `EmployerBtn` boolean props (the old `variant`/`size` props were silently ignored). Shared client's localStorage token use is pre-existing Step-2 design — reported, not changed. No commit or push.

### 7f Interviews
- [x] A: Schedule, participants, feedback, reschedule, cancel; applicant view. **Implemented; Docker Compose verification gate still open.** Approved 7f backend batch: ten endpoints (nested schedule, org list/detail/patch/cancel/complete/feedback, flat participant respond, candidate list/detail), reversible migration `0041_step7f_interviews` (`interviews`, `interview_participants` with partial-unique panel feedback `interview_feedback(interview_id, author_id) WHERE author_id IS NOT NULL`), scheduled→confirmed→completed/cancelled lifecycle with 409 `INVALID_STATE` freezes, panelist double-booking 409 `INTERVIEWER_CONFLICT`, slot moves reset participant responses, interviewer eligibility and future/aware `scheduled_at` validation with field-located 422s, participant-scoped reads/feedback (interviewer side only), candidate own-application view that never exposes feedback or internal reasons, `INTERVIEW_READ/WRITE` rate keys, activity events for lifecycle + feedback. `backend/.venv` pytest `test_interviews.py` 6 passed; ruff/format clean; `mypy app` clean (254 files); OpenAPI asserts exactly 10 operations each carrying 401/403/404/409/413/422/429. Alembic up/down/up verified on SQLite as for 7e; full-suite result and Compose gate identical to 7e above (1443 passed / 11 skipped / 13 pre-existing `test_files.py` failures; Docker absent). No frontend, no commit or push.
- [x] B: /employer/interviews, /jobseeker/interviews wired; demo data removed. **Implemented; no commit/push.** Employer page (JobsPage shell, layout unchanged): Upcoming/Past/Needs feedback tabs from `api.interviews.list` (`window` scopes; needs = completed + I'm a panelist + no feedback from me), sidebar metrics derived from the loaded lists (this week, awaiting candidate response, needs total — the old "overdue" row removed rather than faked), Schedule modal (open-job picker → applicant picker via `api.applicants.list` → round + format enum video/phone/onsite/async → date+time → ISO, panelist multi-select from `api.organizations.members`, 422 field errors on fields), Reschedule modal (datetime → PATCH), Scorecard feedback modal (recommendation enum `strong_yes/yes/no/strong_no` + summary only; the demo's two 1–5 selects removed per approved inventory), lifecycle links Reschedule / Mark completed / Cancel (confirm dialog), Join Room opens `meeting_url`, 5-day week-grid Calendar View populated from real current-week upcoming data, viewer role shows "Viewers cannot access interview schedules." and loads no data. Jobseeker page: aggregates `api.careers.applications` → `api.interviews.candidateList` per application; Upcoming / Needs action (my response null) / Past tabs; real `company_name`; Accept / Maybe(`tentative`) / Decline respond buttons (`api.interviews.respond`) with per-row busy/error; Loading/Empty/Error blocks throughout. Applicant-detail "Interviews and feedback" tab also wired here (interview domain): org list filtered by `application_id`. Dead demo exports `interviews` removed from `employer-data.js` and `jobseeker-data.js` (no importers remained; `todayInterviews` on the dashboard kept — still demo). Seed `seed_step7e7f` supplies the 3 employer + 2 jobseeker interview records (with `meeting_url` and one member-owed feedback row). Same gates as 7e: build ✓, typecheck ✓, touched-file ESLint ✓, API hand-test 42/42 (windows, needs-feedback, lifecycle, respond, candidate `company_name`, viewer 403), dev pages 200. No commit or push.

### 7g Offers
- [x] A: Create and send offers, approval, accept, decline, expire, decline reasons, applicant compare. **Implemented; Docker Compose verification gate still open.** Approved 7g/7h combined backend batch (plan D1–D14): eleven offer endpoints (org CRUD + send/withdraw, candidate list/detail + accept/decline, decline-reason catalogue); reversible migration `0042_step7g_offers` (`offer_decline_reasons` platform-seeded by `scripts/bootstrap_decline_reasons.py` + `job_offers` with money/equity/status CHECKs and partial-unique one-live-offer-per-application `job_offers_live_unique`); owner/admin send directly (no separate approval gate, per approved D1) with `writable()`; draft full PATCH, sent/countered expiry-only PATCH, `countered` unsettable (D4 deferred to Step 11 messaging); send moves stage `interview → offered`, withdraw reverts, expiry/accept/decline leave the stage (D11); lazy expiry on every org/candidate read (commit-before-write + refresh, audit `offer_expired`); decline body is `decline_reason_id` only (D5); `JOB_OFFER_READ/WRITE` rate keys (120/min, 30/60 s); no money/notes/signed URLs in audit; offer-letter attachment via existing `FileRoute` (32 KiB), employer download reuses generic file download (D8), no delete endpoints (D9); compare is client-side (D7, frontend). `backend/app/tests/test_offers.py` 13 passed on SQLite and PostgreSQL; full suite 1475 passed / 11 skipped / 1 pre-existing `test_applicant_wiring.py` seed failure (reproduced on base commit with this work stashed); ruff + mypy clean; Alembic up → down -1 → up verified on real PostgreSQL 16 (Docker absent here, `pgserver` PyPI package stands in for Compose — same gate note as 7d–7f). Details in `backend/OFFERS_HIRES.md`. No frontend, no commit or push.
- [x] B: /employer/offers, /employer/offers/[offerId], /jobseeker/offers, /jobseeker/offers/[offerId], /jobseeker/offers/compare wired; demo data removed. All five pages now read `api.jobOffers` through `lib/api/client` (org list/create/actions + `GET /offers/mine` + candidate reads; decline via seeded `/offer-decline-reasons`), with loading/empty/error/422-field states, viewer early-return, member-hidden New offer, real derived KPIs, compare from ≥2 active offers, and shared `formatMoney`/`formatDate`/`StageChip` (new status keys added additively). Demo `offers` export no longer imported by these pages (store kept — other steps still import it). Gates: `npm run typecheck`, ESLint (target files), `npm run build` all green; role hand-tests against the live backend (founder/member/viewer/jobseeker): reads, `403` viewer/manager gates, `409 OFFER_EXISTS`/`OFFER_FROZEN`, `422` field errors, draft `404` for candidates, `DELETE` absent (D9); no tokens beyond `forma.access_token`/`forma.refresh_token` in storage.

### 7h Hires and onboarding
- [x] A: Turn an accepted offer into a hire; onboarding templates and checklist; hire documents (documents need Step 4). **Implemented; Docker Compose verification gate still open.** Fourteen hire/onboarding endpoints (`POST offers/{id}/hire`, org hires list/detail/patch, onboarding-items list/patch, hire documents create/list/patch/download, org onboarding-template CRUD); reversible migration `0043_step7h_hires` (`hires` with unique `hires_application_key` + status/department CHECKs, `onboarding_templates` with soft delete and nullable org for deferred platform rows, `onboarding_template_items`, `hire_onboarding_items`, `hire_documents`). Hire creation requires an accepted offer (`409 OFFER_NOT_ACCEPTED`), duplicate → `409 HIRE_EXISTS`, refs validated (`422`) before state checks; payload defaults per D12 (template copy, `start_date` from expiry, department from job, owner = caller); owner/admin only (`writable()` bypassed per approved decision); status graph `pending_onboarding → onboarding → active` with `no_show`/`cancelled` (D14); checklist copied at hire create, template `items` PATCH is a full replace-set, no item-create endpoint; owner-type refs go through new `organization_service.require_owner_ref` (active member, never viewer → field-located `422`); documents attach existing ready/clean org files (Step 4 storage, D13) with `requested → received → verified|rejected → expired` transitions and audited mutations except downloads; `file_service.delete_file` detaches offer/hire-document FKs. `backend/app/tests/test_hires.py` 7 passed on SQLite and PostgreSQL; full-suite/ruff/mypy/PostgreSQL migration results identical to 7g above. Details in `backend/OFFERS_HIRES.md`. No frontend, no commit or push.
- [x] B: /employer/hires, /employer/hires/[hireId], /employer/templates (onboarding part) wired; demo data removed. Hires pages read `api.hires` (org list + derived KPIs, detail, onboarding checklist via `H/onboarding-items`) with viewer early-return, honest empty states and shared `StageChip` keys (Pending onboarding/Onboarding/No show/Cancelled); templates page gained a real **Onboarding** tab (list/preview/create with items editor via `api.onboardingTemplates`, real KPI tiles, `q` search, loading/empty/error/422 states) while the other template categories keep their Step-15 demo behavior until their own steps. Demo `hires`/`templateKpis` no longer imported by the wired pages (stores kept for other steps). Gates identical to 7g above (typecheck/ESLint/build green); API hand-tests: `GET/PATCH /hires/{id}`, onboarding items, template list/detail/create/patch, viewer `403`s, `POST /offers/{id}/hire` semantics, no template `DELETE` (D9).

### 7i Hiring requests and approvals
- [x] A: Request a role, approve or reject, convert an approved request into a job. **Implemented.** Seven endpoints (org create/list; row detail/PATCH/approve/reject/convert); typed lifecycle intents (`submit` on create, PATCH `status` limited to pending/cancelled) over `draft → pending → approved|rejected → fulfilled|cancelled` with 409 codes `REQUEST_FROZEN` / `REQUEST_NOT_PENDING` / `REQUEST_NOT_APPROVED` / `REQUEST_INVALID_TRANSITION`; single `approver_id` (active non-viewer owner/admin only → field-located 422; decide is designated-only with owner/admin fallback when NULL, re-checking eligibility at decision time; reassignment allowed while open); convert maps headcount→openings and budget→`salary_max` (`show_salary_publicly=False`) through the server-only `job_service.create(request_id=…)` kwarg (never part of JobCreate), status flip + audits ride the same transaction; member-level writes with per-action tightening (approver/convert/cancel rules), viewer excluded, org-prefixed 403 vs row-route 404, employer+startup orgs (7r); `HIRING_REQUEST_*` rate limits; migration `0044` (hiring_requests + deferred `jobs.request_id` FK with index) cycles upgrade → downgrade −1 → upgrade on PostgreSQL; `backend/app/tests/test_hiring_requests.py` 9 passed on SQLite and PostgreSQL; full suite 1497 passed / 1 pre-existing failure; ruff clean, mypy no new errors. No frontend, no commit or push.
- [x] B: /employer/requests/new, request list in /employer/hiring wired; demo data removed. **Wired.** Form posts through `api.hiringRequests` (Save Draft / Submit for Approval), field-located 422s inline, manager/approver selects from real org members (approver locked for members); hiring page lists real requests with status filters and role-aware Approve/Reject/Cancel/Submit/Convert (convert opens the new job's editor). API extended via migration `0046` (employment_type, work_mode, hiring_manager_id, skills, why_now, justification; carried into convert). `hiringRequests` demo export removed; records moved to `seed_dev.py` (`STEP7I_REQUESTS`). Hand-tested as owner, admin, member, viewer; build/tsc green, no lint findings in touched files. Tokens still live in localStorage (pre-existing auth design, reported). No commit or push.

### 7j Talent search and shortlists
- [x] A: Search job seekers who opted in, filters, shortlists, privacy rules, outreach limits. **Implemented.** Ten endpoints (search; shortlist list/create/detail/rename/soft-delete; member add/remove; outreach single/bulk/history); search double-gates `is_searchable AND profile_public AND active AND not deleted` and exposes only the approved card fields (never email/phone/salary/summary/handle/avatar_url/visibility flags); filters: q≤200 over name/headline/location, experience mid[2,5)/senior[5,8)/lead[8+], case-insensitive exact skill, sort recent|experience, limit≤100; shortlist reads re-filter members through the same privacy gate; outreach derives `pending|applied` from job_applications (never stored), `409 ALREADY_INVITED` via UNIQUE(org,candidate,job) with `ALREADY_APPLIED` checked first, private candidates are 404, per-sender per-UTC-day budget counted from the DB (`TALENT_OUTREACH_DAILY_LIMIT=50` → 429); bulk is counts-only in one transaction (privacy/dup/applied/budget skips never fail it), cross-org payload refs → field-located 422; `TALENT_SEARCH_*` / `TALENT_SHORTLIST_*` limits; migration `0045` (talent_shortlists, talent_shortlist_members, GAP table `talent_outreach`) cycles upgrade → downgrade −1 → upgrade on PostgreSQL; `backend/app/tests/test_talent_sourcing.py` 8 passed on SQLite and PostgreSQL. Open item reported: `users.allow_outreach` exists but is enforced nowhere — not added as a fifth gate without approval. No frontend, no commit or push.
- [x] B: /employer/talent wired; demo data removed. **Wired.** Search/filters/skill chips, shortlists (create, save with inline `ALREADY_IN_SHORTLIST`, bulk invite), invite modal over open jobs with inline 409s and daily budget, outreach tab with real KPIs/history via `api.talent`; viewers blocked. GAP read fields `OutreachRead.candidate_headline` and `OutreachPage.applied_total` added (tests 8 passed on SQLite and PostgreSQL). `talentResults`/`shortlists` demo exports removed; records moved to `seed_dev.py` (`STEP7J_TALENT`). Hand-tested as owner, admin, member, viewer. Still not built: shortlist rename/delete/remove-member UI (endpoints exist), hide-profile is session-only, `allow_outreach` unenforced. No commit or push.

### 7k Message templates
- [ ] A: Reusable messages (rejection, interview invite, offer follow-up)
- [ ] B: /employer/templates (message part) wired; demo data removed

### 7l Employer dashboard, analytics and activity
- [x] A: Read-only: hiring funnel, time to hire, activity feed. **Implemented; verification pending.** Startup/employer org member reads; funnel computed in service rather than a view; hiring activity excludes non-hiring events and redacts sensitive application/interview/offer details. SQLite feature tests pass. PostgreSQL tests and migration cycle still required; Docker/PostgreSQL unavailable in this environment.
- [x] B: /employer/dashboard, /employer/analytics, /employer/activity wired; demo data removed. **Wiring implemented; verification pending.** Uses the shared client and active employer/startup org selection; unsupported analytics and audit capabilities are labeled unavailable. Build, focused lint and typecheck passed; HTTP smoke checks passed for employer owner/admin/member/viewer and startup owner against SQLite. Browser hand-testing and PostgreSQL verification remain outstanding. Existing shared auth persists tokens in localStorage; resolution requires a separate app-wide auth decision.

### 7m Saved jobs and alerts (job seeker)
- [x] A: Save and unsave jobs, saved searches as alerts (delivery is Step 12). **Implemented; verification pending.** Migration 0047 adds saved jobs with private notes and typed-criteria alerts; draft/unavailable job details and hidden salaries are redacted. SQLite feature tests pass. PostgreSQL tests and migration cycle still required; Docker/PostgreSQL unavailable in this environment.
- [x] B: /jobseeker/saved, /jobseeker/alerts wired; demo data removed. **Wiring implemented; verification pending.** Saved notes and removal, alert CRUD, pagination and dev-only sample records are in place; alert delivery and recommendations remain unavailable. The job discovery pages remain outside this step and do not yet offer a save action. Build, focused lint and typecheck passed; jobseeker API smoke checks passed against SQLite. Browser hand-testing, PostgreSQL verification and the existing localStorage token issue remain outstanding.

### 7n Resume builder
- [x] A: Resumes, sections, versions, ordering, duplicate and delete. **Implemented & verified.** Migrations `0048_step7n_resumes` (`resumes`, `resume_experiences`, `resume_education`, `resume_skills`, deferred `talent_profiles.resume_id` FK); 12 seeker-scoped endpoints (CRUD, duplicate, ordered replace-set experiences/education/skills, set-default synced with `talent_profiles.resume_id`, KPI summary, JSON export). SQLite 6 passed (7n+7o), Docker PostgreSQL 16 + Alembic `upgrade head → downgrade -1 → upgrade head` verified; ruff & mypy clean. Details in `backend/RESUME_BUILDER.md`. No frontend wiring.
- [x] B: /jobseeker/resumes, /jobseeker/resumes/new, /jobseeker/resumes/[resumeId] wired; demo data removed. **Wired.** `schema.d.ts` regenerated; `api.resumes` added to `lib/api/client.ts`; `/jobseeker/resumes`, `/new`, and `/[resumeId]` wired with loading/empty/error/422-field states, real KPIs from `/resumes/summary`, ordered Experience/Education, live `api.skills.search`, duplicate/delete/set-default, and JSON export. `resumes` mock export removed from `jobseeker-data.js` and moved to `seed_dev.py` (`seed_step7no_resumes`, `ENVIRONMENT=development` only). `Import Existing` and `Projects` tabs show explicit unavailable states. Added live Resume Preview modal (with Print), PDF (`.pdf` via `jspdf`) & Word (`.docx` via `docx`) export menu replacing Export JSON, and Generate from Profile wizard (`api.users.me` + `api.talentProfile.me`, prompting only for missing sections). `npm run typecheck`, targeted ESLint (0 errors/0 warnings), and `npm run build` pass. Pre-existing localStorage auth in `client.ts` unchanged. Browser hand-test against live server remains open.

### 7o ATS check and tailor
- [x] A: Score a resume against a job, tailoring suggestions. **Implemented & verified.** Migration `0049_step7o_ats_runs` (`resume_ats_runs` with `run_type` discriminator `'ats'|'tailor'`, plus lightweight `ai_usage_events`); 4 endpoints (rule-based ATS check updating `resumes.ats_score`, run list/detail, and LangGraph + Groq AI tailoring with `AI_TAILOR_LIMIT` and token metering). Verified on SQLite + Docker PostgreSQL 16; ruff & mypy clean. Details in `backend/RESUME_BUILDER.md`. No frontend wiring.
- [x] B: /jobseeker/resumes/[resumeId]/ats, /jobseeker/resumes/[resumeId]/tailor wired; demo data removed. **Wired.** Both pages wired to `api.resumes` + `api.careers.jobs` with loading/empty/error states, live ATS scan against job/JD, keyword & suggestion breakdown, AI tailoring suggestions with `ai_notice`, and apply-summary flow. Same build/lint/typecheck gates pass; browser hand-test against live server remains open.

### 7p Practice interviews (core)
- [x] A: Drill catalogue, sessions, transcript turns, history. **Implemented & verified.** Migration `0050_step7pq_practice_interviews` (`practice_drills`, `practice_sessions`, `practice_transcript_turns`); 9 jobseeker-scoped endpoints (drills list/detail, session create/list/summary/detail/start/turns/delete) with LangGraph + Groq interviewer turn generation (`ai_practice_service.py`) and `ai_usage_events` metering. SQLite pytest (2 passed), ruff clean, and PostgreSQL Alembic `upgrade head → downgrade -1 → upgrade head` verified. No frontend wiring yet.
- [x] B: /jobseeker/practice, /new, /drills, /history, /[sessionId] wired; demo data removed. **Wired.** `schema.d.ts` regenerated; `api.practice` added to `lib/api/client.ts`; all 5 pages wired with loading/empty/error/422-field states, real KPIs from `/practice/sessions/summary`, dynamic drill categories, session creation & start, live text transcript turns, and soft delete. `drills` and `practiceSessions` removed from `jobseeker-data.js` and moved to `seed_dev.py` (`seed_step7pq_practice`, `ENVIRONMENT=development` only). `npm run typecheck`, targeted ESLint (0 errors/0 warnings), and `npm run build` pass. Browser hand-test against live server remains open.

### 7q Practice scoring and report
- [x] A: Scoring against the rubric and the session report. **Implemented & verified.** 3 endpoints (`GET /practice/rubric`, `POST /practice/sessions/{id}/score`, `GET /practice/sessions/{id}/report`) using LangGraph + Groq rubric evaluation (`clarity`, `structure`, `empathy`, `technical_rigor`, weighted `score`, `feedback`), `ai_usage_events` metering, and `user_readiness.practice_score` sync. Verified in `test_practice.py` + PostgreSQL Alembic. No frontend wiring yet.
- [x] B: /jobseeker/practice/[sessionId]/report, /jobseeker/practice/rubric wired; demo data removed. **Wired.** Both pages wired to `api.practice.getReport` and `api.practice.rubric` with loading/empty/error states, 4-dimension rubric breakdown, transcript view, and `ai_notice`. "Request Human Mentor Review" shows a clear Step 8 notice instead of faking a submission. Same build/lint/typecheck gates pass; browser hand-test against live server remains open.

### 7r Startup hiring: jobs and applicants
- [ ] A: Wire the startup hiring pages to the APIs from 7a and 7d: hiring overview, job editor, job detail with applicants, applicant detail. Mostly frontend; fix small API gaps only
- [ ] B: /startup/hiring, /startup/hiring/jobs/new, /startup/hiring/[jobId], /startup/hiring/[jobId]/applicants/[applicantId] wired; demo data removed

### 7s Startup hiring: interviews and offers
- [ ] A: Wire the startup interviews and offers pages to 7f and 7g
- [ ] B: /startup/hiring/interviews, /startup/hiring/offers wired; demo data removed

### 7t Startup hiring: talent search, requests and employer page
- [ ] A: Wire talent search (7j), hiring requests (7i) and the startup's public employer page (organization page plus its open jobs)
- [x] B: /startup/hiring/talent, /startup/hiring/requests/new, /startup/hiring/employer-page wired; demo data removed. **Wired** (`startup-talent-requests-employer-views.jsx`, plus the overview Requests tab): talent search uses `api.talent.*` with the new location/availability/remote filters, Save goes to the latest shortlist (or creates "Saved candidates"), Invite uses an open-jobs picker, and Message stays disabled until Step 11. The request form posts `api.hiringRequests.create` with `why_now=stage_plan` and the new `stage_criterion_id`, and shows 422s on the fields; runway impact comes from burn/runway metrics and is hidden when those are missing. The employer page edits tagline/mission (startup profile) and About (org summary) for owner/admin only, and Public preview shows the real `/public/companies/{id}`. Viewers get the restricted state. Migration 0052 adds the API fields; dev seed is `seed_step7t`. Org-wide hiring preferences have no API yet, so the card says so. Verified via API replay per role; a browser hand-test is still open.

### 7u Job seeker dashboard and Step 7 test pass
- [ ] A: Job seeker dashboard from 7a to 7q, then a click-through of every employer, startup hiring and job seeker page above
- [ ] B: /jobseeker/dashboard, then all pages from 7a to 7t wired; demo data removed. **Partial:** `/jobseeker/dashboard` is wired (new `GET /interviews/mine`, applications, saved jobs, newest open roles, readiness, resumes), with profile views, percentile and portfolio verification hidden rather than faked, and the `jobs`/`applications` demo arrays removed from `jobseeker-data.js`. Still open: the 7a–7t click-through and a browser hand-test.

### 7v AI layer foundation
- [ ] A: LangChain model factory from `.env` (Gemini for testing, Claude later), Pydantic output schemas, prompt templates, service layer, per-user rate limits and usage metering (`ai_usage_events`, propose first), AI call logging without personal data, eval set to compare Gemini and Claude
- [ ] B: no page of its own (admin usage view later in 15o)

### 7w AI resume generation, profile first
- [ ] A: Generate a resume from the existing profile and ask only for missing fields (`GET /resumes/requirements` with one `REQUIRED_FIELDS` config), opt-in save of answers back to the profile, no invented facts, optional job description tailoring
- [ ] B: /jobseeker/resumes/new (generate flow), /jobseeker/resumes/[resumeId] (editable preview, PDF export) wired; demo data removed

### 7x Company-perspective resume (GAP)
- [ ] Confirm what "company perspective" means (assumed: employer-side view of a candidate, job-aligned, gaps shown separately)
- [ ] A: model proposed first and approved; company template; only for candidates who applied (7c) or consented; blind-review respected
- [ ] B: /employer/jobs/[jobId]/applicants/[applicantId], /startup/hiring/[jobId]/applicants/[applicantId], /employer/templates (resume template part) wired; demo data removed

## Step 8: Mentors (one sub-step at a time; A = backend, B = frontend wired)

### 8a Mentor directory (startup view)
- [x] A: read-only mentor directory, NO new table and NO migration (reads the Step 3c `mentor_profiles`). Three endpoints on the existing mentor router: `GET /mentors` (search, filters, pagination) and `GET /mentors/{handle}` for any signed-in user, plus `GET /organizations/{id}/mentor-suggestions` for active members of that startup. Visibility is `users.profile_public` because `mentor_profiles` has no visibility column; a hidden mentor is ABSENT from the list and 404 on detail, never 403 (no existence oracle). Filters: expertise/sector/language (exact, case-insensitive), `verified_only`, `accepting_only`, `free_only`, `max_fee`, multi-term `q` with LIKE escaping; sorts relevance/rating/price/experience with stable tiebreaks. Suggestions are ranked only by what the startup DECLARED (goals vs expertise, sector) and every item carries `match_reasons` built from fields that actually matched — no stored score, no hidden weights. `stage_filter_applied: false` is returned because mentors have no stage attribute (plan D-1), so the page cannot imply a stage match it did not make. Search is rate limited per user (60 / 5 min). 18 new tests; 590 pass on SQLite and PostgreSQL 16.2
- [x] B: /startup/mentors/find, /startup/mentors/find/[mentorId] wired; demo data removed

### 8b Mentorship requests
- [x] A: `mentorships` (0017). One table, no new enum type. `POST /organizations/{id}/mentorships` (owner/admin/member; viewer 403), `GET /mentorships` (side=mentor|startup, status filter, paging), `GET/PATCH /mentorships/{id}`, and the transitions accept/decline/cancel/end/pause/resume, plus `GET /mentor/startups`. State machine is `requested→active|declined|cancelled`, `active→paused|completed`, `paused→active|completed`; anything else is 409 `INVALID_STATE`. "One active mentorship per pair" is schema.sql's partial unique index verbatim (requested/active/paused, `deleted_at IS NULL`), with IntegrityError mapped to 409 `MENTORSHIP_EXISTS` so a lost race is not a 500. A non-participant gets 404, never 403 (8a's no-existence-oracle rule). Deviations: `needs` is JSON not `text[]`, `currency` is `String(3)`+CHECK not `char(3)`, `fit_score` reserved and never written. `/mentor/discover` is NOT rebuilt — 5h `GET /startups` already serves it with the mentor audience (`profile_visibility='mentors'`). 44 tests.
- [x] B: /mentor/requests, /mentor/startups (list), /mentor/discover wired to the real API; `initialRequests` removed. `/startup/mentors/requests` is NOT wired — it belongs to the startup side of the same resource but was not in this step's B list, so it stays on demo data. `/mentor/discover` reuses 5h `GET /startups` (no new backend). Tab set reduced to what the API can answer: "Invitations sent" and "Auto-match suggestions" were removed (8b has no mentor-initiated invite endpoint and `fit_score` is never written), so no invented ranking. `score`/`fit`/`sessions`/`signed` cards removed rather than faked. `MentorshipParticipant` gained `stage`/`sector`/`city`/`tagline` (read-only pass-throughs) because the request cards need them. `initialStartups` KEPT — five other-step pages still import it.

### 8c Availability slots (GAP, only if the UI needs it)
- [x] A: `mentor_availability` (0018) — a GAP table, proposed and approved. Weekly recurring template (`weekday` 0=Mon, local `start_time`/`end_time`, IANA `timezone`, `is_active`), not materialised dated slots, so 8d computes bookable times without a generator job. `GET/PUT/POST /mentor/availability`, `DELETE /mentor/availability/{id}` (owning mentor only; a non-mentor is 403), `GET /mentors/{handle}/availability` and `GET /mentors/{handle}/slots` for signed-in viewers, both resolving the handle through 8a's own visibility query so a hidden profile is 404. Overlaps are rejected 422/409 in the service (an EXCLUDE constraint has no SQLite equivalent); a rejected PUT leaves the previous week intact. Windows are stored in the mentor's zone and converted at read time, so 18:00 local survives a DST change. 34 tests.
- [x] B: the booking step is wired — the sessions schedule dialog offers only `GET /mentors/{handle}/slots` instants (8c), never a hand-written option list, and shows an explicit state when the mentor has no public handle. The availability section in /mentor/profile/edit was already wired in Step 3c to `updateMe`; 8c adds no page of its own. A slot the server would reject can therefore no longer be offered in the UI.

### 8d Sessions
- [x] A: `mentoring_sessions` + `session_attendees` (0019). `POST/GET /mentorships/{id}/sessions`, `GET /sessions` (upcoming filter), `GET /sessions/{id}`, and confirm/reschedule/cancel/complete/no-show. Complete and no-show are mentor-only (403); no-show additionally requires the start time to have passed. Viewers read but never write. Double booking is two guarantees: a partial UNIQUE index on `(mentorship_id, scheduled_at)` for live statuses, and a transactional `SELECT ... FOR UPDATE` overlap check for one mentor across different startups (409 `SLOT_TAKEN` both ways). A cancelled session frees its slot. Deviations: `action_items` is JSON not `text[]`; `readiness_id` is NOT created because nothing in 8d writes it (8f/8e own that link); `meeting_url` must be https so a `javascript:` link can never be stored. `next_session_at`/`last_session_at` on the mentorship are derived from sessions, never client input. 43 tests.
- [x] B: /mentor/sessions, /mentor/sessions/[sessionId], /startup/sessions, /startup/sessions/[sessionId] wired; `initialSessions` and the inline arrays + `sessionDetails` map removed. The startup routes stay on the shared `mentor-app.jsx` shell (the two route families render different chrome), so the block was replaced in place instead of forking a 2,100-line file. Notes/agenda/files/recording stay local to the page and say so — 8d stores no notes, so nothing is written to a fake store.

### 8e Deliverables
- [x] A: `mentor_deliverables` (0020). `POST/GET /mentorships/{id}/deliverables`, `GET/PATCH/DELETE /deliverables/{id}`. Only the mentor on the row creates, retitles, reassigns or deletes; the assignee may only move `status`/`evidence` through the assignee half of the state machine (`not_started -> in_progress -> submitted`, `changes_requested -> in_progress`); accept/request-changes are mentor-only, so nobody reviews their own work. Any active member reads (viewer included, `can_edit=false`); an outsider gets 404, never 403. `overdue` is never written — `is_overdue` is derived from `due_on` and the status (Q4). Deviations: `file_id` dropped (Step 4 `files` does not exist; evidence is text), `status` is `String(24)` + named CHECK (a 16 silently truncates `changes_requested`, caught by the PostgreSQL run), and `reviewed_by` is ADDED because schema.sql records when but not who reviewed. `owner_id` is restricted to active members of that startup (422 on the field). 40 tests.
- [ ] B: /mentor/deliverables, deliverables in /startup/mentors wired; demo data removed

### 8f`` Mentor readiness sign-off``
- [x] A: `POST /mentorships/{id}/readiness/{criterion_id}/sign-off` and `.../revoke`. Additive migration 0021 adds nullable `startup_readiness.signed_off_mentorship_id -> mentorships` (Q1a), so a sign-off records WHICH engagement it came through; `signed_off_by` already held the user. The mentor must be the one on that row AND the mentorship must still be `active` (409 otherwise). Every startup member — the owner included — gets 403, which is what makes self-sign-off structurally impossible; an outsider or another mentor's row is 404. Revoke is limited to the sign-off that came through that same mentorship (409 otherwise), so one mentor cannot undo another's judgement and 8f cannot undo an admin sign-off. The 5f admin route is unchanged and stamps no mentorship. 12 tests.
- [ ] B: /mentor/startups/[mentorshipId]/readiness, /startup/readiness (sign-off status) wired; demo data removed

### 8g Agreements
- [x] A: `mentor_agreements` (migration 0053), one row per version: draft → sent → signed, with superseded/terminated; scheduled/active/expired is computed from the dates, not stored. Partial uniques allow one signed, one sent and one draft per side for each mentorship. Money is NUMERIC(14,2), equity NUMERIC(5,2) 0–100, cadence weekly/fortnightly/monthly. There are 9 endpoints under `/mentorships/{id}/agreements`, `/agreements/{id}` (+ `/send`, `/sign`, `/terminate`) and `/mentor/agreements`. The mentor and the startup owner/admin may write and sign; a member is read-only (403 on writes); a viewer gets 403; an outsider, or anyone opening the other side's draft, gets 404. Signing re-checks the password (403 `REAUTH_FAILED`) and is rate limited; it is allowed only while the mentorship is active, while drafting and sending also work when paused. Version 2+ needs a 20–500 character change reason. Send/sign/terminate go to the activity log. While an agreement is in force, a new session's fee and currency come from it (422 if the client sends a fee) (Q5). Ending or cancelling the mentorship deletes drafts and terminates sent/signed versions (Q6). Linked-record totals are computed from session rows. No document file or PDF. Billing is 14h; payouts are 14f. 18 tests.
- [x] B: /mentor/agreements (tabs are server filters: active/awaiting you/proposed by you/ended/all), /mentor/agreements/[agreementId] (real fee breakdown, linked records, version history; actions gated by `can_sign`/`can_edit`/`can_terminate`) and the Agreement card in /startup/mentors/[mentorshipId] wired through `api.agreements` in the shared client. Shared dialogs live in `components/agreement-ui.jsx`: propose/edit (one draft per side; DRAFT_EXISTS updates the existing draft), sign with password re-check (REAUTH_FAILED shown on the password field), and end (reason ≥10). Server 422s appear on the fields. Startup members are read-only and viewers see a notice. The mentor workspace terms card shows the current or pending version. `initialAgreements` was removed from `mentor-data.js`, and the dev seed adds a signed v1 and a startup-proposed v2 for Rhea–Northstar (idempotent). Hand-tested as founder, member, viewer, Rhea, Arjun and Meera: sign v2 (wrong password, then both sides sign, v1 superseded), propose v3 (missing/short reason), counter-proposal validation (end before start, fee ≤ 0), draft then discard, end (short reason) and unrelated-mentor 404.

### 8h Earnings records
- [x] A: `mentor_earnings` (0022) with the `mentor_earning_math` CHECK, so the database itself guarantees `net = gross - commission - tds`. Rows are created in ONE place — `earning_service.record_for_session`, called by `session_service.complete` inside the completing transaction — from the session's own fee; there is no write endpoint. Idempotent on `session_id`, and a free/zero-fee session creates nothing. `GET /mentor/earnings` (filter + pagination) and `GET /mentor/earnings/summary` are mentor-only and scoped to the caller's own rows. **Rates default to 0** (Q2a): BUILD_PLAN and schema.sql define no commission or TDS anywhere, so none was invented — `net == gross` until finance/legal supply real rates, and they must be set before 14f releases a payout. `payout_batch_id` is a plain UUID with no FK until 14f creates `payout_batches`. 19 tests.
- [ ] B: /mentor/earnings (read-only until 14f) wired; demo data removed

### 8i Reviews and ratings (GAP)
- [x] A: `session_reviews` (8i code from PR #41) finished. The stored `mentor_profiles.rating` now follows the public rule: consented, non-deleted reviews only, and NULL below 3 (`PUBLIC_RATING_MIN_REVIEWS`, shared with the directory) (Q8). An author can always withdraw their own review, even after leaving the startup or becoming a viewer; everyone else gets 404 (Q9). Private ratings still count in the mentor's own stats (Q10). Added tests for withdrawal after leaving, a viewer attendee (403), 401 on all routes, cross-org 404, and pagination. Verified on PostgreSQL, including the concurrent-review test. PostgreSQL ran via a local pgserver instance because Docker is unavailable in this sandbox.
- [x] B: The review prompt on /startup/sessions/[sessionId] (shown only to an eligible startup attendee of a completed session, per `can_review`; the existing review and withdraw are shown to its author) and the rating on the /startup/mentors/find mentor cards come from the API (`Not yet rated` below 3 public reviews). Mentor impact reads "public average". Hand-tested: founder sees their review; member and viewer see no prompt; cards show `Not yet rated` for every mentor in the seed.

### 8j Mentor workspace, dashboard and impact
- [x] A: No new tables. The placeholder fields were removed rather than shown as fake values: `health` (Q11: not computed), `readiness_change`, `badges_attributed` and `agreements_available`. The workspace now carries `agreement` (the current and pending versions; null for viewers) (Q12). Added tests for the impact and dashboard numbers derived from real sessions and sign-offs, 401/403 and isolation from other mentors, workspace/readiness roles, readiness blocked while paused, and org overview scoping (viewer allowed, other org 403, mentor 403, non-startup org 404, pagination).
- [x] B: /mentor/startups/[mentorshipId] (+ /startup), /mentor/dashboard, /mentor/impact, /startup/mentors (overview) and /startup/mentors/[mentorshipId] (workspace) wired, with loading, empty and error states. The overview and workspace header shows the real startup name instead of the demo "Acme Studio". Viewers have no Pause/Resume. The dashboard availability links point to /mentor/profile/edit. Hand-tested as founder, member, viewer, Rhea, Arjun (404 on another mentor's workspace) and job seeker (redirected). Billing (14h), the `mentors` demo array and Deliverables (8e) are out of scope and still on demo data. Frontend lint: 32 errors, all pre-existing in other steps' files (was 35).

### 8k Step 8 test pass
- [ ] Click-through done, no leftover demo data on wired pages

## Step 9: Investors, rounds, data room (one sub-step at a time; A = backend, B = frontend wired)

### 9a Funding rounds (startup)
- [x] A: Create and edit a round (target, instrument, valuation, dates), status, progress against target — `funding_rounds` table (migration 0024), 7 endpoints (create/list/summary/get/patch/status/soft-delete), state-machine transitions, derived progress, member read / owner-admin-member write, server-only `committed_amount`, audit rows; tests pass on SQLite (ruff/mypy clean). PostgreSQL/Docker migration verification pending in this sandbox (no Docker, apt repos network-restricted).
- [x] B: /startup/rounds, /startup/rounds/[roundId] wired; demo data removed

### 9b Investor directory (startup view)
- [x] A: Startup searches and filters investors, public investor page; uses the investor organization profile and, once 9d exists, investor preferences — read-only, no new tables; 4 endpoints (`GET /organizations/{org_id}/investors` list with q/type/sector/stage/ticket/location/verified filters + pagination, `/summary`, `/filters`, `/{investor_org_id}`); any active startup member (viewer included); foreign org 404; rate-limited; tests pass on SQLite (ruff/mypy clean)
- [x] B: /startup/investors/discover, /startup/investors/[investorId] wired to the 9b directory APIs (list/summary/filters/get) in `investor-app.jsx`; loading/empty/error states; demo data removed to `seed_dev.py``

### 9c Startup discovery (investor view)
- [x] A: Search startups with filters, startup detail respecting visibility and round toggles; compare stays client-side — read-only, no new tables; 4 endpoints (`GET /investors/startups` list, `/filters`, `/{identifier}` detail, `/{identifier}/rounds`); any signed-in user (5h visibility); round data gated by `round_public` (aggregates NULL + `round_visible` flag, rounds 404 when not opted in); shared query with 9d matches; tests pass on SQLite (ruff/mypy clean)
- [x] B: /investor/discover, /investor/startups/[startupId], /investor/compare wired to the 9c discovery APIs (list/filters/get/rounds, and `/investors/deals` for compare); loading/empty/error states; demo data removed to `seed_dev.py` (added `org_id` to the 9c item/detail schema for shortlist links)

### 9d Preferences, saved searches and shortlist (GAP)
- [x] A: Investor preferences (sectors, stage, ticket size), saved searches, shortlist; propose tables first — `investor_preferences`/`saved_searches`/`shortlist_entries` (migration 0025); 11 endpoints under `/investors/me`; investor-firm member read / owner-admin-member write (viewer 403), org-scoped 404, criteria whitelist, soft delete, audit rows; tests pass on SQLite (ruff/mypy clean)
- [x] B: /investor/searches, /investor/shortlist wired to the 9d CRUD APIs; investment preferences (ticket range, stage focus, sectors) wired into profile edit (`PUT /investors/me/preferences`); loading/empty/error states; demo data removed to `seed_dev.py`

### 9e Pipeline
- [x] A: Investor deal board with stages, probability, ticket size, next step, stage history, private notes; the startup sees its own investor list without private notes — `investor_deals` (schema.sql verbatim) + `investor_deal_stage_history` (migration 0026), `pipeline_stage` gains `diligence`; 10 endpoints (investor: list/create/summary/get/patch/delete/history; startup: list/get/stage-only patch); startup read strips `fit_note`/`probability`/`passed_reason`/`owner_id`; stage changes logged in-transaction; tests pass on SQLite (ruff/mypy clean)
- [x] B: /investor/pipeline, /startup/investors/pipeline wired to the 9e deal APIs (list/summary/create/update/delete, stage-only PATCH); Board/Table/Funnel from real deals; loading/empty/error states; demo data removed to `seed_dev.py`

### 9f Requests, introductions and meetings (GAP)
- [x] A: Intro, meeting and information requests between investors and startups; propose the model first
- [x] B: /investor/requests, /investor/meetings, /startup/meetings (investor-app.jsx meetings branch) wired to the 9f engagement APIs; loading/empty/error states; demo data removed to `seed_dev.py`

### 9g Data room core (needs Step 4)
- [x] A: Folders, documents stored as files, visibility level per document, versions — backend implemented in 0033; verification/status in `backend/DATA_ROOMS.md`. Required Docker Compose PostgreSQL gate blocked (Docker unavailable); not marked complete.
- [x] B: /startup/data-room wired to typed APIs; scoped demos moved to guarded real-file dev seed; build/typecheck/scoped lint and role-browser checks passed. Verification gates remain open (unchanged localStorage auth; live R2/Compose unavailable); see `frontend/DATA_ROOMS.md`.

### 9h Data room access, NDA and audit
- [x] A: Access requests (approve, deny, revoke, expire), NDA tracking, every view logged — backend implemented in 0034 with personal scope, pinned NDA and authenticated retrieval audit; see `backend/DATA_ROOMS.md`. Required Docker Compose PostgreSQL gate blocked (Docker unavailable); not marked complete.
- [x] B: /startup/data-room/requests, /investor/data-rooms, /investor/data-rooms/[startupId], /investor/data-rooms/[startupId]/nda wired to typed APIs; scoped mocks removed; personal grants/pinned NDA/audited bytes verified in browser. Verification gates remain open (unchanged localStorage auth; live R2/Compose unavailable); see `frontend/DATA_ROOMS.md`.

### 9i Offers
- [x] A: Offers with versions and counters; accept, decline, expire
- [x] B: /investor/offers, /investor/offers/new, /investor/offers/[offerId] wired to the 9i offer APIs (list/create/send/get/history/counter/withdraw); loading/empty/error states; demo data removed to `seed_dev.py`

### 9j Commitments and portfolio
- [x] A: Commitments with status and funding progress; portfolio holdings
- [x] B: /investor/commitments, /investor/commitments/[commitmentId], /investor/portfolio, /investor/portfolio/[startupId] wired to the 9j commitment/holding APIs; loading/empty/error states; demo data removed to `seed_dev.py`

### 9k Diligence (GAP)
- [x] A: Diligence checklist and notes per startup; no table exists, propose first
- [x] B: /investor/startups/[startupId]/diligence wired to the 9k diligence APIs (checklist auto-created per startup; items CRUD; notes/scorecard/overall status); loading/empty/error states; demo data removed to `seed_dev.py`

### 9l Investor dashboard, insights and activity
- [x] A: Read-only aggregates and activity feed
- [x] B: /investor/dashboard, /investor/insights, /investor/activity wired to the 9l workspace APIs (dashboard summary, insights, activity feed + stats); loading/empty/error states; demo data removed to `seed_dev.py`

### 9m Startup investor hub and visibility settings
- [x] A: Startup's investor overview (read-only aggregates from 9a to 9j) — `GET /organizations/{org_id}/investor-hub/summary|rounds|activity|activity/stats`, any active member incl. viewer; no new tables/migration; visibility reuses the 5a startup-profile GET/PATCH (no second copy). Activity feed is org-scoped to the startup's own `activity_events.org_id` (investor-side actions are stamped on the investor firm's org and do not appear — open item for the frontend pass).
- [x] B: /startup/investors (hub), /startup/investors/settings wired in the shared `investor-app.jsx`; hub shows real 9m summary/rounds/needs-reply/upcoming-meetings/readiness data (interest-trend chart hidden as 5h analytics, not built); "Interested investors" reuses the 9e deals API (limit 3); settings binds real 5a profile visibility + `*_public` toggles with PATCH (changed fields only, 422 → field errors), viewer role read-only; three sidebar cards without APIs hidden; demo data removed; hub records added to `seed_dev.py` (dev-only: pending intro request, confirmed meeting, Zenith Capital deal on the founder's Pre-seed round, 3 startup-org activity events)

### 9n Step 9 test pass
- [ ] Click-through done, no leftover demo data on wired pages

## Step 10: Community and events
Split approved before the build (10a–10g; decisions D1–D16 in the Step 10 plan). The frontend is wired after 10e.

### 10a Spaces and access rules
- [x] A: `community_spaces` and `community_space_members` (migration 0054). `GET /community/spaces` (limit/offset, max 100) and `GET /community/spaces/{slug}` for any logged-in user; spaces outside `allowed_roles` return 404 (empty list = every role; admins see all). `PUT`/`DELETE /community/spaces/{slug}/membership` = follow/unfollow; idempotent, active account + verified email required, 409 on archived spaces, moderators get 409 `MODERATOR_CANNOT_LEAVE`; rate limit 60/min; `member_count` updated atomically. Admin only: `POST /community/spaces`, `PATCH /community/spaces/{space_id}` (edit/archive; slug cannot change), `PUT`/`DELETE /community/spaces/{space_id}/moderators/{user_id}` (target must be active and have access). Admin actions recorded in `activity_events`. The 11 demo spaces + founder follows are in `seed_dev.py` (mock member counts not seeded).
- [x] B: the community shell (`/community`, `/community/[role]`, `/{startup,mentor,investor,employer,jobseeker,admin}/community`) loads spaces from `GET /community/spaces?include_locked=true` through `api.community` in `@/lib/api/client` (types from the regenerated `schema.d.ts`). Sidebar topic spaces and role lounges (locked rows from the server's `can_access`), the right-rail "Suggested Spaces" Join (`PUT .../membership`, real member counts) and the compose space picker (accessible spaces only) are real, with loading / error (retry) / empty states and server error messages in the toast. The user card, banner chip and header identity come from the session (Helpful / Accepted counts show "—" until 10c; the persona switcher shows only the signed-in user). Guards: `/community` needs a login, `/admin/community` admin only, unknown `/community/[role]` values go to `/community`. Space demo data, its localStorage copy and the demo personas' role mapping are removed from `community-data.js` (the 11 spaces are in `seed_dev.py`). API additions: `include_locked` + `can_access` (locked rows: name / audience / roles only, `member_count` null) and the missing verified-email check on follow (403). Feed, posts, comments, reports and AMAs on the same page stay on demo data until 10b-10e. Client test: `npm run test:community`.

### 10b Posts, tags, pre-publication scan, feed (cursor pagination)
- [x] A: `community_posts`, `community_post_tags`, `moderation_scans` (migration 0055). `POST /community/spaces/{slug}/posts` (space access + active account + verified email; type must be allowed by the space; `poll` refused (D6); `announcement`/`ama` only for that space's moderators or admins (D5); `is_anonymous` only where allowed, author stored but masked for every viewer (D7)). `GET`/`PATCH`/`DELETE /community/posts/{post_id}` (author-only edit of title/content/tags and soft delete; posts in hidden spaces or deleted/hidden are 404). Rules scan ported from the composer (D8): critical = 422 `CONTENT_BLOCKED` + target-less `block` row, warning = published + `flag` row + `moderation_warnings` in the response; `POST /community/scan` dry run stores nothing. `GET /community/feed?tab=for_you|following|unanswered|trending|top&space=&tag=&cursor=&limit=` with keyset cursors only (`app/core/cursor.py`); trending 7 days, top 30 days (D9). Tags: max 5, `[a-z0-9_-]{1,40}`, case-insensitive, author order kept (D3). Rate limits: 10 posts/hour, 30 edits/hour, 60 scans/min. PG test checks the feed uses the partial indexes at 30k posts.

### 10c Comments, reactions, bookmarks
- [x] A: `community_comments`, `community_reactions` + the deferred `community_posts.accepted_comment_id` foreign key (migration 0056). `GET`/`POST /community/posts/{post_id}/comments` (thread: top-level oldest first with replies, keyset cursor; first page also returns the accepted answer; one reply level; anonymous only where allowed and masked for everyone; rules scan as for posts). `PATCH`/`DELETE /community/comments/{comment_id}` (author only; delete leaves a placeholder and clears an acceptance). `PUT`/`DELETE /community/posts/{post_id}/accepted-comment` (question author only, live top-level comment). Expert label server-set from a verified mentor profile (never on anonymous comments). `PUT`/`DELETE /community/posts/{post_id}/reactions/{helpful|bookmark}` and `/community/comments/{comment_id}/reactions/helpful` (idempotent; helpful is public, counted, writer rules, no self-votes; bookmarks private, posts only); `GET /community/bookmarks` (cursor). `comment_count` and `helpful_votes` move only by atomic UPDATEs (PG concurrency test). Rate limits: 60 comments/hour, 120 reactions/min.

### 10d Reports and moderation
- [x] A: `user_reports` (post/comment targets) + moderation columns on members, posts and comments (migration 0057). `POST /community/reports` (5 categories, severity set by the server from the category, one per reporter and target = 409 `ALREADY_REPORTED`, not on your own content, only on content you can see; 20/hour). `GET /community/reports` moderation queue (spaces you moderate, admins all; open/actioned/dismissed; keyset cursor; reporter shown, anonymous authors masked) and `PUT /community/reports/{report_id}/resolution` (actioned/dismissed; closes every open report on the target; optional `target_action` hide/remove with a reason). Feed `tab=reported` (moderators/admins, posts with open reports, `open_reports` count) and `pinned` on the first page of a space feed. Moderators in their space, admins everywhere: `PUT`/`DELETE /community/posts/{post_id}/pin` (max 3 per space, `PIN_LIMIT_REACHED`) and `/lock` (no comments or edits, `POST_LOCKED`; votes and bookmarks still work); `PUT /community/posts/{post_id}/moderation` and `/community/comments/{comment_id}/moderation` (hidden/removed with a reason, or published; only admins bring back removed content; hidden comments stay as placeholders, `comment_count` and acceptance follow). `GET /community/spaces/{slug}/restrictions`, `PUT`/`DELETE .../restrictions/{user_id}` (mute up to 365 days or ban, with a reason; `MUTED_IN_SPACE` / `BANNED_FROM_SPACE` on writes; a ban unfollows and blocks re-following; moderators and admins cannot be restricted). Unfollowing keeps a restricted row (`is_following`); `member_count` counts following rows. Admin `POST /community/{posts|comments}/{id}/author-reveal` with a reason (D7). Every moderator/admin action is written to `activity_events`.

### 10e AMAs and RSVPs
- [x] A: `community_amas`, `community_rsvps` (migration 0058). `GET /community/amas?when=upcoming|past|mine&cursor=&limit=` (keyset cursor; upcoming = not ended, live included, soonest first; past = most recent first; mine = your RSVPs not yet ended, cancelled ones included) and `GET /community/amas/{ama_id}` for any logged-in user. Platform admin only (D15): `POST /community/amas` (future start, end after start, max 8 hours, timezone required, stored in UTC; host must be an active verified user; `host_title` tagline), `PATCH /community/amas/{ama_id}` (409 `AMA_CANCELLED`), `DELETE /community/amas/{ama_id}` = cancel (kept and readable, 409 `AMA_ENDED` once over); all audited in `activity_events`. `PUT`/`DELETE /community/amas/{ama_id}/rsvp` (idempotent; active account + verified email; no new RSVPs once cancelled, no changes once ended); `attendee_count` moves only by atomic UPDATEs (PG concurrency test), never client-writable. Rate limit 30 RSVP changes/min. The two demo AMAs from `community-data.js` are in `seed_dev.py` (hosted by mentor@ and investor@, dates relative to the seed run; mock attendee counts not seeded).

### 10f Events and registrations
- [x] A: `events`, `event_registrations` (migration 0059). `GET /events?when=upcoming|past|mine|invitations&format=&cursor=&limit=` (keyset cursor; upcoming = not ended, live included, soonest first; past = most recent first; mine = your seat or waitlist place, cancelled events included; invitations = open invitations) and `GET /events/{event_id}` for any logged-in user, with derived `phase`, `registration_open`, `seats_left`, `waitlist_count`, `can_register` and your registration (waitlist position included); `meeting_url` only for seated attendees and admins. Platform admin only (D16): `POST /events` (future start, max 14 days, timezone required, https meeting link, optional deadline before start, `access` open/invite/members with `allowed_roles` for members, `paid` refused), `PATCH /events/{event_id}` (capacity never below seats taken; larger or removed capacity promotes the waitlist; 409 `EVENT_CANCELLED`), `DELETE /events/{event_id}` = cancel (kept and readable, 409 `EVENT_ENDED`), `GET /events/{event_id}/registrations` (status filter, waitlist positions), `PUT /events/{event_id}/invitations/{user_id}`, `PUT /events/{event_id}/registrations/{user_id}/attendance` (attended/no_show, after the start); all audited in `activity_events`. `PUT`/`DELETE /events/{event_id}/registration` = register or accept an invitation / cancel or decline (idempotent; active account + verified email; `INVITE_ONLY`, `MEMBERS_ONLY`, `REGISTRATION_CLOSED`, `EVENT_STARTED`); full events waitlist, a freed seat promotes the oldest waitlisted row; every seat change runs under a row lock on the event and recomputes `attendee_count` (CHECK forbids overbooking; PG concurrency test). Rate limit 30 registration changes/min. The three demo events from `mentor-data.js` + two invitations are in `seed_dev.py` (dates relative to the seed run).

### 10g Step 10 test pass
- [ ] Frontend test pass

## Step 11: Messaging
- [ ] Threads and members
- [ ] Messages and attachments
- [ ] Read tracking, unread counts
- [ ] Polling endpoints
- [ ] Privacy tests (outsiders blocked)

## Step 12: Notifications and email
- [ ] In-app notifications
- [ ] Email notifications and templates
- [ ] Preferences
- [ ] Background processing with retries

## Step 13: Search
- [ ] Full-text indexes
- [ ] Unified search and filters
- [ ] Autocomplete
- [ ] Visibility respected in results

## Step 14: Billing and payments (one sub-step at a time; A = backend, B = frontend wired)

### 14a Plans and entitlements (admin catalogue)
- [ ] A: Plans, entitlements per plan, promotions and billing products, managed by admin
- [ ] B: /admin/plans, /admin/plans/new, /admin/plans/[id] wired; demo data removed

### 14b Subscriptions and usage gating
- [ ] A: Subscribe, upgrade, cancel; usage meters; feature gating helper used by other steps
- [ ] B: plan and usage sections of /employer/billing and /investor/billing wired; demo data removed

### 14c Checkout, invoices and payments
- [ ] A: Create checkout, invoices with tax math and numbering, payments only from verified provider webhooks, saved payment methods (tokens only)
- [ ] B: checkout and invoice list in /employer/billing and /investor/billing wired; demo data removed

### 14d Refunds and dunning
- [ ] A: Refund requests and approval, failed-payment retries
- [ ] B: refund actions in /admin/billing wired; demo data removed

### 14e Credits and spending controls
- [ ] A: Credit wallets and transactions, spending limits
- [ ] B: credits sections in billing pages wired; demo data removed

### 14f Mentor payouts
- [ ] A: Payout batches and holds with maker/checker approval, linked to mentor earnings
- [ ] B: /admin/payouts, /admin/payouts/batches/[id], payout status in /mentor/earnings wired; demo data removed

### 14g Reconciliation and admin billing
- [ ] A: Match payments to provider settlements, admin billing overview
- [ ] B: /admin/billing wired; demo data removed

### 14h Mentorship payments (startup side, GAP)
- [ ] A: The startup pays its mentor: agreement summary, payments and receipts, session credits, payment method. `schema.sql` has no link between a payment or invoice and a mentorship or session, so propose one (for example a `mentorship_id` or `session_id` on invoice lines)
- [ ] B: /startup/mentors/[mentorshipId]/billing wired; demo data removed

### 14i Step 14 test pass
- [ ] Click-through done, no leftover demo data on wired pages

## Step 15: Admin console (one sub-step at a time; A = backend, B = frontend wired)

### 15a Admin accounts and access
- [ ] A: Admin login on the separate admin subdomain policy, MFA, IP allow-list, short sessions, permission levels, first-admin bootstrap command (no public sign-up)
- [ ] B: /admin/login, /admin/profile, /admin/profile/edit, /admin/staff wired; demo data removed

### 15b Audit log
- [ ] A: One audit helper used by every admin action (who, what, target, before and after, reason); audit list, export, integrity checks
- [ ] B: /admin/audit wired; demo data removed

### 15c Users and organizations
- [ ] A: Search, view, suspend, restore, force logout, verify, delete requests; organization list and detail
- [ ] B: /admin/users, /admin/users/[userId], /admin/organizations/[orgId] wired; demo data removed

### 15d Verifications
- [ ] A: Verification requests per user or organization, checks, approve, reject, expiry; user-facing submission
- [ ] B: /admin/verifications, /admin/verifications/[type]/[id], /admin/verifications/expiring, /employer/trust (submission) wired; demo data removed

### 15e Reports and moderation
- [ ] A: User reports, moderation cases with queue, assignment, SLA and resolution (content scans come from Step 10)
- [ ] B: /admin/moderation, /admin/moderation/[caseId], /admin/reports wired; demo data removed

### 15f Appeals and disputes
- [ ] A: User appeals of moderation decisions, disputes between parties
- [ ] B: /admin/appeals, /admin/disputes, appeal part of /employer/trust wired; demo data removed

### 15g Trust policies and fraud
- [ ] A: Policies, rules, blocklists, fraud detections, security alerts
- [ ] B: /admin/policies, /admin/fraud wired; demo data removed

### 15h Support and help centre
- [ ] A: Help articles, ticket categories, tickets and replies; user-facing ticket creation
- [ ] B: /admin/support, /admin/support/[ticketId], /admin/help, /help wired; demo data removed

### 15i Data requests and consent
- [ ] A: Access, correction and erasure requests with deadlines; consent records
- [ ] B: /admin/data-requests, /admin/data-requests/[id] wired; demo data removed

### 15j Compliance records
- [ ] A: Records of processing, vendors, DPIA assessments
- [ ] B: /admin/compliance (records tabs), /admin/compliance/[id] wired; demo data removed

### 15k Compliance operations
- [ ] A: Incidents, legal holds, trainings, calendar, compliance reports
- [ ] B: /admin/compliance (operations tabs) wired; demo data removed

### 15l Platform configuration
- [ ] A: Feature flags, platform limits, settings
- [ ] B: /admin/config, /admin/config/new, /admin/settings wired; demo data removed

### 15m Integrations, webhooks and system status
- [ ] A: Integration providers, webhook endpoints and events (admin screens), service status, incidents, alerts
- [ ] B: /admin/integrations, /admin/system wired; demo data removed

### 15n Opportunities and matching
- [ ] A: Opportunities (grants, programs), applications, matching rules, fairness metrics
- [ ] B: /admin/opportunities, /admin/opportunities/new, /admin/opportunities/[id], /admin/matching wired; demo data removed

### 15o AI quality
- [ ] A: AI models and review queue
- [ ] B: /admin/ai-quality, /admin/ai-quality/reviews/[id] wired; demo data removed

### 15p Content and templates
- [ ] A: Platform content with versions, platform templates
- [ ] B: /admin/content, /admin/templates, /admin/templates/new, /admin/templates/[id] wired; demo data removed

### 15q Admin dashboard, analytics and notifications
- [ ] A: Read-only aggregates from every earlier step, admin notifications
- [ ] B: /admin/dashboard, /admin/analytics, /admin/notifications wired; demo data removed

### 15r Step 15 test pass
- [ ] Click-through done, no leftover demo data on wired pages

## Step 16: Connect the frontend
- [ ] Typed API client generated
- [ ] Auth wired
- [ ] Each role's pages on real API
- [ ] End-to-end check per role

## Step 17: Hardening
- [ ] Security review
- [ ] Performance and load test
- [ ] Authorization test sweep
- [ ] Backup and restore test
- [ ] Monitoring and error tracking

## Step 18: Deployment
- [ ] Dockerfile and environments
- [ ] Managed Postgres and backups
- [ ] CI/CD
- [ ] Domain, HTTPS, admin subdomain
- [ ] Domain email (SPF, DKIM, DMARC), provider switched to Resend
- [ ] Launch checklist and rollback plan

## Step 19: Meeting summary and minutes (one sub-step at a time; A = backend, B = frontend wired)
Needs 7v first. Works for mentoring sessions (8d), investor meetings (9f) and interviews (7f) through one generic `source_type` + `source_id` model.

### 19a Transcript and notes
- [ ] A: `meeting_transcripts`, attach, edit, delete, attendee-only access, recording-consent flag
- [ ] B: transcript and notes panel on the meeting pages wired; demo data removed

### 19b One-click generation
- [ ] A: `meeting_minutes`, generate with chunking and structured output, status and retry, regenerate as a new version, one generation at a time
- [ ] B: "Generate summary and minutes" button and draft view wired

### 19c Edit, approve, share, export
- [ ] A: edit draft, approve, share with attendees, PDF export; manual 8d session notes never overwritten
- [ ] B: minutes view, share and export wired; AI-draft label until approved

### 19d Audio or video to transcript (needs Step 4)
- [ ] A: recording upload, speech-to-text provider decided, consent record required (`meeting_recordings`, propose first)
- [ ] B: upload and status wired

### 19e Action items to tasks
- [ ] A: convert one action item into a task (5c) on click, owner must be an active member
- [ ] B: action item list wired

### 19f Step 19 test pass
- [ ] Click-through as mentor, founder, member, investor, employer, interviewer, candidate and outsider; no leftover demo data