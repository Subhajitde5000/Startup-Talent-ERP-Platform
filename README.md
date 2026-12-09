# Forma — Startup & Talent ERP Platform

One workspace where startups, mentors, investors, job seekers, employers and platform
admins work on real data instead of demos.

- **Frontend:** Next.js 14 (App Router, React 18) — 234 routes, guarded per role
- **Backend:** FastAPI + Pydantic v2 + SQLAlchemy 2.0 (async) + Alembic
- **Database:** PostgreSQL 16 in production, SQLite for local dev and tests
- **Jobs/queue:** FastAPI `BackgroundTasks` + cron-style maintenance scripts
- **Files:** Cloudflare R2 (private bucket, signed URLs)
- **AI:** LangGraph + Groq (resume tailoring / ATS), Gemini TTS (practice interviews)

Current size of the codebase (measured on this branch):

| Area | Count |
| --- | --- |
| FastAPI operations in the OpenAPI schema | **714** operations over **537** paths, **100** tags |
| SQLAlchemy models / tables | 67 model modules, **106** tables |
| Alembic revisions | **83** (`0001_foundation` → `0083_drop_community_follows`) |
| Backend routers / services / schemas | 97 / 111 / 84 modules |
| Backend tests | **2,539** collected tests in 114 files |
| Frontend routes (`page.*`) | **234** (admin 56, startup 46, jobseeker 34, investor 31, employer 25, mentor 24) |
| Shared components | ~83 (UI kit, shells, headers, data-room, files) |

