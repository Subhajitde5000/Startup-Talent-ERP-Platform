"""FastAPI application factory (Step 1 foundation + Step 2 auth)."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.core.config import get_settings
from app.core.exceptions import AppException, error_body
from app.core.logging import RequestIDMiddleware, configure_logging
from app.db.session import engine
from app.routers import (
    admin,
    admin_ai_quality,
    admin_appeals,
    admin_audit,
    admin_community,
    admin_compliance,
    admin_compliance_ops,
    admin_config,
    admin_consents,
    admin_content,
    admin_data_requests,
    admin_disputes,
    admin_fraud,
    admin_help,
    admin_insights,
    admin_integrations,
    admin_matching,
    admin_moderation,
    admin_opportunities,
    admin_policies,
    admin_support,
    admin_system,
    admin_users,
    admin_verifications,
    agreement,
    analytics,
    appeals,
    applicant_pipeline,
    auth,
    availability,
    commitment,
    community_amas,
    community_comments,
    community_feed,
    community_moderation,
    community_posts,
    community_profiles,
    community_reactions,
    community_spaces,
    consents,
    dashboard,
    data_room,
    data_room_access,
    deliverable,
    diligence,
    discovery,
    earning,
    employer_hiring,
    events,
    files,
    funding_round,
    help,
    hires,
    hiring_requests,
    interviews,
    investor_deal,
    investor_directory,
    investor_discovery,
    investor_engagement,
    investor_hub,
    investor_offer,
    investor_search,
    investor_workspace,
    invites,
    job_alerts,
    job_applications,
    job_discovery,
    jobs,
    market,
    mentor,
    mentor_workspace,
    mentorship,
    metrics,
    milestones,
    offers,
    organizations,
    practice,
    public,
    readiness,
    reports,
    resumes,
    saved_jobs,
    scorecards,
    session,
    session_review,
    skills,
    stage,
    startup_profile,
    support,
    talent,
    talent_sourcing,
    task_comments,
    task_labels,
    tasks,
    users,
    verifications,
)

configure_logging()
logger = logging.getLogger("forma")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    yield
    await engine.dispose()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.APP_NAME,
        version="0.2.0",
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url="/redoc",
    )

    app.add_middleware(RequestIDMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    )

    @app.exception_handler(AppException)
    async def _app_exception_handler(_request: Request, exc: AppException) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=error_body(exc.code, exc.message, exc.details),
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=error_body(
                "VALIDATION_ERROR",
                "Request validation failed.",
                jsonable_encoder(exc.errors()),
            ),
        )

    @app.exception_handler(Exception)
    async def _unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error on %s", request.url.path)
        return JSONResponse(
            status_code=500,
            content=error_body("INTERNAL_ERROR", "An unexpected error occurred."),
        )

    @app.get("/health", tags=["health"], summary="Liveness check")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/ready", tags=["health"], summary="Readiness check (database)")
    async def ready() -> dict[str, str]:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return {"status": "ready"}

    app.include_router(data_room.router, prefix=settings.API_V1_PREFIX)
    app.include_router(data_room_access.router, prefix=settings.API_V1_PREFIX)
    app.include_router(files.router, prefix=settings.API_V1_PREFIX)
    app.include_router(files.local_router, prefix=settings.API_V1_PREFIX)
    app.include_router(auth.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_audit.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_users.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_verifications.router, prefix=settings.API_V1_PREFIX)
    # Step 15d: applicant side of verification requests.
    app.include_router(verifications.router, prefix=settings.API_V1_PREFIX)
    # Step 15e: moderation (admin) and user reports.
    app.include_router(admin_moderation.router, prefix=settings.API_V1_PREFIX)
    app.include_router(reports.router, prefix=settings.API_V1_PREFIX)
    # Step 15f: appeals (admin + appellant side) and disputes (admin).
    app.include_router(admin_appeals.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_disputes.router, prefix=settings.API_V1_PREFIX)
    app.include_router(appeals.router, prefix=settings.API_V1_PREFIX)
    # Step 15g: trust policies, rules and blocklists (admin).
    app.include_router(admin_policies.router, prefix=settings.API_V1_PREFIX)
    # Step 15g: fraud detections and security alerts (admin).
    app.include_router(admin_fraud.router, prefix=settings.API_V1_PREFIX)
    # Step 15h: support tickets and help articles (admin, requester, public).
    app.include_router(admin_support.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_help.router, prefix=settings.API_V1_PREFIX)
    app.include_router(support.router, prefix=settings.API_V1_PREFIX)
    app.include_router(help.router, prefix=settings.API_V1_PREFIX)
    # Step 15i: data requests and consent notices (admin) and decisions (user).
    app.include_router(admin_data_requests.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_consents.router, prefix=settings.API_V1_PREFIX)
    app.include_router(consents.router, prefix=settings.API_V1_PREFIX)
    # Step 15j: compliance registers (processing records, vendors, DPIAs).
    app.include_router(admin_compliance.router, prefix=settings.API_V1_PREFIX)
    # Step 15k: compliance operations (incidents, legal holds, trainings, calendar).
    app.include_router(admin_compliance_ops.router, prefix=settings.API_V1_PREFIX)
    # Step 15l: platform configuration (feature flags, platform limits).
    app.include_router(admin_config.router, prefix=settings.API_V1_PREFIX)
    # Step 15m: integrations (providers, webhook endpoints) and system status.
    app.include_router(admin_integrations.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_system.router, prefix=settings.API_V1_PREFIX)
    # Step 15n
    app.include_router(admin_opportunities.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_matching.router, prefix=settings.API_V1_PREFIX)
    # Step 15o
    app.include_router(admin_ai_quality.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_insights.router, prefix=settings.API_V1_PREFIX)
    # Step 15p
    app.include_router(admin_content.router, prefix=settings.API_V1_PREFIX)
    app.include_router(users.router, prefix=settings.API_V1_PREFIX)
    app.include_router(skills.router, prefix=settings.API_V1_PREFIX)
    app.include_router(organizations.router, prefix=settings.API_V1_PREFIX)
    app.include_router(jobs.router, prefix=settings.API_V1_PREFIX)
    app.include_router(job_discovery.router, prefix=settings.API_V1_PREFIX)
    app.include_router(job_applications.router, prefix=settings.API_V1_PREFIX)
    app.include_router(applicant_pipeline.router, prefix=settings.API_V1_PREFIX)
    app.include_router(applicant_pipeline.org_router, prefix=settings.API_V1_PREFIX)
    # Step 7e: scorecard templates, applicant scores and compare.
    app.include_router(scorecards.router, prefix=settings.API_V1_PREFIX)
    app.include_router(scorecards.scores_router, prefix=settings.API_V1_PREFIX)
    app.include_router(scorecards.compare_router, prefix=settings.API_V1_PREFIX)
    # Step 7f: interviews (nested schedule path, org lifecycle, flat
    # respond, candidate view).
    app.include_router(interviews.application_router, prefix=settings.API_V1_PREFIX)
    app.include_router(interviews.org_router, prefix=settings.API_V1_PREFIX)
    app.include_router(interviews.flat_router, prefix=settings.API_V1_PREFIX)
    app.include_router(interviews.candidate_router, prefix=settings.API_V1_PREFIX)
    # Step 7g: job offers (nested create, org list, flat offer lifecycle,
    # candidate view, decline reasons).
    app.include_router(offers.application_router, prefix=settings.API_V1_PREFIX)
    app.include_router(offers.org_router, prefix=settings.API_V1_PREFIX)
    app.include_router(offers.offer_router, prefix=settings.API_V1_PREFIX)
    app.include_router(offers.candidate_router, prefix=settings.API_V1_PREFIX)
    app.include_router(offers.reasons_router, prefix=settings.API_V1_PREFIX)
    # Step 7h: hires, onboarding checklist, hire documents and org
    # onboarding templates.
    app.include_router(hires.offer_router, prefix=settings.API_V1_PREFIX)
    app.include_router(hires.org_router, prefix=settings.API_V1_PREFIX)
    app.include_router(hires.hire_router, prefix=settings.API_V1_PREFIX)
    app.include_router(hires.document_router, prefix=settings.API_V1_PREFIX)
    # Step 7i: hiring requests (draft -> approve/reject -> convert into
    # a draft job through the server-only jobs.request_id link).
    app.include_router(hiring_requests.org_router, prefix=settings.API_V1_PREFIX)
    app.include_router(hiring_requests.row_router, prefix=settings.API_V1_PREFIX)
    app.include_router(startup_profile.router, prefix=settings.API_V1_PREFIX)
    app.include_router(milestones.router, prefix=settings.API_V1_PREFIX)
    app.include_router(funding_round.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_search.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_deal.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_offer.router, prefix=settings.API_V1_PREFIX)
    app.include_router(commitment.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_engagement.router, prefix=settings.API_V1_PREFIX)
    app.include_router(diligence.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_workspace.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_hub.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_directory.router, prefix=settings.API_V1_PREFIX)
    app.include_router(investor_discovery.router, prefix=settings.API_V1_PREFIX)
    # Step 7l: employer hiring dashboard, analytics and activity (read-only).
    app.include_router(employer_hiring.router, prefix=settings.API_V1_PREFIX)
    # Step 7m: job-seeker saved jobs and alerts (flat, seeker-owned routes).
    app.include_router(saved_jobs.router, prefix=settings.API_V1_PREFIX)
    app.include_router(job_alerts.router, prefix=settings.API_V1_PREFIX)
    # Step 7n/7o: job-seeker resume builder, ATS check, and AI tailoring.
    app.include_router(resumes.router, prefix=settings.API_V1_PREFIX)
    # Step 7p/7q: job-seeker practice interviews and scoring.
    app.include_router(practice.router, prefix=settings.API_V1_PREFIX)
    app.include_router(tasks.router, prefix=settings.API_V1_PREFIX)
    app.include_router(readiness.router, prefix=settings.API_V1_PREFIX)
    # Step 8f: mentor sign-off through the mentorship it comes from.
    app.include_router(readiness.mentorship_router, prefix=settings.API_V1_PREFIX)
    app.include_router(metrics.router, prefix=settings.API_V1_PREFIX)
    app.include_router(invites.router, prefix=settings.API_V1_PREFIX)
    app.include_router(talent.router, prefix=settings.API_V1_PREFIX)
    # Step 7j: employer-side sourcing (search, shortlists, outreach) & candidate invitations.
    app.include_router(talent_sourcing.org_router, prefix=settings.API_V1_PREFIX)
    app.include_router(talent_sourcing.shortlist_router, prefix=settings.API_V1_PREFIX)
    app.include_router(talent_sourcing.candidate_router, prefix=settings.API_V1_PREFIX)
    app.include_router(mentor_workspace.router, prefix=settings.API_V1_PREFIX)
    app.include_router(mentor.router, prefix=settings.API_V1_PREFIX)
    # Step 8a: the read-only mentor directory (/mentors) and per-startup
    # suggestions. Same service as /mentor-profile, separate path space.
    app.include_router(mentor.directory_router, prefix=settings.API_V1_PREFIX)
    app.include_router(mentor.org_router, prefix=settings.API_V1_PREFIX)
    # Step 8b: mentorship requests. `org_router` carries the org-scoped
    # create (POST /organizations/{id}/mentorships) in house style.
    app.include_router(mentorship.router, prefix=settings.API_V1_PREFIX)
    app.include_router(mentorship.org_router, prefix=settings.API_V1_PREFIX)
    app.include_router(mentorship.mentor_router, prefix=settings.API_V1_PREFIX)
    # Step 8c: mentor weekly availability + the bookable-slot read.
    app.include_router(availability.router, prefix=settings.API_V1_PREFIX)
    app.include_router(availability.public_router, prefix=settings.API_V1_PREFIX)
    # Step 8d: mentoring sessions.
    app.include_router(session_review.router, prefix=settings.API_V1_PREFIX)
    app.include_router(session.router, prefix=settings.API_V1_PREFIX)
    app.include_router(session.mentorship_router, prefix=settings.API_V1_PREFIX)
    # Step 8e: mentor deliverables.
    app.include_router(deliverable.router, prefix=settings.API_V1_PREFIX)
    app.include_router(deliverable.mentorship_router, prefix=settings.API_V1_PREFIX)
    # Step 8g: versioned mentor agreements.
    app.include_router(agreement.router, prefix=settings.API_V1_PREFIX)
    # Step 8h: the mentor's own earnings (read-only).
    app.include_router(earning.router, prefix=settings.API_V1_PREFIX)
    app.include_router(public.router, prefix=settings.API_V1_PREFIX)
    # Step 5h: the startup discovery list. /public/startups (list) and
    # /public/startups/{slug} (detail, in public.py) differ in segment
    # count, so registration order does not matter between them.
    app.include_router(discovery.router, prefix=settings.API_V1_PREFIX)
    # Step 5i/5j: stage summary, history, exit criteria and stage tools.
    app.include_router(stage.router, prefix=settings.API_V1_PREFIX)
    # Steps 5k/5l: business analytics and the market tab.
    app.include_router(analytics.router, prefix=settings.API_V1_PREFIX)
    app.include_router(market.router, prefix=settings.API_V1_PREFIX)
    # Step 5d: task labels and comments. Both use the /organizations
    # prefix, so they sit next to the task routes they extend.
    app.include_router(task_labels.router, prefix=settings.API_V1_PREFIX)
    app.include_router(task_comments.router, prefix=settings.API_V1_PREFIX)
    # Step 5g: the one read-only dashboard summary.
    app.include_router(dashboard.router, prefix=settings.API_V1_PREFIX)
    # Step 10a-10d: community spaces, posts, comments, reactions; the admin
    # console manages the spaces (reference data).
    app.include_router(community_spaces.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_community.router, prefix=settings.API_V1_PREFIX)
    app.include_router(community_posts.router, prefix=settings.API_V1_PREFIX)
    app.include_router(community_comments.router, prefix=settings.API_V1_PREFIX)
    app.include_router(community_reactions.router, prefix=settings.API_V1_PREFIX)
    # Step 10e: feed tabs and trending tags.
    app.include_router(community_feed.router, prefix=settings.API_V1_PREFIX)
    # Step 10g/10h: compose scan, moderation actions, reported queues.
    app.include_router(community_moderation.router, prefix=settings.API_V1_PREFIX)
    app.include_router(admin_community.reported_router, prefix=settings.API_V1_PREFIX)
    # Step 10i-10k: AMAs with RSVPs; events with registrations.
    app.include_router(community_amas.router, prefix=settings.API_V1_PREFIX)
    app.include_router(events.router, prefix=settings.API_V1_PREFIX)
    # Community user profiles: posts, followers and following.
    app.include_router(community_profiles.router, prefix=settings.API_V1_PREFIX)
    return app


app = create_app()
