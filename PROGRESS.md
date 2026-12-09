# Backend Progress Map: Forma

Matches BUILD_PLAN.md v2 (step numbers are the same). For every step that has pages, two phases: (A) backend done and tested, (B) frontend wired, demo data removed, dev seed script updated. Tick both. Finish and test each step before the next. The agent ticks boxes after each finished step.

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
- [ ] 3d Team management completion, A: backend (deactivate/reactivate, resend invite and invite email, bulk actions, last_active_at, server-side filters, audit, export, unassign tasks on remove, owner transfer flow, member drawer data)
- [ ] 3d Team management completion, B: /startup/team wired, no local-only actions left

## Step 4: Files (deferred, not needed for Step 5)
- [ ] R2 integration and signed upload URLs
- [ ] Validation and scan status
- [ ] Private signed downloads
- [ ] Avatar, logo, resume, deck uploads working
- [ ] Wire uploads into the places waiting for Step 4 (startup logo, pitch deck and documents list, onboarding deck upload)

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
- [ ] A: labels, attach/detach, comments
- [ ] B: labels and comments wired on the board

### 5e Metrics
- [ ] A: `startup_metrics` upsert, latest, history, server-only verified sources
- [ ] B: `/startup/analytics` Overview and Journey tabs and dashboard metric cards wired

### 5f Readiness
- [ ] A: criteria bootstrap, evidence, submit, score, admin sign-off only, `tasks.readiness_id` foreign key
- [ ] B: `/startup/readiness` wired (mentor sign-off waits for Step 8)

### 5g Dashboard summary
- [ ] A: one read-only summary endpoint
- [ ] B: `/startup/dashboard` wired, unavailable cards empty or hidden

### 5h Discovery and public startup page
- [ ] A: startup list with filters, public read, visibility tests for each value

### 5i Stage criteria and progress
- [ ] A: stage exit criteria source decided (readiness rows by stage), `startup_stage_history` proposed and built, stage change history written in the same transaction
- [ ] B: /startup/stage and the five stage pages wired; demo data removed

### 5j Stage tools (GAP)
- [ ] A: generic `stage_tool_progress` proposed and built; specialized tools listed with a decision for each
- [ ] B: tool panels on the stage pages wired

### 5k Analytics: business tab (GAP)
- [ ] A: extra metric keys and funnel model proposed and built; calculated values computed in the service
- [ ] B: /startup/analytics Business tab wired

### 5l Analytics: market tab (GAP)
- [ ] A: market size and competitors proposed and built, visibility toggles enforced
- [ ] B: /startup/analytics Market tab (market size, competitors) wired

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
- [ ] A: Create, edit, publish, pause, close and archive jobs; salary and equity ranges; job visibility. Jobs belong to an organization of type employer or startup (startups hire too)
- [ ] B: /employer/jobs/new, /employer/jobs/[jobId]/edit, /employer/jobs/[jobId] (job details), /employer/hiring wired; demo data removed

### 7b Job search and company pages (job seeker)
- [ ] A: Search with filters and pagination, job detail, company page, startups that are hiring
- [ ] B: /jobseeker/jobs, /jobseeker/jobs/[jobId], /jobseeker/companies/[companyId], /jobseeker/startups wired; demo data removed

### 7c Apply and my applications
- [ ] A: Apply with profile, cover note and screening answers; duplicate and deadline checks; withdraw; stage history visible to the applicant
- [ ] B: /jobseeker/jobs/[jobId]/apply, /jobseeker/applications, /jobseeker/applications/[applicationId] wired; demo data removed

### 7d Applicant pipeline (employer)
- [ ] A: Applicants per job with filters, applicant detail, stage changes with history, private notes, reject reasons, blind-review mode
- [ ] B: /employer/jobs/[jobId] (applicants), /employer/jobs/[jobId]/applicants/[applicantId] wired; demo data removed

### 7e Scorecards and compare
- [ ] A: Scorecard templates and criteria, scores per applicant, side-by-side compare
- [ ] B: /employer/jobs/[jobId]/compare, scoring panel on the applicant page wired; demo data removed