Everything below is runnable as written. Where a gate is known to fail today, it is
listed in [Known gaps and honest status](#known-gaps-and-honest-status) instead of
being hidden behind a green checkmark.

**Verified on this branch:** `ruff check` ✅ · `mypy app` ✅ · `npm run lint` ✅ ·
`npm run typecheck` ✅ · `npm run build` ✅ (with Google Fonts reachable) ·
`node --test tests/*.test.cjs` 31/31 ✅ · `pytest` 2,514 passed / 19 skipped / 6 pre-existing
failures.

---

## Table of contents

1. [What's inside](#whats-inside)
2. [Prerequisites](#prerequisites)
3. [Quick start (5 minutes)](#quick-start-5-minutes)
4. [1. Backend (port 8000)](#1-backend-port-8000)
5. [2. Frontend (port 3000)](#2-frontend-port-3000)
6. [3. Database and migrations](#3-database-and-migrations)
7. [4. Optional production-shaped services](#4-optional-production-shaped-services)
8. [5. Seed demo data (dev only)](#5-seed-demo-data-dev-only)
9. [6. Bootstrap and maintenance scripts](#6-bootstrap-and-maintenance-scripts)
10. [7. Environment variables](#7-environment-variables)
11. [8. Tests and quality gates](#8-tests-and-quality-gates)
12. [9. Regenerating API types](#9-regenerating-api-types)
13. [10. Feature map by role](#10-feature-map-by-role)
14. [11. API conventions](#11-api-conventions)
15. [12. Security model](#12-security-model)
16. [13. Data model overview](#13-data-model-overview)
17. [14. Project layout](#14-project-layout)
18. [15. Documentation index](#15-documentation-index)
19. [16. Troubleshooting](#16-troubleshooting)
20. [17. Deployment notes](#17-deployment-notes)
21. [Known gaps and honest status](#known-gaps-and-honest-status)

---

## What's inside

**Roles:** startup member/founder, mentor, investor, job seeker, employer, platform admin.
One user can hold several roles (`user_roles`); startups, employers and investor firms are
all `organizations`, with membership roles `owner` / `admin` / `member` / `viewer`.

**Workspaces**

| Area | Representative routes | Backed by |
| --- | --- | --- |
| Auth | `/login`, `/register`, `/register/role`, `/verify-email`, `/forgot-password`, `/reset-password`, `/invites/[token]` | `routers/auth.py`, `routers/invites.py` |
| Startup | `/startup/dashboard`, `profile`, `team`, `tasks`, `milestones`, `metrics`, `readiness`, `stage`, `analytics`, `funding rounds`, `data-room`, `investors`, `mentors`, `hiring` | 40+ startup routers (Steps 5, 7r–7t, 8, 9) |
| Mentor | `/mentor/dashboard`, `requests`, `sessions`, `deliverables`, `agreements`, `earnings`, `impact`, `discover`, `events` | `mentorship`, `session`, `deliverable`, `agreement`, `earning` |
| Investor | `/investor/discover`, `pipeline`, `offers`, `commitments`, `portfolio`, `data-rooms`, `diligence`, `searches`, `insights`, `events` | `investor_*` routers (Steps 9b–9m) |
| Job seeker | `/jobseeker/jobs`, `applications`, `interviews`, `offers`, `saved`, `alerts`, `resumes` (+ ATS/tailor), `practice` (video interviews), `readiness`, `startups` | `job_discovery`, `job_applications`, `resumes`, `practice`, `readiness` |
| Employer | `/employer/jobs`, `hiring` (requests), `candidates`, `interviews`, `offers`, `hires`, `talent`, `trust`, `analytics`, `activity`, `templates` | `jobs`, `applicant_pipeline`, `scorecards`, `interviews`, `offers`, `hires`, `talent_sourcing` |
| Community | `/community`, `/community/[role]`, post and profile pages, plus per-role entry points | `community_*` routers (Step 10) |
| Admin console | `/admin/dashboard`, `users`, `organizations`, `verifications`, `moderation`, `appeals`, `disputes`, `fraud`, `policies`, `ai-quality`, `support`, `help`, `data-requests`, `compliance`, `config`, `integrations`, `system`, `opportunities`, `matching`, `content`, `templates`, `audit`, `staff`, `analytics`, `notifications` | 37 `admin*` routers (Step 15) |

**Cross-cutting:** files with signed upload/download, data rooms with NDA + access
requests, notifications, audit log with a hash chain, DPDP consent/data requests,
verification workflows, moderation + appeals, support desk, platform config, feature flags,
integrations registry and system status.

---

## Prerequisites

- **Python 3.11+** (the code targets 3.11 as the floor; `pyproject.toml` says `>=3.11`)
- **Node.js 18+** and npm (tested on Node 22)
- **Docker** (optional, recommended) for Postgres / Redis / Mailpit — Postgres is needed for
  the migration chain past revision `0013`
- A Cloudflare R2 bucket (optional in dev — local disk fallback, **required in production**)
- API keys only for AI features: `GROQ_API_KEY` (resume tailoring/ATS), `GEMINI_API_KEY` (TTS)
- Outbound HTTPS to `fonts.googleapis.com` for `npm run build` (`next/font`)

---

## Quick start (5 minutes)

Two terminals, backend first.

```bash
# Terminal 1 — backend
python3 -m venv .venv
source .venv/bin/activate                 # Windows: .venv\Scripts\activate
pip install -r backend/requirements.txt
pip install "langgraph>=1.0" "langchain-groq>=1.0"   # AI extras, see note below
cd backend
alembic upgrade head                      # applies revisions 0001 → 0083
uvicorn app.main:app --reload --port 8000
```

> **Database note:** the default `DATABASE_URL` is SQLite (`backend/forma.db`), but the
> migration chain only runs cleanly on PostgreSQL — SQLite stops at revision `0013` with
> `No support for ALTER of constraints in SQLite dialect`. Start the Docker Postgres from
> [step 4](#4-optional-production-shaped-services) and set
> `DATABASE_URL=postgresql+asyncpg://forma:forma@localhost:5432/forma` before
> `alembic upgrade head`. The pytest suite does **not** need migrations: it builds the schema
> from the SQLAlchemy models in an in-memory database.
>
> **AI extras note:** `requirements.txt` intentionally stays minimal; `langgraph` and
> `langchain-groq` are declared in `pyproject.toml` and imported by the practice-interview and
> resume-tailoring services. Without them the app fails to import with
> `ModuleNotFoundError: langchain_core`.

```bash
# Terminal 2 — frontend
cd frontend
npm ci                                    # or: npm install
npm run dev
```

Open <http://localhost:3000>. The Next server proxies `/api/v1/*` (and `/api/health`) to the
backend, so the browser only ever talks same-origin and no CORS setup is needed.

Then, only if you want demo data (from `backend/`, venv active):

```bash
ENVIRONMENT=development python scripts/seed_dev.py
```

Health check: <http://localhost:8000/health> · Readiness (talks to the DB): `/ready` ·
OpenAPI: <http://localhost:8000/docs> and `/redoc`.

---

## 1. Backend (port 8000)

```bash
# from the repo root
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt   # base deps
pip install "langgraph>=1.0" "langchain-groq>=1.0"   # AI extras (pyproject.toml)

cd backend
cp .env.example .env                      # optional in dev — defaults already work
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Dev defaults need **no** `.env`: SQLite at `backend/forma.db`, console email sink, a dev-only
JWT secret, `FILE_SCANNER=unconfigured`, and the in-process rate limiter. Copy
`.env.example` → `.env` to override anything (never commit real secrets).

The app factory is `app.main.create_app()`; it installs:

- `RequestIDMiddleware` — accepts a clean client `X-Request-ID`, otherwise mints a UUID, and
  echoes it in the response and logs
- CORS locked to `CORS_ORIGINS` (default `http://localhost:3000`, `http://127.0.0.1:3000`)
  with credentials; never `*`
- one error handler pair producing `{"error": {"code", "message", "details"}}` for
  `AppException` and `RequestValidationError`, and a stack-trace-free 500 for anything else
- `GET /health` (liveness) and `GET /ready` (`SELECT 1` against the DB)
- every router mounted under `/api/v1`

Useful flags: `--reload` for dev, `--host 0.0.0.0` inside containers, and `--workers N` only
after moving the rate limiter to Redis.

---

## 2. Frontend (port 3000)

```bash
cd frontend
npm ci
npm run dev          # next dev -H 0.0.0.0
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server on `0.0.0.0:3000` |
| `npm run build` | Production build (legacy non-TS pages skip lint/type at build time; Google Fonts must be reachable) |
| `npm start` | Serve the production build on `0.0.0.0:3000` |
| `npm run lint` | `next lint` — full repo, exit code honest; **passes** today |
| `npm run typecheck` | `tsc --noEmit` over the TS part of the app; **passes** today |
| `npm run gen:api` | Regenerate `lib/api/schema.d.ts` from the running backend |
| `npm run test:jobs` / `test:applicants` / `test:careers` / `test:admin` | Node `--test` suites in `frontend/tests/` (all 6 suites: `node --test tests/*.test.cjs`, 31 tests) |

**API wiring.** There is one client, `frontend/lib/api/client.ts` (~6k lines), typed against
the generated `lib/api/schema.d.ts` (~70k lines). It handles bearer headers, refresh-token
rotation, retries, binary responses and JSON error mapping. Pages must not call raw `fetch`.

**Base URL and proxy.** `BASE_URL` is `NEXT_PUBLIC_API_URL` or the same-origin default
`/api/v1`. `next.config.js` rewrites `/api/v1/:path*` to `NEXT_PUBLIC_API_PROXY_TARGET`
(default `http://127.0.0.1:8000`). Only two env vars exist for the frontend:
`NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_API_PROXY_TARGET`; everything else is per-role
defaults in code.

**Sessions.** User sessions keep tokens in `localStorage` and refresh through the shared
client. The admin console is deliberately different (Step 15a): access token in memory only,
refresh token in an `HttpOnly` `SameSite=Strict` cookie scoped to the admin auth path, so no
admin credential ever touches storage. `lib/auth-context.jsx` exposes `useAuth()` and
`useAdminAuth()`; `components/role-guard.jsx` is the UX gate in each role shell
(`adminLevel` gates on the separate admin session). The guard is convenience, not security —
the API enforces authorization server-side.

**Design system.** Warm Bento tokens live in `frontend/styles/forma.css` (plus
`app/globals.css` and `app/dark-dashboard.css`); the TS UI kit is in `components/ui/`.
Fonts: Plus Jakarta Sans (display) + Inter (UI). Admin screens follow the same tokens.

---

## 3. Database and migrations

**Dev default:** SQLite at `backend/forma.db`, managed only by Alembic.

```bash
cd backend
alembic upgrade head        # apply every revision
alembic downgrade -1        # revert one step
alembic current             # what is applied
alembic history             # full chain
```

**PostgreSQL (recommended for anything beyond a smoke test):**

```bash
# after `docker compose up -d` (see step 4) or with your own server
export DATABASE_URL=postgresql+asyncpg://forma:forma@localhost:5432/forma
alembic upgrade head
alembic downgrade -1 && alembic upgrade head    # verify reversibility
```

Migration history is `backend/alembic/versions/` — **83 revisions**, `0001_foundation` →
`0083_drop_community_follows`, covering foundation, auth, profiles/orgs, startup workspace,
tasks/milestones/metrics/readiness/stage/analytics, files, hiring, mentors, investors,
admin console, community and events. Applied revisions are never edited.

**Reference SQL is documentation only.** `database/schema.sql` (full baseline) and
`database/auth_schema.sql` (auth extract) are derived from the frontend and are **never
executed** by the backend or the migrations. If the schema file and the migrations disagree,
the migrations win.

**Tests** build the schema from the SQLAlchemy metadata (`create_all`) in a fresh in-memory
database per test, so `pytest` needs no Postgres and no migrations.

---

## 4. Optional production-shaped services

```bash
cd backend
docker compose up -d        # postgres:16, redis:7, mailpit
```

Then in `backend/.env`:

```dotenv
DATABASE_URL=postgresql+asyncpg://forma:forma@localhost:5432/forma
REDIS_URL=redis://localhost:6379/0
EMAIL_PROVIDER=smtp
SMTP_HOST=localhost
SMTP_PORT=1025
```

| Service | Port | Purpose |
| --- | --- | --- |
| Postgres 16 | 5432 | user/password/db all `forma` |
| Redis 7 | 6379 | shared rate limiter (prod parity) |
| Mailpit | 1025 (SMTP), 8025 (UI) | catch verification, reset and notification mail at <http://localhost:8025> |

Without `REDIS_URL` the rate limiter falls back to per-process memory — fine for dev and
tests, **not** for multi-instance production. Without SMTP/Resend credentials
(`EMAIL_PROVIDER=console`) emails are logged instead of sent.

---

## 5. Seed demo data (dev only)

```bash
cd backend
ENVIRONMENT=development python scripts/seed_dev.py
```

- **Refuses every environment except the literal `development`** (`dev`, `test`, `prod` are
  all rejected). This keeps demo rows out of any real database.
- Idempotent: re-running skips existing accounts and only fills empty profile fields.
- Seeds users, organizations, profiles, skills, readiness, startup tasks/milestones/metrics,
  jobs and applications, pipeline stages, scorecards, interviews, offers, hires, mentor
  directory → mentorships → sessions → deliverables → earnings → agreements, investor
  firms/preferences/saved searches/shortlist/pipeline/meetings/offers/commitments/portfolio/
  diligence, data rooms, admin records, and the community/events demo set.
- File seeding is opt-in and honest: it needs configured R2 **and** `FILE_SCANNER=dev_clean`,
  writes real sample PDF/XLSX bytes and passes them through the normal confirm/process path.
  Otherwise it prints a skip and the files UI stays genuinely empty.

Password for every seeded account: **`Forma-Dev-2026!`**

| Email | Role / purpose |
| --- | --- |
| `founder@forma.dev` | startup owner — Northstar Labs Pvt Ltd |
| `employer@forma.dev` | employer — Northstar Health |
| `investor@forma.dev` | investor — Zenith Capital |
| `jobseeker@forma.dev` | job seeker (talent profile + skills) |
| `mentor@forma.dev` | mentor (mentor profile) |
| `pending@forma.dev` | unverified user — exercises verify-email / resend |
| `viewer@forma.dev` | startup workspace **viewer** (reads OK, writes 403) |
| `admin@forma.dev` | admin console **super_admin** (MFA enrolled at first `/admin/login`) |
| `admin-manager@forma.dev` / `admin-support@forma.dev` / `admin-analyst@forma.dev` | one admin per other permission level |
| `hiring-admin@` / `hiring-member@` / `hiring-viewer@forma.dev` | employer org admin / member / viewer |
| `rhea@`, `arjun@`, `naina@forma.dev` | extra mentors for a real directory list |
| `angel@`, `seed@forma.dev` | extra investor-firm owners |
| `talent-designer@`, `talent-engineer@`, `talent-ananya@`, `talent-rohan@`, `talent-ishita@`, `talent-kabir@forma.dev` | opted-in job seekers for talent search |
| `startup-member@forma.dev` | startup teammate (member path in startup hiring) |

The seed writes **data**, not migrations — nothing here can leak into production.

---

## 6. Bootstrap and maintenance scripts

All under `backend/scripts/`. Run them from `backend/` with the venv active.

**Dev bootstrap (idempotent, safe to re-run):**

| Script | Purpose |
| --- | --- |
| `seed_dev.py` | demo data — `development` only (see step 5) |
| `bootstrap_community_spaces.py` | default community spaces (slugs already present are kept) |
| `bootstrap_stage_criteria.py` | stage criteria for idea → mature |
| `bootstrap_readiness.py` | readiness checklist definitions (updates by `code`) |
| `bootstrap_decline_reasons.py` | platform offer-decline reasons |
| `bootstrap_support_categories.py` | support ticket categories |

**Production / operations (deliberately not dev-gated):**

| Script | Purpose |
| --- | --- |
| `bootstrap_admin.py create --email … --name …` | create the **first** super admin — refused once any active admin exists. Password comes from a hidden prompt or `FORMA_ADMIN_PASSWORD`; never a CLI argument. There is no public admin sign-up. Further admins are created by a super admin in the console. Both commands are audited with `source_app=cli`. |
| `bootstrap_admin.py reset-mfa --email …` | break-glass: wipe MFA and end admin sessions |
| `expire_verifications.py` | daily cron: expire verifications, update `users.verification` / `organizations.verified_at`, email the applicant, write one `verification.expired` audit event |
| `verify_audit_chain.py [--full]` | verify the admin audit hash chain; exit `0` ok, `1` gaps, `2` failed (cron-friendly) |
| `maintain_files.py` | every ~15 min: recover stuck uploads, honour processing leases, scan, thumbnail, retain/cleanup. Exits non-zero on failures; safe to run overlapping (DB leases + conditional publication). |

Example crontab:

```cron
*/15 * * * * cd /srv/forma/backend && ../.venv/bin/python scripts/maintain_files.py >> /var/log/forma-files.log 2>&1
30 1 * * *   cd /srv/forma/backend && ../.venv/bin/python scripts/expire_verifications.py
0 2 * * *    cd /srv/forma/backend && ../.venv/bin/python scripts/verify_audit_chain.py
```

---

## 7. Environment variables

Backend reads `backend/.env` through `pydantic-settings`. Full annotated list:
`backend/.env.example`; validation rules: `backend/app/core/config.py`. Groups:

| Group | Key variables | Defaults / notes |
| --- | --- | --- |
| Core | `APP_NAME`, `ENVIRONMENT`, `DEBUG`, `API_V1_PREFIX` | `dev`, `/api/v1` |
| Database | `DATABASE_URL` | `sqlite+aiosqlite:///./forma.db`; prod `postgresql+asyncpg://…` |
| Auth | `JWT_SECRET`, `ACCESS_TOKEN_EXPIRE_MINUTES` (15), `REFRESH_TOKEN_EXPIRE_DAYS` (30) | secret min 32 chars |
| Admin console | `ADMIN_JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `ADMIN_ALLOWED_HOSTS`, `TRUSTED_PROXY_IPS`, `ADMIN_ACCESS_TOKEN_EXPIRE_MINUTES`, `ADMIN_SESSION_MAX_HOURS`, `ADMIN_MFA_CHALLENGE_MINUTES`, `ADMIN_SETUP_LINK_HOURS`, `ADMIN_COOKIE_SECURE`, `ADMIN_*_LIMIT` | **In `prod` the app refuses to start** unless the admin secret (≠ user secret), the 32-byte base64 MFA key and `ADMIN_ALLOWED_HOSTS` are set. Admin routes answer 404 on other hosts. |
| Email | `EMAIL_PROVIDER` (`console`/`memory`/`smtp`/`resend`), `EMAIL_FROM`, `SMTP_*`, `RESEND_API_KEY`, `FRONTEND_BASE_URL` | console by default |
| Redis | `REDIS_URL` | empty = in-process fallback |
| CORS | `CORS_ORIGINS` | JSON list or CSV of exact origins |
| Files | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `FILE_SCANNER` (`unconfigured`/`dev_clean`), `FILE_*_TTL_SECONDS`, `FILE_*_LIMIT`, `FILE_RETENTION_HOURS` | all four R2 vars must be set for R2; partial + non-prod falls back to `backend/local_uploads/`. `dev_clean` is forbidden in prod. |
| Rate limits | `LOGIN_*`, `REGISTER_*`, `FORGOT_*`, `VERIFY_*`, `JOB_*`, `APPLICATION_*`, `METRICS_*`, `STAGE_*`, `ANALYTICS_*`, `DATA_ROOM_*`, `FILE_*`, `AUDIT_*`, `SUPPORT_*`, `APPEAL_*`, `REPORT_*`, `CONSENT_*`, `ADMIN_ANALYTICS_*` | all `…_LIMIT` / `…_WINDOW_SECONDS` pairs; sensible defaults |
| Audit | `AUDIT_STATE_MAX_BYTES`, `AUDIT_SEARCH_MAX_DAYS`, `AUDIT_EXPORT_MAX_ROWS`, `AUDIT_EXPORT_MAX_DAYS`, `AUDIT_EXPORT_TTL_DAYS`, `AUDIT_EXPORT_URL_TTL_SECONDS` | exports capped so a CSV stays under the 25 MB file limit |
| Verification / DPDP | `VERIFICATION_VALIDITY_DAYS` (365), `VERIFICATION_SLA_HOURS` (48), `VERIFICATION_RENEWAL_WINDOW_DAYS` (30), `DATA_REQUEST_DUE_DAYS` (30) | |
| AI | `GROQ_API_KEY`, `GROQ_MODEL`, `GEMINI_API_KEY`, `GEMINI_TTS_MODEL`, `GEMINI_TTS_VOICE` | features degrade gracefully when unset |

Frontend: `NEXT_PUBLIC_API_URL` (default `/api/v1`) and `NEXT_PUBLIC_API_PROXY_TARGET`
(default `http://127.0.0.1:8000`). Nothing secret belongs in a `NEXT_PUBLIC_*` variable.

---

## 8. Tests and quality gates

```bash
# backend — venv active, from backend/
pytest                                    # 2,539 tests, SQLite in-memory, no external services
pytest app/tests/test_jobs.py -q           # one module
pytest -k "auth and not admin" -q          # select by name
FORMA_TEST_DATABASE_URL=postgresql+asyncpg://… pytest -q   # same suite on PostgreSQL
ruff check app alembic scripts             # passes
mypy app                                   # passes: 0 errors in 497 files
ruff format --check app alembic scripts    # reports formatting drift (see gaps)
```

Full-suite runs are long (2,539 tests; several minutes to tens of minutes). While iterating,
run the modules you touched; run everything in CI.

> The AI-dependent modules (`langgraph`, `langchain-groq`) are declared in
> `pyproject.toml` but not in `requirements.txt`. If `uvicorn` or `pytest` dies with
> `ModuleNotFoundError: langchain_core`, install them:
> `pip install "langgraph>=1.0" "langchain-groq>=1.0"`.

How `mypy` is configured: `mypy app` type-checks the application and tests; the dev-only
seed script (`scripts/seed_dev.py`) is excluded from the error gate through a
`[[tool.mypy.overrides]]` block in `pyproject.toml`, because it is a fixture generator, not
runtime code. Every other module is checked normally.

Test settings use the memory email sink (`app.services.email_service.SENT_EMAILS`) and a
fresh database per test, so no Postgres/Redis/S3 is needed. `app/tests/conftest.py`
documents the PostgreSQL override; never point it at a real database — the fixtures are
destructive.

```bash
# frontend — from frontend/
npm run lint                               # full repo; passes (0 errors, warnings only)
npm run typecheck                          # tsc --noEmit; passes
npm run build                              # production build; needs network for Google Fonts (see below)
npm run test:jobs                          # and :applicants/:careers/:admin
node --test tests/*.test.cjs               # all frontend client suites (31 tests)
npx next lint --file app/dashboard/page.tsx # lint a single changed file
```

`npm run build` fetches Inter and Plus Jakarta Sans from Google Fonts at build time
(`lib/fonts.ts` → `next/font/google`), so the build machine needs outbound HTTPS to
`fonts.googleapis.com`. In a network-restricted sandbox the build stops with
`` `next/font` error: Failed to fetch `Inter` ``; that is an environment limit, not a code
error. Set `NEXT_FONT_GOOGLE_MOCKED_RESPONSES` or allow the host in CI.

**What a task is "done" means here** (from `AGENTS.md`): code runs, migrations apply up and
down, lint and type checks pass, tests cover happy path + validation + authn + authz, no
secrets/debug prints, endpoints appear in OpenAPI, and the run/verify steps are written down.

---

## 9. Regenerating API types

With the backend running (any reachable host), from `frontend/`:

```bash
npm run gen:api                                        # from http://127.0.0.1:8000/openapi.json
API_URL=http://localhost:8000 npm run gen:api           # explicit host
```

This rewrites `lib/api/schema.d.ts` with `openapi-typescript`. Review the diff before
committing: a schema change usually means one or more components in
`frontend/lib/api/client.ts` need updating too.

---

## 10. Feature map by role

### Startup workspace
Profile with public/private visibility, logo and deck (private files), team directory with
invites and role changes, tasks with labels/comments, milestones, metrics, readiness sign-off,
stage progression with criteria and stage tools, analytics (business / market / journey),
funding rounds, investor hub with visibility settings, data room with NDA + access requests,
mentor discovery → mentorship → sessions → deliverables → agreements → billing, and startup
hiring (jobs, applicants, interviews, offers, talent search, employer page, hiring requests).

### Mentor
Directory profile with expertise/sectors/languages/fee/cadence, availability windows,
mentorship requests, sessions, deliverables, readiness sign-off, agreements, earnings,
session reviews and impact, startup discovery, events.

### Investor
Discovery with filters and saved searches, shortlist, pipeline (deals with stages), offers,
commitments and portfolio, data rooms with NDA + access requests, diligence checklists,
engagement requests and meetings, insights, events, firm profile.

### Job seeker
Job search and company pages, apply, my applications, saved jobs, alerts, interviews,
offers and offer comparison, resume builder with ATS check and AI tailoring, practice
interviews with scoring and video analysis, readiness, startup discovery.

### Employer
Jobs CRUD with fair-hiring fields, applicant pipeline with stages and notes, scorecards and
candidate compare, interviews, offers with decline reasons, hires and onboarding checklists,
hiring requests with approvals, talent search and shortlists, message templates, trust
(verification + appeals), analytics and activity.

### Community
Spaces with membership and moderators, posts (pin/lock/types), nested comments with accepted
answers, reactions/bookmarks/view counts, feed tabs with cursor pagination, polls, AMAs,
events with registration and waitlists, pre-publication scan, reports and moderation.

### Admin console
Separate subdomain policy, separate token secret, MFA (TOTP), permission levels
(`analyst` < `support` < `manager` < `super_admin`), IP allow-list, 10-minute access tokens,
8-hour session cap, first-admin bootstrap CLI. Modules: dashboard, analytics, users,
organizations, verifications (+ expiring), moderation + reports + case detail, appeals,
disputes, fraud + policies, AI quality review queue, support tickets + help articles,
data requests + consents, compliance registers + operations, platform config/flags/settings,
integrations + system status/incidents/alerts, opportunities + matching + fairness,
content + templates, audit log with export and integrity checks, staff, notifications.

---

## 11. API conventions

- REST under `/api/v1`, plural resources, correct verbs and status codes.
- One error shape everywhere:
  ```json
  {"error": {"code": "INVALID_STATE", "message": "…", "details": null}}
  ```
  with stable machine-readable codes the frontend maps to UI messages.
- Pagination on every list: `limit` (capped, usually 1–100) + `offset`, or a cursor for feeds;
  lists return `{items, total, limit, offset}` and whitelisted filters/sorts only.
- Separate `Create` / `Update` / `Read` schemas — no mass assignment, no internal fields
  (hashes, tokens, object keys, signed URLs) in responses.
- Async all the way; no blocking I/O in request handlers. Background work (emails, files,
  scans) goes through `BackgroundTasks` or a maintenance script.
- Idempotency/retry-safety where a retry could duplicate (for example file confirm,
  refresh, alert ack).
- OpenAPI is the contract: it is complete enough to generate the typed frontend client
  (`npm run gen:api`), and every operation carries tags, summaries and response models.
- Two auth audiences: user tokens and admin tokens are different secrets/claims. A user token
  fails on admin routes with 401 and vice versa.
- Admin writes need a `reason` (3–500 chars), count against the shared admin write limit, and
  are audited with actor, target, before/after and outcome (`allowed` / `denied`).

---

## 12. Security model

- **Passwords:** argon2 hashing; 12-character minimum; never logged or returned.
- **Sessions:** short-lived JWT access tokens + rotating refresh tokens stored **hashed**
  server-side; reuse of a rotated token revokes the chain; logout and log-out-everywhere.
- **Email:** 6-digit single-use OTP for verification (10 min, 60 s resend cooldown), single-use
  expiring password reset that revokes all sessions.
- **Authorization:** deny by default. Reusable FastAPI dependencies for roles **plus**
  object-level ownership/membership checks on every record (IDOR/BOLA guarded and tested).
- **Admin:** separate secret, separate session model, TOTP MFA with encrypted secrets,
  host allow-list, trusted-proxy-only forwarded headers, stricter lifetimes, audit on every
  action including denials.
- **Rate limiting:** Redis-backed when `REDIS_URL` is set (in-process fallback), with separate
  IP and account buckets on login/register/verify/forgot and per-endpoint caps elsewhere.
- **Files:** private R2 bucket only, no public URL, signed PUT/GET with short TTLs, kind →
  extension/MIME/size allow-list, container/signature validation, megapixel and image
  re-encode limits, malware-scanner hook that **fails closed** (unconfigured = never
  downloadable), SHA-256, thumbnails with metadata stripped, retention/cleanup job.
- **Data protection:** minimum PII, PII kept out of logs, consent records, data access /
  correction / erasure requests with deadlines (DPDP-aligned), hashed single-use tokens,
  secure cookie flags on the admin refresh cookie.
- **Webhooks & money:** signatures verified before processing, raw events stored,
  idempotent handlers, only provider tokens/last-four digits stored, admin money actions need
  maker/checker. (Billing itself is Step 14 — not built yet, see gaps.)
- **Transport/response:** explicit CORS allow-list with credentials (never `*`), request-ID
  tracing, safe error bodies without internals.

---

## 13. Data model overview

106 tables, UUID primary keys (bigint identity only for append-only log tables), `created_at`
/ `updated_at` everywhere, soft deletes where recovery or audit matters. Grouped by domain:

| Domain | Representative tables |
| --- | --- |
| Identity | `users`, `user_profiles`, `user_roles`, `auth_sessions`, `email_verification_tokens`, `password_reset_tokens`, `login_attempts`, `user_mfa_factors`, `admin_members`, `admin_sessions` |
| Organizations | `organizations`, `organization_members`, `organization_invites`, `startup_profiles`, `talent_profiles`, `mentor_profiles` |
| Startup ops | `milestones`, `tasks`, `task_labels`, `task_comments`, `metrics`, `readiness_items`, `stage_progress`, `market_sizes`, `competitors`, `activity_events` |
| Files & data rooms | `files`, `data_rooms`, `data_room_sections`, `data_room_items`, `data_room_access_requests`, `data_room_nda_acceptances` |
| Hiring | `jobs`, `job_applications`, `application_notes`, `applicant_pipeline_stages`, `scorecards`, `interviews`, `offers`, `offer_decline_reasons`, `hires`, `hire_documents`, `hiring_requests`, `talent_shortlists`, `saved_jobs`, `job_alerts`, `resumes`, `ats_runs`, `practice_sessions` |
| Mentorship | `mentorships`, `availability_windows`, `sessions`, `session_reviews`, `deliverables`, `agreements`, `earnings` |
| Investing | `funding_rounds`, `investor_preferences`, `saved_searches`, `shortlist_entries`, `investor_deals`, `investor_offers`, `commitments`, `portfolio_holdings`, `diligence_checklists`, `engagement_requests`, `meetings` |
| Trust & safety | `verification_requests`, `reports`, `moderation_cases`, `appeals`, `disputes`, `fraud_detections`, `trust_policies`, `blocklists`, `security_alerts`, `support_tickets`, `support_messages`, `help_articles`, `data_requests`, `consents` |
| Admin & platform | `audit_events`, `audit_integrity_checks`, `platform_config`, `feature_flags`, `integration_providers`, `webhook_endpoints`, `system_services`, `system_incidents`, `system_alerts`, `opportunities`, `matching_rules`, `ai_models`, `ai_review_queue`, `platform_content`, `platform_templates` |
| Community | `community_spaces`, `community_memberships`, `community_posts`, `community_comments`, `community_reactions`, `community_bookmarks`, `community_polls`, `community_amas`, `community_notifications`, `events`, `event_registrations` |

Conventions: enums are stored as `VARCHAR` + `CHECK` (`native_enum=False`) so the same models
run on SQLite and Postgres; money is `NUMERIC` with an ISO currency code (default INR), never
float; every schema change is a reversible Alembic revision; `create_all` exists only in test
fixtures.

---

## 14. Project layout

```
.
├── AGENTS.md                  standing rules, security and API standards
├── BUILD_PLAN.md              step-by-step build spec (Steps 0–18)
├── PROGRESS.md                what is ticked off, per step and sub-step
├── backend/
│   ├── app/
│   │   ├── main.py            app factory, middleware, handlers, router mounting
│   │   ├── core/              config, security, permissions, admin deps, logging, errors, TOTP
│   │   ├── db/                Base, async engine and session factory, get_db
│   │   ├── models/            67 model modules → 106 tables
│   │   ├── schemas/           Pydantic v2 request/response models
│   │   ├── services/          business logic (111 modules — no HTTP code)
│   │   ├── routers/           thin HTTP layer (97 modules, 537 paths)
│   │   └── tests/             2,539 tests, in-memory DB, no external services
│   ├── alembic/versions/      83 revisions, 0001 → 0083
│   ├── scripts/               dev seed, bootstraps, maintenance and ops commands
│   ├── docker-compose.yml     Postgres 16 + Redis 7 + Mailpit
│   ├── .env.example           every variable, annotated
│   └── INTEGRATIONS_SYSTEM.md Step 15m: integrations registry + system status
├── frontend/
│   ├── app/                   234 routes: role workspaces, onboarding, community, admin
│   ├── components/            shells, headers, sidebars, UI kit (components/ui), data-room, files
│   ├── lib/
│   │   ├── api/client.ts      single typed client (auth, refresh, retry, errors)
│   │   ├── api/schema.d.ts    generated from the backend OpenAPI
│   │   └── auth-context.jsx   useAuth() + useAdminAuth()
│   ├── styles/forma.css       Warm Bento design tokens
│   ├── tests/                 node:test suites for client behaviour
│   └── next.config.js         /api proxy, redirects
├── database/                  reference SQL only — never executed
├── docs/admin-user-manual/    admin manual PDF + screenshots
└── reports/                   per-role frontend audits + admin sitemap
```

---

## 15. Documentation index

| Document | Read it for |
| --- | --- |
| `README.md` (this file) | setup, operations, conventions |
| `AGENTS.md` | the standing rules: security, API/database standards, definition of done |
| `BUILD_PLAN.md` | the full step plan with "done when" criteria |
| `PROGRESS.md` | current status per step and sub-step (ticked boxes) |
| `backend/README.md` | backend deep-dive: auth endpoints, private files (Step 4) pipeline and limits |
| `backend/INTEGRATIONS_SYSTEM.md` | Step 15m integrations/webhooks/system-status API (22 operations) |
| `frontend/DATA_ROOMS.md` | Steps 9g/9h frontend wiring, behaviour and verification |
| `frontend/REPORT_SUMMARY.md` | summary of the per-role frontend audits |
| `reports/*_FRONTEND_AUDIT.md` | per-role audit for admin, employer, investor, job seeker, mentor, startup |
| `reports/admin-pages-sitemap.md` | every admin route and its purpose |
| `docs/admin-user-manual/ADMIN_USER_MANUAL.pdf` | end-user manual for the admin console (20+ screenshots) |
| `frontend/.agents/` | UI rules and design skills used when building screens |
| `database/schema.sql`, `database/auth_schema.sql` | reference data model derived from the frontend |

---

## 16. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `alembic upgrade head` fails on SQLite at revision `0014` (`No support for ALTER of constraints`) | SQLite cannot alter constraints. Run migrations against PostgreSQL (`DATABASE_URL=postgresql+asyncpg://…`). `pytest` is unaffected. |
| `ModuleNotFoundError: langchain_core` when starting the API or pytest | AI extras are in `pyproject.toml`: `pip install "langgraph>=1.0" "langchain-groq>=1.0"` (or install the project extras). |
| Frontend calls fail with 404/ECONNREFUSED on `/api/v1/*` | The Next proxy target is wrong or the backend is down. Check `NEXT_PUBLIC_API_PROXY_TARGET` and `curl http://127.0.0.1:8000/health`. |
| Browser console shows CORS errors | You bypassed the proxy (`NEXT_PUBLIC_API_URL` pointing at the backend origin). Prefer the same-origin default, or add your exact origin to backend `CORS_ORIGINS`. |
| Login works but every page bounces to `/login` | The role guard found no role or the session expired. `GET /api/v1/users/me` must return `roles`. |
| `/admin/*` returns 404 | `ADMIN_ALLOWED_HOSTS` is set and the request host is not in it — intentional in production. |
| Admin login loops on MFA | Lost authenticator: `python scripts/bootstrap_admin.py reset-mfa --email …`. MFA secrets cannot be decrypted if `MFA_ENCRYPTION_KEY` changed. |
| App refuses to start with `ENVIRONMENT=prod` | Production validation requires `ADMIN_JWT_SECRET` (≠ `JWT_SECRET`), a 32-byte base64 `MFA_ENCRYPTION_KEY`, `ADMIN_ALLOWED_HOSTS`, and R2 + a real `FILE_SCANNER`. |
| Uploads confirm but never become downloadable | `FILE_SCANNER=unconfigured` fails closed by design. Set a real scanner, or `dev_clean` **in development only**. |
| 429 responses under load | Rate limiter working. Set `REDIS_URL` for a shared limiter and raise the relevant `*_LIMIT`. |
| `scripts/seed_dev.py` exits "Refusing to seed" | It only accepts `ENVIRONMENT=development` (not `dev`). |
| Postgres container will not start | Port 5432 already in use by a local Postgres — stop one or remap the port. |

---

## 17. Deployment notes

Not built yet — Step 18. What exists today and what a deployment must add:

**Ready:** 12-factor config through env vars; production validation that refuses unsafe
defaults; health (`/health`) and readiness (`/ready`); JSON structured logs with request IDs;
graceful engine disposal on shutdown; reversible migrations; cron-ready maintenance scripts;
separate admin host policy.

**Still to add (Step 18):** multi-stage non-root Dockerfiles for backend and frontend (none in
the repo yet), CI/CD pipeline, managed Postgres with PITR backups, managed Redis, R2 bucket
policy and CORS, domain + HTTPS + admin subdomain, SPF/DKIM/DMARC and Resend cut-over, error
tracking/monitoring and alerting, load test and restore drill.

**Production checklist (must be true before real users):**

- `ENVIRONMENT=prod`, strong `JWT_SECRET`, different strong `ADMIN_JWT_SECRET`
- `MFA_ENCRYPTION_KEY` (32 random bytes, base64) stored in a secrets manager — rotating it
  invalidates existing MFA enrolments
- `ADMIN_ALLOWED_HOSTS` = admin host only; `TRUSTED_PROXY_IPS` = your load balancer / Next proxy
- `DATABASE_URL` → managed Postgres with `asyncpg`; `REDIS_URL` → managed Redis (Upstash)
- All four `R2_*` set, bucket private, CORS limited to your exact origins, real `FILE_SCANNER`
- `EMAIL_PROVIDER=resend` + verified sending domain; `FRONTEND_BASE_URL` = public origin
- `CORS_ORIGINS` = exact frontend origins, never `*`
- `ADMIN_COOKIE_SECURE=true`
- Run `bootstrap_admin.py create` once, off-box, then rotate the operator's access
- Cron for `maintain_files.py`, `expire_verifications.py`, `verify_audit_chain.py`

---

## Known gaps and honest status

Listed so nobody trusts a green check that isn't there:

- **SQLite migrations:** `alembic upgrade head` on the default SQLite URL stops at revision
  `0013`; revisions `0014+` use `ALTER CONSTRAINT`, which SQLite cannot run. Use PostgreSQL
  for migrations. Tests are unaffected (they build the schema from models).
- **`requirements.txt` vs `pyproject.toml`:** the two dependency lists disagree. The AI
  packages (`langgraph`, `langchain-groq`, plus their `langchain-core` transitive) are only in
  `pyproject.toml`, and `tzdata` is only there too, while `requirements.txt` has no AI entry.
  A plain `pip install -r requirements.txt` therefore produces an app that cannot import.
  This is documented in the install steps but the lists should be unified.
- **Lockfiles vs declared ranges:** `requirements.txt` mostly uses `>=` floors with four
  exact pins (`boto3`, `Pillow`, `cryptography`, `pyotp`), so installs are not reproducible
  across time. Add a compiled lock (e.g. `pip-compile`) before production.
- **`ruff format --check`:** 203 files currently drift. `ruff check`, `mypy app`,
  `npm run lint` and `npm run typecheck` all pass; **formatting is the one gate not yet
  enforced repo-wide**, and reformatting 203 files is a deliberate, separate change.
- **`mypy app`:** passes. The dev-only seed script is excluded via a `pyproject.toml`
  override (it is fixture data, imported by tests only through its `seed_*` helpers), so the
  gate is honest about what it covers.
- **`npm run lint` / `npm run typecheck`:** both pass. Legacy non-TypeScript pages are still
  excluded from `tsc`, so type safety is real only for the `.ts`/`.tsx` part of the app.
- **`npm run build`:** passes, but needs outbound HTTPS to Google Fonts (see above). Two
  legacy admin pages (`/admin/configuration`, `/admin/rubrics`) had broken named-vs-default
  imports and two pages (`/employer/billing`, `/jobseeker/messages`) imported demo modules that
  had been deleted; both are fixed by inlining their demo arrays so the build is green.
- **Full pytest run duration:** 2,539 tests against in-memory SQLite take ~75 minutes here; run
  the modules you touched while iterating and the whole suite in CI.
- **Current suite result:** `2,514 passed, 19 skipped, 6 failed`. The 6 failures are
  pre-existing drift in seeds/specs, not environment errors:
  `test_applicant_pipeline::test_rates_input_limits_and_openapi`,
  `test_applicant_wiring::test_7d_seed_idempotent_and_does_not_overwrite_or_resurrect`
  (asserts 3 seeded applications, seed now creates 4),
  `test_data_room_access::test_public_folder_and_public_documents_visibility_and_hide`,
  `test_data_rooms::test_validation_and_mass_assignment[/documents-post-body7]`,
  `test_startup_hiring::test_startup_hiring_7r_7s_happy_path`,
  `test_startup_hiring::test_startup_hiring_auth_roles_and_permissions`.
  They fail identically on the base commit.
- **`docs/design.md` (Step 0)** is still unticked in `PROGRESS.md`; the reference SQL and
  `BUILD_PLAN.md` decisions were used instead.
- **`node_modules` is not committed** — run `npm ci`.
- **Not built yet:** Step 11 messaging (inboxes are demo/mock), Step 12 notifications & email
  engine (a `status_notification_service` exists, the full notify/outbox/preferences stack does
  not), Step 13 search indexing (basic listing/filter endpoints exist; pg_trgm/tsvector ranking
  does not), Step 14 billing/subscriptions/payouts (billing pages are still demo), Step 16
  final wiring sweep, Step 17 hardening, Step 18 deployment.
- **Step 18 deployment artifacts:** no Dockerfile, no CI config, no monitoring integration in
  the repository yet.
- **Security advisories:** the pinned Next.js 14.2.31 has a known advisory; upgrading is a
  separate, scoped change.
- **Live third-party gates:** real R2 upload/download/CORS, Resend delivery, Groq/Gemini calls
  and Docker Compose-based runs are documented but not exercised by the test suite.

---

License: not specified in this repository. Treat it as proprietary until a license file is
added.