### 7f Interviews
- [ ] A: Schedule, participants, feedback, reschedule, cancel; applicant view
- [ ] B: /employer/interviews, /jobseeker/interviews wired; demo data removed

### 7g Offers
- [ ] A: Create and send offers, approval, accept, decline, expire, decline reasons, applicant compare
- [ ] B: /employer/offers, /employer/offers/[offerId], /jobseeker/offers, /jobseeker/offers/[offerId], /jobseeker/offers/compare wired; demo data removed

### 7h Hires and onboarding
- [ ] A: Turn an accepted offer into a hire; onboarding templates and checklist; hire documents (documents need Step 4)
- [ ] B: /employer/hires, /employer/hires/[hireId], /employer/templates (onboarding part) wired; demo data removed

### 7i Hiring requests and approvals
- [ ] A: Request a role, approve or reject, convert an approved request into a job
- [ ] B: /employer/requests/new, request list in /employer/hiring wired; demo data removed

### 7j Talent search and shortlists
- [ ] A: Search job seekers who opted in, filters, shortlists, privacy rules, outreach limits
- [ ] B: /employer/talent wired; demo data removed

### 7k Message templates
- [ ] A: Reusable messages (rejection, interview invite, offer follow-up)
- [ ] B: /employer/templates (message part) wired; demo data removed

### 7l Employer dashboard, analytics and activity
- [ ] A: Read-only: hiring funnel, time to hire, activity feed
- [ ] B: /employer/dashboard, /employer/analytics, /employer/activity wired; demo data removed

### 7m Saved jobs and alerts (job seeker)
- [ ] A: Save and unsave jobs, saved searches as alerts (delivery is Step 12)
- [ ] B: /jobseeker/saved, /jobseeker/alerts wired; demo data removed

### 7n Resume builder
- [ ] A: Resumes, sections, versions, ordering, duplicate and delete
- [ ] B: /jobseeker/resumes, /jobseeker/resumes/new, /jobseeker/resumes/[resumeId] wired; demo data removed

### 7o ATS check and tailor
- [ ] A: Score a resume against a job, tailoring suggestions
- [ ] B: /jobseeker/resumes/[resumeId]/ats, /jobseeker/resumes/[resumeId]/tailor wired; demo data removed

### 7p Practice interviews (core)
- [ ] A: Drill catalogue, sessions, transcript turns, history
- [ ] B: /jobseeker/practice, /new, /drills, /history, /[sessionId] wired; demo data removed

### 7q Practice scoring and report
- [ ] A: Scoring against the rubric and the session report
- [ ] B: /jobseeker/practice/[sessionId]/report, /jobseeker/practice/rubric wired; demo data removed

### 7r Startup hiring: jobs and applicants
- [ ] A: Wire the startup hiring pages to the APIs from 7a and 7d: hiring overview, job editor, job detail with applicants, applicant detail. Mostly frontend; fix small API gaps only
- [ ] B: /startup/hiring, /startup/hiring/jobs/new, /startup/hiring/[jobId], /startup/hiring/[jobId]/applicants/[applicantId] wired; demo data removed

### 7s Startup hiring: interviews and offers
- [ ] A: Wire the startup interviews and offers pages to 7f and 7g
- [ ] B: /startup/hiring/interviews, /startup/hiring/offers wired; demo data removed

### 7t Startup hiring: talent search, requests and employer page
- [ ] A: Wire talent search (7j), hiring requests (7i) and the startup's public employer page (organization page plus its open jobs)
- [ ] B: /startup/hiring/talent, /startup/hiring/requests/new, /startup/hiring/employer-page wired; demo data removed

### 7u Job seeker dashboard and Step 7 test pass
- [ ] A: Job seeker dashboard from 7a to 7q, then a click-through of every employer, startup hiring and job seeker page above
- [ ] B: /jobseeker/dashboard, then all pages from 7a to 7t wired; demo data removed

## Step 8: Mentors (one sub-step at a time; A = backend, B = frontend wired)

### 8a Mentor directory (startup view)
- [ ] A: Search and filter mentors, public mentor page, mentor suggestions for a startup
- [ ] B: /startup/mentors/find, /startup/mentors/find/[mentorId] wired; demo data removed

### 8b Mentorship requests
- [ ] A: A startup requests a mentor, the mentor accepts or declines, one active mentorship per pair, end a mentorship
- [ ] B: /mentor/requests, /mentor/startups (list), /mentor/discover, /startup/mentors/requests wired; demo data removed

### 8c Availability slots (GAP, only if the UI needs it)
- [ ] A: Mentor weekly availability with timezone, so sessions can be booked into free slots
- [ ] B: availability section in /mentor/profile/edit and the booking step in sessions wired; demo data removed

### 8d Sessions
- [ ] A: Schedule, confirm, reschedule, cancel, complete with summary and action items, no-show; no double booking
- [ ] B: /mentor/sessions, /mentor/sessions/[sessionId], /startup/sessions, /startup/sessions/[sessionId] wired; demo data removed

### 8e Deliverables
- [ ] A: Create, assign, submit and review deliverables with a status flow; link to readiness items
- [ ] B: /mentor/deliverables, deliverables in /startup/mentors wired; demo data removed

### 8f Mentor readiness sign-off
- [ ] A: Switch on mentor sign-off for the readiness items from 5f; only a mentor with an active mentorship; revoke
- [ ] B: /mentor/startups/[mentorshipId]/readiness, /startup/readiness (sign-off status) wired; demo data removed

### 8g Agreements
- [ ] A: Terms (fee, equity, cadence), send, sign by each side, versions
- [ ] B: /mentor/agreements, /mentor/agreements/[agreementId], agreement card in /startup/mentors/[mentorshipId] wired; demo data removed

### 8h Earnings records
- [ ] A: Record per completed session (gross, commission, TDS, net) and summaries; payouts are paid in 14f
- [ ] B: /mentor/earnings (read-only until 14f) wired; demo data removed

### 8i Reviews and ratings (GAP)
- [ ] A: Participants review a session once, mentor rating is recomputed; propose the table first
- [ ] B: review prompt after a session, rating on mentor cards wired; demo data removed

### 8j Mentor workspace, dashboard and impact
- [ ] A: Mentorship workspace, health indicator, dashboard and derived impact numbers
- [ ] B: /mentor/startups/[mentorshipId], /mentor/startups/[mentorshipId]/startup, /mentor/dashboard, /mentor/impact, /startup/mentors (overview), /startup/mentors/[mentorshipId] (workspace) wired; demo data removed

### 8k Step 8 test pass
- [ ] Click-through done, no leftover demo data on wired pages

## Step 9: Investors, rounds, data room (one sub-step at a time; A = backend, B = frontend wired)

### 9a Funding rounds (startup)
- [ ] A: Create and edit a round (target, instrument, valuation, dates), status, progress against target
- [ ] B: /startup/rounds, /startup/rounds/[roundId] wired; demo data removed

### 9b Investor directory (startup view)
- [ ] A: Startup searches and filters investors, public investor page; uses the investor organization profile and, once 9d exists, investor preferences
- [ ] B: /startup/investors/discover, /startup/investors/[investorId] wired; demo data removed

### 9c Startup discovery (investor view)
- [ ] A: Search startups with filters, startup detail respecting visibility and round toggles; compare stays client-side
- [ ] B: /investor/discover, /investor/startups/[startupId], /investor/compare wired; demo data removed

### 9d Preferences, saved searches and shortlist (GAP)
- [ ] A: Investor preferences (sectors, stage, ticket size), saved searches, shortlist; propose tables first
- [ ] B: /investor/searches, /investor/shortlist, preferences in profile edit wired; demo data removed

### 9e Pipeline
- [ ] A: Investor deal board with stages, probability, ticket size, next step, stage history, private notes; the startup sees its own investor list without private notes
- [ ] B: /investor/pipeline, /startup/investors/pipeline wired; demo data removed

### 9f Requests, introductions and meetings (GAP)
- [ ] A: Intro, meeting and information requests between investors and startups; propose the model first
- [ ] B: /investor/requests, /investor/meetings, /startup/meetings wired; demo data removed

### 9g Data room core (needs Step 4)
- [ ] A: Folders, documents stored as files, visibility level per document, versions
- [ ] B: /startup/data-room wired; demo data removed

### 9h Data room access, NDA and audit
- [ ] A: Access requests (approve, deny, revoke, expire), NDA tracking, every view logged
- [ ] B: /startup/data-room/requests, /investor/data-rooms, /investor/data-rooms/[startupId], /investor/data-rooms/[startupId]/nda wired; demo data removed

### 9i Offers
- [ ] A: Offers with versions and counters; accept, decline, expire
- [ ] B: /investor/offers, /investor/offers/new, /investor/offers/[offerId], offers shown to the startup wired; demo data removed

### 9j Commitments and portfolio
- [ ] A: Commitments with status and funding progress; portfolio holdings
- [ ] B: /investor/commitments, /investor/commitments/[commitmentId], /investor/portfolio, /investor/portfolio/[startupId] wired; demo data removed

### 9k Diligence (GAP)
- [ ] A: Diligence checklist and notes per startup; no table exists, propose first
- [ ] B: /investor/startups/[startupId]/diligence wired; demo data removed

### 9l Investor dashboard, insights and activity
- [ ] A: Read-only aggregates and activity feed
- [ ] B: /investor/dashboard, /investor/insights, /investor/activity wired; demo data removed

### 9m Startup investor hub and visibility settings
- [ ] A: Startup's investor overview (read-only aggregates from 9a to 9j) and the visibility settings page, which reuses the profile visibility API from 5a
- [ ] B: /startup/investors (hub), /startup/investors/settings wired; demo data removed

### 9n Step 9 test pass
- [ ] Click-through done, no leftover demo data on wired pages

## Step 10: Community and events (one sub-step at a time; A = backend, B = frontend wired)

### 10a Spaces and membership
- [x] A: spaces, join/follow, moderators, bootstrap command, admin manage
- [x] B: community-sidebar wired

### 10b Posts
- [x] A: create/edit/delete, anonymous rule decided, post type mapping decided, pin and lock
- [x] B: compose box, post card and post page wired

### 10c Comments
- [x] A: nested comments, accepted answer, server expert label, counters
- [x] B: thread drawer and post page comments wired

### 10d Reactions, bookmarks and views
- [x] A: reactions, bookmarks, throttled views
- [x] B: helpful and bookmark buttons wired

### 10e Feed and discovery
- [x] A: feed tabs, by space and tag, trending, cursor pagination, 100k-post timing
- [x] B: community-feed, right rail cards, /community, /community/[role], six role pages wired

### 10f Polls (GAP)
- [x] A: poll options and votes proposed and built
- [x] B: poll compose and voting wired

### 10g Pre-publication scan and reports
- [x] A: server scan, verdict flow, reports
- [x] B: scan panel and report dialog wired

### 10h Community moderation
- [x] A: hide, remove, restore, lock, pin, reported view, mute and ban hooks, audit
- [x] B: moderator menu, Reported tab, /admin/community wired

### 10i AMAs and RSVPs
- [x] A: schedule, list, RSVP, reminders (reminders deferred to Step 12 notify())
- [x] B: Scheduled AMAs card wired

### 10j Events core
- [x] A: create, edit, publish, cancel, list, detail with access rules
- [x] B: /mentor/events, /investor/events and their detail pages wired

### 10k Event registration
- [x] A: register, cancel, waitlist, safe capacity, attendance, recommend to startup (recommend deferred to Step 12 notify())
- [x] B: register modals and my registrations wired

### 10l Connect from community (needs Steps 6 and 11)
- [ ] B: connect modal wired, or button hidden with the reason noted
  (not built: Steps 6 connections and 11 messaging do not exist yet — see their sections;
  frontend: the demo-only Connect button and ConnectModal were removed so no fake flow remains)

### 10m Step 10 test pass
- [ ] All roles tested, lounge access, anonymous never revealed, 100k feed timing, event capacity race test

## Step 11: Messaging (one sub-step at a time; A = backend, B = frontend wired)

### 11a Threads and members
- [ ] A: create/list/get/mute/leave/archive, relationship rule matrix, org-or-user thread decision

### 11b Messages and unread counts
- [ ] A: idempotent send, cursor list, edit/delete own, read tracking, unread counts, polling endpoints

### 11c Blocks, reports and abuse limits
- [ ] A: block/unblock, report to moderation, rate limits, flood detection

### 11d Context threads and system messages
- [ ] A: open-by-context, system message helper, card/offer kinds, context links

### 11e Attachments (needs Step 4)
- [ ] A: file messages, clean files only, signed downloads
- [ ] B: attach button wired

### 11f Startup inbox
- [ ] B: /startup/messages and team Message buttons wired

### 11g Investor inbox
- [ ] B: /investor/messages wired

### 11h Mentor inbox
- [ ] A: mentor_notes decision and table (if kept), insert-card kinds
- [ ] B: /mentor/messages wired

### 11i Job seeker inbox
- [ ] B: /jobseeker/messages wired

### 11j Employer messaging
- [ ] B: contextual Message buttons and hire Messages tab wired; /employer/messages decision

### 11k Conversation search and filters
- [ ] A: search within my own threads, filters
- [ ] B: search boxes and tabs wired in all inboxes

### 11l Step 11 test pass
- [ ] Every allowed role pair chats; blocked, outsider and cold attempts refused
- [ ] Unread counts correct, report works, no admin read without a report

## Step 12: Notifications and email (one sub-step at a time; A = backend, B = frontend wired; build 12a to 12c early)

### 12a Event catalog and in-app core
- [ ] A: notify() service, event catalog, recipient resolution, list/unread count/read/archive endpoints, additive columns agreed

### 12b Email outbox, worker and templates
- [ ] A: worker decision made, outbox with retries and dead state, templates with shared layout, rate limits

### 12c Preferences and unsubscribe
- [ ] A: unified category x channel preferences, mandatory categories locked, signed unsubscribe link, old keys migrated

### 12d Bell and notifications page
- [ ] B: bell in all role headers and /notifications wired to the API; localStorage store removed

### 12e Admin notifications, escalation and broadcasts
- [ ] A: admin categories and severity, escalation to admin staff, broadcast fan-out with audit
- [ ] B: /admin/notifications and admin bell wired

### 12f Preference screens per role
- [ ] B: notification settings wired for startup, mentor, investor, employer, job seeker, admin

### 12g Wire events from steps already built
- [ ] A: status_notification_service replaced by notify(); invite, team, task, milestone, readiness and security events moved to templates

### 12h Digests and grouping
- [ ] A: daily/weekly digest, grouping of similar events
- [ ] B: digest options in settings

### 12i Bounces, complaints and suppression
- [ ] A: signed provider webhook, suppression list, in-app warning
- [ ] B: warning banner in settings

### 12j Step 12 test pass
- [ ] Every role: action -> in-app notification -> email in Mailpit -> opt-out respected -> mandatory still sent
- [ ] Suspended user and bounced address receive nothing

## Step 13: Search and discovery (one sub-step at a time; A = backend, B = frontend wired)

### 13a Search foundation
- [ ] A: pg_trgm and tsvector indexes, visibility helper, safe query parsing, filter whitelist, autocomplete

### 13b Startup and investor search
- [ ] A: ranked startup and investor search
- [ ] B: investor discover, startup investor discover, mentor discover, jobseeker startups wired

### 13c Job and talent search
- [ ] A: ranked job search and talent search
- [ ] B: /jobseeker/jobs, /employer/talent, /startup/hiring/talent wired

### 13d Mentor and people search
- [ ] A: mentor search filters, mention autocomplete
- [ ] B: /startup/mentors/find and pickers wired

### 13e Community search (needs Step 10)
- [ ] A: posts, questions, tags search
- [ ] B: community header search wired

### 13f Global search in the headers
- [ ] A: grouped role-aware /search, recent searches decision
- [ ] B: header search in startup, investor, mentor, employer, job seeker wired

### 13g Admin global search
- [ ] A: staff-only masked search with audit log
- [ ] B: admin header search wired

### 13h Search test pass and performance
- [ ] Visibility tests for every entity, abuse limits, p95 and EXPLAIN checks recorded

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