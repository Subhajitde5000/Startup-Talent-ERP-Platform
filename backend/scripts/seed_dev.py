"""Dev-only seed: demo accounts (Step 2) + profile/skills/readiness (Step 3).

Run (from backend/):

    ../.venv/bin/python scripts/seed_dev.py

- Refuses to run unless ENVIRONMENT=development — never use this in production.
- Idempotent: existing accounts keep their values; profile fields are only
  filled where still empty, skills/readiness rows are inserted if missing.
- All seeded accounts share one dev password (printed at the end) and are
  email-verified except `pending@forma.dev`, which exists to exercise the
  verify-email / resend flow.

This replaces the old inline demo behaviour: the wired Step 3 pages stay
populated in development without any seed data living in migrations. The
demo records that used to live inline on the founder profile, readiness
and settings pages now live here.
"""

from __future__ import annotations

import asyncio
import calendar
import hashlib
import re
import secrets
import sys
import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path

# Allow `python scripts/seed_dev.py` from backend/ without installing the pkg.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import func, select  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db.session import async_session_factory, engine  # noqa: E402
from app.models.activity import ActivityEvent  # noqa: E402
from app.models.agreement import (  # noqa: E402
    AgreementCadence,
    AgreementSide,
    AgreementStatus,
    AgreementType,
    MentorAgreement,
)
from app.models.analytics import StartupCompetitor, StartupMarketSize  # noqa: E402
from app.models.availability import AvailabilitySlot  # noqa: E402
from app.models.commitment import (  # noqa: E402
    Commitment,
    CommitmentStatus,
    PortfolioHolding,
)
from app.models.deliverable import DeliverableStatus, MentorDeliverable  # noqa: E402
from app.models.diligence import (  # noqa: E402
    InvestorDiligenceChecklist,
    InvestorDiligenceItem,
)
from app.models.earning import EarningStatus, MentorEarning  # noqa: E402
from app.models.funding_round import (  # noqa: E402
    FundingRound,
    FundingRoundType,
    InstrumentType,
    RoundStatus,
)
from app.models.investor_deal import InvestorDeal, PipelineStage  # noqa: E402
from app.models.investor_engagement import (  # noqa: E402
    InvestorEngagementRequest,
    InvestorMeeting,
    MeetingStatus,
    MeetingType,
    RequestKind,
    RequestStatus,
)
from app.models.investor_offer import InvestorOffer, OfferStatus  # noqa: E402
from app.models.investor_search import (  # noqa: E402
    InvestorPreference,
    InvestorType,
    SavedSearch,
    ShortlistEntry,
    ShortlistStatus,
)
from app.models.job import Job, JobStatus  # noqa: E402
from app.models.mentorship import (  # noqa: E402
    BUSY_STATUSES,
    Mentorship,
    MentorshipStatus,
)
from app.models.metric import MetricKey, MetricSource, StartupMetric  # noqa: E402
from app.models.milestone import Milestone  # noqa: E402
from app.models.organization import (  # noqa: E402
    MemberStatus,
    Organization,
    OrganizationInvite,
    OrganizationMember,
    OrgRole,
    OrgType,
)
from app.models.profile import Skill, UserReadiness  # noqa: E402
from app.models.readiness import (  # noqa: E402
    ReadinessCriterion,
    ReadinessStatus,
    StartupReadiness,
)
from app.models.session import (  # noqa: E402
    AttendeeRole,
    MentoringSession,
    SessionAttendee,
    SessionStatus,
)
from app.models.session_review import SessionReview  # noqa: E402
from app.models.stage import StageToolProgress, ToolStatus  # noqa: E402
from app.models.startup import (  # noqa: E402
    ProfileVisibility,
    StartupProfile,
    StartupStage,
)
from app.models.talent import MentorProfile, TalentProfile, TalentProfileSkill, WorkMode  # noqa: E402
from app.models.task import Task, TaskPriority, TaskStatus  # noqa: E402
from app.models.task_label import TaskLabel, TaskLabelLink  # noqa: E402
from app.models.user import AccountStatus, ReviewState, User, UserRole, UserRoleRow  # noqa: E402
from app.services import (
    session_review_service,  # noqa: E402
    stage_service,  # noqa: E402
)

DEV_PASSWORD = "Forma-Dev-2026!"

# Step 3 demo profile records (moved out of the wired pages' inline data).
# Only applied where the field is still NULL, so dev edits are never clobbered.
STEP3_PROFILE_FIELDS: dict[str, dict[str, object]] = {
    "founder@forma.dev": {
        "handle": "aarav_sharma",
        "headline": "Founder & Chief Executive Officer",
        "bio": (
            "Founder & CEO building cross-border GST invoicing and treasury tooling "
            "for fast-growing Indian software startups. Previously led corporate "
            "disbursements product pods at Razorpay."
        ),
        "founder_vision": (
            "Indian B2B SaaS startups compete on global stages while their back-office "
            "banking infrastructure is bogged down by manual reconciliation and slow "
            "remittances. We are automating this entire treasury workflow from code to bank."
        ),
        "education": "B.Tech in Computer Science, IIT Bombay (2018)",
        "prior_role": "Ex-Lead Product Manager @ Razorpay (Disbursements)",
        "din_number": "DIN: 08942119",
        "phone": "+91 98230 44102",
        "region": "Pune & Bengaluru, India",
        "avatar_initials": "AS",
        "linkedin_url": "https://linkedin.com/in/aarav-sharma-dev",
        "twitter_url": "https://x.com/aarav_sharma_dev",
        "github_url": "https://github.com/aarav-sharma",
        "website_url": "https://aaravsharma.dev",
        "profile_public": True,
        "allow_outreach": True,
    },
    "mentor@forma.dev": {
        "handle": "meera_iyer",
        "headline": "Senior Technology Architect & Mentor",
        "bio": "15+ years building distributed systems; mentors early-stage teams on architecture and scale.",
        "phone": "+91 98450 11223",
        "region": "Bengaluru, India",
        "avatar_initials": "MI",
        "profile_public": True,
        "allow_outreach": True,
    },
    "investor@forma.dev": {
        "handle": "rohan_kapoor",
        "headline": "Partner, Early-Stage SaaS Investing",
        "bio": "Writes first cheques into Indian B2B SaaS; ex-founder and ex-operator.",
        "phone": "+91 98210 44556",
        "region": "Mumbai, India",
        "avatar_initials": "RK",
        "profile_public": True,
        "allow_outreach": True,
    },
    "jobseeker@forma.dev": {
        "handle": "priya_nair",
        "phone": "+91 99001 22334",
        "region": "Kochi, India (Open to Remote)",
        "avatar_initials": "PN",
        "profile_public": True,
        "allow_outreach": True,
    },
    "employer@forma.dev": {
        "handle": "vikram_singh",
        "headline": "Head of Talent Acquisition",
        "phone": "+91 98190 55667",
        "region": "Hyderabad, India",
        "avatar_initials": "VS",
        "profile_public": True,
        "allow_outreach": True,
    },
}

# Read-only skills catalog (Step 3 part 6; POST /skills is admin/Step 7).
STEP3_SKILLS: list[tuple[str, str | None]] = [
    ("Python", "Engineering"),
    ("JavaScript", "Engineering"),
    ("TypeScript", "Engineering"),
    ("React", "Engineering"),
    ("Next.js", "Engineering"),
    ("Node.js", "Engineering"),
    ("Go", "Engineering"),
    ("Java", "Engineering"),
    ("Rust", "Engineering"),
    ("PostgreSQL", "Engineering"),
    ("MySQL", "Engineering"),
    ("Redis", "Engineering"),
    ("AWS", "Engineering"),
    ("GCP", "Engineering"),
    ("Docker", "Engineering"),
    ("Kubernetes", "Engineering"),
    ("GraphQL", "Engineering"),
    ("REST APIs", "Engineering"),
    ("System Design", "Engineering"),
    ("Microservices", "Engineering"),
    ("Product Strategy", "Product"),
    ("Roadmapping", "Product"),
    ("User Research", "Product"),
    ("A/B Testing", "Product"),
    ("PRD Writing", "Product"),
    ("Figma", "Design"),
    ("UI/UX Design", "Design"),
    ("Design Systems", "Design"),
    ("Prototyping", "Design"),
    ("Wireframing", "Design"),
    ("Data Analysis", "Data"),
    ("Machine Learning", "Data"),
    ("SQL", "Data"),
    ("Data Visualization", "Data"),
    ("Excel", "Data"),
    ("Digital Marketing", "Marketing"),
    ("SEO", "Marketing"),
    ("Content Writing", "Marketing"),
    ("Growth Marketing", "Marketing"),
    ("Brand Strategy", "Marketing"),
    ("Sales", "Sales"),
    ("Business Development", "Sales"),
    ("Negotiation", "Sales"),
    ("Enterprise Sales", "Sales"),
    ("Fundraising", "Finance"),
    ("Financial Modeling", "Finance"),
    ("Cap Table Management", "Finance"),
    ("Unit Economics", "Finance"),
    ("Recruiting", "People"),
    ("People Operations", "People"),
    ("Onboarding", "People"),
    ("Public Speaking", "Communication"),
    ("Technical Writing", "Communication"),
    ("Cross-functional Leadership", "Leadership"),
    ("OKRs", "Leadership"),
]

# Demo resume/practice scores (Steps 4/5 will compute real ones later).
STEP3_READINESS_DEMO = {"resume_score": 65, "practice_score": 70}

# Step 3b/3c demo rows: one organisation per founding account, a talent
# profile for the jobseeker and a mentor profile for the mentor — the exact
# records the wired profile/team pages hydrate from.
STEP3_ORGS: list[tuple[str, str, str, str]] = [
    # (owner email, org name, type, city)
    ("founder@forma.dev", "Northstar Labs Pvt Ltd", "startup", "Pune, India"),
    ("employer@forma.dev", "Northstar Health", "employer", "Hyderabad, India"),
    ("investor@forma.dev", "Zenith Capital", "investor_firm", "Mumbai, India"),
]

STEP3B_TALENT = {
    "email": "jobseeker@forma.dev",
    "headline": "Senior Product Designer & Design Systems Lead",
    "summary": (
        "Product designer with 6.5 years across B2B SaaS and consumer apps. "
        "Led design systems at SaaSify Studio; now open to senior IC roles with "
        "remote-friendly teams."
    ),
    "total_experience_yrs": 6.5,
    "current_location": "Bengaluru, India (Open to Remote & Hybrid)",
    "preferred_mode": WorkMode.hybrid,
    "salary_expectation": 2400000,
    "skills": ["Figma", "Design Systems", "UI/UX Design", "Prototyping", "User Research"],
}

STEP3B_MENTOR = {
    "email": "mentor@forma.dev",
    "headline": "Senior Technology Architect & Distributed Systems Specialist",
    "bio": (
        "15+ years designing distributed systems at scale; mentors early-stage "
        "teams on architecture, reliability and platform decisions."
    ),
    "expertise": [
        "System Design",
        "Distributed Systems",
        "Architecture Review",
        "Technical Mentorship",
    ],
    "sectors": ["SaaS", "Infrastructure", "Fintech"],
    "languages": ["English", "Hindi", "Bengali"],
    "hourly_fee": 6500,
    "cadence": "Next 2 weeks",
}

# Step 8a demo mentors (moved out of the wired mentor directory's inline
# `mentors` array). Only the fields the directory card and detail page
# render: expertise/sectors/languages are JSON lists, and no stage attribute
# exists yet (8a plan D-1), so none is invented here.

# Steps 8b/8c/8d demo records. One open mentorship for the first two
# mentors (so the requests page shows both an accepted and a pending row),
# a weekly availability template for each, and one upcoming session on the
# active pair. Emails must match STEP8A_MENTORS above.
STEP8BCD_MENTORSHIPS: list[dict[str, object]] = [
    {
        "email": "rhea@forma.dev",
        "status": "active",
        "goal": "Sharpen pricing and build a repeatable go-to-market motion.",
        "needs": ["pricing", "go-to-market"],
        "cadence": "Fortnightly",
        "fee_amount": Decimal("3000.00"),
        "started_days_ago": 40,
        "availability": [(1, 16, 18), (3, 16, 18)],
        "next_topic": "Go-to-market and pricing",
        "next_in_days": 5,
    },
    {
        "email": "arjun@forma.dev",
        "status": "requested",
        "goal": "Help us think through hiring our first two engineers.",
        "needs": ["hiring", "product"],
        "cadence": "Weekly",
        "fee_amount": Decimal("4500.00"),
        "started_days_ago": 0,
        "availability": [(2, 11, 13)],
        "next_topic": "",
        "next_in_days": 0,
    },
]

# Step 8e demo deliverables on the ACTIVE mentorship, one per status the UI
# renders differently, so the pages are not empty on a fresh database.
STEP8E_DELIVERABLES: list[dict[str, object]] = [
    {
        "title": "Draft the pricing page",
        "description": "Three tiers with the middle one highlighted, plus a comparison table.",
        "status": "in_progress",
        "due_in_days": 6,
        "evidence": None,
    },
    {
        "title": "One-page go-to-market summary",
        "description": "Positioning, ICP and the first two channels, on one page.",
        "status": "submitted",
        "due_in_days": 2,
        "evidence": "Draft shared in the shared folder; looking for feedback on the ICP.",
    },
    {
        "title": "Competitor teardown",
        "description": "Five competitors, pricing and positioning side by side.",
        "status": "accepted",
        "due_in_days": -14,
        "evidence": "Teardown delivered and reviewed.",
    },
]

STEP8A_MENTORS: list[dict[str, object]] = [
    {
        "email": "rhea@forma.dev",
        "display_name": "Rhea Mukherjee",
        "handle": "rhea_mukherjee",
        "region": "Kolkata, India",
        "headline": "Go-to-market advisor · 2 exits",
        "bio": (
            "I work with early-stage founders to shape a clear go-to-market "
            "strategy, validate pricing and build an investor-ready story. My "
            "approach is structured, candid and focused on practical next steps."
        ),
        "expertise": ["Go-to-market", "Fundraising", "SaaS"],
        "sectors": ["Fintech", "B2B SaaS"],
        "languages": ["English", "Bengali", "Hindi"],
        "years_experience": 14,
        "hourly_fee": 3000,
        "cadence": "Weekly",
        "rating": 4.9,
        "sessions_completed": 140,
        "is_verified": True,
    },
    {
        "email": "arjun@forma.dev",
        "display_name": "Arjun Mehta",
        "handle": "arjun_mehta",
        "region": "Bengaluru, India",
        "headline": "Former CTO · 1 successful exit",
        "bio": (
            "I help technical founders move from prototype to a resilient "
            "product with a clear engineering roadmap and a high-trust early team."
        ),
        "expertise": ["Technology", "Product", "Hiring"],
        "sectors": ["SaaS", "Marketplace"],
        "languages": ["English", "Hindi"],
        "years_experience": 18,
        "hourly_fee": 4500,
        "cadence": "Fortnightly",
        "rating": 4.8,
        "sessions_completed": 215,
        "is_verified": True,
    },
    {
        "email": "naina@forma.dev",
        "display_name": "Naina Roy",
        "handle": "naina_roy",
        "region": "Mumbai, India",
        "headline": "Finance operator · 12 startups advised",
        "bio": (
            "I support founders with unit economics, runway planning and "
            "financial models that are clear to both teams and investors."
        ),
        "expertise": ["Finance", "Fundraising", "Operations"],
        "sectors": ["Fintech", "Climate"],
        "languages": ["English", "Hindi", "Marathi"],
        "years_experience": 11,
        "hourly_fee": 0,
        "cadence": "Monthly",
        "rating": 5.0,
        "sessions_completed": 98,
        "is_verified": False,
    },
]

# Step 5a demo startup profile (moved out of the wired startup-profile
# page's inline seed data). Visibility is public so /public/startups/{slug}
# serves it in development. Fill-only: never overwrites an existing row.
STEP5A_STARTUP_PROFILE: dict[str, object] = {
    "tagline": "Making financial operations effortless for growing businesses.",
    "stage": StartupStage.prototype,
    "sector": "B2B SaaS",
    "business_model": "B2B SaaS · SaaS Subscription",
    "problem": (
        "Small businesses make high-stakes decisions with fragmented financial "
        "data and outdated spreadsheets."
    ),
    "solution": (
        "A single live workspace that connects accounts, forecasts runway, and "
        "turns financial signals into clear next steps."
    ),
    "market": "SMB finance software · India first",
    "profile_visibility": ProfileVisibility.public,
    "legal_entity": "Private Limited (Pvt Ltd)",
    "demo_url": "https://app.northstarlabs.example",
    "actively_raising": "Yes — currently raising",
    "target_raise": "₹1.5 Crores (~$180k)",
    "funding_status": "Bootstrapped (Founder Funded)",
    "pitch_deck_url": "https://northstarlabs.example/deck",
    "dpiit_status": "Applied / In Review with DPIIT",
    "ecosystem_goals": ["Raise Seed Funding", "Find Specialized Mentors"],
}

# Step 5b demo milestones (moved out of the wired tasks page's inline demo
# data). Owners are real active members of the founder's organisation.
# Fill-only: never overwrites an existing row (idempotent by name).
STEP5B_MILESTONES: list[dict[str, object]] = [
    {
        "name": "MVP test launch",
        "description": "Ship the MVP to the first cohort of test users.",
        "target_date": date(2026, 11, 20),
        "status": "on_track",
        "progress": 0,
        "owner": "founder@forma.dev",
    },
    {
        "name": "Investor readiness",
        "description": "Deck, data room and metrics ready before the raise.",
        "target_date": date(2026, 12, 15),
        "status": "at_risk",
        "progress": 0,
        "owner": "mentor@forma.dev",
    },
]

# Step 9a demo funding rounds (moved out of the wired rounds page's inline
# demo data). `committed_amount` is written directly here so the dev UI
# shows a non-zero progress bar exactly like the old demo did; in 9a the
# API keeps committed_amount server-only (starts at 0) and only 9i/9j will
# ever write it through the app. Fill-only: a round with the same name in
# the founder's org is never duplicated.
STEP9A_ROUNDS: list[dict[str, object]] = [
    {
        "name": "Pre-seed Round",
        "round_type": FundingRoundType.pre_seed,
        "target_amount": Decimal("25000000.00"),
        "committed_amount": Decimal("8000000.00"),
        "currency": "INR",
        "pre_money_valuation": Decimal("80000000.00"),
        "instrument": InstrumentType.equity,
        "status": RoundStatus.open,
        "opens_on": date(2026, 10, 10),
        "closes_on": date(2027, 3, 31),
        "min_raise": Decimal("15000000.00"),
        "min_ticket": Decimal("1000000.00"),
    },
    {
        "name": "Seed Round",
        "round_type": FundingRoundType.seed,
        "target_amount": Decimal("50000000.00"),
        "committed_amount": Decimal("0"),
        "currency": "INR",
        "pre_money_valuation": None,
        "instrument": InstrumentType.safe,
        "status": RoundStatus.draft,
        "opens_on": None,
        "closes_on": date(2027, 6, 30),
        "min_raise": None,
        "min_ticket": None,
    },
]

# Step 5c demo tasks (moved out of the wired board's inline demo data).
# `due_offset` is relative to the day the seed runs, so the board never shows
# a uniformly-overdue board just because time moved on. Fill-only: a task
# with the same title in the founder's org is never duplicated.
# `assignee` is a seed email; `milestone` matches a STEP5B_MILESTONES name.
STEP5C_TASKS: list[dict[str, object]] = [
    {
        "title": "Finalize pricing model",
        "description": "Align the pricing tiers with what we have learned from customer interviews.",
        "status": TaskStatus.in_progress,
        "priority": TaskPriority.high,
        "due_offset": -3,
        "assignee": "founder@forma.dev",
        "milestone": "MVP test launch",
    },
    {
        "title": "Review customer interview notes",
        "description": "Summarize the recurring pain points and share with the team.",
        "status": TaskStatus.todo,
        "priority": TaskPriority.medium,
        "due_offset": 2,
        "assignee": "mentor@forma.dev",
        "milestone": "MVP test launch",
    },
    {
        "title": "Update pitch deck traction slide",
        "description": "Refresh the latest MRR and customer numbers.",
        "status": TaskStatus.in_review,
        "priority": TaskPriority.urgent,
        "due_offset": 0,
        "assignee": "founder@forma.dev",
        "milestone": "Investor readiness",
    },
    {
        "title": "Ship onboarding improvements",
        "description": "Improve first-run experience for new test users.",
        "status": TaskStatus.todo,
        "priority": TaskPriority.medium,
        "due_offset": 6,
        "assignee": "mentor@forma.dev",
        "milestone": "MVP test launch",
    },
    {
        "title": "Run five usability sessions",
        "description": "Complete five moderated sessions and capture feedback.",
        "status": TaskStatus.done,
        "priority": TaskPriority.high,
        "due_offset": -6,
        "assignee": "mentor@forma.dev",
        "milestone": "MVP test launch",
    },
    {
        "title": "Confirm mentor review session",
        "description": "Prepare checklist and questions before the next review.",
        "status": TaskStatus.todo,
        "priority": TaskPriority.low,
        "due_offset": 3,
        "assignee": "founder@forma.dev",
        "milestone": "Investor readiness",
    },
    {
        "title": "Prepare beta release notes",
        "description": "Draft release notes for the first external beta.",
        "status": TaskStatus.blocked,
        "priority": TaskPriority.low,
        "due_offset": 9,
        "assignee": "employer@forma.dev",
        "milestone": "MVP test launch",
    },
]

# Step 5d demo labels (moved out of the tasks page's inline demo pills).
# Fill-only by name: a label the dev renamed is never recreated, and the
# task wiring below only runs for tasks that exist.
STEP5D_LABELS: list[dict[str, object]] = [
    {"name": "Backend", "color": "#4A5568"},
    {"name": "Design", "color": "#B8955A"},
    {"name": "Customer research", "color": "#2E7D5B"},
    {"name": "Go-to-market", "color": "#B7791F"},
    {"name": "Investor", "color": "#0F1B2D"},
]

# task title -> label names it carries once both exist.
STEP5D_TASK_LABELS: dict[str, list[str]] = {
    "Finalize pricing model": ["Go-to-market", "Investor"],
    "Review customer interview notes": ["Customer research"],
    "Update pitch deck traction slide": ["Investor"],
    "Ship onboarding improvements": ["Design"],
    "Prepare beta release notes": ["Backend"],
}

# Step 5f demo readiness: the founder's org starts with two signed-off
# criteria, one awaiting review and one rejected, so /startup/readiness
# shows every badge state in development. Keyed by criterion code; the
# criteria themselves come from scripts/bootstrap_readiness.py. Fill-only.
STEP5F_READINESS: list[dict[str, object]] = [
    {"code": "pitch_deck_summary", "status": ReadinessStatus.signed_off},
    {"code": "business_model_economics", "status": ReadinessStatus.signed_off},
    {"code": "financial_projections", "status": ReadinessStatus.submitted},
    {
        "code": "cap_table_legal",
        "status": ReadinessStatus.rejected,
        "notes": "Cap table is missing the 2025 advisor grant.",
    },
]

# Step 5i/5j demo stage tools (moved out of the stage page's inline demo
# strings). The founder's org sits at `prototype` (STEP5A_STARTUP_PROFILE),
# so the tools seeded are that stage's, plus one idea-stage row so the
# overview grid shows a mix of done / in-progress / not-started. Keyed by
# (stage, tool_key); the vocabulary itself lives in
# stage_service.TOOL_SPEC, so a renamed key is simply skipped here rather
# than breaking the seed. Fill-only: an existing row is never overwritten.
STEP5IJ_TOOLS: list[dict[str, object]] = [
    {
        "stage": StartupStage.prototype,
        "tool_key": "roadmap_sprint_board",
        "status": ToolStatus.done,
        "progress": 100,
        "notes": "Sprint 14 closed; MVP scope locked with the design team.",
    },
    {
        "stage": StartupStage.prototype,
        "tool_key": "prototype_feedback_log",
        "status": ToolStatus.in_progress,
        "progress": 60,
        "notes": "Six tester sessions logged; two recurring complaints to fix.",
    },
    {
        "stage": StartupStage.prototype,
        "tool_key": "user_testing_tracker",
        "status": ToolStatus.in_progress,
        "progress": 35,
        "notes": "Three of eight testers recruited.",
    },
    {
        "stage": StartupStage.prototype,
        "tool_key": "grants_incubators",
        "status": ToolStatus.not_started,
        "progress": 0,
        "notes": None,
    },
    {
        "stage": StartupStage.idea,
        "tool_key": "idea_canvas",
        "status": ToolStatus.done,
        "progress": 100,
        "notes": "Canvas v3 reviewed with a mentor.",
    },
    {
        "stage": StartupStage.idea,
        "tool_key": "interview_tracker",
        "status": ToolStatus.done,
        "progress": 100,
        "notes": "14 customer interviews logged and themed.",
    },
]

# Step 5e demo metrics: six months for the founder's org so the analytics
# Overview/Journey tabs have a real trend in development. (key, months ago,
# value, unit, currency, source). `months ago` counts back from the current
# month's end. Values are the ones the page used to hard-code, now stored
# where the API can serve them. Fill-only: an existing (key, period) wins.
STEP5E_METRICS: list[tuple[str, int, str, str | None, str | None, MetricSource]] = [
    ("mrr", 5, "320000", "INR", "INR", MetricSource.startup_reported),
    ("mrr", 4, "340000", "INR", "INR", MetricSource.startup_reported),
    ("mrr", 3, "360000", "INR", "INR", MetricSource.startup_reported),
    ("mrr", 2, "400000", "INR", "INR", MetricSource.startup_reported),
    ("mrr", 1, "430000", "INR", "INR", MetricSource.startup_reported),
    ("mrr", 0, "480000", "INR", "INR", MetricSource.startup_reported),
    ("burn", 5, "310000", "INR", "INR", MetricSource.startup_reported),
    ("burn", 4, "305000", "INR", "INR", MetricSource.startup_reported),
    ("burn", 3, "300000", "INR", "INR", MetricSource.startup_reported),
    ("burn", 2, "295000", "INR", "INR", MetricSource.startup_reported),
    ("burn", 1, "290000", "INR", "INR", MetricSource.startup_reported),
    ("burn", 0, "285000", "INR", "INR", MetricSource.startup_reported),
    ("customers", 3, "45", None, None, MetricSource.startup_reported),
    ("customers", 1, "63", None, None, MetricSource.startup_reported),
    ("customers", 0, "76", None, None, MetricSource.startup_reported),
    ("runway_months", 0, "9", None, None, MetricSource.startup_reported),
    ("growth_mom", 0, "11.6", "%", None, MetricSource.startup_reported),
    ("headcount", 0, "8", None, None, MetricSource.startup_reported),
    # One verified row so /startup/analytics shows the "Mentor verified"
    # source label without any client being able to set it.
    ("arr", 2, "3840000", "INR", "INR", MetricSource.mentor_verified),
]

# Step 5k: the Business tab's demo numbers, moved out of the page's inline
# sample arrays. Same shape as STEP5E_METRICS and the same fill-only rule,
# so re-running the seed never rewrites a value a person edited.
# Chosen so the derived figures are all real: LTV:CAC 5.0x, payback ~4.2
# months, and a funnel that narrows the way a sales pipeline really does.
STEP5K_METRICS: list[tuple[str, int, str, str | None, str | None]] = [
    ("churn_rate", 0, "2.4", "%", None),
    ("cac", 0, "8400", "INR", "INR"),
    ("ltv", 0, "42000", "INR", "INR"),
    ("nrr", 0, "108", "%", None),
    ("arpc", 0, "3810", "INR", "INR"),
    ("gross_margin", 0, "72", "%", None),
    ("activation_rate", 0, "64", "%", None),
    ("weekly_active_users", 0, "312", None, None),
    ("nps", 0, "42", None, None),
    ("support_response_hours", 0, "3.2", "hours", None),
    # Sales funnel counts for the same month, Lead -> Won.
    ("funnel_lead", 0, "82", None, None),
    ("funnel_contacted", 0, "59", None, None),
    ("funnel_demo", 0, "34", None, None),
    ("funnel_proposal", 0, "19", None, None),
    ("funnel_won", 0, "14", None, None),
]

# Step 5l: demo market size and competitors, moved out of the Market tab's
# inline sample arrays. Keyed by (metric, scenario); fill-only.
STEP5L_MARKET_SIZE: list[dict[str, object]] = [
    {
        "metric": "tam",
        "scenario": "base",
        "value": "12000000000",
        "unit": "currency",
        "currency": "INR",
        "estimate_year": 2025,
        "source_type": "external_report",
        "source_note": "India fintech SMB software, 2025 industry report",
        "confidence": "high",
        "assumptions": "Population x price x adoption, per the cited report.",
    },
    {
        "metric": "sam",
        "scenario": "base",
        "value": "3200000000",
        "unit": "currency",
        "currency": "INR",
        "estimate_year": 2025,
        "source_type": "team_estimate",
        "source_note": "SMB finance tools, English-first metros",
        "confidence": "medium",
        "assumptions": "TAM narrowed to SMBs with digital accounting today.",
    },
    {
        "metric": "som",
        "scenario": "base",
        "value": "180000000",
        "unit": "currency",
        "currency": "INR",
        "estimate_year": 2025,
        "source_type": "team_estimate",
        "source_note": "Reachable in 24 months at current sales capacity",
        "confidence": "low",
        "assumptions": "SAM x share we can win with 2 AEs and the current funnel.",
    },
]

STEP5L_COMPETITORS: list[dict[str, object]] = [
    {
        "name": "Finly",
        "type": "direct",
        "website": "https://finly.example.com",
        "target_customer": "SMBs",
        "positioning": "All-in-one finance for small firms",
        "strengths": "Brand recognition, accounting partnerships",
        "weaknesses": "Thin reporting for multi-entity teams",
        "pricing_note": "$$",
        "last_reviewed_on": "2026-10-30",
    },
    {
        "name": "LedgerLoop",
        "type": "direct",
        "website": "https://ledgerloop.example.com",
        "target_customer": "Startups",
        "positioning": "Bookkeeping plus runway forecasting",
        "strengths": "Strong forecasting UI",
        "weaknesses": "No invoicing",
        "pricing_note": "$$$",
        "last_reviewed_on": "2026-11-01",
    },
    {
        "name": "SheetFlow",
        "type": "substitute",
        "website": "https://sheetflow.example.com",
        "target_customer": "SMBs",
        "positioning": "Spreadsheet templates with light automation",
        "strengths": "Free, familiar",
        "weaknesses": "Manual, no audit trail",
        "pricing_note": "Free",
        "last_reviewed_on": "2026-10-25",
    },
    {
        "name": "Cashwise",
        "type": "indirect",
        "target_customer": "Mid-market",
        "positioning": "Treasury and cash management for larger firms",
        "strengths": "Bank integrations, compliance",
        "weaknesses": "Expensive, slow onboarding",
        "pricing_note": "$$",
        "last_reviewed_on": "2026-10-22",
    },
]

# Step 9b/9d: demo investor firms for the investor directory (9b) and the
# investor's thesis preferences (9d). The directory reads each
# investor_firm org joined with its investor_preferences row, so both are
# seeded together. Fill-only: an existing org is never duplicated, and an
# existing preference row is left untouched.
STEP9B_INVESTOR_FIRMMS: list[dict[str, object]] = [
    {
        "owner_email": "investor@forma.dev",
        "name": "Zenith Capital",
        "city": "Mumbai, India",
        "investor_type": InvestorType.fund,
        "sectors": ["B2B SaaS", "Fintech Infrastructure", "Developer Tools & Cloud"],
        "stage_focus": ["prototype", "early_revenue", "growth"],
        "min_ticket": Decimal("2500000.00"),
        "max_ticket": Decimal("25000000.00"),
        "summary": (
            "Early-stage B2B SaaS fund writing first cheques into Indian and "
            "cross-border founders, with follow-on capacity through Series A."
        ),
    },
    {
        "owner_email": "angel@forma.dev",
        "name": "Forma Angel Syndicate",
        "city": "Bengaluru, India",
        "investor_type": InvestorType.angel_group,
        "sectors": ["Fintech", "Climate", "DeepTech"],
        "stage_focus": ["idea", "prototype", "early_revenue"],
        "min_ticket": Decimal("500000.00"),
        "max_ticket": Decimal("5000000.00"),
        "summary": (
            "A syndicate of operators backing pre-seed founders with domain "
            "expertise, customer introductions and clean first-round structuring."
        ),
    },
    {
        "owner_email": "seed@forma.dev",
        "name": "Meridian Seed Fund",
        "city": "Hyderabad, India",
        "investor_type": InvestorType.fund,
        "sectors": ["B2B SaaS", "Healthcare", "EdTech"],
        "stage_focus": ["early_revenue", "growth"],
        "min_ticket": Decimal("1000000.00"),
        "max_ticket": Decimal("10000000.00"),
        "summary": (
            "Seed-stage investor focused on revenue-positive B2B companies "
            "with strong unit economics and clear product-market fit."
        ),
    },
]

# Step 9c: demo opted-in startups for the investor discovery list. Each is a
# startup org with a public profile + one open round so the discovery card
# shows the same fields the old inline demo did (traction, readiness, round
# target/committed). Fill-only by org name; the round is keyed by name.
STEP9C_STARTUPS: list[dict[str, object]] = [
    {
        "name": "Acme Studio",
        "city": "Bengaluru, India",
        "slug_hint": "acme",
        "profile": {
            "tagline": "Making financial operations effortless for growing businesses.",
            "stage": StartupStage.prototype,
            "sector": "Fintech",
            "business_model": "B2B SaaS · SaaS Subscription",
            "problem": "SMBs make high-stakes decisions on fragmented financial data and spreadsheets.",
            "solution": "A live workspace connecting accounts, forecasting runway and turning signals into next steps.",
            "market": "SMB finance software · India first",
            "traction_summary": "₹4.8L MRR · 126 paying customers · 12% MoM growth",
            "mentor_verified": True,
            "readiness_score": 82,
            "profile_visibility": ProfileVisibility.public,
        },
        "round": {
            "name": "Seed Round",
            "round_type": FundingRoundType.seed,
            "target_amount": Decimal("20000000.00"),
            "committed_amount": Decimal("8000000.00"),
            "currency": "INR",
            "instrument": InstrumentType.equity,
            "status": RoundStatus.open,
            "opens_on": date(2026, 10, 10),
            "closes_on": date(2027, 3, 31),
            "min_raise": Decimal("15000000.00"),
            "min_ticket": Decimal("1000000.00"),
        },
    },
    {
        "name": "GreenLedger",
        "city": "Pune, India",
        "slug_hint": "greenledger",
        "profile": {
            "tagline": "Carbon accounting that turns emissions data into audit-ready reports.",
            "stage": StartupStage.early_revenue,
            "sector": "Climate",
            "business_model": "B2B SaaS · Subscription + usage",
            "problem": "Founders cannot reliably measure or report Scope 1 and 2 emissions.",
            "solution": "Automated emissions tracking and audit-ready reporting for mid-market firms.",
            "market": "Carbon accounting · India + EU",
            "traction_summary": "₹12L MRR · 34 enterprise customers · 18% MoM growth",
            "mentor_verified": True,
            "readiness_score": 76,
            "profile_visibility": ProfileVisibility.public,
        },
        "round": {
            "name": "Pre-seed Round",
            "round_type": FundingRoundType.pre_seed,
            "target_amount": Decimal("7500000.00"),
            "committed_amount": Decimal("1350000.00"),
            "currency": "INR",
            "instrument": InstrumentType.safe,
            "status": RoundStatus.open,
            "opens_on": date(2026, 9, 15),
            "closes_on": date(2027, 1, 31),
            "min_raise": Decimal("5000000.00"),
            "min_ticket": Decimal("500000.00"),
        },
    },
    {
        "name": "Northstar Health",
        "city": "Hyderabad, India",
        "slug_hint": "northstar-health",
        "profile": {
            "tagline": "Patient intake and scheduling for outpatient clinics.",
            "stage": StartupStage.idea,
            "sector": "Healthcare",
            "business_model": "B2B SaaS · Per-clinic subscription",
            "problem": "Outpatient clinics run on paper and phone queues, losing bookings and staff time.",
            "solution": "A lightweight intake and scheduling layer that plugs into existing clinic workflows.",
            "market": "Outpatient clinic ops · India first",
            "traction_summary": "Prototype in pilot with 2 clinics; first paying customer pending.",
            "mentor_verified": False,
            "readiness_score": 68,
            "profile_visibility": ProfileVisibility.public,
        },
        "round": {
            "name": "Idea Stage Round",
            "round_type": FundingRoundType.pre_seed,
            "target_amount": Decimal("4000000.00"),
            "committed_amount": Decimal("0"),
            "currency": "INR",
            "instrument": InstrumentType.safe,
            "status": RoundStatus.draft,
            "opens_on": None,
            "closes_on": date(2027, 5, 31),
            "min_raise": None,
            "min_ticket": None,
        },
    },
    {
        "name": "Kavach Cyber",
        "city": "Bengaluru, India",
        "slug_hint": "kavach-cyber",
        "profile": {
            "tagline": "API security and identity compliance for fintechs.",
            "stage": StartupStage.prototype,
            "sector": "Cybersecurity",
            "business_model": "B2B SaaS · Annual license",
            "problem": "Compliance audits take months and expose API leaks.",
            "solution": "Continuous scanning and automated zero-trust authorization.",
            "market": "Cybersecurity · India + US",
            "traction_summary": "₹2.4L MRR · 8 enterprise pilots",
            "mentor_verified": True,
            "readiness_score": 80,
            "profile_visibility": ProfileVisibility.public,
        },
        "round": {
            "name": "Pre-seed Round",
            "round_type": FundingRoundType.pre_seed,
            "target_amount": Decimal("10000000.00"),
            "committed_amount": Decimal("3500000.00"),
            "currency": "INR",
            "instrument": InstrumentType.safe,
            "status": RoundStatus.open,
            "opens_on": date(2026, 11, 1),
            "closes_on": date(2027, 4, 30),
            "min_raise": Decimal("6000000.00"),
            "min_ticket": Decimal("1000000.00"),
        },
    },
    {
        "name": "LogiPulse",
        "city": "Chennai, India",
        "slug_hint": "logipulse",
        "profile": {
            "tagline": "Inter-city freight optimization and route intelligence.",
            "stage": StartupStage.early_revenue,
            "sector": "Logistics",
            "business_model": "Marketplace fee + telematics subscription",
            "problem": "Empty return trips waste 35% of inter-city trucking capacity.",
            "solution": "Backhaul algorithmic load matching for mid-size fleet operators.",
            "market": "Logistics tech · India",
            "traction_summary": "₹8.5L MRR · 42 fleet owners · 22% MoM growth",
            "mentor_verified": True,
            "readiness_score": 75,
            "profile_visibility": ProfileVisibility.public,
        },
        "round": {
            "name": "Seed Round",
            "round_type": FundingRoundType.seed,
            "target_amount": Decimal("18000000.00"),
            "committed_amount": Decimal("12000000.00"),
            "currency": "INR",
            "instrument": InstrumentType.equity,
            "status": RoundStatus.open,
            "opens_on": date(2026, 10, 1),
            "closes_on": date(2027, 2, 28),
            "min_raise": Decimal("12000000.00"),
            "min_ticket": Decimal("1500000.00"),
        },
    },
    {
        "name": "RuralFlow",
        "city": "Jaipur, India",
        "slug_hint": "ruralflow",
        "profile": {
            "tagline": "B2B supply chain connecting organic farmers to modern retail.",
            "stage": StartupStage.early_revenue,
            "sector": "Agtech",
            "business_model": "Take rate on gross merchandise volume",
            "problem": "Post-harvest loss in organic supply chains exceeds 28%.",
            "solution": "Temperature-monitored micro-warehousing and direct store deliveries.",
            "market": "Agtech · Tier 2/3 India",
            "traction_summary": "₹15L monthly GMV · 210 farmers onboarded",
            "mentor_verified": False,
            "readiness_score": 70,
            "profile_visibility": ProfileVisibility.public,
        },
        "round": {
            "name": "Bridge Round",
            "round_type": FundingRoundType.bridge,
            "target_amount": Decimal("5000000.00"),
            "committed_amount": Decimal("2000000.00"),
            "currency": "INR",
            "instrument": InstrumentType.convertible_note,
            "status": RoundStatus.open,
            "opens_on": date(2026, 10, 15),
            "closes_on": date(2027, 3, 15),
            "min_raise": Decimal("3000000.00"),
            "min_ticket": Decimal("500000.00"),
        },
    },
]

# Step 9d: demo saved searches and shortlist entries for the primary
# investor firm (Zenith Capital). Fill-only by name / (firm, startup).
STEP9D_SAVED_SEARCHES: list[dict[str, object]] = [
    {
        "name": "Pre-seed fintech · India",
        "criteria": {
            "stage": "prototype",
            "sector": "Fintech",
            "investment_ready_only": False,
        },
    },
    {
        "name": "Climate · Seed",
        "criteria": {
            "stage": "early_revenue",
            "sector": "Climate",
            "investment_ready_only": True,
        },
    },
]

STEP9D_SHORTLIST: list[dict[str, object]] = [
    {"startup": "Acme Studio", "note": "Strong fintech ops thesis; request intro.", "status": "reviewing"},
    {"startup": "GreenLedger", "note": "Climate angle fits our thesis.", "status": "new"},
]

# Step 9e: demo pipeline deals for the primary investor firm, spread across
# the active stages so the board/table/funnel all render. `days_ago` sets
# last_activity_at; `startup` matches a STEP9C_STARTUPS name (or the
# founder's Northstar Labs org). Fill-only by (firm, startup, stage).
STEP9E_DEALS: list[dict[str, object]] = [
    {"startup": "Acme Studio", "stage": "diligence", "ticket": "3000000", "probability": 60, "next_step": "Review data room", "days_ago": 2, "owner": "investor@forma.dev"},
    {"startup": "GreenLedger", "stage": "meeting", "ticket": "1500000", "probability": 45, "next_step": "Schedule follow-up call", "days_ago": 1, "owner": "investor@forma.dev"},
    {"startup": "Kavach Cyber", "stage": "data_room", "ticket": "2000000", "probability": 50, "next_step": "Send NDA", "days_ago": 6, "owner": "investor@forma.dev"},
    {"startup": "Northstar Health", "stage": "interested", "ticket": "1000000", "probability": 20, "next_step": "Initial outreach", "days_ago": 20, "owner": "investor@forma.dev"},
    # Step 9m: a deal on the founder's own org so the startup investor hub
    # (deals in pipeline, interested investors card) shows real data.
    {"startup": "Northstar Labs Pvt Ltd", "stage": "intro", "ticket": "1500000", "probability": 35, "next_step": "Schedule first call", "days_ago": 3, "owner": "investor@forma.dev"},
    {"startup": "LogiPulse", "stage": "offer", "ticket": "2500000", "probability": 75, "next_step": "Final terms", "days_ago": 3, "owner": "investor@forma.dev"},
    {"startup": "RuralFlow", "stage": "intro", "ticket": "1200000", "probability": 35, "next_step": "Warm intro via mentor", "days_ago": 9, "owner": "investor@forma.dev"},
]

# ---------------------------------------------------------------------------
# Steps 9f/9i/9j/9k/9l: demo records for the wired engagement, offers,
# commitments/portfolio, diligence and dashboard pages — moved out of the
# frontend's inline demo data so the dev UI is populated from the real
# API. All keyed by the startup/round names seeded in 9a/9c above. Fill-only:
# existing rows are never duplicated or overwritten.
# ---------------------------------------------------------------------------

# 9f: engagement requests + meetings. `startup` matches a STEP9C_STARTUPS
# name (or the founder's Northstar Labs org). `days_ago` sets created_at.
STEP9F_REQUESTS: list[dict[str, object]] = [
    {
        "startup": "Acme Studio",
        "kind": RequestKind.intro,
        "ask": "Request an introduction to the founding team.",
        "message": "We back fintech ops tooling at seed stage and would love to learn more.",
        "status": RequestStatus.pending,
        "days_ago": 4,
    },
    {
        "startup": "GreenLedger",
        "kind": RequestKind.meeting,
        "ask": "Request a follow-up diligence meeting.",
        "message": "We'd like to walk through the carbon accounting model in detail.",
        "status": RequestStatus.accepted,
        "response_note": "Happy to meet — let's schedule for next week.",
        "days_ago": 6,
    },
    # Step 9m: a pending request on the founder's own org so the hub's
    # pending-requests stat and needs-reply list show real data.
    {
        "startup": "Northstar Labs Pvt Ltd",
        "kind": RequestKind.intro,
        "ask": "Request an introduction to the founding team.",
        "message": "We back early-stage Indian SaaS and would love to learn more about Northstar Labs.",
        "status": RequestStatus.pending,
        "days_ago": 1,
    },
    {
        "startup": "Kavach Cyber",
        "kind": RequestKind.information,
        "ask": "Request the investor information pack.",
        "message": "Could you share your data room and current metrics?",
        "status": RequestStatus.declined,
        "decline_reason": "Not raising right now; revisiting in Q1.",
        "days_ago": 12,
    },
]

STEP9F_MEETINGS: list[dict[str, object]] = [
    {
        "startup": "Acme Studio",
        "meeting_type": MeetingType.intro_call,
        "status": MeetingStatus.confirmed,
        "scheduled_in_days": 2,
        "duration_minutes": 30,
        "agenda": "Intro call — thesis, current traction and next steps.",
        "location": "Zoom",
        "days_ago": 1,
    },
    {
        "startup": "GreenLedger",
        "meeting_type": MeetingType.diligence,
        "status": MeetingStatus.proposed,
        "scheduled_in_days": 9,
        "duration_minutes": 45,
        "agenda": "Deep-dive on the carbon accounting model and unit economics.",
        "location": "Zoom",
        "days_ago": 2,
    },
    # Step 9m: an upcoming meeting on the founder's own org so the hub's
    # meetings-this-month stat and upcoming-meetings card show real data.
    {
        "startup": "Northstar Labs Pvt Ltd",
        "meeting_type": MeetingType.intro_call,
        "status": MeetingStatus.confirmed,
        "scheduled_in_days": 3,
        "duration_minutes": 30,
        "agenda": "Intro call — thesis, traction and next steps.",
        "location": "Zoom",
        "days_ago": 1,
    },
    {
        "startup": "LogiPulse",
        "meeting_type": MeetingType.follow_up,
        "status": MeetingStatus.completed,
        "scheduled_in_days": -5,
        "duration_minutes": 30,
        "agenda": "Follow-up on the freight optimisation pilot results.",
        "location": "Zoom",
        "days_ago": 8,
    },
]

# 9i: offers. `round` matches a STEP9C_STARTUPS round name. For the countered
# offer, the v2 row is linked to the v1 row via parent_offer_id (the same
# shape the counter action produces).
STEP9I_OFFERS: list[dict[str, object]] = [
    {
        "startup": "Acme Studio",
        "round": "Seed Round",
        "amount": "2500000",
        "instrument": "equity",
        "valuation_cap": "100000000",
        "discount_pct": None,
        "status": OfferStatus.sent,
        "version": 1,
        "expires_on": "2026-12-20",
        "notes": "Seed equity offer at a ₹10 Cr cap.",
        "days_ago": 9,
    },
    {
        "startup": "Acme Studio",
        "round": "Seed Round",
        "amount": "2000000",
        "instrument": "equity",
        "valuation_cap": "120000000",
        "discount_pct": 10,
        "status": OfferStatus.countered,
        "version": 2,
        "parent_of": 0,  # index of the v1 offer above
        "expires_on": "2026-12-20",
        "notes": "Counter: raised the cap, added a 10% discount.",
        "days_ago": 5,
    },
    {
        "startup": "GreenLedger",
        "round": "Pre-seed Round",
        "amount": "1000000",
        "instrument": "safe",
        "valuation_cap": "50000000",
        "discount_pct": None,
        "status": OfferStatus.accepted,
        "version": 1,
        "expires_on": None,
        "notes": "Pre-seed SAFE at a ₹5 Cr cap.",
        "days_ago": 20,
    },
    {
        "startup": "LogiPulse",
        "round": "Seed Round",
        "amount": "2500000",
        "instrument": "equity",
        "valuation_cap": None,
        "discount_pct": None,
        "status": OfferStatus.draft,
        "version": 1,
        "expires_on": None,
        "notes": "Draft seed equity offer — not yet sent.",
        "days_ago": 1,
    },
]

# 9j: commitments + portfolio holdings. `round` matches a STEP9C_STARTUPS
# round name; `offer` matches a STEP9I_OFFERS index (0-based) or None.
STEP9J_COMMITMENTS: list[dict[str, object]] = [
    {
        "startup": "GreenLedger",
        "round": "Pre-seed Round",
        "offer_idx": 2,
        "amount": "1000000",
        "status": CommitmentStatus.funded,
        "committed_on": "2026-10-31",
        "funded_on": "2026-11-05",
        "reference": "ZEN-GL-001",
        "days_ago": 20,
    },
    {
        "startup": "Acme Studio",
        "round": "Seed Round",
        "offer_idx": 0,
        "amount": "2000000",
        "status": CommitmentStatus.documented,
        "committed_on": "2026-11-10",
        "reference": "ZEN-AC-002",
        "days_ago": 10,
    },
    {
        "startup": "LogiPulse",
        "round": "Seed Round",
        "offer_idx": None,
        "amount": "1500000",
        "status": CommitmentStatus.pledged,
        "committed_on": "2026-11-15",
        "reference": "ZEN-LP-003",
        "days_ago": 5,
    },
]

STEP9J_HOLDINGS: list[dict[str, object]] = [
    {
        "startup": "GreenLedger",
        "instrument": "safe",
        "invested_amount": "1000000",
        "ownership_pct": 1.8,
        "invested_on": "2026-10-31",
        "status": "active",
        "days_ago": 20,
    },
    {
        "startup": "Acme Studio",
        "instrument": "equity",
        "invested_amount": "2000000",
        "ownership_pct": 2.4,
        "invested_on": "2026-11-10",
        "status": "active",
        "days_ago": 10,
    },
    {
        "startup": "LogiPulse",
        "instrument": "equity",
        "invested_amount": "1500000",
        "ownership_pct": None,
        "invested_on": "2026-08-15",
        "status": "exited",
        "exited_on": "2026-11-01",
        "exit_value": "3200000",
        "days_ago": 90,
    },
]

# 9k: diligence checklists + items, one per startup. `overall` is one of the
# DiligenceOverallStatus values; items carry item_type/severity/status.
STEP9K_CHECKLISTS: list[dict[str, object]] = [
    {
        "startup": "Acme Studio",
        "overall": "in_progress",
        "notes": "Fintech ops thesis is strong; cap-table reconciliation still open.",
        "items": [
            {"item_type": "checklist", "title": "Business model understood", "status": "cleared", "severity": None, "response": None},
            {"item_type": "checklist", "title": "Pricing and customer references", "status": "cleared", "severity": None, "response": None},
            {"item_type": "checklist", "title": "Market size assumptions checked", "status": "cleared", "severity": None, "response": None},
            {"item_type": "checklist", "title": "Financial statements reviewed", "status": "in_progress", "severity": None, "response": None},
            {"item_type": "question", "title": "Can you share monthly revenue reconciliation for Q3?", "status": "answered", "severity": None, "response": "Reconciliation uploaded to the data room."},
            {"item_type": "finding", "title": "Customer concentration", "status": "concern", "severity": "medium", "response": "Top 3 clients account for ~44% of revenue."},
        ],
    },
    {
        "startup": "GreenLedger",
        "overall": "cleared",
        "notes": "Carbon accounting model verified; ready to commit.",
        "items": [
            {"item_type": "checklist", "title": "Business model understood", "status": "cleared", "severity": None, "response": None},
            {"item_type": "checklist", "title": "Market size assumptions checked", "status": "cleared", "severity": None, "response": None},
            {"item_type": "finding", "title": "Strong cohort retention", "status": "cleared", "severity": "strength", "response": "94% net revenue retention across pilot customers."},
        ],
    },
]

# 9l: activity events for the primary investor firm. event_type uses the
# ActivityEventType vocabulary; created_at is set relative to now.
STEP9L_ACTIVITY: list[dict[str, object]] = [
    {"event_type": "offer_created", "entity_type": "offer", "summary": "Created offer on Acme Studio seed round.", "days_ago": 9},
    {"event_type": "offer_sent", "entity_type": "offer", "summary": "Sent offer to Acme Studio.", "days_ago": 9},
    {"event_type": "offer_countered", "entity_type": "offer", "summary": "Acme Studio countered the seed offer (v2).", "days_ago": 5},
    {"event_type": "offer_accepted", "entity_type": "offer", "summary": "GreenLedger accepted the pre-seed SAFE offer.", "days_ago": 20},
    {"event_type": "deal_stage_changed", "entity_type": "deal", "summary": "Moved Acme Studio deal to the diligence stage.", "days_ago": 4},
    {"event_type": "shortlist_added", "entity_type": "startup", "summary": "Added GreenLedger to the shortlist.", "days_ago": 7},
]

# Step 9m: audit events on the FOUNDER's org so the startup investor hub's
# recent-activity list shows real rows (the 9l block above stamps events on
# the investor firm's org, which the startup-scoped hub feed does not see).
STEP9M_ACTIVITY: list[dict[str, object]] = [
    {"event_type": "round_created", "entity_type": "funding_round", "summary": "Created the Pre-seed Round.", "days_ago": 40},
    {"event_type": "engagement_request_accepted", "entity_type": "engagement_request", "summary": "Accepted an intro request from Zenith Capital.", "days_ago": 6},
    {"event_type": "meeting_status_changed", "entity_type": "meeting", "summary": "Confirmed the intro call with Zenith Capital.", "days_ago": 1},
]

# (email, display name, role, verified?)
SEED_USERS = [
    ("founder@forma.dev", "Aarav Sharma", UserRole.startup, True),
    # Step 5f (plan D3): the platform admin who signs readiness off.
    # Step 15a: a super_admin in the admin console (see seed_step15a); MFA is
    # enrolled at the first sign-in to /admin/login.
    ("admin@forma.dev", "Platform Admin", UserRole.admin, True),
    # Step 15a: one admin per other permission level (manager/support/analyst).
    ("admin-manager@forma.dev", "Kavya Menon", UserRole.admin, True),
    ("admin-support@forma.dev", "Farhan Ali", UserRole.admin, True),
    ("admin-analyst@forma.dev", "Tara Bhatt", UserRole.admin, True),
    ("mentor@forma.dev", "Meera Iyer", UserRole.mentor, True),
    ("investor@forma.dev", "Rohan Kapoor", UserRole.investor, True),
    # Step 9b: two more investor-firm owners so the directory has a real list.
    ("angel@forma.dev", "Sanjana Rao", UserRole.investor, True),
    ("seed@forma.dev", "Dev Kapadia", UserRole.investor, True),
    ("jobseeker@forma.dev", "Priya Nair", UserRole.jobseeker, True),
    ("employer@forma.dev", "Vikram Singh", UserRole.employer, True),
    ("hiring-admin@forma.dev", "Priya Mehta", UserRole.employer, True),
    ("hiring-member@forma.dev", "Rahul Verma", UserRole.employer, True),
    ("hiring-viewer@forma.dev", "Sana Desai", UserRole.employer, True),
    ("pending@forma.dev", "Unverified User", UserRole.startup, False),
    # Step 5e: a read-only workspace member, so the viewer path (reads yes,
    # writes 403) can be exercised on /startup/analytics in development.
    ("viewer@forma.dev", "Nisha Rao", UserRole.startup, True),
    # Step 8a: the mentor directory. Three more mentors so
    # /startup/mentors/find shows a real list with different expertise,
    # sectors and prices instead of a single row.
    ("rhea@forma.dev", "Rhea Mukherjee", UserRole.mentor, True),
    ("arjun@forma.dev", "Arjun Mehta", UserRole.mentor, True),
    ("naina@forma.dev", "Naina Roy", UserRole.mentor, True),
    # Step 7j: two opted-in job seekers (moved from the employer demo store's
    # talentResults) so /employer/talent search has real cards in development.
    ("talent-designer@forma.dev", "Ananya Ghosh", UserRole.jobseeker, True),
    ("talent-engineer@forma.dev", "Karthik Iyer", UserRole.jobseeker, True),
    # Step 7t: a startup-role teammate so the member path of the startup
    # hiring pages can be exercised (mentor@ is a member too, but holds no
    # hiring role), plus the four candidates formerly hard-coded as
    # `people` in frontend/app/startup/hiring/hiring-app.jsx.
    ("startup-member@forma.dev", "Ishaan Bose", UserRole.startup, True),
    ("talent-ananya@forma.dev", "Ananya Sen", UserRole.jobseeker, True),
    ("talent-rohan@forma.dev", "Rohan Mehta", UserRole.jobseeker, True),
    ("talent-ishita@forma.dev", "Ishita Roy", UserRole.jobseeker, True),
    ("talent-kabir@forma.dev", "Kabir Shah", UserRole.jobseeker, True),
]


def _step4_sample_pdf(title: str) -> bytes:
    """Small valid development PDF, not a fake object metadata row."""
    text = f"BT /F1 14 Tf 30 100 Td ({title} - development sample only) Tj ET".encode(
        "ascii"
    )
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length "
        + str(len(text)).encode()
        + b" >>\nstream\n"
        + text
        + b"\nendstream",
    ]
    data = b"%PDF-1.4\n"
    offsets = [0]
    for number, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data += f"{number} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(data)
    data += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    data += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets[1:])
    return (
        data
        + f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )


async def seed_step4_files(
    db: AsyncSession, organization: Organization, owner: User | None
) -> None:
    """Called only by this development seed; real bytes use the normal processor."""
    import io
    import zipfile

    from app.models.file import File, FileKind
    from app.schemas.file import FileUploadCreate
    from app.services import file_service
    from app.services.file_processing_service import get_scanner, process_file
    from app.services.storage_service import get_storage

    settings = get_settings()
    if settings.ENVIRONMENT != "development":
        raise RuntimeError("Step 4 sample files require ENVIRONMENT=development")
    if (
        not owner
        or not all(
            (
                settings.R2_ACCOUNT_ID,
                settings.R2_ACCESS_KEY_ID,
                settings.R2_SECRET_ACCESS_KEY,
                settings.R2_BUCKET,
            )
        )
        or settings.FILE_SCANNER != "dev_clean"
    ):
        print(
            "  = Step 4 files skipped: configure private R2 and explicitly enable FILE_SCANNER=dev_clean in development; no fake file rows inserted."
        )
        return
    workbook = io.BytesIO()
    with zipfile.ZipFile(workbook, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
        )
        archive.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        )
        archive.writestr(
            "xl/workbook.xml",
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Development sample" sheetId="1" r:id="rId1"/></sheets></workbook>',
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Development sample only - not financial advice or actual revenue</t></is></c></row></sheetData></worksheet>',
        )
    # Names moved from the old startup profile inline records. Their fabricated
    # sizes/dates/Public/NDA labels are intentionally not seeded.
    samples = [
        (
            "Pitch deck v3.pdf",
            "pitch_deck",
            "application/pdf",
            _step4_sample_pdf("Pitch deck"),
        ),
        (
            "Financial model.xlsx",
            "financial_model",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            workbook.getvalue(),
        ),
        (
            "Product brief.pdf",
            "document",
            "application/pdf",
            _step4_sample_pdf("Product brief"),
        ),
    ]
    storage = get_storage()
    for name, kind, mime, content in samples:
        existing = (
            await db.execute(
                select(File).where(
                    File.owner_org_id == organization.id,
                    File.file_name == name,
                    File.deleted_at.is_(None),
                    File.upload_status == "ready",
                )
            )
        ).scalar_one_or_none()
        if existing:
            continue
        reservation = await file_service.request_upload(
            db,
            owner,
            FileUploadCreate(
                kind=FileKind(kind), file_name=name, mime_type=mime, byte_size=len(content)
            ),
            storage,
            organization.id,
        )
        row = await db.get(File, reservation.file.id)
        assert row is not None and row.upload_storage_key
        await storage.put(row.upload_storage_key, content, mime)
        await file_service.confirm(db, owner, row.id)
        await process_file(row.id, async_session_factory, storage, get_scanner())
        await db.refresh(row)
        if row.upload_status != "ready" or row.scan_status != "clean":
            raise RuntimeError(
                "Step 4 seed file did not pass normal validation/scanning"
            )
    print("  + Step 4 private R2 sample files ready (actual sizes/dates; idempotent)")


async def seed_step9_data_rooms(
    db: AsyncSession,
    startups: dict[str, Organization],
    owner: User | None,
    firms: dict[str, Organization],
) -> None:
    """9g/9h demo records; no phantom files, signatures, view totals or overwritten grants."""
    from app.models.data_room import DataRoom, DataRoomDocument, DataRoomFolder
    from app.models.data_room_access import DataRoomAccessRequest
    from app.models.file import File, FileKind
    from app.schemas.data_room import DocumentCreate, FolderCreate, RoomPut
    from app.schemas.data_room_access import AccessCreate, AccessDecision
    from app.schemas.file import FileUploadCreate
    from app.services import data_room_access_service as access
    from app.services import data_room_service as rooms
    from app.services import file_service
    from app.services.file_processing_service import get_scanner, process_file
    from app.services.storage_service import get_storage

    settings = get_settings()
    if settings.ENVIRONMENT != "development":
        raise RuntimeError("Data-room samples require ENVIRONMENT=development")
    if (
        not owner
        or not all(
            (
                settings.R2_ACCOUNT_ID,
                settings.R2_ACCESS_KEY_ID,
                settings.R2_SECRET_ACCESS_KEY,
                settings.R2_BUCKET,
            )
        )
        or settings.FILE_SCANNER != "dev_clean"
    ):
        print(
            "  = 9g/9h skipped: configure development R2 and FILE_SCANNER=dev_clean; no phantom data-room files inserted"
        )
        return
    storage = get_storage()
    # OrbitPay's old room fixture was not part of the discovery seed. Do not
    # invent funding/profile statistics for it or opt it into discovery.
    orbit = (
        await db.execute(select(Organization).where(Organization.slug == "orbitpay-data-room-dev"))
    ).scalar_one_or_none()
    if orbit is None:
        orbit = Organization(name="OrbitPay", slug="orbitpay-data-room-dev", type="startup")
        db.add(orbit)
        await db.commit()
    targets = list(
        {
            org.id: org
            for org in [
                *list(startups.values())[:1],
                *[startups[name] for name in ("Acme Studio", "GreenLedger") if name in startups],
                orbit,
            ]
        }.values()
    )
    for org in targets:
        membership = (
            await db.execute(
                select(OrganizationMember).where(
                    OrganizationMember.org_id == org.id,
                    OrganizationMember.user_id == owner.id,
                    OrganizationMember.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()
        if membership is None:
            # Never seize a pre-existing dev organization owned by somebody else.
            occupied = (
                await db.execute(
                    select(OrganizationMember.id)
                    .where(
                        OrganizationMember.org_id == org.id, OrganizationMember.deleted_at.is_(None)
                    )
                    .limit(1)
                )
            ).first()
            if occupied:
                continue
            db.add(
                OrganizationMember(
                    org_id=org.id,
                    user_id=owner.id,
                    role=OrgRole.owner,
                    status=MemberStatus.active,
                    joined_at=datetime.now(UTC),
                )
            )
            await db.commit()
        elif membership.role not in {OrgRole.owner, OrgRole.admin}:
            continue
        await seed_step4_files(db, org, owner)
        room = (
            await db.execute(select(DataRoom).where(DataRoom.org_id == org.id))
        ).scalar_one_or_none()
        if room is None:
            room = await rooms.put_room(
                db, owner, org.id, RoomPut(nda_required=org.name not in {"Acme Studio", "OrbitPay"})
            )
        if room.nda_required and room.nda_file_id is None:
            name = "Development sample NDA - not legal advice.pdf"
            nda = (
                await db.execute(
                    select(File).where(
                        File.owner_org_id == org.id,
                        File.file_name == name,
                        File.deleted_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            if nda is None:
                content = _step4_sample_pdf("DEVELOPMENT NDA SAMPLE - NOT LEGAL ADVICE")
                reserved = await file_service.request_upload(
                    db,
                    owner,
                    FileUploadCreate(
                        kind=FileKind.legal,
                        file_name=name,
                        mime_type="application/pdf",
                        byte_size=len(content),
                    ),
                    storage,
                    org.id,
                )
                nda = await db.get(File, reserved.file.id)
                assert nda is not None and nda.upload_storage_key
                await storage.put(nda.upload_storage_key, content, "application/pdf")
                await file_service.confirm(db, owner, nda.id)
                await process_file(nda.id, async_session_factory, storage, get_scanner())
                await db.refresh(nda)
            if nda.upload_status == "ready" and nda.scan_status == "clean":
                room = await rooms.put_room(db, owner, org.id, RoomPut(nda_file_id=nda.id))
        folders: dict[str, DataRoomFolder] = {}
        for order, name in enumerate(
            ("Corporate", "Financials", "Legal", "Product", "Team", "Customers", "Pitch")
        ):
            folder = (
                (
                    await db.execute(
                        select(DataRoomFolder).where(
                            DataRoomFolder.data_room_id == room.id, DataRoomFolder.name == name
                        )
                    )
                )
                .scalars()
                .first()
            )
            if folder is None:
                folder = await rooms.save_folder(
                    db, owner, org.id, FolderCreate(name=name, display_order=order)
                )
            if folder.deleted_at is None:
                folders[name] = folder
        for name, folder_name, visibility in (
            ("Pitch deck v3.pdf", "Pitch", "approved_investors"),
            ("Financial model.xlsx", "Financials", "private"),
            ("Product brief.pdf", "Product", "approved_investors"),
        ):
            folder = folders.get(folder_name)
            if folder is None:
                continue
            existing = (
                await db.execute(
                    select(DataRoomDocument.id).where(
                        DataRoomDocument.folder_id == folder.id, DataRoomDocument.name == name
                    )
                )
            ).first()
            file = (
                (
                    await db.execute(
                        select(File).where(
                            File.owner_org_id == org.id,
                            File.file_name == name,
                            File.deleted_at.is_(None),
                            File.upload_status == "ready",
                            File.scan_status == "clean",
                        )
                    )
                )
                .scalars()
                .first()
            )
            if existing is None and file:
                await rooms.create_document(
                    db,
                    owner,
                    org.id,
                    DocumentCreate(
                        folder_id=folder.id, file_id=file.id, name=name, visibility=visibility
                    ),
                )
        emails = (
            ["investor@forma.dev"]
            if org.name in {"Acme Studio", "GreenLedger", "OrbitPay"}
            else ["investor@forma.dev", "angel@forma.dev"]
        )
        for email in emails:
            actor = (
                await db.execute(select(User).where(User.primary_email == email))
            ).scalar_one_or_none()
            if actor is None or email not in firms:
                continue
            # Terminal states and developer edits survive reruns; no resurrection.
            existing = (
                await db.execute(
                    select(DataRoomAccessRequest.id).where(
                        DataRoomAccessRequest.data_room_id == room.id,
                        DataRoomAccessRequest.requester_id == actor.id,
                    )
                )
            ).first()
            if existing:
                continue
            request = await access.create_request(
                db,
                actor,
                AccessCreate(
                    startup_org_id=org.id,
                    message="Development sample: evaluating your seed round and reviewing your projections."
                    if email == "investor@forma.dev"
                    else "Development sample: interested in your customer validation.",
                ),
            )
            if (
                org.name in {"Acme Studio", "GreenLedger"}
                and folders.get("Pitch")
                and folders.get("Product")
            ):
                await access.decide(
                    db,
                    owner,
                    org.id,
                    request.id,
                    AccessDecision(
                        action="approve", scope=[folders["Pitch"].id, folders["Product"].id]
                    ),
                )
        # Intentionally no fabricated NDA acceptance or historic document views.
    print(
        "  + 9g/9h development rooms/folders/documents/personal requests (fill-only; actual file metadata)"
    )


# Step 7a records moved from employer-data.js and the wired job editor/detail.
# Closing soon -> open (deadlines deferred); pending approval -> draft (7i).
STEP7A_JOBS = [
    ("job-1", "Product Designer", "Kolkata, West Bengal", "hybrid", JobStatus.open, 12),
    ("job-2", "Software Engineer", "Remote, India", "remote", JobStatus.open, 21),
    ("job-3", "UX Researcher", "Bengaluru, Karnataka", "onsite", JobStatus.open, 8),
    ("job-4", "Engineering Manager", "Pune, Maharashtra", "hybrid", JobStatus.draft, 6),
]
STEP7A_TEAM = {"hiring-admin@forma.dev": OrgRole.admin, "hiring-member@forma.dev": OrgRole.member, "hiring-viewer@forma.dev": OrgRole.viewer}


async def seed_step7a_jobs(db: AsyncSession, org: Organization, owner: User) -> int:
    """Development-only, stable IDs; never overwrite edits or resurrect archives."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Job samples require ENVIRONMENT=development")
    now = datetime.now(UTC)
    for email, role in STEP7A_TEAM.items():
        user = (await db.execute(select(User).where(User.primary_email == email))).scalar_one_or_none()
        if user is None:
            continue
        exists = (await db.execute(select(OrganizationMember.id).where(OrganizationMember.org_id == org.id, OrganizationMember.user_id == user.id))).first()
        if exists is None:
            db.add(OrganizationMember(org_id=org.id, user_id=user.id, role=role, status=MemberStatus.active, joined_at=now))
    added = 0
    for key, title, location, mode, status, days in STEP7A_JOBS:
        job_id = uuid.uuid5(org.id, f"step7a:{key}")
        if await db.get(Job, job_id) is not None:
            continue
        row = Job(
            id=job_id, org_id=org.id, title=title, location=location, work_mode=mode,
            status=status, owner_id=owner.id, created_by=owner.id,
            description=f"We are seeking an experienced {title} to lead core design systems, collaborate closely with frontend engineers, and deliver user-friendly product experiences.",
            responsibilities="Leading architecture and team execution for multi-brand design systems, token workflows, and cross-functional engineering handoffs.",
            requirements="5+ years experience, Figma tokens, React component architectures.",
            salary_min=Decimal("2200000"), salary_max=Decimal("2800000"),
            fair_hiring_confirmed=True,
            posted_at=now - timedelta(days=days) if status == JobStatus.open else None,
        )
        db.add(row)
        added += 1
    await db.commit()
    return added


# Step 7b/7c page records. Funding labels/AI fits/notes/interview fiction are excluded.
STEP7BC_JOBS = [
    {
        "key": "senior-product-designer",
        "title": "Senior Product Designer",
        "company": "Northstar Labs",
        "location": "Remote · India",
        "description": "Northstar Labs is looking for a Senior Product Designer to spearhead end-to-end "
        "design across our core enterprise collaboration suite.",
        "requirements": "5+ years of digital product design experience in high-growth SaaS environments\n"
        "Proven expertise in complex system design, user testing, and Figma design "
        "systems\n"
        "Strong storytelling and stakeholder communication skills\n"
        "Portfolio demonstrating shipped products with measurable business impact",
        "skills": [
            "Figma",
            "Design Systems",
            "UX Research",
            "Rapid Prototyping",
            "Product Strategy",
        ],
        "benefits": [
            "Full health insurance for family",
            "Remote work equipment stipend (₹75k)",
            "Annual learning budget (₹50k)",
            "Flexible PTO",
        ],
        "salary": ("1800000", "2400000"),
        "equity": ("0.10", "0.25"),
        "summary": "Northstar Labs builds intuitive productivity software that replaces chaotic meetings "
        "with structured, asynchronous visual workspaces.",
        "founded": 2022,
    },
    {
        "key": "product-designer",
        "title": "Product Designer",
        "company": "Morrow Health",
        "location": "Bengaluru · Hybrid",
        "description": "Join Morrow Health to craft patient-first digital experiences connecting "
        "clinical care teams with chronic care patients.",
        "requirements": "3+ years experience designing consumer mobile and web applications\n"
        "Familiarity with healthcare or regulated fintech UX principles\n"
        "Strong interaction design and micro-animation chops",
        "skills": ["Interaction Design", "Mobile UI", "Figma", "User Journey Mapping"],
        "benefits": [
            "Comprehensive health coverage",
            "Mental wellness stipend",
            "Daily catered lunches at office",
        ],
        "salary": ("1600000", "2200000"),
        "equity": ("0.05", "0.15"),
        "summary": "Morrow Health is transforming chronic ailment management in South Asia via smart "
        "monitoring hardware and personalized clinical dashboards.",
        "founded": 2023,
    },
    {
        "key": "ux-researcher",
        "title": "UX Researcher",
        "company": "Fieldnote",
        "location": "Kolkata · Hybrid",
        "description": "Lead generative and evaluative research studies for Fieldnote’s field "
        "intelligence platform.",
        "requirements": "3+ years leading qualitative and quantitative user research studies\n"
        "Expertise in usability lab testing, diary studies, and survey analysis\n"
        "Ability to translate raw customer insights into actionable product roadmaps",
        "skills": [
            "Qualitative Research",
            "Usability Testing",
            "Card Sorting",
            "Data Synthesis",
        ],
        "benefits": [
            "Hybrid work model (2 days office)",
            "Travel allowance",
            "Health & wellness package",
        ],
        "salary": ("1400000", "1800000"),
        "equity": ("0.05", "0.05"),
        "summary": "Fieldnote supplies farm-gate data and field-level monitoring for enterprise "
        "commodity buyers across India.",
        "founded": 2021,
    },
    {
        "key": "lead-frontend-engineer",
        "title": "Lead Frontend Engineer",
        "company": "OrbitPay",
        "location": "Bengaluru · Remote",
        "description": "Architect next-generation cross-border payment checkout experiences handling "
        "millions in daily volume.",
        "requirements": "6+ years frontend engineering with deep React, Next.js, and TypeScript mastery\n"
        "Experience optimizing Core Web Vitals, accessibility, and bundle performance\n"
        "Track record leading small, autonomous squads",
        "skills": [
            "Next.js",
            "React",
            "TypeScript",
            "Tailwind CSS",
            "Performance Optimization",
        ],
        "benefits": [
            "Top-tier health & dental",
            "₹1.5L annual home office setup budget",
            "Stock option grant",
        ],
        "salary": ("3200000", "4200000"),
        "equity": ("0.20", "0.50"),
        "summary": None,
        "founded": None,
    },
    {
        "key": "design-lead",
        "title": "Design Lead",
        "company": "Lattice Works",
        "location": None,
        "description": "Development sample parent for the former application tracker record.",
        "requirements": None,
        "skills": [],
        "benefits": [],
        "salary": (None, None),
        "equity": (None, None),
        "summary": None,
        "founded": None,
    },
]
STEP7BC_APPLICATIONS = [
    {"job": "senior-product-designer", "stage": "interview", "salary": "2200000"},
    {"job": "product-designer", "stage": "shortlisted", "salary": "1800000"},
    {"job": "ux-researcher", "stage": "applied", "salary": "1600000"},
    {"job": "design-lead", "stage": "rejected", "salary": "2400000"},
]


async def seed_step7bc_careers(db: AsyncSession, owner: User, candidate: User) -> None:
    """Fill-only development samples; never resurrect deleted records or rewrite stages."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Career samples require ENVIRONMENT=development")
    from app.models.job import JobBenefit, JobSkill
    from app.models.job_application import ApplicationStageEvent, JobApplication
    from app.schemas.job_application import ApplicationCreate
    from app.services import job_application_service

    namespace = uuid.uuid5(uuid.NAMESPACE_URL, "forma:development:careers:7bc")
    now = datetime.now(UTC)
    seeded_jobs = {}
    for spec in STEP7BC_JOBS:
        org_id = uuid.uuid5(namespace, "company:" + spec["company"])
        org = await db.get(Organization, org_id)
        if org is None:
            org = Organization(
                id=org_id,
                name=spec["company"],
                slug="dev-careers-"
                + re.sub(r"[^a-z0-9]+", "-", spec["company"].lower()),
                type="employer",
                summary=spec["summary"],
                founded_year=spec["founded"],
            )
            db.add(org)
            await db.flush()
            db.add(
                OrganizationMember(
                    org_id=org.id,
                    user_id=owner.id,
                    role=OrgRole.owner,
                    status=MemberStatus.active,
                    joined_at=now,
                )
            )
        if org.deleted_at is not None or org.status != "active":
            continue
        job_id = uuid.uuid5(namespace, "job:" + spec["key"])
        job = await db.get(Job, job_id)
        if job is None:
            job = Job(
                id=job_id,
                org_id=org_id,
                title=spec["title"],
                description=spec["description"],
                requirements=spec["requirements"],
                location=spec["location"],
                work_mode="remote"
                if spec["key"] in {"senior-product-designer", "lead-frontend-engineer"}
                else "hybrid",
                status="open",
                posted_at=now - timedelta(days=2),
                salary_min=Decimal(spec["salary"][0]) if spec["salary"][0] else None,
                salary_max=Decimal(spec["salary"][1]) if spec["salary"][1] else None,
                equity_min_pct=Decimal(spec["equity"][0])
                if spec["equity"][0]
                else None,
                equity_max_pct=Decimal(spec["equity"][1])
                if spec["equity"][1]
                else None,
                owner_id=owner.id,
                created_by=owner.id,
                fair_hiring_confirmed=True,
                screening_questions=[
                    {"key": "notice_period", "required": True},
                    {"key": "remote_comfort", "required": False},
                ],
            )
            db.add(job)
            await db.flush()
            for name in spec["skills"]:
                skill = (
                    await db.execute(
                        select(Skill).where(func.lower(Skill.name) == name.lower())
                    )
                ).scalar_one_or_none()
                if skill is None:
                    skill = Skill(name=name)
                    db.add(skill)
                    await db.flush()
                db.add(JobSkill(job_id=job.id, skill_id=skill.id))
            for order, label in enumerate(spec["benefits"]):
                db.add(JobBenefit(job_id=job.id, label=label, display_order=order))
        if job.deleted_at is None:
            seeded_jobs[spec["key"]] = (job, org)
    await db.flush()
    for spec in STEP7BC_APPLICATIONS:
        pair = seeded_jobs.get(spec["job"])
        if pair is None:
            continue
        job, org = pair
        prior = (
            await db.execute(
                select(JobApplication.id).where(
                    JobApplication.job_id == job.id,
                    JobApplication.applicant_id == candidate.id,
                )
            )
        ).first()
        if prior:
            continue
        # Explicit sample consent only for the dedicated dev account, never real users.
        if candidate.primary_email != "jobseeker@forma.dev":
            continue
        payload = ApplicationCreate(
            accuracy_confirmed=True,
            consent_share=True,
            salary_expectation=spec["salary"],
        )
        created = now - timedelta(days=10)
        row = JobApplication(
            id=uuid.uuid5(namespace, "application:" + spec["job"]),
            job_id=job.id,
            applicant_id=candidate.id,
            stage=spec["stage"],
            source="platform",
            salary_expectation=Decimal(spec["salary"]),
            currency="INR",
            consent_share=True,
            accuracy_confirmed_at=created,
            consent_shared_at=created,
            profile_snapshot=await job_application_service.snapshot(
                db, candidate, payload
            ),
            job_snapshot={
                "id": str(job.id),
                "org_id": str(org.id),
                "title": job.title,
                "company_name": org.name,
            },
            screening_answers=[],
            submission_fingerprint=job_application_service.fingerprint(payload),
            stage_changed_at=now,
            created_at=created,
            updated_at=now,
        )
        db.add(row)
        await db.flush()
        db.add(
            ApplicationStageEvent(
                application_id=row.id,
                from_stage=None,
                to_stage="applied",
                actor_id=candidate.id,
                created_at=created,
            )
        )
        if spec["stage"] != "applied":
            db.add(
                ApplicationStageEvent(
                    application_id=row.id,
                    from_stage="applied",
                    to_stage=spec["stage"],
                    actor_id=owner.id,
                    created_at=now,
                )
            )
    # Reuse already-public startup discovery samples; never change profile visibility.
    startups = (
        (
            await db.execute(
                select(Organization)
                .join(StartupProfile, StartupProfile.org_id == Organization.id)
                .where(
                    Organization.type == "startup",
                    Organization.deleted_at.is_(None),
                    Organization.status == "active",
                    StartupProfile.profile_visibility == "public",
                )
                .order_by(Organization.id)
                .limit(2)
            )
        )
        .scalars()
        .all()
    )
    for org in startups:
        id_ = uuid.uuid5(namespace, "startup-job:" + str(org.id))
        if await db.get(Job, id_) is None:
            org_owner = (
                await db.execute(
                    select(OrganizationMember.user_id)
                    .where(
                        OrganizationMember.org_id == org.id,
                        OrganizationMember.role == OrgRole.owner,
                        OrganizationMember.status == MemberStatus.active,
                        OrganizationMember.deleted_at.is_(None),
                    )
                    .order_by(OrganizationMember.user_id)
                    .limit(1)
                )
            ).scalar_one_or_none()
            if org_owner is None:
                continue
            db.add(
                Job(
                    id=id_,
                    org_id=org.id,
                    title="Product Engineer (development sample)",
                    description="Build accessible product experiences with the team. Development sample.",
                    status="open",
                    work_mode="remote",
                    posted_at=now,
                    show_salary_publicly=False,
                    fair_hiring_confirmed=True,
                    created_by=org_owner,
                    owner_id=org_owner,
                )
            )
    await db.commit()


# Step 7d: synthetic development submissions migrated from the applicant demo.
# No fabricated ATS/practice results, messages, interview rounds or qualifications.
STEP7D_APPLICANTS = [
    ("aanya", "Aanya Sen", "Senior Product Designer", "job-1", "applied", False, "2200000.00"),
    ("blind", "Development Blind Applicant", "Software Engineer", "blind", "shortlisted", True, "1800000.00"),
    ("rohan", "Rohan Kapoor", "UX Researcher", "job-3", "interview", False, "2000000.00"),
    # Second applicant on job-1 so the Step 7e compare page has a real
    # side-by-side (the wired page requires at least two per job).
    ("meera", "Meera Iyer", "Product Designer", "job-1", "review", False, "1950000.00"),
]


async def seed_step7d_pipeline(db: AsyncSession, org: Organization, owner: User) -> None:
    """Stable, fill-only dev accounts/submissions; never rewrite an application or policy."""
    settings = get_settings()
    if settings.ENVIRONMENT != "development":
        raise RuntimeError("Applicant samples require ENVIRONMENT=development")
    from app.models.application_note import ApplicationNote
    from app.models.file import File, FileKind
    from app.models.job_application import ApplicationStageEvent, JobApplication
    from app.schemas.file import FileUploadCreate
    from app.schemas.job_application import ApplicationCreate
    from app.services import file_service, job_application_service
    from app.services.file_processing_service import get_scanner, process_file
    from app.services.storage_service import get_storage

    if org.deleted_at or org.status != "active" or owner.primary_email != "employer@forma.dev":
        return
    now = datetime.now(UTC)
    member = (await db.execute(select(User).where(User.primary_email == "hiring-member@forma.dev"))).scalar_one_or_none()
    note_author = (await db.execute(select(User).where(User.primary_email == "hiring-admin@forma.dev"))).scalar_one_or_none()
    if member and not (await db.execute(select(OrganizationMember.id).where(
        OrganizationMember.org_id == org.id, OrganizationMember.user_id == member.id,
        OrganizationMember.status == "active", OrganizationMember.deleted_at.is_(None),
        OrganizationMember.role != OrgRole.viewer,
    ))).first():
        member = None
    if note_author and not (await db.execute(select(OrganizationMember.id).where(
        OrganizationMember.org_id == org.id, OrganizationMember.user_id == note_author.id,
        OrganizationMember.status == "active", OrganizationMember.deleted_at.is_(None),
        OrganizationMember.role.in_([OrgRole.owner, OrgRole.admin]),
    ))).first():
        note_author = None
    for key, name, headline, job_key, stage, blind, salary in STEP7D_APPLICANTS:
        job_id = uuid.uuid5(org.id, "step7d:blind-job") if blind else uuid.uuid5(org.id, f"step7a:{job_key}")
        job = await db.get(Job, job_id)
        if job is None and blind:
            job = Job(
                id=job_id, org_id=org.id, title="Software Engineer — blind review development sample",
                description="Synthetic development job for blind applicant review.",
                requirements="Role-related engineering experience.", work_mode="remote", status="open",
                owner_id=owner.id, created_by=owner.id, blind_review_enabled=True,
                fair_hiring_confirmed=True, posted_at=now,
            )
            db.add(job)
            await db.flush()
        if job is None or job.deleted_at or job.status != "open":
            continue
        user_id = uuid.uuid5(org.id, "step7d:person:" + key)
        user = await db.get(User, user_id)
        if user is None:
            email = f"pipeline-{key}@forma.dev"
            if (await db.execute(select(User.id).where(User.primary_email == email))).first():
                continue  # Never take over a pre-existing account with this address.
            user = User(
                id=user_id, primary_email=email, display_name=name, headline=headline,
                bio="Synthetic development profile for applicant review; not a real candidate.",
                password_hash=hash_password(DEV_PASSWORD), status=AccountStatus.active,
                email_verified_at=now,
            )
            db.add(user)
            await db.flush()
            db.add(UserRoleRow(user_id=user.id, role=UserRole.jobseeker, is_primary=True))
            await db.commit()
        if user.deleted_at or user.status != AccountStatus.active:
            continue
        app_id = uuid.uuid5(org.id, "step7d:application:" + key)
        prior = (await db.execute(select(JobApplication.id).where(
            JobApplication.job_id == job.id, JobApplication.applicant_id == user.id
        ))).first()
        if await db.get(JobApplication, app_id) or prior:
            continue  # Including deleted applications; no resurrection or overwritten decisions.
        file_id = None
        if not blind and getattr(settings, "FILE_SCANNER", "unconfigured") == "dev_clean":
            filename = f"step7d-{key}-development-resume.pdf"
            file = (await db.execute(select(File).where(
                File.uploaded_by == user.id, File.file_name == filename
            ))).scalars().first()
            if file is None:
                storage = get_storage()
                content = _step4_sample_pdf(name)
                reservation = await file_service.request_upload(db, user, FileUploadCreate(
                    kind=FileKind.resume, file_name=filename, mime_type="application/pdf", byte_size=len(content)
                ), storage)
                file = await db.get(File, reservation.file.id)
                assert file and file.upload_storage_key
                await storage.put(file.upload_storage_key, content, "application/pdf")
                await file_service.confirm(db, user, file.id)
                await process_file(file.id, async_session_factory, storage, get_scanner())
                await db.refresh(file)
            if not file.deleted_at and not file.purged_at and file.upload_status == "ready" and file.scan_status == "clean":
                file_id = file.id
        created = now - timedelta(days=2 if key == "aanya" else 4 if blind else 6)
        payload = ApplicationCreate(accuracy_confirmed=True, consent_share=True, salary_expectation=Decimal(salary))
        row = JobApplication(
            id=app_id, job_id=job.id, applicant_id=user.id, stage=stage,
            is_blind=job.blind_review_enabled and stage in {"applied", "review", "shortlisted"},
            source="platform", resume_file_id=file_id, salary_expectation=Decimal(salary), currency="INR",
            consent_share=True, accuracy_confirmed_at=created, consent_shared_at=created,
            profile_snapshot=await job_application_service.snapshot(db, user, payload),
            job_snapshot={"id": str(job.id), "org_id": str(org.id), "title": job.title, "company_name": org.name},
            screening_answers=[], cover_note="Development sample application, not a real submission.",
            submission_fingerprint=job_application_service.fingerprint(payload),
            assignee_id=member.id if member else None,
            created_at=created, updated_at=now, stage_changed_at=now,
        )
        db.add(row)
        await db.flush()
        db.add(ApplicationStageEvent(application_id=row.id, from_stage=None, to_stage="applied", actor_id=user.id, created_at=created))
        if stage != "applied":
            db.add(ApplicationStageEvent(application_id=row.id, from_stage="applied", to_stage=stage, actor_id=owner.id, created_at=now))
        if key == "aanya" and note_author:
            db.add(ApplicationNote(
                id=uuid.uuid5(app_id, "private-demo-note"), application_id=app_id, author_id=note_author.id,
                body="Strong design portfolio, specifically in design systems and multi-platform consistency. Recommended for technical panel. (Synthetic development note.)",
            ))
        await db.commit()


# Step 7e/7f: scorecard, score and interview samples moved out of the wired
# compare / scoring-panel / interview pages' former demo data.
STEP7E_SCORECARD_CRITERIA = [
    ("Problem solving", 25, ["1 = No example given", "4 = Specific example with measurable outcome"]),
    ("Communication", 20, ["1 = Unclear responses", "4 = Clear, structured, audience-appropriate"]),
    ("Role skills", 30, ["1 = Below required level", "4 = Exceeds requirements"]),
    ("Ownership", 15, ["1 = Needs constant direction", "4 = Drives work to completion"]),
    ("Collaboration", 10, ["1 = Works in isolation", "4 = Actively helps teammates"]),
]


async def seed_step7e7f(db: AsyncSession) -> None:
    """Fill-only scorecard/score/interview samples; never rewrites existing rows."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Step 7e/7f samples require ENVIRONMENT=development")
    from app.models.interview import Interview, InterviewFeedback, InterviewParticipant
    from app.models.job_application import JobApplication
    from app.models.scorecard import ApplicationScore, Scorecard, ScorecardCriterion

    now = datetime.now(UTC)
    owner = (await db.execute(select(User).where(User.primary_email == "employer@forma.dev"))).scalar_one_or_none()
    if owner is None or owner.deleted_at or owner.status != AccountStatus.active:
        return
    org = (await db.execute(
        select(Organization)
        .join(OrganizationMember, OrganizationMember.org_id == Organization.id)
        .where(
            OrganizationMember.user_id == owner.id,
            OrganizationMember.role == OrgRole.owner,
            Organization.type == "employer",
            Organization.deleted_at.is_(None),
        )
    )).scalars().first()
    if org is None or org.deleted_at or org.status != "active":
        return
    member = (await db.execute(
        select(User)
        .join(OrganizationMember, OrganizationMember.user_id == User.id)
        .where(
            OrganizationMember.org_id == org.id,
            User.primary_email == "hiring-member@forma.dev",
            User.deleted_at.is_(None),
            User.status == AccountStatus.active,
            OrganizationMember.status == "active",
            OrganizationMember.deleted_at.is_(None),
            OrganizationMember.role != "viewer",
        )
    )).scalars().first()

    # --- Step 7e: one org-level scorecard (skip orgs that already have cards).
    card_id = uuid.uuid5(org.id, "step7e:scorecard")
    card = await db.get(Scorecard, card_id)
    if card is None:
        foreign = (await db.execute(
            select(Scorecard.id).where(Scorecard.org_id == org.id).limit(1)
        )).first()
        if foreign is None:
            card = Scorecard(
                id=card_id, org_id=org.id, name="Hiring Panel Scorecard",
                job_id=None, is_platform=False,
            )
            db.add(card)
            await db.flush()
            for order, (name, weight, anchors) in enumerate(STEP7E_SCORECARD_CRITERIA):
                db.add(ScorecardCriterion(
                    id=uuid.uuid5(card_id, f"criterion:{order}"),
                    scorecard_id=card_id, name=name, weight=weight,
                    anchors=anchors, display_order=order,
                ))
            await db.flush()
    if card is None:
        await db.commit()
        return

    # Owner scores Aanya; the member scores Rohan (fill-only per author+cell).
    for app_key, scorer, values in (
        ("aanya", owner, (4, 5, 4, 3, 4)),
        ("rohan", member, (3, 4, 5, 3, 5)),
    ):
        if scorer is None:
            continue
        app_id = uuid.uuid5(org.id, "step7d:application:" + app_key)
        if await db.get(JobApplication, app_id) is None:
            continue
        for order, value in enumerate(values):
            criterion_id = uuid.uuid5(card_id, f"criterion:{order}")
            prior = (await db.execute(
                select(ApplicationScore.id).where(
                    ApplicationScore.application_id == app_id,
                    ApplicationScore.criterion_id == criterion_id,
                    ApplicationScore.interviewer_id == scorer.id,
                )
            )).first()
            if prior is not None:
                continue
            db.add(ApplicationScore(
                id=uuid.uuid5(card_id, f"score:{scorer.id}:{app_id}:{order}"),
                application_id=app_id, criterion_id=criterion_id,
                interviewer_id=scorer.id, score=value,
            ))

    # --- Step 7f: employer interviews on the 7d pipeline applications.
    def _at(days: int, hour: int) -> datetime:
        return (now + timedelta(days=days)).replace(
            hour=hour, minute=0, second=0, microsecond=0
        )

    async def _add_interview(
        iid: uuid.UUID, application_id: uuid.UUID, round_name: str,
        fmt: str, status: str, at: datetime, duration: int,
        meeting_url: str | None, panelists: list[User],
        responses: dict[uuid.UUID, str], feedback: list[tuple[User, str, str]],
    ) -> None:
        application = await db.get(JobApplication, application_id)
        if application is None:
            return
        if await db.get(Interview, iid) is None:
            db.add(Interview(
                id=iid, application_id=application_id, round_name=round_name,
                format=fmt, status=status, scheduled_at=at,
                duration_min=duration, meeting_url=meeting_url,
                created_by=owner.id,
            ))
            await db.flush()
        for user_id, side in (
            [(application.applicant_id, "candidate")]
            + [(p.id, "interviewer") for p in panelists]
        ):
            existing = await db.get(InterviewParticipant, (iid, user_id))
            if existing is not None:
                continue
            response = responses.get(user_id)
            db.add(InterviewParticipant(
                interview_id=iid, user_id=user_id, side=side,
                response=response,
                responded_at=(
                    min(at - timedelta(days=1), now) if response else None
                ),
            ))
        for author, recommendation, summary in feedback:
            fb_id = uuid.uuid5(iid, f"feedback:{author.id}")
            prior = (await db.execute(
                select(InterviewFeedback.id).where(
                    InterviewFeedback.interview_id == iid,
                    InterviewFeedback.author_id == author.id,
                )
            )).first()
            if prior is not None:
                continue
            db.add(InterviewFeedback(
                id=fb_id, interview_id=iid, author_id=author.id,
                recommendation=recommendation, summary=summary,
                submitted_at=now - timedelta(days=1),
            ))
        await db.flush()

    aanya_app = uuid.uuid5(org.id, "step7d:application:aanya")
    rohan_app = uuid.uuid5(org.id, "step7d:application:rohan")
    if member is not None:
        await _add_interview(
            uuid.uuid5(org.id, "step7f:interview:aanya-panel"),
            aanya_app, "Technical Panel", "video", "scheduled",
            _at(2, 10), 45, "https://meet.forma.dev/interview-aanya-panel-dev",
            [owner, member],
            {member.id: "accepted"},
            [],
        )
    await _add_interview(
        uuid.uuid5(org.id, "step7f:interview:rohan-screen"),
        rohan_app, "Recruiter Screen", "phone", "scheduled",
        _at(4, 11), 30, None,
        [owner],
        {},
        [],
    )
    if member is not None:
        await _add_interview(
            uuid.uuid5(org.id, "step7f:interview:rohan-final"),
            rohan_app, "Final Round", "video", "completed",
            _at(-2, 14), 60, "https://meet.forma.dev/interview-rohan-final-dev",
            [owner, member],
            {},
            [(owner, "yes", "Strong research portfolio; clear problem framing. Hire.")],
        )

    # --- Step 7f: two interviews for the jobseeker dev account (7bc apps).
    candidate = (await db.execute(
        select(User).where(User.primary_email == "jobseeker@forma.dev")
    )).scalar_one_or_none()
    if candidate is not None and not candidate.deleted_at:
        ns = uuid.uuid5(uuid.NAMESPACE_URL, "forma:development:careers:7bc")
        spd_app = uuid.uuid5(ns, "application:senior-product-designer")
        pd_app = uuid.uuid5(ns, "application:product-designer")
        await _add_interview(
            uuid.uuid5(spd_app, "step7f:interview:js-portfolio"),
            spd_app, "Portfolio Conversation", "video", "scheduled",
            _at(3, 15), 45, "https://meet.forma.dev/interview-jobseeker-portfolio-dev",
            [owner],
            {},
            [],
        )
        await _add_interview(
            uuid.uuid5(pd_app, "step7f:interview:js-manager"),
            pd_app, "Hiring Manager Chat", "video", "completed",
            _at(-5, 12), 30, "https://meet.forma.dev/interview-jobseeker-manager-dev",
            [owner],
            {candidate.id: "accepted"},
            [(owner, "yes", "Solid portfolio walkthrough; move forward with the panel.")],
        )

    await db.commit()



# Step 7g/7h: job-offer, hire and onboarding-checklist samples (fill-only).
async def seed_step7g7h(db: AsyncSession) -> None:
    """Fill-only offer/hire/checklist samples; never rewrites an existing row."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Step 7g/7h samples require ENVIRONMENT=development")
    from app.models.hire import (
        Hire,
        HireOnboardingItem,
        HireStatus,
        OnboardingItemStatus,
        OnboardingTemplate,
        OnboardingTemplateItem,
    )
    from app.models.job_application import ApplicationStageEvent, JobApplication
    from app.models.offer import JobOffer, JobOfferStatus

    now = datetime.now(UTC)
    owner = (
        await db.execute(select(User).where(User.primary_email == "employer@forma.dev"))
    ).scalar_one_or_none()
    if owner is None or owner.deleted_at or owner.status != AccountStatus.active:
        return
    org = (
        await db.execute(
            select(Organization)
            .join(OrganizationMember, OrganizationMember.org_id == Organization.id)
            .where(
                OrganizationMember.user_id == owner.id,
                OrganizationMember.role == OrgRole.owner,
                Organization.type == "employer",
                Organization.deleted_at.is_(None),
            )
        )
    ).scalars().first()
    if org is None or org.deleted_at or org.status != "active":
        return
    member = (
        await db.execute(
            select(User)
            .join(OrganizationMember, OrganizationMember.user_id == User.id)
            .where(
                OrganizationMember.org_id == org.id,
                User.primary_email == "hiring-member@forma.dev",
                User.deleted_at.is_(None),
                User.status == AccountStatus.active,
                OrganizationMember.status == "active",
                OrganizationMember.deleted_at.is_(None),
                OrganizationMember.role != "viewer",
            )
        )
    ).scalars().first()
    candidate = (
        await db.execute(select(User).where(User.primary_email == "jobseeker@forma.dev"))
    ).scalar_one_or_none()

    def _offer_stage_move(app: JobApplication, to_stage: str) -> None:
        """Mirror send()/create_from_offer stage movement (fill-only)."""
        if app.stage == to_stage:
            return
        db.add(
            ApplicationStageEvent(
                application_id=app.id,
                from_stage=app.stage,
                to_stage=to_stage,
                actor_id=owner.id,
                created_at=now,
            )
        )
        app.stage = to_stage
        app.stage_changed_at = now

    async def _seed_offer(
        *,
        app_id: uuid.UUID,
        suffix: str,
        status: str,
        base: str,
        bonus: str,
        equity: str | None,
        joining: str | None,
        created_days_ago: int,
        expires_in_days: int,
        responded_days_ago: int | None = None,
        owner_id: uuid.UUID | None = None,
        namespace: uuid.UUID | None = None,
    ) -> uuid.UUID | None:
        app = await db.get(JobApplication, app_id)
        if app is None or app.deleted_at is not None:
            return None
        ns = namespace or org.id
        offer_id = uuid.uuid5(ns, f"step7g7h:offer:{suffix}")
        if await db.get(JobOffer, offer_id) is not None:
            return offer_id
        job = await db.get(Job, app.job_id)
        offer = JobOffer(
            id=offer_id,
            application_id=app.id,
            title=job.title if job is not None else "Development sample offer",
            base_salary=Decimal(base),
            bonus_amount=Decimal(bonus),
            equity_pct=Decimal(equity) if equity is not None else None,
            joining_bonus=Decimal(joining) if joining is not None else None,
            currency="INR",
            start_date=(now + timedelta(days=30)).date(),
            expires_on=(now + timedelta(days=expires_in_days)).date(),
            status=JobOfferStatus(status),
            owner_id=owner_id or owner.id,
            responded_at=(
                now - timedelta(days=responded_days_ago)
                if responded_days_ago is not None
                else None
            ),
            created_at=now - timedelta(days=created_days_ago),
        )
        db.add(offer)
        # A non-draft offer was sent at least once (mirrors the send flow).
        if status != "draft":
            _offer_stage_move(app, "offered")
        await db.flush()
        return offer_id

    # --- Onboarding checklist templates (org-scoped;1-2 fill-only rows).
    tpl_specs = [
        (
            "engineering",
            "Engineering Onboarding",
            [
                ("Admin", "Laptop, email and tool access", "admin", 0),
                ("Week 1", "Team introductions and org overview", "owner", 1),
                ("Week 1", "Repository and staging environment access", "member", 2),
                ("Week 2", "First deliverable check-in", "owner", 7),
            ],
        ),
        (
            "general",
            "General Onboarding",
            [
                ("Admin", "Contract and payroll details", "admin", 0),
                ("Week 1", "Handbook, policies and benefits enrolment", "admin", 1),
                ("Week 2", "30-day goals with the manager", "owner", 14),
            ],
        ),
    ]
    templates: dict[str, OnboardingTemplate] = {}
    for key, name, item_specs in tpl_specs:
        template_id = uuid.uuid5(org.id, f"step7g7h:template:{key}")
        template = await db.get(OnboardingTemplate, template_id)
        if template is None:
            template = OnboardingTemplate(
                id=template_id, org_id=org.id, name=name, is_platform=False
            )
            db.add(template)
            await db.flush()
            for order, (section, title, role, offset) in enumerate(item_specs):
                db.add(
                    OnboardingTemplateItem(
                        id=uuid.uuid5(template_id, f"item:{order}"),
                        template_id=template_id,
                        section=section,
                        title=title,
                        owner_role=role,
                        due_offset_days=offset,
                        display_order=order,
                    )
                )
            await db.flush()
        templates[key] = template
    await db.flush()

    # --- Employer-side offers on the Step 7d pipeline applications:
    # draft / sent / accepted / expired mix (one live offer per application).
    aanya_app = uuid.uuid5(org.id, "step7d:application:aanya")
    rohan_app = uuid.uuid5(org.id, "step7d:application:rohan")
    meera_app = uuid.uuid5(org.id, "step7d:application:meera")
    blind_app = uuid.uuid5(org.id, "step7d:application:blind")

    await _seed_offer(
        app_id=aanya_app, suffix="aanya:draft", status="draft",
        base="2200000", bonus="200000", equity="0.30", joining=None,
        created_days_ago=1, expires_in_days=5,
    )
    await _seed_offer(
        app_id=rohan_app, suffix="rohan:sent", status="sent",
        base="2000000", bonus="150000", equity="0.25", joining=None,
        created_days_ago=2, expires_in_days=7,
        owner_id=member.id if member is not None else None,
    )
    meera_offer = await _seed_offer(
        app_id=meera_app, suffix="meera:accepted", status="accepted",
        base="1950000", bonus="100000", equity="0.20", joining="50000",
        created_days_ago=3, expires_in_days=10, responded_days_ago=1,
    )
    await _seed_offer(
        app_id=blind_app, suffix="blind:expired", status="expired",
        base="1800000", bonus="100000", equity=None, joining=None,
        created_days_ago=12, expires_in_days=-3,
    )

    # --- One hire from Meera's accepted offer, with the general checklist
    # copied onto the hire (mirrors create_from_offer's template copy).
    if meera_offer is not None:
        hire_id = uuid.uuid5(org.id, "step7g7h:hire:meera")
        if await db.get(Hire, hire_id) is None:
            meera_user_id = uuid.uuid5(org.id, "step7d:person:meera")
            meera_app_row = await db.get(JobApplication, meera_app)
            job = await db.get(Job, meera_app_row.job_id) if meera_app_row else None
            start_date = (now + timedelta(days=14)).date()
            hire = Hire(
                id=hire_id,
                application_id=meera_app,
                offer_id=meera_offer,
                org_id=org.id,
                user_id=meera_user_id,
                department=(job.department if job is not None else None) or "design",
                manager_id=member.id if member is not None else owner.id,
                owner_id=owner.id,
                start_date=start_date,
                status=HireStatus.pending_onboarding,
            )
            db.add(hire)
            await db.flush()
            general = templates.get("general")
            if general is not None:
                items = (
                    await db.execute(
                        select(OnboardingTemplateItem)
                        .where(OnboardingTemplateItem.template_id == general.id)
                        .order_by(OnboardingTemplateItem.display_order, OnboardingTemplateItem.id)
                    )
                ).scalars().all()
                for order, item in enumerate(items):
                    db.add(
                        HireOnboardingItem(
                            id=uuid.uuid5(hire_id, f"item:{order}"),
                            hire_id=hire_id,
                            section=item.section,
                            title=item.title,
                            owner_id=None,  # role -> person is assigned per hire
                            due_on=(
                                start_date + timedelta(days=item.due_offset_days)
                                if item.due_offset_days is not None
                                else None
                            ),
                            status=OnboardingItemStatus.pending,
                        )
                    )
            if meera_app_row is not None:
                _offer_stage_move(meera_app_row, "hired")
            await db.flush()

    # --- Jobseeker-side offers on the Step 7bc career applications:
    # two sent (Active tab + compare needs two) and one accepted.
    if candidate is not None and not candidate.deleted_at and candidate.status == AccountStatus.active:
        ns = uuid.uuid5(uuid.NAMESPACE_URL, "forma:development:careers:7bc")
        for job_key, status, base, bonus, equity, joining, created_days, expires_in, responded in (
            ("senior-product-designer", "sent", "2400000", "200000", "0.50", None, 2, 7, None),
            ("product-designer", "sent", "1800000", "100000", "0.25", None, 2, 7, None),
            ("ux-researcher", "accepted", "1600000", "80000", "0.10", "25000", 4, 10, 1),
        ):
            await _seed_offer(
                app_id=uuid.uuid5(ns, f"application:{job_key}"),
                suffix=job_key,
                status=status,
                base=base,
                bonus=bonus,
                equity=equity,
                joining=joining,
                created_days_ago=created_days,
                expires_in_days=expires_in,
                responded_days_ago=responded,
                namespace=ns,
            )

    await db.commit()



# Step 7i: the three hiring requests formerly hard-coded in
# frontend/app/employer/employer-data.js (hiringRequests). Requester emails
# map the demo names onto the seeded Northstar team; the demo's viewer
# requester (a viewer cannot request) is attributed to the member instead.
STEP7I_REQUESTS = [
    {
        "key": "senior-product-designer",
        "role_title": "Senior Product Designer",
        "department": "product",
        "headcount": 1,
        "urgency": "high",
        "requested_by": "hiring-admin@forma.dev",
        "approver": "employer@forma.dev",
        "target_start": date(2026, 12, 1),
        "budget_amount": Decimal("2400000.00"),
        "status": "approved",
        "employment_type": "full_time",
        "work_mode": "hybrid",
        "hiring_manager": "hiring-admin@forma.dev",
        "skills": ["Figma", "Design Systems", "User research"],
        "why_now": "growth",
        "justification": "Second product squad starts in December and has no design owner.",
    },
    {
        "key": "software-engineer",
        "role_title": "Software Engineer",
        "department": "engineering",
        "headcount": 2,
        "urgency": "normal",
        "requested_by": "hiring-member@forma.dev",
        "approver": "hiring-admin@forma.dev",
        "target_start": date(2027, 1, 15),
        "budget_amount": Decimal("2000000.00"),
        "status": "pending",
        "employment_type": "full_time",
        "work_mode": "remote",
        "hiring_manager": "hiring-member@forma.dev",
        "skills": ["React", "Node.js", "TypeScript"],
        "why_now": "new_project",
        "justification": "Patient-portal rewrite needs two more full-stack engineers for Q1.",
    },
    {
        "key": "ux-researcher",
        "role_title": "UX Researcher",
        "department": "design",
        "headcount": 1,
        "urgency": "low",
        "requested_by": "hiring-member@forma.dev",
        "approver": None,
        "target_start": date(2027, 2, 1),
        "budget_amount": Decimal("2200000.00"),
        "status": "draft",
        "employment_type": "contract",
        "work_mode": "onsite",
        "hiring_manager": None,
        "skills": ["User research"],
        "why_now": "skill_gap",
        "justification": None,
    },
]

# Step 7j: talent profiles for the two seeded seekers (formerly the demo
# store's talentResults) plus the "Backend 2026" shortlist (formerly
# shortlists) and one sent invitation so the outreach tab has history.
STEP7J_TALENT = [
    {
        "email": "talent-designer@forma.dev",
        "headline": "Product Designer",
        "total_experience_yrs": Decimal("3.0"),
        "current_location": "Kolkata",
        "preferred_mode": "hybrid",
        "availability": "immediate",
        "skills": ["Figma", "React", "User research"],
    },
    {
        "email": "talent-engineer@forma.dev",
        "headline": "Software Engineer",
        "total_experience_yrs": Decimal("6.0"),
        "current_location": "Remote",
        "preferred_mode": "remote",
        "availability": "one_month",
        "skills": ["React", "Node.js", "TypeScript"],
    },
]


async def seed_step7i7j(db: AsyncSession) -> None:
    """Fill-only hiring-request / talent-sourcing samples for the Northstar
    employer org; never rewrites an existing row. Dev only."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Step 7i/7j samples require ENVIRONMENT=development")
    from app.models.hiring_request import HiringRequest
    from app.models.talent import AvailabilityMode, TalentProfile, TalentProfileSkill
    from app.models.talent import WorkMode as TalentWorkMode
    from app.models.talent_sourcing import (
        TalentOutreach,
        TalentShortlist,
        TalentShortlistMember,
    )
    from app.services.talent_service import resolve_skills

    users = {
        u.primary_email: u
        for u in (
            await db.execute(
                select(User).where(
                    User.deleted_at.is_(None),
                    User.primary_email.like("%@forma.dev"),
                )
            )
        ).scalars()
    }
    owner = users.get("employer@forma.dev")
    if owner is None or owner.status != AccountStatus.active:
        return
    org = (
        await db.execute(
            select(Organization)
            .join(OrganizationMember, OrganizationMember.org_id == Organization.id)
            .where(
                OrganizationMember.user_id == owner.id,
                OrganizationMember.role == OrgRole.owner,
                Organization.type == "employer",
                Organization.deleted_at.is_(None),
            )
        )
    ).scalars().first()
    if org is None or org.status != "active":
        return
    namespace = uuid.uuid5(org.id, "step7i7j")

    # 7i: hiring requests (by fixed id; never overwritten).
    for spec in STEP7I_REQUESTS:
        request_id = uuid.uuid5(namespace, "request:" + str(spec["key"]))
        if await db.get(HiringRequest, request_id) is not None:
            continue
        requester = users.get(str(spec["requested_by"]))
        approver = users.get(str(spec["approver"])) if spec["approver"] else None
        manager = users.get(str(spec["hiring_manager"])) if spec["hiring_manager"] else None
        db.add(
            HiringRequest(
                id=request_id,
                org_id=org.id,
                role_title=spec["role_title"],
                department=spec["department"],
                headcount=spec["headcount"],
                urgency=spec["urgency"],
                requested_by=requester.id if requester else owner.id,
                approver_id=approver.id if approver else None,
                target_start=spec["target_start"],
                budget_amount=spec["budget_amount"],
                currency="INR",
                status=spec["status"],
                employment_type=spec["employment_type"],
                work_mode=spec["work_mode"],
                hiring_manager_id=manager.id if manager else None,
                skills=list(spec["skills"]),  # type: ignore[call-overload]
                why_now=spec["why_now"],
                justification=spec["justification"],
            )
        )
    await db.commit()

    # 7j: searchable talent profiles for the seeded seekers.
    seekers: list[User] = []
    for spec in STEP7J_TALENT:
        seeker = users.get(str(spec["email"]))
        if seeker is None or seeker.status != AccountStatus.active:
            continue
        seekers.append(seeker)
        if await db.get(TalentProfile, seeker.id) is not None:
            continue
        db.add(
            TalentProfile(
                user_id=seeker.id,
                headline=spec["headline"],
                total_experience_yrs=spec["total_experience_yrs"],
                current_location=spec["current_location"],
                preferred_mode=TalentWorkMode(str(spec["preferred_mode"])),
                availability=AvailabilityMode(str(spec["availability"])),
                is_searchable=True,
            )
        )
        await db.flush()
        for skill in await resolve_skills(db, list(spec["skills"])):  # type: ignore[call-overload]
            db.add(TalentProfileSkill(user_id=seeker.id, skill_id=skill.id))
    await db.commit()

    # 7j: the "Backend 2026" shortlist with the seeded seekers.
    shortlist_id = uuid.uuid5(namespace, "shortlist:backend-2026")
    if await db.get(TalentShortlist, shortlist_id) is None:
        db.add(
            TalentShortlist(
                id=shortlist_id, org_id=org.id, name="Backend 2026", created_by=owner.id
            )
        )
        await db.flush()
        for seeker in seekers:
            db.add(
                TalentShortlistMember(
                    shortlist_id=shortlist_id, user_id=seeker.id, added_by=owner.id
                )
            )
        await db.commit()

    # 7j: one sent invitation (engineer -> an open Northstar job).
    engineer = users.get("talent-engineer@forma.dev")
    open_job = (
        await db.execute(
            select(Job)
            .where(Job.org_id == org.id, Job.status == "open", Job.deleted_at.is_(None))
            .order_by(Job.created_at)
            .limit(1)
        )
    ).scalars().first()
    if engineer is not None and open_job is not None:
        outreach_id = uuid.uuid5(namespace, "outreach:engineer")
        exists = (
            await db.execute(
                select(TalentOutreach.id).where(
                    TalentOutreach.org_id == org.id,
                    TalentOutreach.candidate_user_id == engineer.id,
                    TalentOutreach.job_id == open_job.id,
                )
            )
        ).first()
        if exists is None and await db.get(TalentOutreach, outreach_id) is None:
            db.add(
                TalentOutreach(
                    id=outreach_id,
                    org_id=org.id,
                    candidate_user_id=engineer.id,
                    job_id=open_job.id,
                    note="Your Node.js and TypeScript work looks like a great fit.",
                    sent_by=owner.id,
                )
            )
            await db.commit()



# Step 7t: records formerly inline in frontend/app/startup/hiring/hiring-app.jsx
# (`jobSeed`, the overview's hiring-request rows, `people`, and the employer
# page's Acme copy), re-homed on the founder's startup org. Applicant counts,
# stage bars and "+N new" badges were demo numbers and are NOT recreated.
STEP7T_JOBS = [
    ("job-01", "Backend Engineer", "engineering", "Remote · India", "remote", JobStatus.open, 31),
    ("job-02", "Product Designer", "product", "Kolkata · Hybrid", "hybrid", JobStatus.open, 38),
    ("job-03", "Growth Associate", "sales", "Remote · India", "remote", JobStatus.draft, 0),
]
# (key, role_title, department, urgency, target_start, status, why_now)
STEP7T_REQUESTS = [
    ("backend-engineer", "Backend Engineer", "engineering", "high", date(2026, 12, 1), "approved", "stage_plan"),
    ("product-designer", "Product Designer", "product", "normal", date(2026, 12, 15), "pending", "growth"),
    ("growth-associate", "Growth Associate", "sales", "low", date(2027, 1, 5), "draft", "skill_gap"),
]
STEP7T_TALENT = [
    # The demo's Ishita Roy had consent=false: kept non-searchable so the
    # privacy gate is visible in development (she never appears in search).
    ("talent-ananya@forma.dev", "Senior Backend Engineer", "6.0", "Bengaluru, India", "remote", "two_weeks", ["Node.js", "PostgreSQL", "AWS"], True),
    ("talent-rohan@forma.dev", "Full-stack Engineer", "4.0", "Pune, India", "hybrid", "one_month", ["TypeScript", "Node.js", "Redis"], True),
    ("talent-ishita@forma.dev", "Platform Engineer", "5.0", "Kolkata, India", "onsite", "flexible", ["Go", "AWS", "Kubernetes"], False),
    ("talent-kabir@forma.dev", "Backend Developer", "3.0", "Remote · India", "remote", "immediate", ["Python", "PostgreSQL", "Docker"], True),
]
STEP7T_MISSION = "Help every ambitious business make better financial decisions."


async def seed_step7t(db: AsyncSession) -> None:
    """Fill-only startup-hiring samples (jobs, hiring requests, searchable
    candidates, a shortlist, the employer-page mission) for the founder's
    startup org; never rewrites an existing row. Dev only."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Step 7t samples require ENVIRONMENT=development")
    from app.models.hiring_request import HiringRequest
    from app.models.talent import AvailabilityMode
    from app.models.talent_sourcing import TalentShortlist, TalentShortlistMember
    from app.services.talent_service import resolve_skills

    users = {
        u.primary_email: u
        for u in (
            await db.execute(
                select(User).where(User.deleted_at.is_(None), User.primary_email.like("%@forma.dev"))
            )
        ).scalars()
    }
    owner = users.get("founder@forma.dev")
    if owner is None or owner.status != AccountStatus.active:
        return
    org = (
        await db.execute(
            select(Organization)
            .join(OrganizationMember, OrganizationMember.org_id == Organization.id)
            .where(
                OrganizationMember.user_id == owner.id,
                OrganizationMember.role == OrgRole.owner,
                Organization.type == "startup",
                Organization.deleted_at.is_(None),
            )
            .order_by(Organization.created_at)
        )
    ).scalars().first()
    if org is None or org.status != "active":
        return
    now = datetime.now(UTC)
    namespace = uuid.uuid5(org.id, "step7t")

    # Startup member (hiring role) for the member-path checks.
    teammate = users.get("startup-member@forma.dev")
    if teammate is not None:
        exists = (
            await db.execute(
                select(OrganizationMember.id).where(
                    OrganizationMember.org_id == org.id, OrganizationMember.user_id == teammate.id
                )
            )
        ).first()
        if exists is None:
            db.add(
                OrganizationMember(
                    org_id=org.id, user_id=teammate.id, role=OrgRole.member,
                    status=MemberStatus.active, title="Engineering lead",
                    joined_at=now, last_active_at=now,
                )
            )

    # Employer-page copy (fill-only).
    profile = await db.get(StartupProfile, org.id)
    if profile is not None and not profile.mission:
        profile.mission = STEP7T_MISSION

    # Jobs (stable ids; never overwrite edits).
    for key, title, department, location, mode, status, days in STEP7T_JOBS:
        job_id = uuid.uuid5(namespace, f"job:{key}")
        if await db.get(Job, job_id) is not None:
            continue
        db.add(
            Job(
                id=job_id, org_id=org.id, title=title, department=department,
                location=location, work_mode=mode, status=status,
                owner_id=owner.id, created_by=owner.id,
                description=f"{org.name} is hiring a {title} to help ship the next stage of the product.",
                requirements="Relevant experience and a track record of shipping with small teams.",
                fair_hiring_confirmed=True,
                posted_at=now - timedelta(days=days) if status == JobStatus.open else None,
            )
        )
    await db.commit()

    # Hiring requests; the approved one links to an exit criterion of the
    # startup's current stage when the 5i criteria are bootstrapped.
    criterion = None
    if profile is not None:
        criterion = (
            await db.execute(
                select(ReadinessCriterion)
                .where(
                    ReadinessCriterion.is_exit_criterion.is_(True),
                    ReadinessCriterion.is_active.is_(True),
                    ReadinessCriterion.stage == profile.stage,
                )
                .order_by(ReadinessCriterion.display_order)
            )
        ).scalars().first()
    member_id = teammate.id if teammate is not None else owner.id
    for key, title, department, urgency, start, req_status, why_now in STEP7T_REQUESTS:
        request_id = uuid.uuid5(namespace, f"request:{key}")
        if await db.get(HiringRequest, request_id) is not None:
            continue
        db.add(
            HiringRequest(
                id=request_id, org_id=org.id, role_title=title, department=department,
                headcount=1, urgency=urgency, target_start=start,
                requested_by=owner.id if req_status == "approved" else member_id,
                approver_id=owner.id if req_status != "draft" else None,
                budget_amount=Decimal("120000.00"), currency="INR", status=req_status,
                employment_type="full_time", work_mode="remote", skills=[],
                why_now=why_now,
                stage_criterion_id=criterion.id if criterion is not None and req_status == "approved" else None,
            )
        )
    await db.commit()

    # Searchable candidates (fill-only profiles).
    for email, headline, years, location, mode, availability, skills, searchable in STEP7T_TALENT:
        seeker = users.get(email)
        if seeker is None or seeker.status != AccountStatus.active:
            continue
        if not seeker.profile_public:
            seeker.profile_public = True
        if await db.get(TalentProfile, seeker.id) is not None:
            continue
        db.add(
            TalentProfile(
                user_id=seeker.id, headline=headline, total_experience_yrs=Decimal(years),
                current_location=location, preferred_mode=WorkMode(mode),
                availability=AvailabilityMode(availability), is_searchable=searchable,
            )
        )
        await db.flush()
        for skill in await resolve_skills(db, skills):
            db.add(TalentProfileSkill(user_id=seeker.id, skill_id=skill.id))
    await db.commit()

    # The founder's "Saved candidates" shortlist (the demo's savedTalent).
    shortlist_id = uuid.uuid5(namespace, "shortlist:saved")
    ananya = users.get("talent-ananya@forma.dev")
    if await db.get(TalentShortlist, shortlist_id) is None:
        db.add(TalentShortlist(id=shortlist_id, org_id=org.id, name="Saved candidates", created_by=owner.id))
        await db.flush()
        if ananya is not None:
            db.add(TalentShortlistMember(shortlist_id=shortlist_id, user_id=ananya.id, added_by=owner.id))
        await db.commit()


async def seed_step7no_resumes(db: AsyncSession, candidate: User) -> None:
    """Fill-only sample resumes and ATS run migrated from the old 7n/7o mock data."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Step 7n/7o samples require ENVIRONMENT=development")
    from app.models.resume import (
        Resume,
        ResumeAtsRun,
        ResumeEducation,
        ResumeExperience,
    )

    existing = (
        await db.execute(
            select(Resume.id).where(Resume.user_id == candidate.id, Resume.deleted_at.is_(None))
        )
    ).first()
    if existing is not None:
        return

    r1 = Resume(
        user_id=candidate.id,
        title="Senior Product Designer (Primary)",
        target_role="Product Designer",
        summary=(
            "Senior Product Designer with 6+ years driving UX strategy, design systems, "
            "and product metrics across B2B SaaS and enterprise marketplaces."
        ),
        template="Modern Clean",
        source="manual",
        ats_score=88,
        is_default=True,
    )
    r2 = Resume(
        user_id=candidate.id,
        title="UX Researcher & Strategy",
        target_role="UX Researcher",
        summary=(
            "UX Researcher focused on qualitative discovery, usability testing, "
            "and cross-functional product roadmap alignment."
        ),
        template="Minimalist Tech",
        source="manual",
        ats_score=82,
        is_default=False,
    )
    db.add_all([r1, r2])
    await db.flush()

    db.add_all(
        [
            ResumeExperience(
                resume_id=r1.id,
                role_title="Senior Product Designer",
                company="Vanguard Systems",
                period_label="2023 – Present",
                bullets=[
                    "Spearheaded enterprise dashboard redesign, reducing task completion time by 34%.",
                    "Architected unified multi-brand design system in Figma adopted by 18 engineering squads.",
                ],
                display_order=0,
            ),
            ResumeExperience(
                resume_id=r1.id,
                role_title="Product Designer",
                company="Pulse Digital",
                period_label="2020 – 2023",
                bullets=[
                    "Led end-to-end design for consumer fintech onboarding with 22% conversion increase.",
                    "Conducted 50+ qualitative user research sessions to map key churn triggers.",
                ],
                display_order=1,
            ),
            ResumeExperience(
                resume_id=r2.id,
                role_title="UX Research Associate",
                company="Pulse Digital",
                period_label="2020 – 2023",
                bullets=[
                    "Planned and executed foundational discovery studies for mobile payment features.",
                ],
                display_order=0,
            ),
            ResumeEducation(
                resume_id=r1.id,
                degree="B.Des in Interaction Design",
                school="National Institute of Design (NID)",
                year_label="2020",
                display_order=0,
            ),
            ResumeEducation(
                resume_id=r2.id,
                degree="B.Des in Interaction Design",
                school="National Institute of Design (NID)",
                year_label="2020",
                display_order=0,
            ),
            ResumeAtsRun(
                resume_id=r1.id,
                run_type="ats",
                score=88,
                matched_keywords=["Product Designer", "Design Systems", "Figma", "UX"],
                missing_keywords=["WCAG 2.1", "Tokens Studio"],
                suggestions=[
                    {
                        "section": "skills",
                        "original": None,
                        "tailored": "WCAG 2.1",
                        "rationale": "Consider adding 'WCAG 2.1' to your skills if applicable.",
                    }
                ],
            ),
        ]
    )
    await db.commit()


async def seed_step7pq_practice(db: AsyncSession, candidate: User) -> None:
    """Fill-only sample practice drills and sessions migrated from the old 7p/7q mock data."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Step 7p/7q samples require ENVIRONMENT=development")
    from datetime import UTC, datetime, timedelta

    from app.models.practice import (
        PracticeDrill,
        PracticeSession,
        PracticeTranscriptTurn,
    )

    existing_drills = (
        await db.execute(select(PracticeDrill.id).limit(1))
    ).scalar_one_or_none()
    drills_created: list[PracticeDrill] = []
    if existing_drills is None:
        drills_created = [
            PracticeDrill(
                category="Product Thinking",
                title="Design an ATM for children",
                difficulty="medium",
                duration_min=15,
                description=(
                    "Demonstrate first-principles user empathy, safety constraints, "
                    "cognitive load mitigation, and physical-digital interface synthesis."
                ),
                prompts=[
                    "Who are the primary target users and what are their cognitive capabilities?",
                    "What are the core safety, parental control, and physical security parameters?",
                    "How does the interface handle financial literacy and gamified feedback?",
                ],
                rubric={"focus": ["clarity", "empathy", "structure"]},
                is_active=True,
            ),
            PracticeDrill(
                category="Behavioral & Leadership",
                title="Resolving Engineering vs Design Tradeoffs",
                difficulty="hard",
                duration_min=10,
                description=(
                    "Structure your response using the STAR framework to explain how you "
                    "negotiated a critical deadline compromise with engineering leadership."
                ),
                prompts=[
                    "Describe the context and the technical constraint that forced the tradeoff.",
                    "How did you evaluate user impact versus technical debt?",
                    "What was the final outcome and how did you measure success?",
                ],
                rubric={"focus": ["structure", "empathy", "clarity"]},
                is_active=True,
            ),
            PracticeDrill(
                category="Visual & System Design",
                title="Color Contrast & Accessible Token Architecture",
                difficulty="medium",
                duration_min=12,
                description=(
                    "Explain how you design a multi-theme design system token structure "
                    "complying strictly with WCAG 2.1 AA contrast standards."
                ),
                prompts=[
                    "How do you decouple semantic token naming from raw primitive hex values?",
                    "What process ensures dark mode contrast ratios meet minimum 4.5:1 requirements?",
                ],
                rubric={"focus": ["technical_rigor", "clarity"]},
                is_active=True,
            ),
        ]
        db.add_all(drills_created)
        await db.flush()

    existing_sess = (
        await db.execute(
            select(PracticeSession.id)
            .where(PracticeSession.user_id == candidate.id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if existing_sess is None:
        now = datetime.now(UTC)
        first_drill_id = drills_created[0].id if drills_created else None
        s1 = PracticeSession(
            user_id=candidate.id,
            drill_id=first_drill_id,
            title="Product Design Deep Dive · Series A Scenario",
            target_role="Senior Product Designer",
            focus_area="Technical & Architecture",
            difficulty="medium",
            question_count=3,
            questions=[
                "Tell me about a complex design system you architected and how you managed tokens across engineering teams.",
                "Describe a situation where engineering pushed back on a design specification. How did you resolve the trade-off?",
                "How do you prioritize research and user testing in an early-stage startup where product roadmaps change weekly?",
            ],
            status="completed",
            score=86,
            duration_sec=1320,
            clarity=90,
            structure=85,
            empathy=88,
            technical_rigor=80,
            feedback=(
                "Strong articulation of design tradeoffs. Excellent communication of user research "
                "synthesis. Minor hesitation observed in handling technical constraint questions."
            ),
            started_at=now - timedelta(days=2, minutes=22),
            completed_at=now - timedelta(days=2),
        )
        s2 = PracticeSession(
            user_id=candidate.id,
            title="Behavioral Executive Leadership Practice",
            target_role="Staff Product Designer",
            focus_area="Behavioral & Leadership",
            difficulty="hard",
            question_count=3,
            questions=[
                "Describe a time you took ownership of an ambiguous problem with tight constraints.",
                "How do you align engineering and product leadership on quality bars?",
                "Walk me through a launch that didn't go as planned and what you changed.",
            ],
            status="completed",
            score=79,
            duration_sec=1080,
            clarity=82,
            structure=80,
            empathy=78,
            technical_rigor=76,
            feedback=(
                "Good STAR framing. Recommend focusing on measurable metric outcomes rather than "
                "general process narratives."
            ),
            started_at=now - timedelta(days=5, minutes=18),
            completed_at=now - timedelta(days=5),
        )
        db.add_all([s1, s2])
        await db.flush()
        db.add_all(
            [
                PracticeTranscriptTurn(
                    session_id=s1.id,
                    speaker="interviewer",
                    content=s1.questions[0],
                    question_index=0,
                ),
                PracticeTranscriptTurn(
                    session_id=s1.id,
                    speaker="candidate",
                    content=(
                        "I led a multi-brand semantic token architecture in Figma synchronized to "
                        "CSS variables via automated CI checks, cutting handoff bugs by 35%."
                    ),
                    question_index=0,
                ),
            ]
        )
    await db.commit()


async def seed_step7lm(db: AsyncSession, candidate: User) -> None:
    """Fill-only bookmarks and alerts corresponding to the old 7m mock records."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Step 7l/7m samples require ENVIRONMENT=development")
    from app.models.job import Job
    from app.models.job_alert import JobAlert
    from app.models.saved_job import SavedJob

    namespace = uuid.uuid5(uuid.NAMESPACE_URL, "forma:development:careers:7bc")
    for key, note in (
        ("senior-product-designer", "Spoke with founder at demo day. Fast-track intro."),
        ("ux-researcher", "Series A fintech, 100% remote team."),
    ):
        job_id = uuid.uuid5(namespace, "job:" + key)
        job = await db.get(Job, job_id)
        if job and job.deleted_at is None and await db.get(SavedJob, (candidate.id, job_id)) is None:
            db.add(SavedJob(user_id=candidate.id, job_id=job_id, note=note))
    for key, title, criteria, frequency in (
        ("remote-design", "Senior Product Designer · Remote", {"keywords": "Senior Product Designer", "work_mode": "remote", "employment_type": "full_time", "salary_min": "1800000", "currency": "INR"}, "daily"),
        ("bengaluru-lead", "Staff UX Lead · Bengaluru", {"keywords": "Staff UX Lead", "location": "Bengaluru", "work_mode": "hybrid", "salary_min": "2500000", "currency": "INR"}, "instant"),
    ):
        alert_id = uuid.uuid5(candidate.id, "step7m:alert:" + key)
        if await db.get(JobAlert, alert_id) is None:
            db.add(JobAlert(id=alert_id, user_id=candidate.id, title=title, criteria=criteria, frequency=frequency))
    await db.commit()

# Step 15a: (email, permission level, role title, department). Dedicated
# admin accounts (no org memberships). No MFA factor is seeded: the first
# sign-in at /admin/login shows the authenticator QR code, as in production.
STEP15A_ADMINS = [
    ("admin@forma.dev", "super_admin", "Lead Platform Administrator & System Auditor", "Trust, Safety & Infrastructure Operations"),
    ("admin-manager@forma.dev", "manager", "Startup Programs Manager", "Programs"),
    ("admin-support@forma.dev", "support", "Member Support Lead", "Support"),
    ("admin-analyst@forma.dev", "analyst", "Platform Analyst", "Insights"),
]

# Step 15a phase B: the operator identity the /admin/profile demo page used to
# hardcode now lives here, applied once when the admin_members row is created.
STEP15A_DEMO_IDENTITY = {
    "admin@forma.dev": {
        "display_name": "Alex Kumar",
        "avatar_initials": "AK",
        "emergency_phone": "+91 99011 88204",
    },
}


async def seed_step15a(db) -> int:
    """Idempotent: adds missing ``admin_members`` rows, never edits existing ones."""
    from app.models.admin import AdminMember, AdminPermissionLevel

    added = 0
    for email, level, title, department in STEP15A_ADMINS:
        user = (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()
        if user is None or user.deleted_at is not None:
            continue
        if await db.get(AdminMember, user.id) is not None:
            continue
        identity = STEP15A_DEMO_IDENTITY.get(email, {})
        if not user.headline:
            user.headline = title
        if identity.get("display_name"):
            user.display_name = identity["display_name"]
        if identity.get("avatar_initials"):
            user.avatar_initials = identity["avatar_initials"]
        db.add(
            AdminMember(
                user_id=user.id,
                permission_level=AdminPermissionLevel(level),
                department=department,
                emergency_phone=identity.get("emergency_phone"),
                last_review_at=datetime.now(UTC),
            )
        )
        added += 1
    if added:
        await db.commit()
    return added


# Step 15c: the /admin/users, /admin/users/[userId] and
# /admin/organizations/[orgId] demo data (users-data.js and inline team
# members) moved here as real accounts and organizations, so the console has
# something to filter in every state. Synthetic and dev-only.
STEP15C_ACCOUNTS = [
    # email, display name, roles, status, verification, region, 2FA
    ("rahul.suspended@forma.dev", "Rahul S.", (UserRole.jobseeker,), AccountStatus.suspended,
     ReviewState.expired, "Chennai, TN", False),
    ("varun.review@forma.dev", "Varun A.", (UserRole.startup,), AccountStatus.active,
     ReviewState.pending, "Bengaluru, KA", True),
    ("amit.mentor@forma.dev", "Amit R.", (UserRole.mentor,), AccountStatus.active,
     ReviewState.verified, "Delhi, DL", True),
    ("priyanka.k@forma.dev", "Priyanka K.", (UserRole.jobseeker, UserRole.startup),
     AccountStatus.active, ReviewState.verified, "Bengaluru, KA", True),
    ("sameer.m@forma.dev", "Sameer M.", (UserRole.employer,), AccountStatus.active,
     ReviewState.verified, "Mumbai, MH", False),
    ("jayesh.p@forma.dev", "Jayesh P.", (UserRole.investor,), AccountStatus.active,
     ReviewState.verified, "Bengaluru, KA", True),
    ("kavita@techcorp.forma.dev", "Kavita Sundaram", (UserRole.startup,), AccountStatus.active,
     ReviewState.verified, "Bengaluru, KA", True),
    ("sameer.sen@techcorp.forma.dev", "Sameer Sen", (UserRole.startup,), AccountStatus.active,
     ReviewState.verified, "Bengaluru, KA", True),
    ("ananya@techcorp.forma.dev", "Ananya Pillai", (UserRole.startup,), AccountStatus.active,
     ReviewState.pending, "Bengaluru, KA", False),
]

STEP15C_ORGS = [
    # slug, name, type, verified, city, region, founded, members (email, role, title)
    ("techcorp-labs-india", "TechCorp Labs India Pvt Ltd", OrgType.startup, True, "Bengaluru",
     "Karnataka", 2024, [
         ("kavita@techcorp.forma.dev", OrgRole.owner, "Founder & CEO"),
         ("sameer.sen@techcorp.forma.dev", OrgRole.admin, "Chief Technology Officer"),
         ("ananya@techcorp.forma.dev", OrgRole.member, "Head of People"),
         ("priyanka.k@forma.dev", OrgRole.member, "Product Engineer"),
     ]),
    ("apex-enterprise-talent", "Apex Enterprise Talent Solutions", OrgType.employer, True,
     "Mumbai", "Maharashtra", 2019, [("sameer.m@forma.dev", OrgRole.owner, "Talent Director")]),
    ("venturecraft-capital", "VentureCraft Capital Partners", OrgType.investor_firm, True,
     "Bengaluru", "Karnataka", 2021, [("jayesh.p@forma.dev", OrgRole.owner, "Managing Partner")]),
    ("cloudsprint-technologies", "CloudSprint Technologies LLP", OrgType.startup, False,
     "Hyderabad", "Telangana", 2025, [("varun.review@forma.dev", OrgRole.owner, "Founder")]),
]


async def seed_step15c(db) -> tuple[int, int]:
    """Idempotent: creates the missing demo accounts and organizations (by
    email / slug), never edits or resurrects existing ones."""
    users_added = orgs_added = 0
    now = datetime.now(UTC)
    for email, name, roles, status, verification, region, two_factor in STEP15C_ACCOUNTS:
        if (await db.execute(select(User.id).where(User.primary_email == email))).first():
            continue
        user = User(
            primary_email=email, display_name=name, password_hash=hash_password(DEV_PASSWORD),
            status=status, verification=verification, region=region,
            two_factor_enabled=two_factor, email_verified_at=now, last_active_at=now,
            bio="Synthetic development account for the admin users page; not a real person.",
        )
        db.add(user)
        await db.flush()
        for i, role in enumerate(roles):
            db.add(UserRoleRow(user_id=user.id, role=role, is_primary=i == 0))
        users_added += 1
    await db.flush()
    for slug, name, org_type, verified, city, region, founded, members in STEP15C_ORGS:
        if (await db.execute(select(Organization.id).where(Organization.slug == slug))).first():
            continue
        org = Organization(
            name=name, slug=slug, type=org_type, status="active", city=city, region=region,
            country="IN", founded_year=founded, verified_at=now if verified else None,
            summary="Synthetic development organization for the admin console.",
        )
        db.add(org)
        await db.flush()
        for email, org_role, title in members:
            member = (
                await db.execute(select(User).where(User.primary_email == email))
            ).scalar_one_or_none()
            if member is None or member.deleted_at is not None:
                continue
            db.add(OrganizationMember(
                org_id=org.id, user_id=member.id, role=org_role, status=MemberStatus.active,
                title=title, is_founder=org_role == OrgRole.owner, joined_at=now,
            ))
        orgs_added += 1
    await db.commit()
    return users_added, orgs_added


# Step 15d phase B: the verification pages used to hardcode a queue
# (verification-data.js: DataSys / GreenStep / Alpha Seed / David Park), a
# five-item checklist, an expiring list (NexaSolar / Meenakshi / Apex /
# BlueOcean) and the employer trust page's verification items. Those names
# were not real accounts, so the cases are rebuilt here on the seeded demo
# accounts and organizations with the same shapes: a breached employer
# request with failed tax checks, a startup ready to approve, an investor
# and a mentor in review, four verifications expiring in 10-25 days and one
# old rejection. Fabricated CIN/GSTIN numbers, "94/100" scores and reminder
# statuses are intentionally not seeded (the API has no such fields).
# Evidence links to a file only when the subject already owns a ready, clean
# one (Step 4 samples need R2); otherwise the document check has no file.
STEP15D_PENDING = [
    # subject (email or org slug), type, hours since submission, risk,
    # check results in template order, reviewer note per failed check
    ("org:apex-enterprise-talent", "company", 60, "high",
     ["passed", "failed", "failed", "passed", "pending"],
     {"tax_registration": "GSTIN on the certificate does not match the registry record.",
      "authorised_signatory": "Signatory letter is unsigned."}),
    ("org:cloudsprint-technologies", "company", 30, "medium",
     ["passed", "passed", "passed", "passed", "passed"], {}),
    ("org:venturecraft-capital", "company", 42, "low",
     ["passed", "pending", "pending", "passed", "pending"], {}),
    ("amit.mentor@forma.dev", "mentor", 24, "low", ["pending", "pending", "pending"], {}),
]
STEP15D_VERIFIED = [
    # subject, type, days until expiry
    ("org:techcorp-labs-india", "company", 10),
    ("kavita@techcorp.forma.dev", "founder", 15),
    ("org:northstar-health", "company", 21),
    ("jayesh.p@forma.dev", "investor", 25),
]
STEP15D_REJECTED = [
    # subject, type, days ago, message to the applicant
    ("org:cloudsprint-technologies", "company", 20,
     "The registry extract was older than 90 days. Please upload a fresh copy."),
]


async def seed_step15d(db) -> int:
    """Idempotent: does nothing once any ``verifications`` row exists."""
    from app.models.file import File
    from app.models.verification import (
        CHECK_TEMPLATES,
        Verification,
        VerificationCheck,
        VerificationType,
    )

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Verification samples require ENVIRONMENT=development")
    if (await db.execute(select(Verification.id).limit(1))).first():
        return 0
    now = datetime.now(UTC)
    reviewer = (
        await db.execute(select(User).where(User.primary_email == "admin-manager@forma.dev"))
    ).scalar_one_or_none()
    reviewer_id = reviewer.id if reviewer else None

    async def subject_of(key: str):
        if key.startswith("org:"):
            slug = key[4:]
            org = (
                await db.execute(select(Organization).where(Organization.slug == slug))
            ).scalar_one_or_none()
            if org is None:
                # Northstar Health's slug is generated; fall back to the name.
                org = (
                    await db.execute(
                        select(Organization).where(Organization.name == "Northstar Health")
                    )
                ).scalars().first() if slug == "northstar-health" else None
            return None if org is None or org.deleted_at else org
        user = (
            await db.execute(select(User).where(User.primary_email == key))
        ).scalar_one_or_none()
        return None if user is None or user.deleted_at else user

    async def evidence_for(subject) -> uuid.UUID | None:
        cond = (
            File.owner_org_id == subject.id
            if isinstance(subject, Organization)
            else (File.uploaded_by == subject.id) & File.owner_org_id.is_(None)
        )
        return (
            await db.execute(
                select(File.id).where(
                    cond,
                    File.upload_status == "ready",
                    File.scan_status == "clean",
                    File.deleted_at.is_(None),
                    File.kind.in_(["document", "image", "legal", "other"]),
                ).limit(1)
            )
        ).scalar_one_or_none()

    def snapshot(subject) -> dict:
        if isinstance(subject, Organization):
            region = ", ".join(p for p in (subject.city, subject.region) if p) or None
            return {"subject_org_id": subject.id, "applicant_name": subject.name[:200],
                    "region": region[:120] if region else None}
        return {"subject_user_id": subject.id, "applicant_name": subject.display_name[:200],
                "region": subject.region}

    async def submitter(subject) -> uuid.UUID | None:
        if not isinstance(subject, Organization):
            return subject.id
        return (
            await db.execute(
                select(OrganizationMember.user_id).where(
                    OrganizationMember.org_id == subject.id,
                    OrganizationMember.role == OrgRole.owner,
                ).limit(1)
            )
        ).scalar_one_or_none()

    async def add(subject, vtype, *, submitted, status, risk, results, notes=None,
                  reviewed=None, expires=None, reason=None, message=None):
        file_id = await evidence_for(subject)
        v = Verification(
            **snapshot(subject), verification_type=vtype, status=status, risk=risk,
            submitted_at=submitted, submitted_by=await submitter(subject),
            sla_due_at=submitted + timedelta(hours=get_settings().VERIFICATION_SLA_HOURS),
            reviewed_by=reviewer_id if reviewed else None, reviewed_at=reviewed,
            decision_reason=reason, applicant_message=message, expires_at=expires,
        )
        db.add(v)
        await db.flush()
        for (name, is_doc), result in zip(
            CHECK_TEMPLATES[VerificationType(vtype)], results, strict=True
        ):
            done = result != "pending"
            db.add(VerificationCheck(
                verification_id=v.id, check_name=name, provider="manual", result=result,
                detail=(notes or {}).get(name), evidence_file_id=file_id if is_doc else None,
                checked_by=reviewer_id if done else None,
                checked_at=(reviewed or submitted + timedelta(hours=2)) if done else None,
            ))
        return v

    added = 0
    for key, vtype, hours, risk, results, notes in STEP15D_PENDING:
        subject = await subject_of(key)
        if subject is None:
            continue
        await add(subject, vtype, submitted=now - timedelta(hours=hours), status="pending",
                  risk=risk, results=results, notes=notes)
        if isinstance(subject, User):
            subject.verification = ReviewState.pending  # what a real submission does (D7)
        added += 1
    for key, vtype, days in STEP15D_VERIFIED:
        subject = await subject_of(key)
        if subject is None:
            continue
        expires = now + timedelta(days=days)
        reviewed = expires - timedelta(days=get_settings().VERIFICATION_VALIDITY_DAYS)
        results = ["passed"] * len(CHECK_TEMPLATES[VerificationType(vtype)])
        await add(subject, vtype, submitted=reviewed - timedelta(hours=20), status="verified",
                  risk="low", results=results, reviewed=reviewed, expires=expires,
                  reason="All documents matched the registry (seed sample).")
        if isinstance(subject, Organization) and vtype == "company":
            subject.verified_at = subject.verified_at or reviewed
        added += 1
    for key, vtype, days, message in STEP15D_REJECTED:
        subject = await subject_of(key)
        if subject is None:
            continue
        reviewed = now - timedelta(days=days)
        n = len(CHECK_TEMPLATES[VerificationType(vtype)])
        await add(subject, vtype, submitted=reviewed - timedelta(hours=30), status="rejected",
                  risk="low", results=["failed"] + ["passed"] * (n - 1), reviewed=reviewed,
                  notes={"registry_record": "Registry extract older than 90 days."},
                  reason="Stale registry extract (seed sample).", message=message)
        added += 1
    await db.commit()
    return added


# Step 15e phase B: the moderation pages used to hardcode a queue
# (moderation-data.js: MOD-2026-0183xx cases, REP-39xx/40xx reports) and the
# case page a fake "JOB-4029 Associate Data Scientist" with a ₹4,500 deposit
# clause. Those subjects were not real rows (and several were message, post,
# document or payment targets the API does not take), so the queue is rebuilt
# on synthetic accounts, organizations and jobs with the same shapes: a
# breached critical scam job, an impersonator, a harassment report, a staff
# case about misleading claims, a discriminatory job in review, an escalated
# credential case and a few resolved decisions (one suspension, two removed
# jobs, a warning and a dismissal), plus one report dismissed on its own.
# No audit rows are written for the seeded state, so case history starts
# empty. Reporters are the existing demo accounts.
STEP15E_USERS = [
    # email, display name, role, bio
    ("billing-desk@mod.forma.dev", "Forma Billing Support", UserRole.jobseeker,
     "Official Forma billing team. DM me on Telegram to update your card."),
    ("kabir.rao@mod.forma.dev", "Kabir Rao", UserRole.employer,
     "Synthetic development account for the moderation queue."),
    ("arvind.swamy@mod.forma.dev", "Dr. Arvind Swamy", UserRole.mentor,
     "PhD (Stanford), ex-Google DeepMind. 20 years in AI research."),
    ("cryptogrowth@mod.forma.dev", "CryptoGrowth Careers", UserRole.employer,
     "Earn passive income! Join our Telegram channel for 10x returns."),
    ("sunil.k@mod.forma.dev", "Sunil K.", UserRole.mentor,
     "Synthetic development account for the moderation queue."),
    ("pixel.avatar@mod.forma.dev", "Pixel Avatar", UserRole.jobseeker,
     "Synthetic development account for the moderation queue."),
]
STEP15E_ORGS = [
    # slug, name, type, owner email
    ("fasttrack-hire-mod", "FastTrack Hire Solutions", OrgType.employer, "kabir.rao@mod.forma.dev"),
    ("nova-labs-mod", "Nova Labs", OrgType.startup, "sunil.k@mod.forma.dev"),
    ("ecotech-ventures-mod", "EcoTech Ventures", OrgType.startup, "pixel.avatar@mod.forma.dev"),
]
STEP15E_JOBS = [
    # key, org slug, title, status, description
    ("earn5000", "fasttrack-hire-mod", "Earn ₹5000 daily - no experience", JobStatus.open,
     "Work from home, no experience needed. Join our WhatsApp group to start; a one-time "
     "₹499 registration fee is collected there."),
    ("data-sci", "fasttrack-hire-mod", "Associate Data Scientist (Remote)", JobStatus.open,
     "We are seeking an entry-level Data Scientist to build computer vision models. Candidates "
     "selected must undergo a mandatory 2-week cloud tool training program. A refundable "
     "security deposit and certification fee of ₹4,500 is payable prior to laptop and VPN "
     "dispatch."),
    ("lead-dev", "fasttrack-hire-mod", "Lead Developer - ₹12L upfront deposit required",
     JobStatus.open, "Selected candidates pay a ₹12L security deposit before the offer letter."),
    ("backend", "fasttrack-hire-mod", "Senior Backend Engineer", JobStatus.open,
     "Python and Postgres. Only unmarried male candidates under 30 from metro cities."),
    ("trial", "fasttrack-hire-mod", "Product Designer (4-week unpaid trial)", JobStatus.open,
     "Shortlisted designers build a complete production mobile app prototype over 4 weeks, "
     "unpaid, before the interview."),
    ("ghost", "fasttrack-hire-mod", "Remote Data Entry Operator", JobStatus.open,
     "Apply through the external link to verify your Google account."),
    ("certs", "fasttrack-hire-mod", "Junior Civil Engineer", JobStatus.open,
     "Selected candidates must surrender original degree certificates for the bond period."),
]
STEP15E_CASES = [
    # subject ("user:email" / "org:slug" / "job:key"), status, severity, priority,
    # hours ago, assignee email, resolution (action, note, days ago) or None,
    # reports [(reporter email, category, description, status)]
    ("job:earn5000", "triaged", "critical", "critical", 5, "admin-support@forma.dev", None, [
        ("jobseeker@forma.dev", "scam", "They asked me to pay ₹499 on WhatsApp before any interview.", "open"),
        ("rhea@forma.dev", "scam", "Redirects every applicant to a WhatsApp group that collects a fee.", "open"),
        ("arjun@forma.dev", "spam", "Same post appears under three different titles this week.", "open"),
    ]),
    ("user:billing-desk@mod.forma.dev", "open", "high", "high", 0.3, None, None, [
        ("founder@forma.dev", "impersonation", "Claims to be Forma billing staff and asked for my card details on Telegram.", "open"),
    ]),
    ("user:kabir.rao@mod.forma.dev", "open", "medium", "normal", 3, None, None, [
        ("jobseeker@forma.dev", "harassment", "Sent abusive messages after I declined the interview.", "open"),
        ("naina@forma.dev", "harassment", "Repeated offensive messages when I asked about the milestone sign-off.", "open"),
    ]),
    ("org:nova-labs-mod", "in_review", "low", "low", 26, "admin-manager@forma.dev", None, []),
    ("job:backend", "in_review", "medium", "normal", 4, "admin-support@forma.dev", None, [
        ("rhea@forma.dev", "discrimination", "Restricts applicants by marital status, gender and age.", "open"),
        ("arjun@forma.dev", "discrimination", "Job description filters out women and anyone over 30.", "open"),
        ("naina@forma.dev", "other", "Not sure this is allowed, the post looks off to me.", "closed"),
    ]),
    ("user:arvind.swamy@mod.forma.dev", "escalated", "high", "urgent", 22, None, None, [
        ("founder@forma.dev", "misleading", "Degree and DeepMind role could not be confirmed with the university.", "open"),
        ("mentor@forma.dev", "impersonation", "Uses the photo and biography of a real Stanford professor.", "open"),
    ]),
    ("job:data-sci", "open", "high", "high", 0.5, None, None, [
        ("jobseeker@forma.dev", "scam", "Asks for a ₹4,500 deposit before the laptop is sent. Recruiter wanted UPI to upi@fasttrack-hire.in.", "open"),
        ("rhea@forma.dev", "scam", "WhatsApp messages asked me to transfer the certification fee by UPI.", "open"),
    ]),
    ("job:lead-dev", "open", "high", "high", 0.2, None, None, [
        ("arjun@forma.dev", "scam", "Employer asked for a security deposit before sending the offer letter.", "open"),
    ]),
    ("org:ecotech-ventures-mod", "open", "low", "low", 3, None, None, [
        ("investor@forma.dev", "misleading", "Claims a DST grant sanction number that belongs to another company.", "open"),
    ]),
    ("job:trial", "open", "low", "low", 5, None, None, [
        ("naina@forma.dev", "other", "Demands a full production app prototype as an unpaid 4-week interview test.", "open"),
    ]),
    ("user:cryptogrowth@mod.forma.dev", "resolved", "low", "low", 60, None,
     ("suspended", "Automated recruitment spam pushing a crypto MLM channel.", 2), [
        ("arjun@forma.dev", "spam", "Mass messages pushing a Telegram channel for a crypto scheme.", "resolved"),
        ("jobseeker@forma.dev", "spam", "Got the same crypto MLM pitch three times today.", "resolved"),
    ]),
    ("job:ghost", "resolved", "high", "high", 30, None,
     ("removed", "Application link led to a spoofed Google sign-in page.", 1), [
        ("rhea@forma.dev", "scam", "The apply link opens a fake Google login page.", "resolved"),
    ]),
    ("job:certs", "resolved", "low", "low", 100, None,
     ("removed", "Asking candidates to surrender original certificates is not allowed.", 4), [
        ("naina@forma.dev", "other", "Employer wants original degree certificates kept for 2 years.", "resolved"),
    ]),
    ("user:pixel.avatar@mod.forma.dev", "resolved", "low", "low", 125, None,
     ("warned", "Avatar replaced after contact; warning recorded.", 5), [
        ("founder@forma.dev", "inappropriate", "Profile picture is an abusive graphic.", "resolved"),
    ]),
    ("user:sunil.k@mod.forma.dev", "resolved", "low", "low", 30, None,
     ("dismissed", "Payment was for an unrelated workshop outside Forma; no policy breach.", 1), [
        ("mentor@forma.dev", "other", "Mentor shared a personal UPI QR code in the session chat.", "resolved"),
    ]),
]


async def seed_step15e(db) -> tuple[int, int]:
    """Idempotent: does nothing once any ``moderation_cases`` row exists."""
    from app.models.moderation import SLA_WINDOWS, ModerationCase, UserReport
    from app.models.profile import CasePriority

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Moderation samples require ENVIRONMENT=development")
    if (await db.execute(select(ModerationCase.id).limit(1))).first():
        return 0, 0
    now = datetime.now(UTC)

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    users: dict[str, User] = {}
    for email, name, role, bio in STEP15E_USERS:
        user = await user_by(email)
        if user is None:
            user = User(
                primary_email=email, display_name=name, password_hash=hash_password(DEV_PASSWORD),
                status=AccountStatus.active, verification=ReviewState.unverified,
                email_verified_at=now, last_active_at=now, bio=bio,
            )
            db.add(user)
            await db.flush()
            db.add(UserRoleRow(user_id=user.id, role=role, is_primary=True))
        users[email] = user
    orgs: dict[str, Organization] = {}
    for slug, name, org_type, owner in STEP15E_ORGS:
        org = (
            await db.execute(select(Organization).where(Organization.slug == slug))
        ).scalar_one_or_none()
        if org is None:
            org = Organization(
                name=name, slug=slug, type=org_type, status="active", country="IN",
                summary="Synthetic development organization for the moderation queue.",
            )
            db.add(org)
            await db.flush()
            db.add(OrganizationMember(
                org_id=org.id, user_id=users[owner].id, role=OrgRole.owner,
                status=MemberStatus.active, is_founder=True, joined_at=now,
            ))
        orgs[slug] = org
    jobs: dict[str, Job] = {}
    for key, slug, title, status, description in STEP15E_JOBS:
        job = Job(org_id=orgs[slug].id, title=title, description=description, status=status,
                  posted_at=now - timedelta(days=2), created_by=users[
                      next(o for s, _, _, o in STEP15E_ORGS if s == slug)].id)
        db.add(job)
        jobs[key] = job
    await db.flush()

    def subject(key: str) -> tuple[str, uuid.UUID, str]:
        kind, _, ref = key.partition(":")
        if kind == "user":
            return "user", users[ref].id, users[ref].display_name
        if kind == "org":
            return "organization", orgs[ref].id, orgs[ref].name
        job = jobs[ref]
        org_name = next(o.name for o in orgs.values() if o.id == job.org_id)
        return "job", job.id, f"{job.title} · {org_name}"

    severity_of = {"scam": "high", "impersonation": "high", "harassment": "medium",
                   "discrimination": "medium", "privacy": "medium"}
    cases_added = reports_added = 0
    for key, cstatus, severity, priority, hours, assignee, resolution, reports in STEP15E_CASES:
        stype, sid, label = subject(key)
        created = now - timedelta(hours=hours)
        assignee_user = await user_by(assignee) if assignee else None
        resolver = await user_by("admin-manager@forma.dev")
        case_row = ModerationCase(
            case_type="user_report" if reports else "staff",
            source="user_report" if reports else "staff",
            severity=severity, subject_type=stype, subject_id=sid, subject_label=label,
            report_count=sum(1 for r in reports if r[3] != "closed"), status=cstatus,
            priority=priority, sla_due_at=created + SLA_WINDOWS[CasePriority(priority)],
            assigned_to=assignee_user.id if assignee_user else None,
            created_at=created, updated_at=created,
        )
        resolved_at = None
        if resolution is not None:
            action, note, days = resolution
            resolved_at = now - timedelta(days=days)
            case_row.resolution_action = action
            case_row.resolution_note = note
            case_row.resolved_at = resolved_at
            case_row.resolved_by = resolver.id if resolver else None
            case_row.updated_at = resolved_at
            # Apply the effect the real resolve endpoint would have had.
            if action == "suspended" and stype == "user":
                case_row.enforcement = {"user_status_before": "active", "sessions_ended": 0}
                users[key.partition(":")[2]].status = AccountStatus.suspended
            elif action == "removed" and stype == "job":
                case_row.enforcement = {"job_status_before": "open", "job_closed": True}
                jobs[key.partition(":")[2]].status = JobStatus.closed
                jobs[key.partition(":")[2]].closed_at = resolved_at
            elif action == "warned":
                case_row.enforcement = {"notice_sent": False}
        db.add(case_row)
        await db.flush()
        cases_added += 1
        for i, (email, category, description, rstatus) in enumerate(reports):
            reporter = await user_by(email)
            if reporter is None:
                continue
            report = UserReport(
                reporter_id=reporter.id, target_type=stype, target_id=sid, category=category,
                severity=severity_of.get(category, "low"), status=rstatus,
                description=description, case_id=case_row.id,
                created_at=created + timedelta(minutes=7 * i),
                updated_at=created + timedelta(minutes=7 * i),
            )
            if rstatus == "resolved":
                report.resolved_at = resolved_at
            elif rstatus == "closed":
                report.resolved_at = created + timedelta(hours=1)
                report.dismiss_reason = "Duplicate of the discrimination reports; no new detail."
            db.add(report)
            reports_added += 1
    await db.commit()
    return cases_added, reports_added


# Step 15f phase B: the appeals and disputes demo rows that used to live in
# frontend/app/admin/moderation/moderation-data.js. Appeals can only be of a
# real moderation decision (warned / removed / suspended), so they are
# attached to the resolved 15e cases; the old verification / KYC / rate-limit
# / escrow appeals have no counterpart and are not carried over. Disputes keep
# their titles, parties and amounts; there is no escrow (D6), so the escrow
# states are dropped and two closed rows get a recorded outcome instead.
STEP15F_USERS = [
    # email, display name, role
    ("rohan.sen@disp.forma.dev", "Rohan Sen", UserRole.jobseeker),
    ("a.varma@disp.forma.dev", "Dr. A. Varma", UserRole.mentor),
    ("priya.k@disp.forma.dev", "Priya K. Design", UserRole.jobseeker),
]
STEP15F_ORGS = [
    # slug, name, type
    ("nexusai-corp-disp", "NexusAI Corp", OrgType.employer),
    ("healthpulse-disp", "HealthPulse Pvt Ltd", OrgType.startup),
    ("techcraft-studio-disp", "TechCraft Studio", OrgType.agency),
    ("growthx-incubator-disp", "GrowthX Incubator", OrgType.other),
    ("talenthub-recruiters-disp", "TalentHub Recruiters", OrgType.agency),
    ("zomoto-tech-disp", "Zomoto Tech", OrgType.employer),
    ("finwise-disp", "FinWise Ltd", OrgType.startup),
    ("aerocloud-disp", "AeroCloud Systems", OrgType.startup),
    ("dataengineers-disp", "DataEngineers Co", OrgType.agency),
    ("safepay-india-disp", "SafePay India", OrgType.startup),
    ("cyberarmor-labs-disp", "CyberArmor Labs", OrgType.agency),
]
STEP15F_APPEALS = [
    # 15e case subject key, appellant email, appeal for the org (slug) or None,
    # status, priority, hours ago, assignee, (outcome, decided by, note, days ago) or None, reason
    ("user:cryptogrowth@mod.forma.dev", "cryptogrowth@mod.forma.dev", None, "in_review", "urgent", 0.4,
     "admin-support@forma.dev", None,
     "Our account credentials were leaked in a public GitHub commit and someone else sent those "
     "messages. Two-factor sign-in is now enabled and we have rotated every password."),
    ("job:ghost", "kabir.rao@mod.forma.dev", "fasttrack-hire-mod", "open", "normal", 3, None, None,
     "The apply link pointed to our third-party applicant tracking system, which was compromised "
     "for one day. The vendor has fixed it and we would like the listing reinstated."),
    ("job:certs", "kabir.rao@mod.forma.dev", "fasttrack-hire-mod", "resolved", "normal", 72, None,
     ("upheld", "admin@forma.dev",
      "Holding original certificates is not allowed even with a signed bond. Please repost the "
      "role without that requirement.", 2),
     "The contract wording was amended to a standard bond and the certificate clause is optional "
     "now; candidates can choose to keep their originals."),
    ("user:pixel.avatar@mod.forma.dev", "pixel.avatar@mod.forma.dev", None, "resolved", "low", 100, None,
     ("overturned", "admin@forma.dev",
      "The image was a known meme with no abusive content; the warning is withdrawn.", 3),
     "The avatar is a common meme template, not an abusive graphic. I changed it anyway when asked "
     "but would like the warning removed from my record."),
]
STEP15F_DISPUTES = [
    # title, claimant ("org:slug" / "user:email"), respondent, amount, status,
    # deadline in days (None = no deadline), assignee, (outcome, resolution, days ago) or None, details
    ("Milestone 3 Code Deliverable Acceptance", "org:nexusai-corp-disp", "user:rohan.sen@disp.forma.dev",
     "85000", "open", 1, None, None,
     "Client refuses to pay the final milestone citing a bug in a third-party library outside the "
     "agreed scope of work."),
    ("Full-Stack MVP Delivery Specification Conflict", "org:healthpulse-disp", "org:techcraft-studio-disp",
     "240000", "in_review", 3, "admin-support@forma.dev", None,
     "Disagreement over whether the iOS app was part of the Phase 1 scope or Phase 2."),
    ("Mentor Advisory Retainer Cancellation", "org:growthx-incubator-disp", "user:a.varma@disp.forma.dev",
     "45000", "open", 2, None, None,
     "Mentee cancelled 30 minutes before the scheduled session; the mentor asks for the full "
     "cancellation fee."),
    ("Placement Commission Dispute on Early Departure", "org:talenthub-recruiters-disp", "org:zomoto-tech-disp",
     "120000", "awaiting_info", -1, "admin-manager@forma.dev", None,
     "Candidate resigned on day 89 of the 90-day replacement guarantee; both sides read the "
     "warranty clause differently. Waiting for the signed placement agreement."),
    ("UI Design System Vector Asset Delivery", "org:finwise-disp", "user:priya.k@disp.forma.dev",
     "35000", "open", 3, None, None,
     "Client says the Figma design tokens do not match the Tailwind variables in the handover."),
    ("Unpaid Trial Work Compensation", "user:naina@forma.dev", "org:fasttrack-hire-mod",
     "30000", "open", 5, None, None,
     "Candidate built a full production prototype during the 4-week unpaid trial and asks to be "
     "paid for it."),
    ("Data Migration Contract Termination", "org:aerocloud-disp", "org:dataengineers-disp",
     "175000", "resolved", None, None,
     ("split", "Mediator negotiated a 50-50 split based on the partially completed SQL migration "
      "scripts. The parties settle directly; no money moves on Forma.", 7),
     "Contract ended early; the client disputes the value of the migration work delivered."),
    ("Mobile App Security Audit Sign-off", "org:safepay-india-disp", "org:cyberarmor-labs-disp",
     "90000", "resolved", None, None,
     ("respondent_favoured", "The audit report found zero critical vulnerabilities and met the "
      "agreed scope; the client agreed to pay the final tranche directly.", 14),
     "Client withheld the final tranche, saying the audit missed the payment module."),
]


async def seed_step15f(db) -> tuple[int, int]:
    """Idempotent: appeals only while ``moderation_appeals`` is empty, disputes
    only while ``disputes`` is empty. Needs the 15e cases (run after it)."""
    from app.models.appeal import Dispute, ModerationAppeal
    from app.models.moderation import ModerationCase

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Appeal and dispute samples require ENVIRONMENT=development")
    now = datetime.now(UTC)

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    async def org_by(slug: str) -> Organization | None:
        return (
            await db.execute(select(Organization).where(Organization.slug == slug))
        ).scalar_one_or_none()

    appeals_added = disputes_added = 0
    if not (await db.execute(select(ModerationAppeal.id).limit(1))).first():
        for key, email, org_slug, status, priority, hours, assignee, decision, reason in STEP15F_APPEALS:
            kind, _, ref = key.partition(":")
            if kind == "user":
                target = await user_by(ref)
                subject_type, subject_id = "user", target.id if target else None
            else:
                # The 15e job keys are not stored; find the job case by its label.
                title = next(t for k, _, t, _, _ in STEP15E_JOBS if k == ref)
                case = (
                    await db.execute(
                        select(ModerationCase).where(
                            ModerationCase.subject_type == "job",
                            ModerationCase.subject_label.like(f"{title} · %"),
                        )
                    )
                ).scalars().first()
                subject_type, subject_id = "job", case.subject_id if case else None
            if subject_id is None:
                continue
            case = (
                await db.execute(
                    select(ModerationCase).where(
                        ModerationCase.subject_type == subject_type,
                        ModerationCase.subject_id == subject_id,
                        ModerationCase.status == "resolved",
                        ModerationCase.resolution_action.in_(["warned", "removed", "suspended"]),
                    )
                )
            ).scalars().first()
            appellant = await user_by(email)
            if case is None or appellant is None:
                continue
            org = await org_by(org_slug) if org_slug else None
            created = now - timedelta(hours=hours)
            row = ModerationAppeal(
                user_id=appellant.id, organization_id=org.id if org else None,
                original_case_id=case.id, original_decision=case.resolution_action,
                reason=reason, status=status, priority=priority,
                created_at=created, updated_at=created,
            )
            if assignee:
                staff = await user_by(assignee)
                row.assigned_to = staff.id if staff else None
            if decision is not None:
                outcome, decider, note, days = decision
                staff = await user_by(decider)
                row.outcome = outcome
                row.decided_by = staff.id if staff else None
                row.decided_at = now - timedelta(days=days)
                row.decision_note = note
                row.updated_at = row.decided_at
                if outcome == "overturned" and case.resolution_action == "warned":
                    # What the real decide endpoint records for a withdrawn warning.
                    row.reversal = {"warning_overturned": True}
            db.add(row)
            appeals_added += 1
        await db.flush()

    if not (await db.execute(select(Dispute.id).limit(1))).first():
        users: dict[str, User] = {}
        for email, name, role in STEP15F_USERS:
            user = await user_by(email)
            if user is None:
                user = User(
                    primary_email=email, display_name=name, password_hash=hash_password(DEV_PASSWORD),
                    status=AccountStatus.active, verification=ReviewState.unverified,
                    email_verified_at=now, last_active_at=now,
                    bio="Synthetic development account for the disputes console.",
                )
                db.add(user)
                await db.flush()
                db.add(UserRoleRow(user_id=user.id, role=role, is_primary=True))
            users[email] = user
        for slug, name, org_type in STEP15F_ORGS:
            if await org_by(slug) is None:
                db.add(Organization(
                    name=name, slug=slug, type=org_type, status="active", country="IN",
                    summary="Synthetic development organization for the disputes console.",
                ))
        await db.flush()

        async def party(key: str) -> tuple[uuid.UUID | None, uuid.UUID | None]:
            kind, _, ref = key.partition(":")
            if kind == "user":
                user = users.get(ref) or await user_by(ref)
                return (user.id if user else None), None
            org = await org_by(ref)
            return None, (org.id if org else None)

        creator = await user_by("admin-support@forma.dev")
        resolver = await user_by("admin-manager@forma.dev")
        for i, (title, claimant, respondent, amount, status, deadline_days, assignee,
                resolution, details) in enumerate(STEP15F_DISPUTES):
            c_user, c_org = await party(claimant)
            r_user, r_org = await party(respondent)
            if not (c_user or c_org) or not (r_user or r_org):
                continue
            created = now - timedelta(days=2 + i)
            row = Dispute(
                title=title, claimant_id=c_user, claimant_org_id=c_org,
                respondent_id=r_user, respondent_org_id=r_org,
                amount=Decimal(amount), currency="INR", status=status, reason=details,
                deadline=(now + timedelta(days=deadline_days)).date() if deadline_days is not None else None,
                created_by=creator.id if creator else None, created_at=created, updated_at=created,
            )
            if assignee:
                staff = await user_by(assignee)
                row.assigned_to = staff.id if staff else None
            if resolution is not None:
                outcome, text, days = resolution
                row.resolution_outcome = outcome
                row.resolution = text
                row.resolved_at = now - timedelta(days=days)
                row.resolved_by = resolver.id if resolver else None
                row.updated_at = row.resolved_at
            db.add(row)
            disputes_added += 1
    await db.commit()
    return appeals_added, disputes_added


# Step 15g phase B: the policy, rule and blocklist demo rows that used to live
# in frontend/app/admin/policies/policies-data.js, plus the fraud detections
# from moderation-data.js. Hit counts and precision figures are not carried
# over (nothing records rule hits). The regex fee rule becomes a keyword rule
# (regex rules never run, D9); the classifier and heuristic rules stay draft.
# Two blocklist rules connect the fee and discrimination dictionaries to
# their policies so the evaluation sandbox has something to match. Security
# alerts are not seeded: they are raised by real refresh-token reuse.
STEP15G_POLICIES = [
    # key, title, category, version, effective date, severity, summary, surfaces, actions
    ("fees", "Zero Fee & Upfront Payment Prohibition", "Fair Recruitment", "3.2", date(2026, 1, 15), "critical",
     "Employers and recruiters are strictly barred from soliciting any fees, security deposits, "
     "training costs, or equipment purchase payments from candidates.",
     ["job_posting", "message", "offer_letter"], ["hide", "suspend", "escalate"]),
    ("screening", "Prohibited Screening & Non-Discrimination Standard", "Candidate Rights", "2.8",
     date(2026, 2, 1), "critical",
     "Bars screening criteria based on age, gender, caste, religion, marital status, family "
     "planning, disability, or photos.",
     ["screening_question", "assessment", "job_posting"], ["remove", "flag"]),
    ("contact", "Off-Platform Disintermediation & Contact Solicitation", "Platform Integrity", "2.1",
     date(2026, 3, 10), "medium",
     "Restricts sharing raw WhatsApp, personal Telegram channels, or personal UPI accounts in "
     "initial unvetted communication.",
     ["message", "mentorship_session", "applicant_note"], ["flag", "hide", "escalate"]),
    ("metrics", "Truth in Startup Metrics & Investor Communications", "Dealflow Integrity", "1.4",
     date(2026, 4, 5), "high",
     "Requires verifiable claims for ARR, GMV, and customer logos in investor data rooms. "
     "Prohibits fabricated traction.",
     ["profile", "data_room"], ["restrict", "flag"]),
]
STEP15G_BLOCKLISTS = [
    # key, name, category, entries
    ("fees", "Candidate Fee & Payment Keywords", "Scam Prevention",
     ["registration fee", "security deposit", "laptop bond", "training charges", "processing cost",
      "refundable deposit", "certification fee", "joining fee", "kit charges"]),
    ("exclusion", "Exclusionary & Discriminatory Phrases", "Fair Employment",
     ["young energetic only", "female preferred for front desk", "native speakers only",
      "married candidates need not apply", "male candidates only", "unmarried only", "under 30 only"]),
    ("domains", "High-Risk Off-Platform Domains & Redirects", "Security",
     ["bit.ly/unverified", "t.me/free_jobs_india", "wa.link/instant_pay", "wa.me", "t.me"]),
]
STEP15G_RULES = [
    # policy key, name, type, surface, severity, action, state, pattern, blocklist key
    ("fees", "Fee Solicitation Phrases", "keyword", "job_posting", "critical", "hide", "active",
     "deposit\ntraining fee\nregistration charge\nrefundable fee", None),
    ("screening", "Protected Characteristics Classifier", "classifier", "screening_question", "critical",
     "remove", "draft", "Flag questions about age, marital status or religion (needs a trained classifier).", None),
    ("contact", "Unverified External Contact Filter", "blocklist", "message", "medium", "flag", "active",
     None, "domains"),
    ("metrics", "Unverified ARR Growth Anomaly Tagger", "heuristic", "profile", "high", "flag", "draft",
     "MRR growth above 500% without an uploaded invoice.", None),
    ("fees", "Candidate Fee Dictionary", "blocklist", None, "high", "flag", "active", None, "fees"),
    ("screening", "Exclusionary Phrase Dictionary", "blocklist", None, "high", "flag", "active", None, "exclusion"),
]
STEP15G_DETECTIONS = [
    # threat type, target ("user:email" / "org:slug" / "job:key" / None), label when no target,
    # risk score, signals, automated action, hours ago, (outcome, note) or None
    ("synthetic_identity", None, "Cluster of 7 accounts via 194.26.29.x", 98,
     ["Matching device canvas fingerprint", "Sequential phone numbers"], "restrict", 0.2, None),
    ("credential_stuffing", None, "Sign-in endpoint (4,200 requests a minute)", 99,
     ["Known leaked combo-list usernames", "Tor exit node IP ranges"], "restrict", 1,
     ("confirmed", "Rate limit held; no account was taken over. Combo list reported to the CERT-In desk.")),
    ("forged_document", "user:arvind.swamy@mod.forma.dev", None, 87,
     ["PDF metadata shows edited Photoshop layers on the diploma certificate"], "flag", 2, None),
    ("fake_funding", "org:ecotech-ventures-mod", None, 82,
     ["Lead investor's domain was registered 2 days ago behind a privacy guard"], "hide", 4, None),
    ("scam_job", "job:earn5000", None, 92,
     ["Text matches a known Telegram crypto recruitment template"], "flag", 24, None),
    ("location_spoofing", None, "18 freelancer profiles (region: Mumbai)", 71,
     ["Commercial VPN datacenter IPs during a live test submission"], None, 48,
     ("false_positive", "Shared coworking-space VPN; confirmed with two of the users.")),
]


async def seed_step15g(db) -> tuple[int, int, int, int]:
    """Idempotent: policies, rules and blocklists only while ``trust_policies``
    is empty; detections only while ``fraud_detections`` is empty."""
    from app.models.fraud import FraudDetection
    from app.models.policy import PolicyBlocklist, PolicyRule, TrustPolicy

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Policy and fraud samples require ENVIRONMENT=development")
    now = datetime.now(UTC)

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    policies_added = rules_added = blocklists_added = detections_added = 0
    if not (await db.execute(select(TrustPolicy.id).limit(1))).first():
        owner = await user_by("admin-manager@forma.dev")
        policies: dict[str, TrustPolicy] = {}
        for key, title, category, version, effective, severity, summary, surfaces, actions in STEP15G_POLICIES:
            row = TrustPolicy(
                title=title, version=version, category=category, effective_date=effective,
                severity=severity, status="active", summary=summary, surfaces=surfaces,
                actions=actions, owner_id=owner.id if owner else None,
            )
            db.add(row)
            policies[key] = row
            policies_added += 1
        blocklists: dict[str, PolicyBlocklist] = {}
        for key, name, category, entries in STEP15G_BLOCKLISTS:
            row = PolicyBlocklist(name=name, category=category, entries=entries)
            db.add(row)
            blocklists[key] = row
            blocklists_added += 1
        await db.flush()
        for pkey, name, rtype, surface, severity, action, state, pattern, bkey in STEP15G_RULES:
            db.add(PolicyRule(
                policy_id=policies[pkey].id, name=name, rule_type=rtype, surface=surface,
                severity=severity, action=action, state=state, pattern=pattern,
                blocklist_id=blocklists[bkey].id if bkey else None,
            ))
            rules_added += 1
        await db.flush()

    if not (await db.execute(select(FraudDetection.id).limit(1))).first():
        reviewer = await user_by("admin-support@forma.dev")
        for threat, target_key, label, score, signals, action, hours, review in STEP15G_DETECTIONS:
            target_type = target_id = None
            if target_key:
                kind, _, ref = target_key.partition(":")
                if kind == "user":
                    user = await user_by(ref)
                    target_type, target_id, label = "user", (user.id if user else None), (user.display_name if user else None)
                elif kind == "org":
                    org = (
                        await db.execute(select(Organization).where(Organization.slug == ref))
                    ).scalar_one_or_none()
                    target_type, target_id, label = "organization", (org.id if org else None), (org.name if org else None)
                else:
                    title = next(t for k, _, t, _, _ in STEP15E_JOBS if k == ref)
                    job = (await db.execute(select(Job).where(Job.title == title))).scalars().first()
                    target_type, target_id, label = "job", (job.id if job else None), title
                if target_id is None:
                    continue
            detected = now - timedelta(hours=hours)
            row = FraudDetection(
                threat_type=threat, target_type=target_type, target_id=target_id,
                target_label=label, risk_score=score, signals=signals, automated_action=action,
                status="open", detected_at=detected, created_at=detected, updated_at=detected,
            )
            if review is not None:
                outcome, note = review
                row.status = "resolved"
                row.outcome = outcome
                row.review_note = note
                row.reviewed_by = reviewer.id if reviewer else None
                row.reviewed_at = detected + timedelta(minutes=40)
                row.updated_at = row.reviewed_at
            db.add(row)
            detections_added += 1
    await db.commit()
    return policies_added, rules_added, blocklists_added, detections_added


# Step 15h phase B: /admin/support, /admin/help and /help used to hardcode
# tickets and runbook titles (support-data.js, help-data.js). These rows give
# the live pages the same kind of content. Topic slugs match the six topic
# cards in frontend/app/admin/help/help-data.js.
# (slug, title, topic, audience, status, summary, body)
STEP15H_ARTICLES = [
    ("admin-console-getting-started", "Admin console: getting started", "getting-started", "admin", "published",
     "Sign-in, MFA, admin levels and where each queue lives.",
     "Every admin signs in with a password and an authenticator app. Your level (analyst, support, "
     "manager, super admin) decides what you can change; every change asks for a reason that is "
     "written to the audit log.\n\nStart with the support queue, then the moderation queue."),
    ("payment-webhook-latency-runbook", "Payment webhook latency runbook", "runbooks", "admin", "published",
     "What to check when payment confirmations arrive late.",
     "1. Check the payment provider status page.\n2. Compare the last webhook time with the provider "
     "dashboard.\n3. If payments are confirmed there but not here, open an incident and tell support "
     "to use the 'payment pending' reply."),
    ("moderation-queue-triage", "Moderation queue triage", "moderation", "admin", "published",
     "Order of work for the moderation queue and when to escalate.",
     "Work urgent cases first, then the oldest. Escalate anything involving threats, minors or money "
     "requests from employers to a manager straight away."),
    ("startup-kyc-checklist", "Startup entity KYC checklist", "verification", "admin", "published",
     "Documents to check before approving a startup's verification.",
     "Check the incorporation certificate, the company PAN and the director's ID. Names must match the "
     "registry entry. Ask for a clearer copy instead of guessing."),
    ("escrow-payout-authorisation", "Escrow payout batch authorisation checklist", "money", "admin", "draft",
     "Two-person check before releasing a payout batch.",
     "Draft: payouts are not built yet. This checklist will cover the two-person approval."),
    ("dpdp-data-access-protocol", "DPDP data access protocol", "compliance", "admin", "published",
     "How to handle a data principal's access or erasure request.",
     "Confirm the requester's identity, record the request in Data requests, and close it with an "
     "outcome before the due date. Authority requests go to a manager."),
    ("create-your-profile", "Create your job seeker profile", "getting-started", "jobseeker", "published",
     "Add your headline, skills and experience so employers can find you.",
     "Open Profile from the menu. Add a headline, at least five skills and your recent roles. A "
     "complete profile shows up higher in employer searches."),
    ("verify-your-account", "Verify your account", "verification", "jobseeker", "published",
     "Why verification matters and how to get the badge.",
     "Verified profiles get more replies from employers. Go to Settings, then Verification, and "
     "follow the steps. Reviews usually take one to two working days."),
    ("report-a-suspicious-job", "Report a suspicious job post", "moderation", "jobseeker", "published",
     "Never pay to apply. Here is how to report a job that asks for money.",
     "Real employers never ask for a fee or deposit. Open the job, choose Report and pick 'Asks for "
     "money'. Our team reviews every report."),
    ("your-data-rights", "Your data rights", "compliance", None, "published",
     "Download or delete your data, and change your consent choices.",
     "You can ask for a copy of your data or ask us to delete your account from Settings. You can "
     "also withdraw optional consents at any time; this does not affect your account."),
]

# (number, subject, requester, role, channel, category key, priority, status,
#  hours ago, assignee, messages[(author, internal, body, minutes after creation)])
# author None = the requester; an email = that staff member.
STEP15H_TICKETS = [
    ("TCK-2026-D00001", "Payment failed twice but the amount was debited", "employer@forma.dev", "employer",
     "in_app", "category_payments_billing", "high", "open", 3, None,
     [(None, False, "I tried to pay for a job posting and the payment failed twice, but my bank shows "
       "the amount was debited both times. Can you help?", 0)]),
    ("TCK-2026-D00002", "Can't sign in after changing my phone number", "jobseeker@forma.dev", "jobseeker",
     "email", "category_startup_account", "urgent", "new", 9, None,
     [(None, False, "I changed my phone number yesterday and now I cannot sign in. The code goes to my "
       "old number.", 0)]),
    ("TCK-2026-D00003", "Verification still pending after uploading documents", "founder@forma.dev", "startup",
     "in_app", "category_verification", "normal", "pending", 30, "admin-support@forma.dev",
     [(None, False, "I uploaded our incorporation documents two days ago but verification still shows "
       "pending.", 0),
      ("admin-support@forma.dev", False, "Thanks. The certificate image is blurred; could you upload a "
       "clearer scan from Settings, then Verification?", 95),
      ("admin-support@forma.dev", True, "Checked the file: unreadable registration number.", 97)]),
    ("TCK-2026-D00004", "Job post asking for an upfront equipment deposit", "jobseeker@forma.dev", "jobseeker",
     "in_app", "category_safety_scams", "urgent", "escalated", 20, "admin-manager@forma.dev",
     [(None, False, "This job asks candidates to pay a registration fee before starting. I think it is "
       "a scam.", 0),
      ("admin-support@forma.dev", True, "Escalated to trust and safety; the poster has two other reports.", 30),
      ("admin-support@forma.dev", False, "Thank you for reporting this. Our safety team is reviewing the "
       "post now. Please do not pay anything.", 35)]),
    ("TCK-2026-D00005", "How do I share our pitch deck with one investor only?", "founder@forma.dev", "startup",
     "chat", "category_product_help", "low", "open", 50, "admin-support@forma.dev",
     [(None, False, "We want one investor to see our deck before the rest. Is that possible?", 0)]),
    ("TCK-2026-D00006", "Mentor session payout missing for October", "mentor@forma.dev", "mentor",
     "email", "category_payments_billing", "normal", "on_hold", 72, "admin-support@forma.dev",
     [(None, False, "My October session payout has not arrived.", 0),
      ("admin-support@forma.dev", False, "We have asked the finance team and will update you here.", 240),
      ("admin-support@forma.dev", True, "Waiting on finance; payouts are manual until Step 13.", 241)]),
    ("TCK-2026-D00007", "Please delete my old resume", "jobseeker@forma.dev", "jobseeker",
     "in_app", "category_privacy_data_rights", "normal", "resolved", 120, "admin-support@forma.dev",
     [(None, False, "I uploaded the wrong resume. Can you remove it?", 0),
      ("admin-support@forma.dev", False, "You can delete it yourself from Resumes; I have removed this "
       "one for you.", 180)]),
    ("TCK-2026-D00008", "Investor dashboard shows the wrong currency", "investor@forma.dev", "investor",
     "social", "category_product_help", "low", "closed", 240, "admin-support@forma.dev",
     [(None, False, "My dashboard shows amounts in USD instead of INR.", 0),
      ("admin-support@forma.dev", False, "Fixed: your display currency is now INR.", 300)]),
]


async def seed_step15h(db) -> tuple[int, int]:
    """Idempotent: articles only while ``help_articles`` is empty, tickets only
    while no ``TCK-2026-D…`` demo ticket exists. Also makes sure the support
    categories exist (same vocabulary as the bootstrap script)."""
    from app.models.support import (
        HelpArticle,
        SupportTicket,
        SupportTicketCategory,
        SupportTicketMessage,
    )
    from app.services.support_service import DEFAULT_CATEGORIES, sla_windows

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Support and help samples require ENVIRONMENT=development")
    now = datetime.now(UTC)

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    existing = set((await db.execute(select(SupportTicketCategory.key))).scalars())
    for key, label in DEFAULT_CATEGORIES:
        if key not in existing:
            db.add(SupportTicketCategory(key=key, label=label, is_active=True))
    await db.flush()
    categories = {c.key: c.id for c in (await db.execute(select(SupportTicketCategory))).scalars()}

    articles_added = tickets_added = 0
    if not (await db.execute(select(HelpArticle.id).limit(1))).first():
        editor = await user_by("admin-manager@forma.dev")
        for i, (slug, title, topic, audience, status, summary, body) in enumerate(STEP15H_ARTICLES):
            stamp = now - timedelta(days=i + 1)
            db.add(HelpArticle(
                slug=slug, title=title, topic=topic, audience=audience, status=status,
                summary=summary, body=body, updated_by=editor.id if editor else None,
                created_at=stamp, updated_at=stamp,
            ))
            articles_added += 1

    demo = select(SupportTicket.id).where(SupportTicket.ticket_number.like("TCK-2026-D%")).limit(1)
    if not (await db.execute(demo)).first():
        windows = sla_windows()
        for (number, subject, requester, role, channel, category, priority, status, hours,
             assignee, messages) in STEP15H_TICKETS:
            user = await user_by(requester)
            if user is None:
                continue
            created = now - timedelta(hours=hours)
            staff = await user_by(assignee) if assignee else None
            ticket = SupportTicket(
                ticket_number=number, requester_id=user.id, requester_role=role, channel=channel,
                subject=subject, category_id=categories.get(category), priority=priority,
                status=status, assigned_to=staff.id if staff else None,
                sla_target_at=created + windows[priority], created_at=created, updated_at=created,
            )
            db.add(ticket)
            await db.flush()
            for author, internal, body, minutes in messages:
                at = created + timedelta(minutes=minutes)
                author_user = await user_by(author) if author else user
                db.add(SupportTicketMessage(
                    ticket_id=ticket.id, author_id=author_user.id if author_user else None,
                    from_staff=author is not None, is_internal=internal, body=body, created_at=at,
                ))
                if author is not None and not internal and ticket.first_response_at is None:
                    ticket.first_response_at = at
                ticket.updated_at = at
            if status in ("resolved", "closed"):
                ticket.resolved_at = ticket.updated_at
            tickets_added += 1
    await db.commit()
    return articles_added, tickets_added


# Step 15i phase B: /admin/data-requests and the consent tab on
# /admin/compliance used to hardcode rows (requests-data.js and
# compliance-data.js). Due dates are relative to today so the overdue and
# due-soon numbers stay meaningful.
# (type, authority, subject email, subject label, scope, status, priority,
#  received days ago, due days after receipt, records, assignee, rejection reason)
STEP15I_REQUESTS = [
    ("erasure", None, "jobseeker@forma.dev", None,
     "Complete account deletion including application history.",
     "in_progress", "high", 9, 30, 18, "admin-support@forma.dev", None),
    ("law_enforcement", "Cyber Crime Police Station (Bengaluru)", None,
     "Suspected fraudulent job poster",
     "IP connection logs and transaction IDs for one employer account.",
     "verifying", "urgent", 5, 7, 42, "admin-manager@forma.dev", None),
    ("regulatory_inquiry", "Data Protection Board of India", None, "Vendor registry",
     "Sub-processor cross-border data transfer logs.",
     "received", "high", 2, 14, 0, None, None),
    ("legal_process", "Commercial Court / Legal Counsel", None, "Escrow dispute evidence bundle",
     "Dispute messages and milestone acceptance records.",
     "in_progress", "normal", 15, 14, 15, "admin-manager@forma.dev", None),
    ("portability", None, "talent-ananya@forma.dev", None,
     "Export of interview practice recordings and scores.",
     "received", "normal", 1, 30, 0, None, None),
    ("access", None, "mentor@forma.dev", None, "Copy of all personal data held.",
     "fulfilled", "normal", 25, 30, 64, "admin-support@forma.dev", None),
    ("rectification", None, "employer@forma.dev", None,
     "Change the company name on past job posts.",
     "rejected", "low", 20, 30, 0, "admin-support@forma.dev",
     "Past job posts are kept as published; the requester can edit the company profile instead."),
]

# (key, title, version, language, status, published days ago, audited days ago)
STEP15I_CONSENTS = [
    ("privacy_notice", "Privacy notice and terms", "v2.3", "en", "retired", 200, 120),
    ("privacy_notice", "Privacy notice and terms", "v2.4", "en", "active", 45, 44),
    ("privacy_notice", "गोपनीयता सूचना और शर्तें", "v2.4", "hi", "active", 45, 44),
    ("ai_interview_recording", "AI mock interview audio and video recording", "v1.8", "en", "active", 40, 39),
    ("pitch_deck_investor_sharing", "Pitch deck sharing with investors", "v3.0", "en", "active", 26, 26),
    ("marketing_communications", "Marketing emails and newsletter", "v1.2", "en", "active", 31, 31),
    ("marketing_communications", "Marketing emails and newsletter", "v1.3", "en", "draft", None, None),
]
# Users whose decisions give the active English notices real opt-in numbers;
# False = declined or withdrew.
STEP15I_DECISIONS = {
    "privacy_notice": [True] * 8,
    "ai_interview_recording": [True, True, True, True, True, False, True],
    "pitch_deck_investor_sharing": [True, True, True],
    "marketing_communications": [True, False, True, False, False, True],
}
STEP15I_DECIDERS = [
    "jobseeker@forma.dev", "founder@forma.dev", "employer@forma.dev", "mentor@forma.dev",
    "investor@forma.dev", "talent-ananya@forma.dev", "talent-rohan@forma.dev", "talent-kabir@forma.dev",
]


async def seed_step15i(db) -> tuple[int, int, int]:
    """Idempotent: data requests only while the demo authority request is
    absent (users' own delete requests may already exist), consents only
    while ``consent_records`` is empty."""
    from app.models.consent import ConsentRecord, UserConsent
    from app.models.profile import DataRequest

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Data request and consent samples require ENVIRONMENT=development")
    now = datetime.now(UTC)

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    requests_added = consents_added = decisions_added = 0
    marker = select(DataRequest.id).where(DataRequest.authority == "Data Protection Board of India").limit(1)
    if not (await db.execute(marker)).first():
        for (rtype, authority, email, label, scope, status, priority, received_ago, due_days,
             records, assignee, rejection) in STEP15I_REQUESTS:
            subject = await user_by(email) if email else None
            staff = await user_by(assignee) if assignee else None
            received = now - timedelta(days=received_ago)
            row = DataRequest(
                request_type=rtype, authority=authority,
                data_subject_id=subject.id if subject else None,
                data_subject_label=label if subject is None else None,
                scope=scope, status=status, priority=priority, records_identified=records,
                received_at=received, due_at=received + timedelta(days=due_days),
                assigned_to=staff.id if staff else None, rejection_reason=rejection,
                created_at=received, updated_at=received,
            )
            if status in ("fulfilled", "rejected"):
                row.fulfilled_at = received + timedelta(days=12)
                row.updated_at = row.fulfilled_at
            db.add(row)
            requests_added += 1

    if not (await db.execute(select(ConsentRecord.id).limit(1))).first():
        active_en: dict[str, ConsentRecord] = {}
        for key, title, version, language, status, published_ago, audited_ago in STEP15I_CONSENTS:
            row = ConsentRecord(
                key=key, title=title, version=version, language=language, status=status,
                body=f"{title} ({version}). Synthetic development notice text.",
                published_at=now - timedelta(days=published_ago) if published_ago is not None else None,
                last_audited_at=now - timedelta(days=audited_ago) if audited_ago is not None else None,
            )
            db.add(row)
            consents_added += 1
            if status == "active" and language == "en":
                active_en[key] = row
        await db.flush()
        for key, choices in STEP15I_DECISIONS.items():
            for email, accepted in zip(STEP15I_DECIDERS, choices, strict=False):
                user = await user_by(email)
                if user is None or key not in active_en:
                    continue
                at = now - timedelta(days=3 + decisions_added % 20)
                db.add(UserConsent(
                    user_id=user.id, consent_id=active_en[key].id, accepted=accepted,
                    ip="203.0.113.10", user_agent="seed_dev.py", accepted_at=at, created_at=at,
                ))
                decisions_added += 1
    await db.commit()
    return requests_added, consents_added, decisions_added


# Step 15j phase B: the register tabs on /admin/compliance used to hardcode
# rows (compliance-data.js). Same records, in the API's vocabulary.
# (activity, purpose, legal basis, subjects, recipients, retention, region, status)
STEP15J_PROCESSING = [
    ("Verification of investors", "KYC / AML and securities review", "legal_obligation", "Investors",
     "Compliance, security", "5 years", "India", "active"),
    ("Interview practice scoring", "AI interview trainer feedback", "consent", "Candidates",
     "AI provider, product", "24 months", "India", "active"),
    ("Mentor payouts", "Mentor honorarium disbursement", "contract", "Mentors",
     "Finance, payments provider", "7 years", "India", "active"),
    ("Job application handling", "Employer hiring workflow", "contract", "Candidates", "Employers",
     "36 months", "India", "active"),
    ("Support tickets", "User support and dispute resolution", "legitimate_interest", "All users",
     "Support", "24 months", "India", "active"),
    ("Analytics", "Aggregate platform metrics", "legitimate_interest", "All users (pseudonymous)",
     "Analysts", "12 months", "India", "under_review"),
]
# (vendor, service, region, terms, terms expire in days, risk tier, status)
STEP15J_VENDORS = [
    ("Payments provider", "Payment processing", "India", "Data processing agreement v3", 300, "high", "active"),
    ("KYC and screening", "Identity verification", "India", "Data processing agreement v2", 210, "high", "active"),
    ("AI provider", "Interview trainer model", "EU", "Standard contractual clauses", 30, "medium", "review_due"),
    ("Email and SMS", "Transactional messaging", "India", "Data processing agreement v1", 400, "low", "active"),
]
# (system, summary, risk, residual, status, conditions, decided days ago, next review in days)
STEP15J_DPIAS = [
    ("Candidate AI readiness scoring model", "Scores interview practice answers to suggest improvements.",
     "high", "low", "approved", None, 60, 17),
    ("Automated KYC liveness check", "Compares a selfie video with the uploaded ID document.",
     "critical", "medium", "approved_with_conditions",
     "Keep liveness videos for at most 30 days; human review for every rejection.", 90, -2),
    ("Escrow dispute evidence assistant", "Summarises dispute messages for the reviewing admin.",
     "medium", "low", "approved", None, 20, 43),
    ("Employer fraud signal model", "Flags job posts that ask candidates for money.",
     "high", None, "in_review", None, None, None),
]


async def seed_step15j(db) -> tuple[int, int, int]:
    """Idempotent: each register is filled only while it is empty."""
    from app.models.compliance import ComplianceVendor, DataProcessingRecord, DpiaAssessment

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Compliance register samples require ENVIRONMENT=development")
    now = datetime.now(UTC)
    today = now.date()

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    processing_added = vendors_added = dpias_added = 0
    if not (await db.execute(select(DataProcessingRecord.id).limit(1))).first():
        for activity, purpose, basis, subjects, recipients, retention, region, status in STEP15J_PROCESSING:
            db.add(DataProcessingRecord(
                activity=activity, purpose=purpose, legal_basis=basis, subject_types=subjects,
                recipients=recipients, retention=retention, region=region, status=status,
            ))
            processing_added += 1
    if not (await db.execute(select(ComplianceVendor.id).limit(1))).first():
        for vendor, service, region, terms, expires_in, tier, status in STEP15J_VENDORS:
            db.add(ComplianceVendor(
                vendor=vendor, service=service, region=region, terms=terms,
                terms_expires_on=today + timedelta(days=expires_in), risk_tier=tier, status=status,
            ))
            vendors_added += 1
    if not (await db.execute(select(DpiaAssessment.id).limit(1))).first():
        author = await user_by("admin-analyst@forma.dev")
        reviewer = await user_by("admin-manager@forma.dev")
        for system, summary, risk, residual, status, conditions, decided_ago, review_in in STEP15J_DPIAS:
            db.add(DpiaAssessment(
                system_name=system, summary=summary, risk_level=risk, residual_risk=residual,
                status=status, conditions=conditions,
                created_by=author.id if author else None,
                reviewer_id=reviewer.id if reviewer else None,
                decided_at=now - timedelta(days=decided_ago) if decided_ago is not None else None,
                next_review_on=today + timedelta(days=review_in) if review_in is not None else None,
            ))
            dpias_added += 1
    await db.commit()
    return processing_added, vendors_added, dpias_added



# Step 15k phase B: the operations tabs on /admin/compliance used to hardcode
# rows (compliance-data.js). Same records, in the API's vocabulary; dates are
# relative to today so the regulator clock and calendar stay meaningful.
# (type, severity, aware hours ago, status, subjects, notification required,
#  summary)
STEP15K_INCIDENTS = [
    ("personal_data_breach", "high", 24, "open", 340, True,
     "Exported applicant CSV shared with the wrong employer workspace."),
    ("security_incident", "medium", 29 * 24, "contained", 0, False,
     "Credential-stuffing burst against the sign-in endpoint; blocked by the rate limiter."),
    ("misuse_by_staff", "low", 31 * 24, "closed", 2, False,
     "Support agent opened two profiles without a ticket; access reviewed and coached."),
]
# (scope, target kind, hold reason, requested by, placed days ago)
STEP15K_HOLDS = [
    ("Account under regulator investigation", "user", "Regulator investigation", "compliance", 34),
    ("Support case files", "support_ticket", "Litigation hold", "legal", 29),
]
# (title, scope, completion %, renews in days)
STEP15K_TRAININGS = [
    ("DPDP Personal Data Governance & Processing Standard", "All Staff", "98", 123),
    ("Incident Response & Statutory Breach Notification Runbook", "Engineering & SRE", "100", 185),
    ("Information Security & Access Control Policy (ISO 27001)", "Platform Admin", "96", 215),
    ("Anti-Bribery, Anti-Money Laundering & Investor KYC Protocols", "Operations & Finance", "95", 123),
]
# (due in days, title, item type, owner email)
STEP15K_CALENDAR = [
    (-13, "Annual Cert-In Cyber Security Audit Milestone", "statutory_audit", "admin@forma.dev"),
    (2, "Vendor Data Processing Addendum (DPA) Expiry Review", "contractual", "admin-support@forma.dev"),
    (17, "DPDP Rights Processing Quarterly Review", "regulatory_filing", "admin-analyst@forma.dev"),
    (33, "Annual Cryptographic Key Rotation & Deletion Sweep", "technical_review", "admin-manager@forma.dev"),
]


async def seed_step15k(db) -> tuple[int, int, int, int]:
    """Idempotent: each table is filled only while it is empty."""
    from app.models.compliance_ops import (
        ComplianceCalendarItem,
        ComplianceIncident,
        ComplianceTraining,
        LegalHold,
    )
    from app.models.support import SupportTicket
    from app.services.reference_numbers import new_reference

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Compliance operations samples require ENVIRONMENT=development")
    now = datetime.now(UTC)
    today = now.date()

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    manager = await user_by("admin-manager@forma.dev")
    support = await user_by("admin-support@forma.dev")
    incidents_added = holds_added = trainings_added = calendar_added = 0

    if not (await db.execute(select(ComplianceIncident.id).limit(1))).first():
        for itype, severity, aware_ago_h, status, subjects, required, summary in STEP15K_INCIDENTS:
            aware = now - timedelta(hours=aware_ago_h)
            db.add(ComplianceIncident(
                reference=await new_reference(db, ComplianceIncident.reference, "CI", now),
                incident_type=itype, severity=severity, aware_at=aware, status=status,
                subject_count=subjects, notification_required=required,
                notification_clock_due=aware + timedelta(hours=72) if required else None,
                summary=summary, reported_by=support.id if support else None,
                closed_at=aware + timedelta(days=3) if status == "closed" else None,
                created_at=aware, updated_at=aware,
            ))
            await db.flush()
            incidents_added += 1

    if not (await db.execute(select(LegalHold.id).limit(1))).first():
        held_user = await user_by("jobseeker@forma.dev")
        ticket = (await db.execute(select(SupportTicket.id).limit(1))).scalar_one_or_none()
        for scope, kind, reason, requester, placed_ago in STEP15K_HOLDS:
            target_id = held_user.id if kind == "user" and held_user else ticket if kind == "support_ticket" else None
            placed = now - timedelta(days=placed_ago)
            db.add(LegalHold(
                reference=await new_reference(db, LegalHold.reference, "HOLD", now),
                scope=scope, target_type=kind if target_id else "other", target_id=target_id,
                hold_reason=reason, requested_by=requester,
                placed_by=manager.id if manager else None, placed_at=placed,
                created_at=placed, updated_at=placed,
            ))
            await db.flush()
            holds_added += 1

    if not (await db.execute(select(ComplianceTraining.id).limit(1))).first():
        for title, scope, completion, renew_in in STEP15K_TRAININGS:
            db.add(ComplianceTraining(
                title=title, scope=scope, completion_pct=Decimal(completion),
                renew_on=today + timedelta(days=renew_in),
            ))
            trainings_added += 1

    if not (await db.execute(select(ComplianceCalendarItem.id).limit(1))).first():
        for due_in, title, item_type, owner_email in STEP15K_CALENDAR:
            owner = await user_by(owner_email)
            db.add(ComplianceCalendarItem(
                due_date=today + timedelta(days=due_in), title=title, item_type=item_type,
                owner_id=owner.id if owner else None,
            ))
            calendar_added += 1
    await db.commit()
    return incidents_added, holds_added, trainings_added, calendar_added


# Step 15l phase B: /admin/config used to hardcode flags and limits
# (config-data.js). Same records; "live" became on, owners use PlatformTeam.
# (key, name, owner, status, rollout %)
STEP15L_FLAGS = [
    ("ai-interview-practice", "AI Voice Interview Practice v2", "ai_quality", "on", 100),
    ("advanced-data-rooms", "High-Security Investor Data Rooms", "product", "staged", 25),
    ("instant-bank-verification", "Instant UPI/Penny Drop Bank Verification", "trust", "staged", 10),
    ("enterprise-sso-saml", "Enterprise SAML/SSO Enforcement", "security", "off", 0),
    ("new-employer-pipeline", "Interactive Kanban Pipeline", "product", "on", 100),
]
# (key, label, value, unit, scope, owner)
STEP15L_LIMITS = [
    ("daily-job-posts", "Max Daily Job Postings (Employer Tier)", "50", "posts/day", "org", "product"),
    ("api-rate-limit", "Global API Rate Limiting Threshold", "1000", "req/min", "global", "platform"),
    ("storage-quota-per-org", "Encrypted Document Storage Quota", "10", "GB/org", "org", "platform"),
    ("concurrent-interviews", "Simultaneous AI Practice Sessions", "25", "sessions", "global", "ai_quality"),
]


async def seed_step15l(db) -> tuple[int, int]:
    """Idempotent: flags and limits are filled only while each table is empty.
    Admin preferences are not seeded: everyone starts on the defaults."""
    from app.models.platform_config import FeatureFlag, PlatformLimit

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Configuration samples require ENVIRONMENT=development")

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    manager = await user_by("admin-manager@forma.dev")
    super_admin = await user_by("admin@forma.dev")
    flags_added = limits_added = 0
    if not (await db.execute(select(FeatureFlag.id).limit(1))).first():
        for key, name, owner, status, rollout in STEP15L_FLAGS:
            db.add(FeatureFlag(
                key=key, name=name, flag_type="boolean", value=status != "off", status=status,
                environments="production", rollout_pct=rollout, owner_team=owner,
                changed_by=manager.id if manager else None,
            ))
            flags_added += 1
    if not (await db.execute(select(PlatformLimit.id).limit(1))).first():
        for key, label, value, unit, scope, owner in STEP15L_LIMITS:
            db.add(PlatformLimit(
                limit_key=key, label=label, value_num=Decimal(value), unit=unit, scope=scope,
                owner_team=owner, updated_by=super_admin.id if super_admin else None,
            ))
            limits_added += 1
    await db.commit()
    return flags_added, limits_added


# Step 15m phase B: /admin/integrations and /admin/system used to hardcode
# rows (integrations-data.js, system-data.js). Same records in the API's
# vocabulary; secret references point at a vault path, never a secret.
# (key, name, category, status, quota %, rotation due in days, fallback)
STEP15M_PROVIDERS = [
    ("kyc-aml", "Identity & Entity Verification (KYC/AML)", "identity", "active", "62", 48,
     "Manual Quorum Review"),
    ("payments-upi", "Payments Gateway (UPI & Net Banking)", "payments", "degraded", "78", 12,
     "Provider B Automatic Routing"),
    ("email-dispatch", "Transactional Email Dispatch", "communications", "active", "45", 93,
     "Priority Dead-Letter Queue"),
    ("sms-otp", "SMS OTP Delivery", "communications", "active", "31", 79, "WhatsApp Business API"),
    ("llm-gemini", "Gemini Foundation Language Model", "ai", "active", "67", 22,
     "Degraded Offline Prompts"),
]
# (provider key, endpoint, signature, delivery %, avg latency ms)
STEP15M_WEBHOOKS = [
    ("payments-upi", "/webhooks/payments", "hmac_sha256", "99.8", 140),
    ("kyc-aml", "/webhooks/kyc", "jwt_rs256", "99.5", 220),
    ("email-dispatch", "/webhooks/email", "hmac_sha256", "99.9", 80),
]
# (key, name, tier, status, SLO %, p95 ms, error rate %, owner)
STEP15M_SERVICES = [
    ("payments", "Payments & Billing Gateway", 1, "degraded", "99.81", 840, "2.1", "payments"),
    ("auth", "Authentication & Session Store", 1, "operational", "99.97", 120, "0.1", "identity"),
    ("notifications", "Notification Dispatch Engine", 1, "operational", "99.96", 450, "0.4", "platform"),
    ("jobs", "Job Board & Pipeline DB", 1, "operational", "99.93", 320, "0.2", "hiring"),
    ("verification", "Identity & Entity Verification", 1, "operational", "99.96", 680, "0.5", "trust"),
    ("audit", "Cryptographic Audit Log Engine", 1, "operational", "99.92", 150, "0.1", "platform"),
    ("analytics-pipeline", "Analytics Streaming Pipeline", 2, "degraded", "98.80", 2500, "1.2", "data"),
    ("practice-trainer", "AI Practice Trainer", 2, "operational", None, None, None, "ai_quality"),
]
# (title, severity, state, started minutes ago, resolved after minutes, affected, impact)
STEP15M_INCIDENTS = [
    ("Payment retries delayed", "high", "identified", 45, None, "~2,400 users",
     "Payment webhook acknowledgments delayed by upstream gateway latency; automatic retry queue active."),
    ("Search index sync lag", "medium", "resolved", 29 * 60, 150, "~890 users",
     "Sub-second search degradation"),
]
# (service key, rule, severity, state, started minutes ago, linked incident title)
STEP15M_ALERTS = [
    ("payments", "Payment retry latency > 5s", "high", "firing", 24, "Payment retries delayed"),
    ("analytics-pipeline", "Event ingestion lag > 10 min", "medium", "firing", 12, None),
    ("practice-trainer", "Speech-to-text error rate spike", "medium", "acknowledged", 105, None),
]


async def seed_step15m(db) -> tuple[int, int, int, int, int]:
    """Idempotent: providers (with webhooks) and services (with incidents and
    alerts) are filled only while their parent table is empty."""
    from app.models.integrations import IntegrationProvider, WebhookEndpoint
    from app.models.system_status import SystemAlert, SystemIncident, SystemService
    from app.services.reference_numbers import new_reference

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Integration and system status samples require ENVIRONMENT=development")
    now = datetime.now(UTC)
    today = now.date()

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    providers_added = webhooks_added = services_added = incidents_added = alerts_added = 0
    if not (await db.execute(select(IntegrationProvider.id).limit(1))).first():
        providers: dict[str, IntegrationProvider] = {}
        for key, name, category, status, quota, rotation_in, fallback in STEP15M_PROVIDERS:
            row = IntegrationProvider(
                provider_key=key, name=name, category=category, status=status,
                quota_used_pct=Decimal(quota), secret_rotation_due=today + timedelta(days=rotation_in),
                fallback_enabled=True, fallback_strategy=fallback,
            )
            db.add(row)
            providers[key] = row
            providers_added += 1
        await db.flush()
        for provider_key, path, scheme, rate, latency in STEP15M_WEBHOOKS:
            db.add(WebhookEndpoint(
                provider_id=providers[provider_key].id, endpoint_path=path, signature_scheme=scheme,
                secret_ref=f"vault:forma/dev/webhooks/{provider_key}",
                delivery_rate_pct=Decimal(rate), avg_latency_ms=latency,
            ))
            webhooks_added += 1

    if not (await db.execute(select(SystemService.id).limit(1))).first():
        support = await user_by("admin-support@forma.dev")
        services: dict[str, SystemService] = {}
        for key, name, tier, status, slo, p95, errors, owner in STEP15M_SERVICES:
            row = SystemService(
                service_key=key, name=name, tier=tier, status=status,
                slo_attainment=Decimal(slo) if slo else None, p95_ms=p95,
                error_rate_pct=Decimal(errors) if errors else None, owner=owner,
                checked_at=now - timedelta(minutes=5),
            )
            db.add(row)
            services[key] = row
            services_added += 1
        incidents: dict[str, SystemIncident] = {}
        for title, severity, state, started_ago, resolved_after, affected, impact in STEP15M_INCIDENTS:
            started = now - timedelta(minutes=started_ago)
            row = SystemIncident(
                reference=await new_reference(db, SystemIncident.reference, "INC", now),
                title=title, severity=severity, state=state, affected=affected, impact=impact,
                started_at=started,
                resolved_at=started + timedelta(minutes=resolved_after) if resolved_after else None,
                opened_by=support.id if support else None, created_at=started, updated_at=started,
            )
            db.add(row)
            await db.flush()
            incidents[title] = row
            incidents_added += 1
        for service_key, rule, severity, state, started_ago, incident_title in STEP15M_ALERTS:
            started = now - timedelta(minutes=started_ago)
            acknowledged = state == "acknowledged"
            db.add(SystemAlert(
                service_id=services[service_key].id, rule=rule, severity=severity, state=state,
                incident_id=incidents[incident_title].id if incident_title else None,
                started_at=started,
                acknowledged_by=support.id if acknowledged and support else None,
                acknowledged_at=started + timedelta(minutes=10) if acknowledged else None,
            ))
            alerts_added += 1
    await db.commit()
    return providers_added, webhooks_added, services_added, incidents_added, alerts_added

# Step 15b phase B: the /admin/audit demo page used to hardcode audit rows and
# export requests (audit-data.js). Those used actions the backend does not
# have (refund, break-glass, feature flag), so the seed writes real events
# instead, through the audit helper, so the hash chain stays valid.
STEP15B_SEED_IP = "203.0.113.24"
STEP15B_SEED_DEVICE = "Mozilla/5.0 (seed_dev.py)"


async def seed_step15b(db) -> tuple[int, int]:
    """Idempotent: does nothing once any ``audit_events`` row exists.

    Audit rows are append-only, so this only ever runs on an empty log. The
    events are stamped "now" (the helper sets ``created_at``; it is part of
    the hash), so they show up in the page's 24-hour KPIs.
    """
    from app.models.admin import AdminMember
    from app.models.audit import (
        AuditAction,
        AuditEvent,
        AuditExportRequest,
        AuditOutcome,
        AuditTargetType,
        ExportStatus,
        IntegrityMode,
    )
    from app.services import audit_service

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Audit samples require ENVIRONMENT=development")
    if (await db.execute(select(AuditEvent.id).limit(1))).first() is not None:
        return 0, 0

    members: dict[str, AdminMember] = {}
    for email, *_ in STEP15A_ADMINS:
        row = (
            await db.execute(
                select(AdminMember)
                .join(User, User.id == AdminMember.user_id)
                .where(User.primary_email == email)
            )
        ).scalar_one_or_none()
        if row is not None:
            members[email] = row
    if len(members) < len(STEP15A_ADMINS):
        return 0, 0
    sup = members["admin@forma.dev"]
    mgr = members["admin-manager@forma.dev"]
    support = members["admin-support@forma.dev"]
    analyst = members["admin-analyst@forma.dev"]

    def actor(member, route):
        return audit_service.actor_for_member(
            member,
            ip=STEP15B_SEED_IP,
            user_agent=STEP15B_SEED_DEVICE,
            route=route,
            request_id=f"seed-{uuid.uuid4().hex[:12]}",
        )

    login_route = "POST /api/v1/admin/auth/mfa/verify"
    events = 0
    for member in (sup, mgr, support):
        await audit_service.record(
            db,
            actor(member, login_route),
            AuditAction.admin_login,
            target_type=AuditTargetType.admin_session,
            after={"mfa": "totp"},
        )
        events += 1

    await audit_service.record(
        db,
        actor(sup, "PATCH /api/v1/admin/staff/{user_id}"),
        AuditAction.admin_staff_updated,
        permission="admin.staff.manage",
        target_type=AuditTargetType.admin_member,
        target_id=support.user_id,
        target_field="department",
        reason="Quarterly access review: team renamed",
        before={"department": "Member Support"},
        after={"department": support.department},
    )
    events += 1

    # A real signed-off readiness item on the founder's startup, if seeded.
    signed = (
        await db.execute(
            select(StartupReadiness)
            .where(StartupReadiness.status == ReadinessStatus.signed_off)
            .order_by(StartupReadiness.id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if signed is not None:
        await audit_service.record(
            db,
            actor(mgr, "POST /api/v1/organizations/{org_id}/readiness/{criterion_id}/sign-off"),
            AuditAction.readiness_signed_off,
            permission="readiness.review",
            target_type=AuditTargetType.readiness_item,
            target_id=signed.id,
            target_field="status",
            org_id=signed.org_id,
            before={"status": "submitted", "criterion_id": str(signed.criterion_id)},
            after={"status": "signed_off", "criterion_id": str(signed.criterion_id)},
        )
        events += 1

    await audit_service.record(
        db,
        actor(analyst, "GET /api/v1/admin/audit/events"),
        AuditAction.admin_access_denied,
        permission="manager",
        target_type=AuditTargetType.route,
        outcome=AuditOutcome.denied,
        after={"required_level": "manager", "level": "analyst"},
    )
    events += 1

    now = datetime.now(UTC)
    exports = 0
    samples = [
        (
            {
                "from": (now - timedelta(days=30)).isoformat(),
                "to": now.isoformat(),
                "category": "security",
            },
            "Regulator request REQ-2026-041: security events for the last 30 days",
            None,
        ),
        (
            {
                "from": (now - timedelta(days=90)).isoformat(),
                "to": now.isoformat(),
                "category": "admin_action",
            },
            "Internal audit: admin actions for the last quarter",
            "Scope is wider than the internal audit needs; narrow it to one team.",
        ),
    ]
    request_route = "POST /api/v1/admin/audit/exports"
    for scope, purpose, deny_reason in samples:
        export = AuditExportRequest(
            scope=scope,
            purpose=purpose,
            requester_id=mgr.user_id,
            format="csv",
            status=ExportStatus.pending.value,
        )
        db.add(export)
        await db.flush()
        await audit_service.record(
            db,
            actor(mgr, request_route),
            AuditAction.audit_export_requested,
            permission="audit.export.request",
            target_type=AuditTargetType.audit_export,
            target_id=export.id,
            reason=purpose,
            after={"status": ExportStatus.pending, "scope": scope},
        )
        events += 1
        exports += 1
        if deny_reason:
            export.status = ExportStatus.denied.value
            export.approver_id = sup.user_id
            export.decided_at = datetime.now(UTC)
            export.decision_note = deny_reason
            await audit_service.record(
                db,
                actor(sup, "POST /api/v1/admin/audit/exports/{export_id}/deny"),
                AuditAction.audit_export_denied,
                permission="audit.export.decide",
                target_type=AuditTargetType.audit_export,
                target_id=export.id,
                target_field="status",
                reason=deny_reason,
                before={"status": ExportStatus.pending},
                after={"status": ExportStatus.denied},
            )
            events += 1
    await db.commit()

    # One real chain check (commits its own check row + event).
    await audit_service.run_integrity_check(
        db, audit_service.SYSTEM_CLI, IntegrityMode.incremental, started_by=None
    )
    return events + 1, exports


# Step 15n phase B: /admin/opportunities and /admin/matching used to
# hardcode rows (opportunities-data.js, matching-data.js). Same records in
# the API's vocabulary. Referral counts are not stored (no apply flow yet).
# (name, category, provider, support summary, amount, currency, stages,
#  deadline, verification, url, description)
STEP15N_OPPORTUNITIES = [
    ("Startup India Seed Fund Scheme (SISFS)", "government_grant",
     "DPIIT, Ministry of Commerce & Industry", "Up to ₹50 Lakhs", "5000000", "INR",
     ["prototype"], date(2026, 12, 31), "government", "https://seedfund.startupindia.gov.in",
     "Financial assistance to startups for proof of concept, prototype development, product "
     "trials, market entry and commercialization."),
    ("BIG (Biotechnology Ignition Grant)", "biotech_healthtech_grant",
     "BIRAC / Department of Biotechnology", "Up to ₹50 Lakhs (Equity-Free)", "5000000", "INR",
     ["idea", "prototype"], date(2026, 11, 30), "government", "https://birac.nic.in/big.php",
     "Fosters generation of ideas with commercialisation potential for medtech, biotech, and "
     "bio-informatics startups."),
    ("Y Combinator Winter 2027 Batch", "global_accelerator", "Y Combinator",
     "$500,000 for 7% + uncapped SAFE", "500000", "USD",
     ["idea", "prototype", "early_revenue"], date(2026, 11, 20), "partner",
     "https://ycombinator.com/apply",
     "12-week intensive accelerator program ending in global Demo Day with top venture capital "
     "investors."),
    ("T-Hub Lab32 Incubation Cohort 15", "regional_incubator", "T-Hub Hyderabad",
     "Mentorship + Lab Infrastructure + ₹15L Seed Support", "1500000", "INR",
     ["prototype"], date(2026, 12, 15), "state_government", "https://t-hub.co/lab32",
     "Market readiness program for seed-stage startups in SaaS, AI, and Hardware."),
]
# (key, name, surface, kind, weight, description, fairness check)
STEP15N_RULES = [
    ("investor-mentor-verified-boost", "Investor Discover Priority: Mentor-Verified Boost",
     "investor_discover", "weight", "35",
     "Elevates startups with completed and signed mentor readiness milestones to the top of the "
     "investor discover pipeline.", "Passed (No pedigree bias)"),
    ("job-fit-verified-skills", "Job Candidate Fit: Verified Skills & Experience Vector",
     "job_recommendations", "weight", "40",
     "Matches candidate demonstrated skills from AI drills & ATS profile to employer job "
     "requirements without indexing on age/location proxies.",
     "Passed (Blind to demographic attributes)"),
    ("mentor-startup-advisory-match", "Mentor-Startup Advisory Matching Algorithm",
     "mentor_matching", "weight", "50",
     "Pairs founders with mentors based on industry domain expertise, fundraising stage, and "
     "business model compatibility.", "Passed"),
    ("sponsored-job-exposure-cap", "Sponsored Job Placement Exposure Cap", "job_search", "cap",
     "20",
     "Limits featured employer jobs to at most 1 in every 5 listings in search feeds to maintain "
     "organic relevance.", "Strict Cap Enforced"),
]
# (metric key, label, surface, status, value, unit, note)
STEP15N_METRICS = [
    ("prohibited-proxy-scan", "Prohibited Proxy Scan (Zipcodes, Graduation Years)", None, "ok",
     "0", "count", "Clean (Zero Proxies in Model Vectors)"),
    ("tier23-startup-exposure", "Tier-2/3 Regional Startup Exposure Rate", "investor_discover",
     "ok", "42.8", "percent", "of Total Impressions"),
    ("first-time-founder-visibility", "First-Time Founder Dealflow Visibility",
     "investor_discover", "watch", "38.4", "percent", "of Investor Discover Slates"),
]


async def seed_step15n(db) -> tuple[int, int, int]:
    """Idempotent: each table is filled only while it is empty."""
    from app.models.matching import FairnessMetric, MatchingRule
    from app.models.opportunities import Opportunity, stages_value
    from app.models.startup import StartupStage
    from app.services.reference_numbers import new_reference

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Opportunity and matching samples require ENVIRONMENT=development")
    now = datetime.now(UTC)
    manager = (
        await db.execute(select(User).where(User.primary_email == "admin-manager@forma.dev"))
    ).scalar_one_or_none()
    manager_id = manager.id if manager else None

    opps_added = rules_added = metrics_added = 0
    if not (await db.execute(select(Opportunity.id).limit(1))).first():
        for (name, category, provider, summary, amount, currency, stages, deadline, source, url,
             description) in STEP15N_OPPORTUNITIES:
            db.add(Opportunity(
                reference=await new_reference(db, Opportunity.reference, "OPP", now),
                name=name, category=category, provider=provider, support_summary=summary,
                grant_amount=Decimal(amount), currency=currency,
                stages=stages_value([StartupStage(s) for s in stages]), deadline=deadline,
                verification_source=source, url=url, description=description, status="active",
                created_by=manager_id,
            ))
            await db.flush()  # so the next reference check sees this one
            opps_added += 1
    if not (await db.execute(select(MatchingRule.id).limit(1))).first():
        for key, name, surface, kind, weight, description, check in STEP15N_RULES:
            db.add(MatchingRule(
                key=key, name=name, surface=surface, kind=kind, weight=Decimal(weight),
                status="active", description=description, fairness_check=check,
                updated_by=manager_id,
            ))
            rules_added += 1
    if not (await db.execute(select(FairnessMetric.id).limit(1))).first():
        for i, (key, label, metric_surface, status, value, unit, note) in enumerate(STEP15N_METRICS):
            db.add(FairnessMetric(
                metric_key=key, label=label, surface=metric_surface, status=status, value=Decimal(value),
                unit=unit, note=note, measured_at=now - timedelta(days=3, hours=i),
                recorded_by=manager_id,
            ))
            metrics_added += 1
    await db.commit()
    return opps_added, rules_added, metrics_added


# Step 15o phase B: /admin/ai-quality used to hardcode its queue and model
# list (ai-quality-data.js). Models use the names the AI features really log
# (GROQ_MODEL) so usage lines up; reviews point at the seeded completed
# practice sessions, with the AI score taken from the session. The demo
# "Readiness Score" review is not seeded: that feature is not an AI output.
# (feature, provider, last audited days ago)
STEP15O_MODELS = [
    ("practice_score", "Groq (hosted Llama 3.3 70B)", 34),
    ("resume_tailor", "Groq (hosted Llama 3.3 70B)", 27),
    ("practice_turn", "Groq (hosted Llama 3.3 70B)", 29),
]


async def seed_step15o(db) -> tuple[int, int]:
    """Idempotent: models and reviews are filled only while each table is empty."""
    from app.models.ai_quality import AiModel, AiReview
    from app.models.practice import PracticeSession
    from app.services.ai_quality_service import SLA_BUSINESS_DAYS, add_business_days

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("AI quality samples require ENVIRONMENT=development")
    now = datetime.now(UTC)

    async def user_by(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    manager = await user_by("admin-manager@forma.dev")
    support = await user_by("admin-support@forma.dev")
    models_added = reviews_added = 0
    if not (await db.execute(select(AiModel.id).limit(1))).first():
        for feature, provider, audited_days in STEP15O_MODELS:
            db.add(AiModel(
                model_name=get_settings().GROQ_MODEL, feature=feature, provider=provider,
                status="active", last_audited_at=now - timedelta(days=audited_days),
                updated_by=manager.id if manager else None,
            ))
            models_added += 1
    if not (await db.execute(select(AiReview.id).limit(1))).first():
        sessions = (
            await db.execute(
                select(PracticeSession)
                .where(PracticeSession.status == "completed", PracticeSession.score.is_not(None))
                .order_by(PracticeSession.completed_at.desc())
                .limit(2)
            )
        ).scalars().all()
        specs = [
            # (source, status, category, rubric, disputed dimension, submitted days ago)
            ("user_appeal", "open", "Mock Interview Score Appeal", "Rubric-Practice-v4.1",
             "Technical rigor: credit for naming engineering constraints", 2),
            ("qa_sample", "in_review", "Behavioral Leadership Quality Sample",
             "Rubric-Behavioral-v2.4", "Structure: STAR completeness on the launch retrospective",
             3),
        ]
        for session, (source, status, category, rubric, dimension, ago) in zip(
            sessions, specs, strict=False
        ):
            submitted = now - timedelta(days=ago)
            db.add(AiReview(
                feature="practice_score", category=category, source=source,
                requested_by=support.id if support else None, subject_type="practice_session",
                subject_id=session.id, submitted_at=submitted,
                sla_deadline=add_business_days(submitted, SLA_BUSINESS_DAYS), status=status,
                rubric_version=rubric, ai_score=session.score, disputed_dimension=dimension,
                reviewer_id=(manager.id if manager and status == "in_review" else None),
            ))
            reviews_added += 1
    await db.commit()
    return models_added, reviews_added


# (type, category, title, audiences, status, owner email, updated days ago, description, tags, body)
STEP15P_CONTENT = [
    (
        "template", 'offer_letters', 'Standard Executive Founder Offer Letter with Vesting Schedule',
        ['startup', 'employer'], 'published', 'admin-manager@forma.dev', 31,
        'Bespoke executive appointment contract featuring customizable cliff periods, accelerated single/double trigger vesting terms, and IP assignment clauses.',
        ['Executive', 'ESOP', 'Founder Stage', 'Offer Letter'],
        '### EXECUTIVE FOUNDER APPOINTMENT & OFFER AGREEMENT\n\n**PARTIES**: This agreement is entered into as of {{EFFECTIVE_DATE}} by and between {{COMPANY_NAME}}, a registered entity under the Companies Act ("Company"), and {{CANDIDATE_NAME}} ("Executive").\n\n1. **APPOINTMENT & POSITION**\n   The Executive is appointed to the role of **{{ROLE_TITLE}}**, reporting directly to the Board of Directors / Chief Executive Officer.\n\n2. **COMPENSATION & EQUITY VESTING**\n   - **Base Salary**: ₹{{ANNUAL_CTC}} per annum, disbursed in equal monthly instalments subject to statutory tax deductions.\n   - **Equity Grant**: {{EQUITY_PERCENTAGE}}% of common equity pool subject to standard 4-year vesting schedule with a 1-year cliff.\n   - **Acceleration**: Accelerated double-trigger clause in case of bona-fide platform acquisition.\n\n3. **CONFIDENTIALITY & INTELLECTUAL PROPERTY**\n   All inventions, designs, platform source codes, and documentation produced during the tenure shall irrevocably vest with {{COMPANY_NAME}}.\n\n4. **GOVERNING LAW**\n   This agreement is governed by the laws of India and subject to arbitration in Bangalore/Mumbai jurisdiction.',
    ),
    (
        "template", 'employment_contracts', 'Full-Stack Senior Software Engineer Employment Contract',
        ['startup', 'employer'], 'published', 'admin-support@forma.dev', 26,
        'Comprehensive employment agreement for core technology contributors with remote work stipulations, open-source policy compliance, and data security mandates.',
        ['Tech Hiring', 'Full-Stack', 'Engineering', 'Employment'],
        '### FULL-STACK SENIOR SOFTWARE ENGINEER EMPLOYMENT CONTRACT\n\n**DATE OF JOINING**: {{JOINING_DATE}}\n**REPORTING MANAGER**: VP of Engineering / Tech Lead\n\n1. **DUTIES & RESPONSIBILITIES**\n   The Employee shall contribute to platform architecture, microservices engineering, and AI system integration at {{COMPANY_NAME}}.\n\n2. **REMOTE WORK & EQUIPMENT**\n   A standard remote equipment stipend of ₹{{STIPEND_AMOUNT}} is allocated for verified workstation ergonomics and high-speed broadband.\n\n3. **INFORMATION SECURITY & COMPLIANCE**\n   Employee agrees to abide by ISO/IEC 27001 guidelines, DPDP statutory standards, and zero-leak platform data storage constraints.',
    ),
    (
        "template", 'consulting_advisory', 'Startup Advisory Board Member FAST Agreement',
        ['startup', 'investor'], 'published', 'admin-manager@forma.dev', 44,
        'Founder Advisor Standard Template (FAST) with customizable strategic advisory commitment tiers, quarterly meeting cadence, and stock option grants.',
        ['Advisory', 'FAST', 'Venture', 'Mentorship'],
        '### FOUNDER ADVISOR STANDARD TEMPLATE (FAST)\n\nThis Advisory Agreement is dated {{AGREEMENT_DATE}} between {{COMPANY_NAME}} and {{ADVISOR_NAME}} ("Advisor").\n\n1. **ADVISORY SERVICES**\n   Advisor agrees to provide strategic mentoring in product growth, institutional fundraising, and market penetration, dedicating approximately {{HOURS_PER_MONTH}} hours per month.\n\n2. **ADVISOR EQUITY COMPENSATION**\n   In consideration of advisory services, Advisor shall receive {{ADVISOR_EQUITY}}% stock options vesting monthly over a 24-month horizon.',
    ),
    (
        "template", 'internship_trainee', 'Engineering & Product Design Internship Agreement',
        ['startup', 'jobseeker'], 'published', 'admin-manager@forma.dev', 34,
        'Standardized 3 to 6-month stipend-backed internship agreement featuring clear conversion milestones, mentor pairing, and NDA protections.',
        ['Internship', 'PPO', 'Campus', 'Junior Talent'],
        '### INTERNSHIP & APPRENTICESHIP OFFER LETTER\n\nDear {{INTERN_NAME}},\n\n{{COMPANY_NAME}} is pleased to offer you the position of **{{INTERN_ROLE}} Intern** for a term of {{DURATION_MONTHS}} months.\n\n- **Stipend**: ₹{{MONTHLY_STIPEND}} per month (all-inclusive).\n- **Mentorship**: Direct pairing with Lead Product Architect.\n- **PPO Evaluation**: Performance assessment at {{PPO_REVIEW_WEEK}} weeks for full-time conversion consideration.',
    ),
    (
        "template", 'confidentiality_nda', 'Mutual Non-Disclosure & Intellectual Property Assignment Agreement',
        ['startup', 'mentor', 'investor', 'jobseeker', 'employer'], 'published', 'admin-manager@forma.dev', 41,
        'Bilateral confidentiality agreement safeguarding proprietary codebase, pre-market startup pitch decks, investor cap tables, and prospective hiring pipelines.',
        ['NDA', 'Confidentiality', 'IP', 'Legal Standard'],
        '### BILATERAL NON-DISCLOSURE AGREEMENT (NDA)\n\nThis Non-Disclosure Agreement is executed between {{PARTY_A}} and {{PARTY_B}}.\n\n1. **CONFIDENTIAL INFORMATION**\n   Includes all technical data, trade secrets, prototype designs, customer lists, and financial forecasts shared under code names.\n\n2. **OBLIGATIONS OF RECEIVING PARTY**\n   Receiving party shall maintain strict confidentiality using the same standard of care used for its own proprietary records, but not less than reasonable care.',
    ),
    (
        "template", 'contractor_freelance', 'Independent Contractor Services Statement of Work (SOW)',
        ['startup', 'employer'], 'draft', 'admin-support@forma.dev', 23,
        'Standard freelance engagement schedule with milestone-driven disbursement, deliverable inspection windows, and tax compliance representations.',
        ['Freelance', 'SOW', 'Contractor', 'Milestones'],
        '### STATEMENT OF WORK (SOW) - INDEPENDENT CONTRACTOR\n\n**CONTRACTOR**: {{CONTRACTOR_NAME}}\n**PROJECT / SOW REF**: {{SOW_NUMBER}}\n\n1. **MILESTONE DELIVERABLES & FEES**\n   - Milestone 1: Design Specification Approval - ₹{{M1_AMOUNT}}\n   - Milestone 2: Code Integration & Test Coverage > 85% - ₹{{M2_AMOUNT}}\n   - Milestone 3: Production Release & Acceptance - ₹{{M3_AMOUNT}}\n\n2. **WARRANTY & DEFECT REMEDIATION**\n   Contractor provides a 30-day bug warranty post-deployment.',
    ),
    (
        "announcement", None, 'Scheduled Cloud Infrastructure Maintenance Window',
        ['startup', 'mentor', 'investor', 'jobseeker', 'employer'], 'published', 'admin-manager@forma.dev', 26,
        'Planned read-only window while the primary database cluster is upgraded.',
        ['Maintenance', 'Downtime'],
        '### Scheduled Cloud Infrastructure Maintenance Window\n\nThe platform will be in read-only mode on {{MAINTENANCE_DATE}} from {{START_TIME}} to {{END_TIME}} IST while we upgrade the primary database cluster.\n\n- Messages, applications and uploads are paused during the window.\n- Scheduled mentor sessions keep their video links.\n- No action is needed from you.',
    ),
    (
        "rubric", None, 'AI Behavioral Interview Readiness Evaluation Matrix',
        ['mentor', 'jobseeker'], 'published', 'admin-manager@forma.dev', 27,
        'Dimensions and weights used to score practice interview answers.',
        ['Practice', 'Behavioral', 'Scoring'],
        '### AI Behavioral Interview Readiness Evaluation Matrix\n\nEach answer is scored 0-100 on four dimensions; the session score is their weighted mean.\n\n1. **Clarity (25%)**: the answer is easy to follow and free of filler.\n2. **Structure (25%)**: situation, task, action and result are all present (STAR).\n3. **Empathy (20%)**: the candidate considers users, teammates and stakeholders.\n4. **Technical rigor (30%)**: trade-offs and constraints are named and reasoned about.\n\nScores below 60 on any dimension come with one concrete improvement tip.',
    ),
]


async def seed_step15p(db) -> int:
    """Idempotent: content items are filled only while the table is empty.
    Each item gets its body as version v1. Views, usage and feedback are not
    stored, so the old demo numbers are dropped."""
    from app.models.content import (
        CONTENT_PREFIX,
        ContentAudience,
        ContentItem,
        ContentType,
        ContentVersion,
        audiences_value,
    )
    from app.services.reference_numbers import new_reference

    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Content and template samples require ENVIRONMENT=development")
    now = datetime.now(UTC)
    if (await db.execute(select(ContentItem.id).limit(1))).first():
        return 0
    added = 0
    for (ctype, category, title, audiences, status, owner_email, ago, description, tags,
         body) in STEP15P_CONTENT:
        owner = (
            await db.execute(select(User).where(User.primary_email == owner_email))
        ).scalar_one_or_none()
        owner_id = owner.id if owner else None
        when = now - timedelta(days=ago)
        item = ContentItem(
            reference=await new_reference(db, ContentItem.reference, CONTENT_PREFIX[ContentType(ctype)], now),
            content_type=ctype, title=title, description=description, category=category,
            audiences=audiences_value([ContentAudience(a) for a in audiences]), tags=tags,
            status=status, version="v1", owner_id=owner_id,
            published_at=when if status == "published" else None,
            created_at=when, updated_at=when,
        )
        db.add(item)
        await db.flush()
        db.add(ContentVersion(
            content_id=item.id, version="v1", body=body, created_by=owner_id, created_at=when,
        ))
        added += 1
    await db.commit()
    return added


# Step 15q phase B: the dashboard and analytics pages used to hardcode their
# figures (dashboard-data.js / analytics-data.js: "14,820 users", "38% M3
# retention", three insight sentences). They are now computed from real rows,
# but two need older sign-ups than a fresh seed has: the insights compare the
# range with the period before it (at least 10 cases each) and M3 retention
# looks at accounts created 90-180 days ago. These synthetic member accounts
# fill those cohorts with backdated sign-up and last-active times. No figure
# is stored; everything on the pages is still worked out from the tables.
STEP15Q_COHORT = [
    # email local part, display name, role, days since sign-up, verified,
    # days since last active (None: never signed in again)
    ("aarav.kulkarni", "Aarav Kulkarni", "jobseeker", 36, True, 30),
    ("diya.menon", "Diya Menon", "jobseeker", 38, False, None),
    ("kabir.sethi", "Kabir Sethi", "startup", 40, True, 12),
    ("isha.raman", "Isha Raman", "jobseeker", 41, False, 40),
    ("vihaan.bose", "Vihaan Bose", "mentor", 43, True, 5),
    ("anaya.pillai", "Anaya Pillai", "jobseeker", 45, False, None),
    ("reyansh.gupta", "Reyansh Gupta", "employer", 47, True, 20),
    ("myra.iyer", "Myra Iyer", "jobseeker", 49, False, 44),
    ("arjun.nair", "Arjun Nair", "investor", 51, False, None),
    ("saanvi.joshi", "Saanvi Joshi", "startup", 53, True, 33),
    ("vivaan.das", "Vivaan Das", "jobseeker", 55, False, 50),
    ("kiara.shah", "Kiara Shah", "jobseeker", 57, False, None),
    ("ayaan.chopra", "Ayaan Chopra", "jobseeker", 100, True, 3),
    ("navya.reddy", "Navya Reddy", "startup", 108, True, 9),
    ("dhruv.malhotra", "Dhruv Malhotra", "jobseeker", 115, False, 70),
    ("tara.krishnan", "Tara Krishnan", "mentor", 122, True, 14),
    ("rohan.verma", "Rohan Verma", "jobseeker", 130, True, 21),
    ("meera.agarwal", "Meera Agarwal", "employer", 138, True, 2),
    ("ishaan.rao", "Ishaan Rao", "jobseeker", 145, False, 95),
    ("avni.saxena", "Avni Saxena", "investor", 152, True, 26),
    ("yash.banerjee", "Yash Banerjee", "jobseeker", 160, False, None),
    ("pari.mehta", "Pari Mehta", "jobseeker", 168, False, 120),
]


async def seed_step15q(db) -> int:
    """Idempotent: creates the missing cohort accounts (by email), never
    edits or resurrects existing ones."""
    if get_settings().ENVIRONMENT != "development":
        raise RuntimeError("Analytics cohort samples require ENVIRONMENT=development")
    now = datetime.now(UTC)
    added = 0
    for local, name, role, signed_up, verified, last_active in STEP15Q_COHORT:
        email = f"{local}.cohort@forma.dev"
        if (await db.execute(select(User.id).where(User.primary_email == email))).first():
            continue
        joined = now - timedelta(days=signed_up)
        user = User(
            primary_email=email, display_name=name, password_hash=hash_password(DEV_PASSWORD),
            status=AccountStatus.active,
            verification=ReviewState.verified if verified else ReviewState.unverified,
            onboarding_step="completed" if verified else None,
            email_verified_at=joined,
            last_active_at=now - timedelta(days=last_active) if last_active is not None else None,
            created_at=joined, updated_at=joined,
            bio="Synthetic development account for the admin analytics cohorts; not a real person.",
        )
        db.add(user)
        await db.flush()
        db.add(UserRoleRow(
            user_id=user.id, role=UserRole(role), is_primary=True, granted_at=joined, created_at=joined,
        ))
        added += 1
    await db.commit()
    return added


async def seed_step10_community(db: AsyncSession) -> tuple[int, int, int, int, int]:
    """Step 10a-10d: the default spaces plus the demo posts, comments and
    helpful reactions ported from the frontend's INITIAL_POSTS demo data
    (frontend/app/community/community-data.js). Helpful-vote counters equal
    the real reaction rows this helper inserts (the demo numbers were
    decoration), and poll option counts equal the real vote rows (Step 10f
    ported the poll demo post here). Idempotent: a post whose title already
    exists in its space is skipped with its comments, reactions and poll."""
    from app.models.community import (  # noqa: PLC0415
        EXPERT_LABELS,
        CommunityComment,
        CommunityPollOption,
        CommunityPollVote,
        CommunityPost,
        CommunityReaction,
        CommunitySpace,
        CommunitySpaceMember,
        PostType,
        ReactionKind,
        SpaceRole,
    )
    from app.services.community_space_service import seed_spaces  # noqa: PLC0415

    spaces_added = await seed_spaces(db)
    await db.flush()

    now = datetime.now(UTC)

    posts_spec: tuple[dict, ...] = (
        {
            "slug": "ask-community",
            "author": "founder@forma.dev",
            "role": UserRole.startup,
            "post_type": PostType.question,
            "title": (
                "How should a B2B SaaS startup in India structure GST & export "
                "invoices for Stripe payments from overseas US/EU customers?"
            ),
            "content": (
                "We are a DPIIT-recognized SaaS startup based in Pune. We recently "
                "launched on ProductHunt and got our first 18 paying customers from "
                "the US and Germany via Stripe.\n\n"
                "We currently have a regular GSTIN. My chartered accountant says we "
                "need a Letter of Undertaking (LUT) to export services without paying "
                "18% IGST upfront, and that we must file Form GSTR-1 as zero-rated "
                "export.\n\n"
                "What have we tried:\n"
                "1. Filed LUT on the GST portal under Form GST RFD-11 for FY 2026-27.\n"
                "2. Configured Stripe Billing with FIRC (Foreign Inward Remittance "
                "Certificate) auto-generation.\n\n"
                "Our questions:\n"
                "- Do we need separate invoicing series for export invoices vs "
                "domestic Indian GSTIN invoices?\n"
                "- How do you handle FIRC/e-BRC matching with your authorized dealer "
                "(AD Code) bank in India?"
            ),
            "tags": ["GST", "SaaS", "ExportOfServices", "Taxes", "Finance"],
            "stage_badge": "early_revenue",
            "hours_ago": 3,
            "voters": ("mentor@forma.dev", "investor@forma.dev", "jobseeker@forma.dev"),
            "comments": (
                {
                    "author": "mentor@forma.dev",
                    "role": UserRole.mentor,
                    "hours_ago": 2,
                    "accepted": True,
                    "voters": ("founder@forma.dev", "investor@forma.dev"),
                    "body": (
                        "Here is the clean, battle-tested playbook we use across our "
                        "portfolio startups:\n\n"
                        "1. Invoicing Series: YES. Mandatory under Rule 46 of CGST "
                        "Rules. Create a distinct invoice series like EXP/26-27/001 "
                        "separate from domestic DOM/26-27/001. The export invoice must "
                        "carry the statutory endorsement: \"SUPPLY MEANT FOR EXPORT "
                        "UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF "
                        "INTEGRATED TAX\".\n"
                        "2. LUT Status: Since your RFD-11 is filed, you can bill "
                        "without 18% IGST. Keep the ARN handy for your quarterly "
                        "GSTR-1.\n"
                        "3. FIRC & e-BRC: If using Stripe India, Stripe automatically "
                        "issues monthly FIRC certificates through Standard Chartered / "
                        "Citibank. Provide your bank's AD Code to Stripe so your bank "
                        "can log the e-BRC in the DGFT portal within 9 months.\n"
                        "4. Currency Display: Show both USD and equivalent INR (RBI "
                        "reference rate on invoice date) to stay completely compliant "
                        "with MCA & GST auditors."
                    ),
                },
                {
                    "author": "investor@forma.dev",
                    "role": UserRole.investor,
                    "hours_ago": 1,
                    "accepted": False,
                    "voters": ("founder@forma.dev",),
                    "body": (
                        "Double-down on what the mentor noted regarding e-BRC. During "
                        "Series A institutional diligence, foreign VC lawyers will "
                        "specifically inspect your inward remittance proofs to ensure "
                        "you don't face unexpected FEMA tax clawbacks. Store all "
                        "Stripe FIRCs in your platform Data Room."
                    ),
                },
            ),
        },
        {
            "slug": "product-tech",
            "author": "jobseeker@forma.dev",
            "role": UserRole.jobseeker,
            "post_type": PostType.discussion,
            "title": (
                "Server Components vs Client WebSockets for Real-Time B2B "
                "Workspaces: 60-Day Benchmarks"
            ),
            "content": (
                "Over the past two months, we migrated our ERP table views from pure "
                "client-side React Query polling to Next.js 14 Server Actions "
                "combined with a lightweight Redis pub/sub WebSocket bridge.\n\n"
                "The Results:\n"
                "- Initial Page Load: Dropped from 3.4s to 820ms on Tier-2 mobile "
                "networks (Jio 4G).\n"
                "- DOM Node Count: Reduced by 48% by streaming SSR rows instead of "
                "hydrating heavy client bundles.\n"
                "- WebSocket Footprint: We only open socket connections when an admin "
                "enters a live inspection drawer.\n\n"
                "Would love to hear how other teams handle optimistic UI updates when "
                "multiple admins are triaging the same queue simultaneously."
            ),
            "tags": ["NextJS", "Architecture", "WebSockets", "React", "Performance"],
            "stage_badge": "prototype",
            "hours_ago": 5,
            "voters": ("founder@forma.dev", "mentor@forma.dev", "employer@forma.dev"),
            "comments": (
                {
                    "author": "mentor@forma.dev",
                    "role": UserRole.mentor,
                    "hours_ago": 4,
                    "accepted": False,
                    "voters": ("jobseeker@forma.dev", "founder@forma.dev"),
                    "body": (
                        "Tremendous benchmark. The pattern of keeping WebSockets idle "
                        "until the user focuses an active drawer is textbook resource "
                        "conservation. For concurrency conflicts, consider adding an "
                        "optimistic lock with a 30-second lease key in Redis (SET "
                        "ticket:id:lock admin_uid NX EX 30)."
                    ),
                },
            ),
        },
        {
            "slug": "wins-milestones",
            "author": "founder@forma.dev",
            "role": UserRole.startup,
            "post_type": PostType.showcase,
            "title": (
                "Milestone: Signed our first 20 enterprise manufacturing pilots "
                "across Gujarat & Pune!"
            ),
            "content": (
                "Six months ago, our team was writing code in a small co-working "
                "space in Thane. Today, we crossed 20 active B2B enterprise pilots "
                "for our IoT energy monitoring sensors across Surat and Pune "
                "industrial belts.\n\n"
                "Key Traction Metrics:\n"
                "- Monthly Sensor Events: 1.8M telemetry pings per day\n"
                "- Average Pilot Contract: ₹4.5L per facility\n"
                "- DPIIT Seed Grant Support: Received ₹25L non-dilutive grant last "
                "month\n\n"
                "Biggest Lesson Learned:\n"
                "Industrial procurement officers care about two things: downtime "
                "reduction and whether our system integrates with their existing "
                "Tally ERP. Once we built a 1-click Tally XML exporter, our close "
                "rate doubled."
            ),
            "tags": ["Milestone", "B2B", "Manufacturing", "IoT", "DPIIT"],
            "stage_badge": "early_revenue",
            "hours_ago": 24,
            "voters": (
                "mentor@forma.dev",
                "investor@forma.dev",
                "jobseeker@forma.dev",
                "employer@forma.dev",
            ),
            "comments": (),
        },
        {
            "slug": "hiring-careers",
            "author": "founder@forma.dev",
            "role": UserRole.startup,
            "post_type": PostType.looking_for,
            "title": (
                "Looking for: Founding Full-Stack / Next.js Engineer in Pune "
                "(Equity + ₹18-24L)"
            ),
            "content": (
                "We are FinFlow (DPIIT registered, pre-seed backed). We are expanding "
                "our founding team to build automated corporate treasury "
                "connectors.\n\n"
                "Stack: Next.js 14 (App router), Tailwind CSS, Node.js, PostgreSQL, "
                "Redis.\n"
                "Commitment: Full-time on-site in Baner, Pune.\n"
                "Compensation: Competitive INR salary + 0.5% - 1.5% ESOP grant.\n\n"
                "If you love building high-performance fintech dashboards, reply or "
                "send a Connect request!"
            ),
            "tags": ["Hiring", "FoundingEngineer", "NextJS", "Pune", "ESOP"],
            "stage_badge": "early_revenue",
            "hours_ago": 48,
            "voters": ("jobseeker@forma.dev", "employer@forma.dev"),
            "comments": (),
        },
        # The poll demo post (ported with Step 10f, when poll posts became
        # real). Option counts equal the vote rows inserted below.
        {
            "slug": "tools-stack",
            "author": "founder@forma.dev",
            "role": UserRole.startup,
            "post_type": PostType.poll,
            "title": (
                "Poll: Which Indian payment gateway provides the most reliable "
                "webhook uptime & recurring UPI autopay in 2026?"
            ),
            "content": (
                "We are choosing our primary payment aggregator for recurring "
                "subscription billing and milestone escrow in India. Uptime, "
                "instantaneous webhook deliveries, and low false-positive fraud "
                "declines are our main criteria.\n\n"
                "Vote below and share your operational experience in the comments!"
            ),
            "tags": ["Fintech", "PaymentGateways", "Razorpay", "Cashfree", "Stripe"],
            "stage_badge": "early_revenue",
            "hours_ago": 50,
            "voters": ("mentor@forma.dev", "jobseeker@forma.dev"),
            "comments": (),
            "poll_options": (
                "Razorpay (Standard Route + Subscriptions)",
                "Cashfree (Payouts & AutoCollect Webhooks)",
                "Stripe India (Global Cards + INR)",
                "Juspay / HyperSDK (Direct Bank Routing)",
            ),
            # email -> option index; one real vote row per entry.
            "poll_votes": {
                "mentor@forma.dev": 0,
                "investor@forma.dev": 0,
                "jobseeker@forma.dev": 1,
                "employer@forma.dev": 2,
            },
        },
    )

    emails = {spec["author"] for spec in posts_spec}
    for spec in posts_spec:
        emails.update(spec["voters"])
        emails.update(spec.get("poll_votes", {}))
        for comment in spec["comments"]:
            emails.add(comment["author"])
            emails.update(comment["voters"])
    users = {
        u.primary_email: u
        for u in (
            await db.execute(
                select(User).where(
                    User.primary_email.in_(emails), User.deleted_at.is_(None)
                )
            )
        ).scalars()
    }

    slugs = {spec["slug"] for spec in posts_spec}
    spaces = {
        s.slug: s
        for s in (
            await db.execute(select(CommunitySpace).where(CommunitySpace.slug.in_(slugs)))
        ).scalars()
    }

    members_added = posts_added = comments_added = reactions_added = 0

    async def ensure_member(space: CommunitySpace, user: User) -> None:
        nonlocal members_added
        exists = (
            await db.execute(
                select(CommunitySpaceMember.space_id).where(
                    CommunitySpaceMember.space_id == space.id,
                    CommunitySpaceMember.user_id == user.id,
                )
            )
        ).first()
        if exists is None:
            db.add(
                CommunitySpaceMember(
                    space_id=space.id, user_id=user.id, role_in_space=SpaceRole.member
                )
            )
            space.member_count += 1
            members_added += 1

    for spec in posts_spec:
        space = spaces.get(spec["slug"])
        author = users.get(spec["author"])
        if space is None or author is None:
            continue
        exists = (
            await db.execute(
                select(CommunityPost.id).where(
                    CommunityPost.space_id == space.id,
                    CommunityPost.title == spec["title"],
                    CommunityPost.deleted_at.is_(None),
                )
            )
        ).first()
        if exists is not None:
            continue

        await ensure_member(space, author)
        post = CommunityPost(
            space_id=space.id,
            author_id=author.id,
            author_role=spec["role"].value,
            post_type=spec["post_type"].value,
            title=spec["title"],
            content=spec["content"],
            tags=spec["tags"],
            stage_badge=spec["stage_badge"],
            helpful_votes=len(spec["voters"]),
            comment_count=len(spec["comments"]),
            created_at=now - timedelta(hours=spec["hours_ago"]),
            poll_closes_at=(
                now + timedelta(days=7) if spec.get("poll_options") else None
            ),
        )
        db.add(post)
        await db.flush()
        posts_added += 1

        # 10f: poll options + real vote rows (counts equal the rows).
        if spec.get("poll_options"):
            option_rows: list[CommunityPollOption] = []
            for order, label in enumerate(spec["poll_options"]):
                option = CommunityPollOption(
                    post_id=post.id, label=label, display_order=order
                )
                db.add(option)
                option_rows.append(option)
            await db.flush()
            for voter_email, option_index in spec.get("poll_votes", {}).items():
                voter = users.get(voter_email)
                if voter is None:
                    continue
                option = option_rows[option_index]
                db.add(
                    CommunityPollVote(
                        post_id=post.id, user_id=voter.id, option_id=option.id
                    )
                )
                option.vote_count += 1

        for voter_email in spec["voters"]:
            voter = users.get(voter_email)
            if voter is None:
                continue
            db.add(
                CommunityReaction(
                    user_id=voter.id, post_id=post.id, kind=ReactionKind.helpful
                )
            )
            reactions_added += 1

        for comment_spec in spec["comments"]:
            commenter = users.get(comment_spec["author"])
            if commenter is None:
                continue
            await ensure_member(space, commenter)
            comment = CommunityComment(
                post_id=post.id,
                author_id=commenter.id,
                author_role=comment_spec["role"].value,
                body=comment_spec["body"],
                helpful_votes=len(comment_spec["voters"]),
                is_accepted=comment_spec["accepted"],
                expert_label=EXPERT_LABELS.get(comment_spec["role"]),
                is_expert=comment_spec["role"] in EXPERT_LABELS,
                created_at=now - timedelta(hours=comment_spec["hours_ago"]),
            )
            db.add(comment)
            await db.flush()
            comments_added += 1
            if comment_spec["accepted"]:
                post.accepted_comment_id = comment.id
            for voter_email in comment_spec["voters"]:
                voter = users.get(voter_email)
                if voter is None:
                    continue
                db.add(
                    CommunityReaction(
                        user_id=voter.id,
                        comment_id=comment.id,
                        kind=ReactionKind.helpful,
                    )
                )
                reactions_added += 1

    await db.commit()
    return spaces_added, members_added, posts_added, comments_added, reactions_added


async def seed_step10ijk_events(db: AsyncSession) -> tuple[int, int, int, int]:
    """Step 10i-10k: demo AMAs with RSVPs and the demo events ported from
    the frontend stores (mentor-data.js ``initialEvents`` and
    investor-data.js ``events``), with future dates so the upcoming lists
    stay populated in development. Counters equal the real RSVP /
    registration rows. Idempotent: an AMA or event whose title/name
    already exists is skipped with its rows."""
    from app.models.community import AmaStatus, CommunityAma, CommunityRsvp  # noqa: PLC0415
    from app.models.events import Event, EventRegistration  # noqa: PLC0415

    now = datetime.now(UTC)
    emails = (
        "founder@forma.dev",
        "mentor@forma.dev",
        "investor@forma.dev",
        "jobseeker@forma.dev",
        "rhea@forma.dev",
        "arjun@forma.dev",
    )
    users = {
        u.primary_email: u
        for u in (
            await db.execute(
                select(User).where(User.primary_email.in_(emails), User.deleted_at.is_(None))
            )
        ).scalars()
    }
    mentor = users.get("mentor@forma.dev")
    investor = users.get("investor@forma.dev")
    if mentor is None or investor is None:
        return 0, 0, 0, 0
    # AMA/event hosting needs verified mentors/investors (Step 10i rule).
    for host in (mentor, investor):
        if host.verification != ReviewState.verified:
            host.verification = ReviewState.verified

    amas_spec = (
        {
            "title": "Scaling SaaS pricing for Indian startups",
            "host": mentor,
            "topic": "Usage-based vs seat pricing, USD invoicing, early enterprise deals.",
            "days": 2,
            "rsvps": ("founder@forma.dev", "rhea@forma.dev", "arjun@forma.dev"),
        },
        {
            "title": "What seed investors actually read in a data room",
            "host": investor,
            "topic": "A walk through a real diligence checklist, from cap table to contracts.",
            "days": 6,
            "rsvps": ("founder@forma.dev", "jobseeker@forma.dev"),
        },
    )
    events_spec = (
        {
            "name": "Fintech Founder Demo Day",
            "host": investor,
            "description": (
                "A focused day for early-stage fintech startups to share progress "
                "with a curated group of investors and operators."
            ),
            "format": "hybrid",
            "focus": "Fintech · Pre-seed and Seed",
            "access": "open",
            "location": "Mumbai Innovation Hub + online",
            "meeting_url": "https://meet.forma.dev/fintech-demo-day",
            "days": 5,
            "capacity": 40,
            "registrations": ("founder@forma.dev", "rhea@forma.dev"),
        },
        {
            "name": "Investor Office Hours: Early Stage",
            "host": investor,
            "description": "Small-group office hours for founders preparing to fundraise.",
            "format": "virtual",
            "focus": "B2B SaaS · Seed",
            "access": "invite",
            "location": None,
            "meeting_url": "https://meet.forma.dev/office-hours",
            "days": 9,
            "capacity": 8,
            "registrations": (),
        },
        {
            "name": "Climate Impact Evening",
            "host": mentor,
            "description": (
                "Meet climate founders and impact investors for conversations and "
                "short founder showcases."
            ),
            "format": "in_person",
            "focus": "Climate · Idea to Seed",
            "access": "open",
            "location": "Bengaluru",
            "meeting_url": None,
            "days": 16,
            "capacity": None,
            "registrations": ("arjun@forma.dev",),
        },
    )

    amas_added = rsvps_added = events_added = registrations_added = 0

    for spec in amas_spec:
        exists = (
            await db.execute(select(CommunityAma.id).where(CommunityAma.title == spec["title"]))
        ).first()
        if exists is not None:
            continue
        starts = now + timedelta(days=spec["days"])
        ama = CommunityAma(
            title=spec["title"],
            topic=spec["topic"],
            host_user_id=spec["host"].id,
            starts_at=starts,
            ends_at=starts + timedelta(hours=1),
            status=AmaStatus.scheduled.value,
        )
        db.add(ama)
        await db.flush()
        amas_added += 1
        for email in spec["rsvps"]:
            attendee = users.get(email)
            if attendee is None:
                continue
            db.add(CommunityRsvp(ama_id=ama.id, user_id=attendee.id))
            ama.attendee_count += 1
            rsvps_added += 1

    for spec in events_spec:
        exists = (
            await db.execute(select(Event.id).where(Event.name == spec["name"]))
        ).first()
        if exists is not None:
            continue
        starts = now + timedelta(days=spec["days"])
        event = Event(
            host_user_id=spec["host"].id,
            name=spec["name"],
            description=spec["description"],
            format=spec["format"],
            focus=spec["focus"],
            access=spec["access"],
            location=spec["location"],
            meeting_url=spec["meeting_url"],
            starts_at=starts,
            ends_at=starts + timedelta(hours=3),
            capacity=spec["capacity"],
            status="scheduled",
        )
        db.add(event)
        await db.flush()
        events_added += 1
        for email in spec["registrations"]:
            attendee = users.get(email)
            if attendee is None:
                continue
            db.add(
                EventRegistration(
                    event_id=event.id, user_id=attendee.id, status="registered"
                )
            )
            event.attendee_count += 1
            registrations_added += 1

    await db.commit()
    return amas_added, rsvps_added, events_added, registrations_added


async def seed_community_follows(db: AsyncSession) -> int:
    """Community profile follows: a small web of follow edges between the
    base seed accounts so the profile page (followers/following tabs and
    counts) has data in development. Idempotent: an existing edge is
    skipped; missing accounts are skipped silently."""
    from app.models.community import CommunityFollow  # noqa: PLC0415

    pairs = [
        # follower                 -> followee
        ("founder@forma.dev", "mentor@forma.dev"),
        ("founder@forma.dev", "investor@forma.dev"),
        ("mentor@forma.dev", "founder@forma.dev"),
        ("investor@forma.dev", "founder@forma.dev"),
        ("jobseeker@forma.dev", "mentor@forma.dev"),
        ("jobseeker@forma.dev", "founder@forma.dev"),
    ]

    async def by_email(email: str) -> User | None:
        return (
            await db.execute(select(User).where(User.primary_email == email))
        ).scalar_one_or_none()

    added = 0
    for follower_email, followee_email in pairs:
        follower = await by_email(follower_email)
        followee = await by_email(followee_email)
        if follower is None or followee is None or follower.id == followee.id:
            continue
        exists = (
            await db.execute(
                select(CommunityFollow).where(
                    CommunityFollow.follower_id == follower.id,
                    CommunityFollow.followee_id == followee.id,
                )
            )
        ).scalar_one_or_none()
        if exists is not None:
            continue
        db.add(CommunityFollow(follower_id=follower.id, followee_id=followee.id))
        added += 1

    if added:
        await db.commit()
    return added


async def seed() -> None:
    settings = get_settings()
    if settings.ENVIRONMENT != "development":
        raise SystemExit(
            f"Refusing to seed: ENVIRONMENT={settings.ENVIRONMENT!r} (this script is dev-only)."
        )

    now = datetime.now(UTC)
    created, skipped = [], []

    async with async_session_factory() as db:
        for email, name, role, verified in SEED_USERS:
            existing = (
                await db.execute(select(User).where(User.primary_email == email))
            ).scalar_one_or_none()
            if existing is not None and existing.deleted_at is None:
                skipped.append(email)
                continue

            user = User(
                primary_email=email,
                password_hash=hash_password(DEV_PASSWORD),
                display_name=name,
                locale="en-IN",
                timezone="Asia/Kolkata",
                status=AccountStatus.active if verified else AccountStatus.pending,
                verification=ReviewState.pending if verified else ReviewState.unverified,
                email_verified_at=now if verified else None,
            )
            db.add(user)
            await db.flush()
            db.add(UserRoleRow(user_id=user.id, role=role, is_primary=True))
            created.append(f"{email} ({role.value})")

        await db.commit()

        # Step 7g: platform offer decline reasons (idempotent, plan D5).
        from app.services.offer_service import seed_decline_reasons

        await seed_decline_reasons(db)

        # Step 3: fill profile fields that are still empty (never clobber).
        profile_filled = 0
        result = await db.execute(
            select(User).where(
                User.deleted_at.is_(None), User.primary_email.in_(STEP3_PROFILE_FIELDS)
            )
        )
        for user in result.scalars().all():
            fields = STEP3_PROFILE_FIELDS[user.primary_email]
            changed = False
            for field, value in fields.items():
                current = getattr(user, field)
                if current is None or (isinstance(current, str) and current == ""):
                    setattr(user, field, value)
                    changed = True
                elif (
                    isinstance(value, bool)
                    and current is not True
                    and field
                    in (
                        "profile_public",
                        "allow_outreach",
                    )
                ):
                    setattr(user, field, value)
                    changed = True
            if changed:
                profile_filled += 1
        if profile_filled:
            await db.commit()

        # Step 3: skills catalog (case-insensitive unique on lower(name)).
        skills_added = 0
        for name, category in STEP3_SKILLS:
            exists = (
                await db.execute(select(Skill.id).where(func.lower(Skill.name) == name.lower()))
            ).first()
            if exists is None:
                db.add(Skill(name=name, category=category))
                skills_added += 1
        if skills_added:
            await db.commit()

        # Step 3: readiness rows with demo resume/practice scores.
        readiness_added = 0
        result = await db.execute(
            select(User).where(
                User.deleted_at.is_(None),
                User.email_verified_at.is_not(None),
            )
        )
        for user in result.scalars().all():
            row = (
                await db.execute(select(UserReadiness).where(UserReadiness.user_id == user.id))
            ).scalar_one_or_none()
            if row is None:
                db.add(
                    UserReadiness(
                        user_id=user.id,
                        profile_complete=0,
                        overall_score=0,
                        **STEP3_READINESS_DEMO,
                    )
                )
                readiness_added += 1
        if readiness_added:
            await db.commit()

        # Step 3b: organisations + owner memberships (idempotent per owner).
        orgs_added = 0
        for owner_email, org_name, org_type, city in STEP3_ORGS:
            owner = (
                await db.execute(select(User).where(User.primary_email == owner_email))
            ).scalar_one_or_none()
            if owner is None:
                continue
            existing = (
                await db.execute(
                    select(Organization.id)
                    .join(OrganizationMember, OrganizationMember.org_id == Organization.id)
                    .where(OrganizationMember.user_id == owner.id, Organization.type == org_type)
                )
            ).first()
            if existing is not None:
                continue
            base_slug = re.sub(r"[^a-z0-9]+", "-", org_name.lower()).strip("-")[:180]
            slug = base_slug
            suffix = 1
            while (
                await db.execute(select(Organization.id).where(Organization.slug == slug))
            ).first() is not None:
                suffix += 1
                slug = f"{base_slug}-{suffix}"
            org = Organization(
                name=org_name,
                slug=slug,
                type=org_type,
                city=city,
            )
            db.add(org)
            await db.flush()
            db.add(
                OrganizationMember(
                    org_id=org.id,
                    user_id=owner.id,
                    role=OrgRole.owner,
                    status=MemberStatus.active,
                    is_founder=True,
                    joined_at=now,
                    last_active_at=now,
                )
            )
            orgs_added += 1
        if orgs_added:
            await db.commit()

        # Step 7a B: only the employer workspace; startup hiring remains 7r.
        hiring_owner = (await db.execute(select(User).where(User.primary_email == "employer@forma.dev"))).scalar_one_or_none()
        if hiring_owner is not None:
            hiring_org = (await db.execute(select(Organization).join(OrganizationMember, OrganizationMember.org_id == Organization.id).where(OrganizationMember.user_id == hiring_owner.id, OrganizationMember.role == OrgRole.owner, Organization.type == "employer", Organization.deleted_at.is_(None)))).scalars().first()
            if hiring_org is not None:
                await seed_step7a_jobs(db, hiring_org, hiring_owner)
                await seed_step7d_pipeline(db, hiring_org, hiring_owner)

        # Step 5a: startup profile for the founder's organisation, plus the
        # org summary/founded year and a second member so the wired profile
        # and team cards look populated in development. Fill-only.
        startup_profile_added = 0
        extra_members_added = 0
        team_state_added = 0
        milestones_added = 0
        tasks_added = 0
        labels_added = 0
        funding_rounds_added = 0
        task_label_links_added = 0
        founder_org = (
            (
                await db.execute(
                    select(Organization)
                    .join(
                        OrganizationMember,
                        OrganizationMember.org_id == Organization.id,
                    )
                    .join(User, User.id == OrganizationMember.user_id)
                    .where(
                        User.primary_email == "founder@forma.dev",
                        Organization.type == "startup",
                        OrganizationMember.role == OrgRole.owner,
                    )
                )
            )
            .scalars()
            .first()
        )
        if founder_org is not None:
            if founder_org.summary is None:
                founder_org.summary = (
                    "Live cash-flow visibility, forecasting and GST invoicing for "
                    "fast-growing Indian SMBs — one workspace instead of spreadsheets."
                )
            if founder_org.founded_year is None:
                founder_org.founded_year = 2021
            await db.commit()

            mentor_user = (
                await db.execute(select(User).where(User.primary_email == "mentor@forma.dev"))
            ).scalar_one_or_none()
            if mentor_user is not None:
                member_exists = (
                    await db.execute(
                        select(OrganizationMember.id).where(
                            OrganizationMember.org_id == founder_org.id,
                            OrganizationMember.user_id == mentor_user.id,
                        )
                    )
                ).first()
                if member_exists is None:
                    db.add(
                        OrganizationMember(
                            org_id=founder_org.id,
                            user_id=mentor_user.id,
                            role=OrgRole.member,
                            status=MemberStatus.active,
                            title="Go-to-market advisor",
                            joined_at=now,
                            last_active_at=now,
                        )
                    )
                    extra_members_added += 1
                    await db.commit()

            # Step 5e: the read-only teammate for the analytics viewer checks.
            viewer_user = (
                await db.execute(select(User).where(User.primary_email == "viewer@forma.dev"))
            ).scalar_one_or_none()
            if viewer_user is not None:
                viewer_exists = (
                    await db.execute(
                        select(OrganizationMember.id).where(
                            OrganizationMember.org_id == founder_org.id,
                            OrganizationMember.user_id == viewer_user.id,
                        )
                    )
                ).first()
                if viewer_exists is None:
                    db.add(
                        OrganizationMember(
                            org_id=founder_org.id,
                            user_id=viewer_user.id,
                            role=OrgRole.viewer,
                            status=MemberStatus.active,
                            title="Observer",
                            joined_at=now,
                            last_active_at=now,
                        )
                    )
                    extra_members_added += 1
                    await db.commit()

            # Step 3d: the team page has states that only appear once a
            # member is deactivated and an invite is pending. Seed one of
            # each so the wired page shows every state in development.
            # Fill-only and idempotent, like everything else here.
            deactivated_user = (
                await db.execute(select(User).where(User.primary_email == "jobseeker@forma.dev"))
            ).scalar_one_or_none()
            if deactivated_user is not None:
                deact_exists = (
                    await db.execute(
                        select(OrganizationMember.id).where(
                            OrganizationMember.org_id == founder_org.id,
                            OrganizationMember.user_id == deactivated_user.id,
                        )
                    )
                ).first()
                if deact_exists is None:
                    db.add(
                        OrganizationMember(
                            org_id=founder_org.id,
                            user_id=deactivated_user.id,
                            role=OrgRole.member,
                            status=MemberStatus.deactivated,
                            title="Former design intern",
                            department=None,
                            joined_at=now,
                            last_active_at=now,
                        )
                    )
                    team_state_added += 1
                    await db.commit()

            founder_user = (
                await db.execute(select(User).where(User.primary_email == "founder@forma.dev"))
            ).scalar_one_or_none()
            pending_invite = (
                await db.execute(
                    select(OrganizationInvite.id).where(
                        OrganizationInvite.org_id == founder_org.id,
                        OrganizationInvite.email == "designer@forma.dev",
                        OrganizationInvite.accepted_at.is_(None),
                        OrganizationInvite.revoked_at.is_(None),
                    )
                )
            ).first()
            if pending_invite is None:
                # The raw token is never printed: only its hash is stored,
                # exactly as the API does it.
                seed_token = secrets.token_urlsafe(32)
                db.add(
                    OrganizationInvite(
                        org_id=founder_org.id,
                        email="designer@forma.dev",
                        role=OrgRole.member,
                        title="Product designer",
                        message="We would love your help shaping the v1 design.",
                        is_public=True,
                        token_hash=hashlib.sha256(seed_token.encode()).hexdigest(),
                        invited_by=founder_user.id if founder_user else None,
                        expires_at=now + timedelta(days=14),
                    )
                )
                team_state_added += 1
                await db.commit()

            profile_exists = (
                await db.execute(
                    select(StartupProfile.org_id).where(StartupProfile.org_id == founder_org.id)
                )
            ).first()
            if profile_exists is None:
                db.add(StartupProfile(org_id=founder_org.id, **STEP5A_STARTUP_PROFILE))
                await db.commit()
                startup_profile_added = 1

            await seed_step4_files(db, founder_org, founder_user)

            # Step 5b: demo milestones for the wired panel (fill-only).
            for spec in STEP5B_MILESTONES:
                exists = (
                    await db.execute(
                        select(Milestone.id).where(
                            Milestone.org_id == founder_org.id,
                            Milestone.name == str(spec["name"]),
                            Milestone.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                owner_user = (
                    await db.execute(select(User).where(User.primary_email == str(spec["owner"])))
                ).scalar_one_or_none()
                db.add(
                    Milestone(
                        org_id=founder_org.id,
                        name=str(spec["name"]),
                        description=(str(spec["description"]) if spec["description"] else None),
                        target_date=spec["target_date"],
                        status=str(spec["status"]),
                        progress=int(spec["progress"]),
                        owner_id=owner_user.id if owner_user is not None else None,
                    )
                )
                milestones_added += 1
            if milestones_added:
                await db.commit()

            # Step 9a: demo funding rounds for the wired rounds page
            # (fill-only, by name). committed_amount is written directly so
            # the dev progress bar is non-zero, matching the old demo.
            for spec in STEP9A_ROUNDS:
                exists = (
                    await db.execute(
                        select(FundingRound.id).where(
                            FundingRound.org_id == founder_org.id,
                            FundingRound.name == str(spec["name"]),
                            FundingRound.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                instrument = spec["instrument"]
                db.add(
                    FundingRound(
                        org_id=founder_org.id,
                        name=str(spec["name"]),
                        round_type=spec["round_type"],
                        target_amount=spec["target_amount"],
                        committed_amount=spec["committed_amount"],
                        currency=str(spec["currency"]),
                        pre_money_valuation=spec["pre_money_valuation"],
                        instrument=instrument if instrument is not None else None,
                        status=spec["status"],
                        opens_on=spec["opens_on"],
                        closes_on=spec["closes_on"],
                        min_raise=spec["min_raise"],
                        min_ticket=spec["min_ticket"],
                    )
                )
                funding_rounds_added += 1
            if funding_rounds_added:
                await db.commit()

            # Step 5c: demo tasks for the wired board (fill-only, by title).
            # display_order is per (org, status) column, so each column is
            # numbered independently in the order the records appear here.
            column_seq: dict[str, int] = {}
            seed_today = datetime.now(UTC).date()
            for spec in STEP5C_TASKS:
                exists = (
                    await db.execute(
                        select(Task.id).where(
                            Task.org_id == founder_org.id,
                            Task.title == str(spec["title"]),
                            Task.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                assignee_user = (
                    await db.execute(
                        select(User).where(User.primary_email == str(spec["assignee"]))
                    )
                ).scalar_one_or_none()
                milestone_row = (
                    await db.execute(
                        select(Milestone).where(
                            Milestone.org_id == founder_org.id,
                            Milestone.name == str(spec["milestone"]),
                            Milestone.deleted_at.is_(None),
                        )
                    )
                ).scalar_one_or_none()
                status = spec["status"]
                assert isinstance(status, TaskStatus)
                order = column_seq.get(status.value, 0)
                column_seq[status.value] = order + 1
                completed_at = datetime.now(UTC) if status == TaskStatus.done else None
                db.add(
                    Task(
                        org_id=founder_org.id,
                        title=str(spec["title"]),
                        description=(str(spec["description"]) if spec["description"] else None),
                        status=status,
                        priority=spec["priority"],
                        milestone_id=milestone_row.id if milestone_row is not None else None,
                        assignee_id=(assignee_user.id if assignee_user is not None else None),
                        created_by=assignee_user.id if assignee_user is not None else None,
                        due_on=seed_today + timedelta(days=int(spec["due_offset"])),  # type: ignore[arg-type]
                        completed_at=completed_at,
                        display_order=order,
                    )
                )
                tasks_added += 1
            if tasks_added:
                await db.commit()

            # Step 5d: demo label catalogue and the label pills on the demo
            # tasks. Fill-only in both directions so dev edits survive.
            for spec in STEP5D_LABELS:
                exists = (
                    await db.execute(
                        select(TaskLabel.id).where(
                            TaskLabel.org_id == founder_org.id,
                            func.lower(TaskLabel.name) == str(spec["name"]).lower(),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                db.add(
                    TaskLabel(
                        org_id=founder_org.id,
                        name=str(spec["name"]),
                        color=(str(spec["color"]) if spec["color"] else None),
                    )
                )
                labels_added += 1
            if labels_added:
                await db.commit()
            labels_by_name = {
                row.name: row
                for row in (
                    await db.execute(select(TaskLabel).where(TaskLabel.org_id == founder_org.id))
                )
                .scalars()
                .all()
            }
            for title, label_names in STEP5D_TASK_LABELS.items():
                task_row = (
                    await db.execute(
                        select(Task).where(
                            Task.org_id == founder_org.id,
                            Task.title == title,
                            Task.deleted_at.is_(None),
                        )
                    )
                ).scalar_one_or_none()
                if task_row is None:
                    continue
                for label_name in label_names:
                    label_row = labels_by_name.get(label_name)
                    if label_row is None:
                        continue
                    linked = (
                        await db.execute(
                            select(TaskLabelLink.label_id).where(
                                TaskLabelLink.task_id == task_row.id,
                                TaskLabelLink.label_id == label_row.id,
                            )
                        )
                    ).first()
                    if linked is not None:
                        continue
                    db.add(TaskLabelLink(task_id=task_row.id, label_id=label_row.id))
                    task_label_links_added += 1
            if task_label_links_added:
                await db.commit()

            # Step 5f: demo readiness state for the founder's org (fill-only,
            # only where the org has no row for that criterion yet). Criteria
            # come from scripts/bootstrap_readiness.py; skip if not seeded.
            readiness_added = 0
            admin_user = (
                await db.execute(select(User).where(User.primary_email == "admin@forma.dev"))
            ).scalar_one_or_none()
            profile_row = (
                await db.execute(
                    select(StartupProfile).where(StartupProfile.org_id == founder_org.id)
                )
            ).scalar_one_or_none()
            if profile_row is None:
                db.add(StartupProfile(org_id=founder_org.id))
                await db.commit()
            for spec in STEP5F_READINESS:
                criterion = (
                    await db.execute(
                        select(ReadinessCriterion).where(
                            ReadinessCriterion.code == str(spec["code"])
                        )
                    )
                ).scalar_one_or_none()
                if criterion is None:
                    continue
                exists = (
                    await db.execute(
                        select(StartupReadiness.id).where(
                            StartupReadiness.org_id == founder_org.id,
                            StartupReadiness.criterion_id == criterion.id,
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                status = spec["status"]
                assert isinstance(status, ReadinessStatus)
                signed_off = status == ReadinessStatus.signed_off
                db.add(
                    StartupReadiness(
                        org_id=founder_org.id,
                        criterion_id=criterion.id,
                        status=status,
                        evidence=(
                            None
                            if status == ReadinessStatus.signed_off
                            else "Demo evidence added by the dev seed."
                        ),
                        notes=spec.get("notes"),
                        signed_off_by=(admin_user.id if signed_off and admin_user else None),
                        signed_off_at=datetime.now(UTC) if signed_off else None,
                    )
                )
                readiness_added += 1
            if readiness_added:
                await db.commit()
                # Keep the cached roll-up honest after seeding state.
                # 5i D1: the score counts readiness items only. Exit
                # criteria share the table but must never enter this
                # fraction, or the seeded score would disagree with what
                # readiness_service computes on the next write.
                total = (
                    await db.execute(
                        select(func.count(ReadinessCriterion.id)).where(
                            ReadinessCriterion.is_active.is_(True),
                            ReadinessCriterion.is_exit_criterion.is_(False),
                        )
                    )
                ).scalar_one()
                signed = (
                    await db.execute(
                        select(func.count(StartupReadiness.id))
                        .join(
                            ReadinessCriterion,
                            ReadinessCriterion.id == StartupReadiness.criterion_id,
                        )
                        .where(
                            StartupReadiness.org_id == founder_org.id,
                            StartupReadiness.status == ReadinessStatus.signed_off,
                            ReadinessCriterion.is_exit_criterion.is_(False),
                        )
                    )
                ).scalar_one()
                profile_row = (
                    await db.execute(
                        select(StartupProfile).where(StartupProfile.org_id == founder_org.id)
                    )
                ).scalar_one()
                profile_row.readiness_score = round(100 * signed / total) if total else 0
                await db.commit()

        # Step 5i/5j: demo stage-tool progress for the founder's org, so
        # /startup/stage shows real saved state instead of the old inline
        # "Available in your workspace" strings. Fill-only.
        tools_added = 0
        for spec in STEP5IJ_TOOLS:
            stage = spec["stage"]
            tool_key = str(spec["tool_key"])
            assert isinstance(stage, StartupStage)
            # Validate against the service vocabulary (5j D6): a renamed
            # key is skipped rather than seeded as an orphan row.
            if tool_key not in stage_service._TOOL_BY_KEY:
                continue
            if stage_service._TOOL_STAGE[tool_key] != stage:
                continue
            exists = (
                await db.execute(
                    select(StageToolProgress.id).where(
                        StageToolProgress.org_id == founder_org.id,
                        StageToolProgress.stage == stage,
                        StageToolProgress.tool_key == tool_key,
                    )
                )
            ).first()
            if exists is not None:
                continue
            status = spec["status"]
            assert isinstance(status, ToolStatus)
            db.add(
                StageToolProgress(
                    org_id=founder_org.id,
                    stage=stage,
                    tool_key=tool_key,
                    status=status,
                    progress=int(spec["progress"]),  # type: ignore[arg-type]
                    notes=spec["notes"],  # type: ignore[arg-type]
                    # Attribute the demo write to the platform admin, the
                    # only actor already in scope here (same as 5f's
                    # sign-off seeding). Never client-supplied.
                    updated_by=admin_user.id if admin_user else None,
                )
            )
            tools_added += 1
        if tools_added:
            await db.commit()

        # Step 5e: demo metrics for the founder's org (fill-only, one row per
        # key and period). Period ends are the last day of each month counted
        # back from the current month, so the trend stays current.
        metrics_added = 0
        today = date.today()
        for key, months_ago, value, unit, currency, source in STEP5E_METRICS:
            if key not in {k.value for k in MetricKey}:
                continue
            year, month = today.year, today.month - months_ago
            while month <= 0:
                month += 12
                year -= 1
            period_end = date(year, month, calendar.monthrange(year, month)[1])
            exists = (
                await db.execute(
                    select(StartupMetric.id).where(
                        StartupMetric.org_id == founder_org.id,
                        StartupMetric.metric_key == key,
                        StartupMetric.period_end == period_end,
                    )
                )
            ).first()
            if exists is not None:
                continue
            db.add(
                StartupMetric(
                    org_id=founder_org.id,
                    metric_key=key,
                    value=Decimal(value),
                    unit=unit,
                    currency=currency,
                    source=source,
                    period_end=period_end,
                )
            )
            metrics_added += 1

        # Step 5k: the Business tab's demo values, same fill-only rule and
        # the same current-month period as the 5e rows above.
        for key, months_ago, value, unit, currency in STEP5K_METRICS:
            if key not in {k.value for k in MetricKey}:
                continue
            year, month = today.year, today.month - months_ago
            while month <= 0:
                month += 12
                year -= 1
            period_end = date(year, month, calendar.monthrange(year, month)[1])
            exists = (
                await db.execute(
                    select(StartupMetric.id).where(
                        StartupMetric.org_id == founder_org.id,
                        StartupMetric.metric_key == key,
                        StartupMetric.period_end == period_end,
                    )
                )
            ).first()
            if exists is not None:
                continue
            db.add(
                StartupMetric(
                    org_id=founder_org.id,
                    metric_key=key,
                    value=Decimal(value),
                    unit=unit,
                    currency=currency,
                    # Server-assigned, exactly as the API writes it.
                    source=MetricSource.startup_reported,
                    period_end=period_end,
                )
            )
            metrics_added += 1
        if metrics_added:
            await db.commit()

        # Step 5l: demo market size and competitors (fill-only).
        market_added = 0
        for spec in STEP5L_MARKET_SIZE:
            metric = str(spec["metric"])
            scenario = str(spec["scenario"])
            exists = (
                await db.execute(
                    select(StartupMarketSize.id).where(
                        StartupMarketSize.org_id == founder_org.id,
                        StartupMarketSize.metric == metric,
                        StartupMarketSize.scenario == scenario,
                    )
                )
            ).first()
            if exists is not None:
                continue
            db.add(
                StartupMarketSize(
                    org_id=founder_org.id,
                    metric=metric,
                    scenario=scenario,
                    value=Decimal(str(spec["value"])),
                    unit=spec["unit"],
                    currency=spec["currency"],  # type: ignore[arg-type]
                    estimate_year=int(spec["estimate_year"]),  # type: ignore[arg-type]
                    source_type=spec["source_type"],
                    source_note=spec["source_note"],  # type: ignore[arg-type]
                    confidence=spec["confidence"],
                    assumptions=spec["assumptions"],  # type: ignore[arg-type]
                )
            )
            market_added += 1

        competitors_added = 0
        for spec in STEP5L_COMPETITORS:
            exists = (
                await db.execute(
                    select(StartupCompetitor.id).where(
                        StartupCompetitor.org_id == founder_org.id,
                        func.lower(StartupCompetitor.name) == str(spec["name"]).lower(),
                        StartupCompetitor.deleted_at.is_(None),
                    )
                )
            ).first()
            if exists is not None:
                continue
            db.add(
                StartupCompetitor(
                    org_id=founder_org.id,
                    name=str(spec["name"]),
                    type=spec["type"],
                    # Optional columns: .get() so a demo row may omit any
                    # of them without breaking the whole seed.
                    website=spec.get("website"),  # type: ignore[arg-type]
                    target_customer=spec.get("target_customer"),  # type: ignore[arg-type]
                    positioning=spec.get("positioning"),  # type: ignore[arg-type]
                    strengths=spec.get("strengths"),  # type: ignore[arg-type]
                    weaknesses=spec.get("weaknesses"),  # type: ignore[arg-type]
                    pricing_note=spec.get("pricing_note"),  # type: ignore[arg-type]
                    last_reviewed_on=(
                        date.fromisoformat(str(spec["last_reviewed_on"]))
                        if spec.get("last_reviewed_on")
                        else None
                    ),
                )
            )
            competitors_added += 1
        if market_added or competitors_added:
            await db.commit()

        # Step 3c: talent profile for the jobseeker (skills attached by name).
        talent_added = 0
        talent = (
            await db.execute(
                select(TalentProfile)
                .join(User, User.id == TalentProfile.user_id)
                .where(User.primary_email == STEP3B_TALENT["email"])
            )
        ).scalar_one_or_none()
        if talent is None:
            js_user = (
                await db.execute(select(User).where(User.primary_email == STEP3B_TALENT["email"]))
            ).scalar_one_or_none()
            if js_user is not None:
                talent = TalentProfile(
                    user_id=js_user.id,
                    headline=STEP3B_TALENT["headline"],
                    summary=STEP3B_TALENT["summary"],
                    total_experience_yrs=STEP3B_TALENT["total_experience_yrs"],
                    current_location=STEP3B_TALENT["current_location"],
                    preferred_mode=STEP3B_TALENT["preferred_mode"],
                    salary_expectation=STEP3B_TALENT["salary_expectation"],
                    is_searchable=True,
                )
                db.add(talent)
                await db.flush()
                for skill_name in STEP3B_TALENT["skills"]:
                    skill = (
                        await db.execute(
                            select(Skill).where(func.lower(Skill.name) == skill_name.lower())
                        )
                    ).scalar_one_or_none()
                    if skill is not None:
                        db.add(TalentProfileSkill(user_id=js_user.id, skill_id=skill.id))
                talent_added = 1
                await db.commit()

        # Step 3c: mentor profile (expertise/sectors/languages are JSON lists).
        mentor_added = 0
        mentor_profile = (
            await db.execute(
                select(MentorProfile)
                .join(User, User.id == MentorProfile.user_id)
                .where(User.primary_email == STEP3B_MENTOR["email"])
            )
        ).scalar_one_or_none()
        if mentor_profile is None:
            mentor_user = (
                await db.execute(select(User).where(User.primary_email == STEP3B_MENTOR["email"]))
            ).scalar_one_or_none()
            if mentor_user is not None:
                db.add(
                    MentorProfile(
                        user_id=mentor_user.id,
                        headline=STEP3B_MENTOR["headline"],
                        bio=STEP3B_MENTOR["bio"],
                        expertise=STEP3B_MENTOR["expertise"],
                        sectors=STEP3B_MENTOR["sectors"],
                        languages=STEP3B_MENTOR["languages"],
                        hourly_fee=STEP3B_MENTOR["hourly_fee"],
                        cadence=STEP3B_MENTOR["cadence"],
                        accepting_requests=True,
                    )
                )
                mentor_added = 1
                await db.commit()

        # Step 8a: the demo mentor directory. Profile fields are only filled
        # on the rows that do not have a MentorProfile yet, so dev edits are
        # never clobbered on a re-run (same idempotency rule as 3c above).
        mentors8a_added = 0
        for spec in STEP8A_MENTORS:
            mentor_user = (
                await db.execute(select(User).where(User.primary_email == spec["email"]))
            ).scalar_one_or_none()
            if mentor_user is None:
                continue
            # The directory key is the handle: without one the mentor is
            # listed but unreachable by /mentors/{handle}. Filled only when
            # empty so a dev who edited their handle keeps it.
            if mentor_user.handle is None:
                mentor_user.handle = spec["handle"]
            if mentor_user.region is None:
                mentor_user.region = spec["region"]
            existing = (
                await db.execute(
                    select(MentorProfile).where(MentorProfile.user_id == mentor_user.id)
                )
            ).scalar_one_or_none()
            if existing is not None:
                continue
            db.add(
                MentorProfile(
                    user_id=mentor_user.id,
                    headline=spec["headline"],
                    bio=spec["bio"],
                    expertise=spec["expertise"],
                    sectors=spec["sectors"],
                    languages=spec["languages"],
                    years_experience=spec["years_experience"],
                    hourly_fee=spec["hourly_fee"],
                    cadence=spec["cadence"],
                    rating=spec["rating"],
                    sessions_completed=spec["sessions_completed"],
                    # Server-owned in production (admin verification, 8i
                    # rating recompute); seeded only so the dev directory
                    # has a verified/unverified mix to exercise the filter.
                    is_verified=spec["is_verified"],
                    accepting_requests=True,
                )
            )
            mentors8a_added += 1
        # Commit unconditionally: handles/regions above may be the only
        # change on a re-run where every profile already exists.
        await db.commit()

        # Steps 8b/8c/8d: demo mentorships, availability and sessions so the
        # mentor pages have something to render. Idempotent by "does an open
        # mentorship already exist for this pair", which is the same rule the
        # partial unique index enforces.
        mentorships_added = 0
        availability_added = 0
        sessions_added = 0
        deliverables_added = 0
        earnings_added = 0
        agreements_added = 0
        if founder_org is not None:
            for spec in STEP8BCD_MENTORSHIPS:
                mentor_user = (
                    await db.execute(select(User).where(User.primary_email == spec["email"]))
                ).scalar_one_or_none()
                if mentor_user is None:
                    continue

                existing = (
                    await db.execute(
                        select(Mentorship).where(
                            Mentorship.mentor_id == mentor_user.id,
                            Mentorship.startup_org_id == founder_org.id,
                            Mentorship.deleted_at.is_(None),
                            Mentorship.status.in_([s.value for s in BUSY_STATUSES]),
                        )
                    )
                ).scalar_one_or_none()

                if existing is None:
                    row = Mentorship(
                        mentor_id=mentor_user.id,
                        startup_org_id=founder_org.id,
                        status=MentorshipStatus(spec["status"]),
                        goal=spec["goal"],
                        needs=spec["needs"],
                        cadence=spec["cadence"],
                        fee_amount=spec["fee_amount"],
                        currency="INR",
                        started_on=(
                            date.today() - timedelta(days=spec["started_days_ago"])
                            if spec["status"] in ("active", "paused")
                            else None
                        ),
                    )
                    db.add(row)
                    await db.flush()
                    mentorships_added += 1
                else:
                    row = existing

                # 8c: a weekly window for the mentors that appear on a page.
                has_week = (
                    await db.execute(
                        select(AvailabilitySlot.id)
                        .where(AvailabilitySlot.mentor_id == mentor_user.id)
                        .limit(1)
                    )
                ).first()
                if has_week is None:
                    for weekday, start_h, end_h in spec["availability"]:
                        db.add(
                            AvailabilitySlot(
                                mentor_id=mentor_user.id,
                                weekday=weekday,
                                start_time=time(start_h, 0),
                                end_time=time(end_h, 0),
                                timezone="Asia/Kolkata",
                            )
                        )
                        availability_added += 1

                # 8d: one upcoming session on the active mentorship.
                if spec["status"] == "active":
                    has_session = (
                        await db.execute(
                            select(MentoringSession.id)
                            .where(MentoringSession.mentorship_id == row.id)
                            .limit(1)
                        )
                    ).first()
                    if has_session is None:
                        session = MentoringSession(
                            mentorship_id=row.id,
                            topic=spec["next_topic"],
                            session_type="advisory",
                            status=SessionStatus.scheduled,
                            # Whole minutes: the API never accepts sub-second
                            # precision, so seeded rows should not either.
                            scheduled_at=(
                                datetime.now(UTC) + timedelta(days=spec["next_in_days"])
                            ).replace(second=0, microsecond=0),
                            duration_min=45,
                            meeting_url="https://meet.forma.example/demo-session",
                        )
                        db.add(session)
                        await db.flush()
                        # The API always attaches the mentor as an attendee;
                        # a seeded session must look the same.
                        db.add(
                            SessionAttendee(
                                session_id=session.id,
                                user_id=mentor_user.id,
                                role=AttendeeRole.mentor,
                            )
                        )
                        sessions_added += 1

                    # 8e: deliverables, on the active mentorship only.
                    for item in STEP8E_DELIVERABLES:
                        has_deliverable = (
                            await db.execute(
                                select(MentorDeliverable.id).where(
                                    MentorDeliverable.mentorship_id == row.id,
                                    MentorDeliverable.title == item["title"],
                                    MentorDeliverable.deleted_at.is_(None),
                                )
                            )
                        ).first()
                        if has_deliverable is not None:
                            continue
                        db.add(
                            MentorDeliverable(
                                mentorship_id=row.id,
                                title=item["title"],
                                description=item["description"],
                                status=DeliverableStatus(item["status"]),
                                due_on=date.today() + timedelta(days=item["due_in_days"]),
                                evidence=item["evidence"],
                                # The founder is the active member doing the work.
                                owner_id=founder_user.id if founder_user else None,
                                submitted_at=(
                                    datetime.now(UTC)
                                    if item["status"] in ("submitted", "accepted")
                                    else None
                                ),
                                reviewed_at=(
                                    datetime.now(UTC) if item["status"] == "accepted" else None
                                ),
                                reviewed_by=(
                                    mentor_user.id if item["status"] == "accepted" else None
                                ),
                            )
                        )
                        deliverables_added += 1

                    # 8h: one paid, COMPLETED session and the earning it
                    # creates, so the mentor earnings page has a row. Built
                    # through the same arithmetic the API uses.
                    has_paid = (
                        await db.execute(
                            select(MentorEarning.id)
                            .where(MentorEarning.mentor_id == mentor_user.id)
                            .limit(1)
                        )
                    ).first()
                    if has_paid is None and spec["fee_amount"]:
                        paid_session = MentoringSession(
                            mentorship_id=row.id,
                            topic="Pricing review",
                            session_type="advisory",
                            status=SessionStatus.completed,
                            scheduled_at=(datetime.now(UTC) - timedelta(days=12)).replace(
                                second=0, microsecond=0
                            ),
                            duration_min=45,
                            meeting_url="https://meet.forma.example/demo-session",
                            summary="Reviewed the pricing tiers and agreed the next experiment.",
                            completed_at=datetime.now(UTC) - timedelta(days=12),
                            fee_amount=spec["fee_amount"],
                            currency="INR",
                        )
                        db.add(paid_session)
                        await db.flush()
                        db.add(
                            SessionAttendee(
                                session_id=paid_session.id,
                                user_id=mentor_user.id,
                                role=AttendeeRole.mentor,
                            )
                        )
                        commission = Decimal(spec["fee_amount"]) * Decimal("0")
                        net = Decimal(spec["fee_amount"]) - commission
                        db.add(
                            MentorEarning(
                                mentor_id=mentor_user.id,
                                session_id=paid_session.id,
                                gross_amount=Decimal(spec["fee_amount"]),
                                commission_amount=commission,
                                tds_amount=Decimal("0"),
                                net_amount=net,
                                currency="INR",
                                status=EarningStatus.paid,
                                earned_on=date.today() - timedelta(days=12),
                            )
                        )
                        earnings_added += 1
                    # 8i: a real, explicitly consented review of a completed
                    # dev session; never recreate a withdrawn review.
                    if founder_user:
                        await db.flush()
                        reviewed_session = (
                            await db.execute(
                                select(MentoringSession)
                                .where(
                                    MentoringSession.mentorship_id == row.id,
                                    MentoringSession.topic == "Pricing review",
                                    MentoringSession.status == SessionStatus.completed,
                                )
                                .limit(1)
                            )
                        ).scalar_one_or_none()
                        if reviewed_session:
                            attendee = (
                                await db.execute(
                                    select(SessionAttendee).where(
                                        SessionAttendee.session_id == reviewed_session.id,
                                        SessionAttendee.user_id == founder_user.id,
                                    )
                                )
                            ).scalar_one_or_none()
                            if attendee is None:
                                db.add(
                                    SessionAttendee(
                                        session_id=reviewed_session.id,
                                        user_id=founder_user.id,
                                        role=AttendeeRole.startup,
                                    )
                                )
                            existing_review = (
                                await db.execute(
                                    select(SessionReview.id).where(
                                        SessionReview.session_id == reviewed_session.id,
                                        SessionReview.reviewer_id == founder_user.id,
                                    )
                                )
                            ).first()
                            if existing_review is None:
                                profile = await session_review_service._lock_profile(
                                    db, mentor_user.id
                                )
                                db.add(
                                    SessionReview(
                                        session_id=reviewed_session.id,
                                        reviewer_id=founder_user.id,
                                        rating=5,
                                        public_text="Thoughtful and direct. We left the session with clear next steps.",
                                        public_consent=True,
                                        anonymous=True,
                                    )
                                )
                                await session_review_service._recompute(db, profile)

                    # Step 8g: the agreement records that used to live in the
                    # frontend's `initialAgreements` demo store. v1 is signed and
                    # in force; v2 is a startup counter-proposal awaiting both
                    # signatures, so the sign flow can be tried on both sides.
                    has_agreement = (
                        await db.execute(
                            select(MentorAgreement.id)
                            .where(MentorAgreement.mentorship_id == row.id)
                            .limit(1)
                        )
                    ).first()
                    if has_agreement is None and founder_user:
                        start = row.started_on or date.today()
                        signed_at = datetime.combine(start, datetime.min.time(), tzinfo=UTC)
                        v1 = MentorAgreement(
                            mentorship_id=row.id,
                            version=1,
                            proposed_by_side=AgreementSide.mentor,
                            created_by=mentor_user.id,
                            agreement_type=AgreementType.per_session,
                            fee_amount=Decimal("3000.00"),
                            currency="INR",
                            cadence=AgreementCadence.fortnightly,
                            status=AgreementStatus.signed,
                            starts_on=start,
                            ends_on=start + timedelta(days=182),
                            terms=(
                                "Focus areas: go-to-market, pricing, customer discovery. "
                                "Two sessions per month, 45 minutes each. Expected outputs: "
                                "written guidance and readiness review."
                            ),
                            sent_at=signed_at,
                            mentor_signed_at=signed_at,
                            startup_signed_at=signed_at,
                            startup_signed_by=founder_user.id,
                        )
                        db.add(v1)
                        await db.flush()
                        db.add(
                            MentorAgreement(
                                mentorship_id=row.id,
                                version=2,
                                previous_version_id=v1.id,
                                proposed_by_side=AgreementSide.startup,
                                created_by=founder_user.id,
                                agreement_type=AgreementType.per_session,
                                fee_amount=Decimal("3500.00"),
                                currency="INR",
                                equity_pct=Decimal("0.25"),
                                cadence=AgreementCadence.monthly,
                                status=AgreementStatus.sent,
                                starts_on=date.today() + timedelta(days=7),
                                ends_on=start + timedelta(days=182),
                                terms=v1.terms,
                                change_reason=(
                                    "Move to monthly sessions and add 0.25% advisory options."
                                ),
                                sent_at=datetime.now(UTC),
                            )
                        )
                        agreements_added += 2
            await db.commit()

        # -----------------------------------------------------------------
        # Steps 9b/9c/9d/9e: demo records for the wired investor-deal-flow
        # pages, moved out of the frontend's inline demo data. Dev-only and
        # fill-only throughout: existing orgs/profiles/rounds are never
        # duplicated or overwritten.
        # -----------------------------------------------------------------
        inv_firms_added = 0
        inv_prefs_added = 0
        disc_startups_added = 0
        disc_rounds_added = 0
        saved_searches_added = 0
        shortlist_added = 0
        deals_added = 0

        # 9b/9d: investor-firm orgs + their thesis preferences.
        firm_by_email: dict[str, Organization] = {}
        for spec in STEP9B_INVESTOR_FIRMMS:
            owner_email = str(spec["owner_email"])
            owner = (
                await db.execute(select(User).where(User.primary_email == owner_email))
            ).scalar_one_or_none()
            if owner is None:
                continue
            org = (
                await db.execute(
                    select(Organization)
                    .join(OrganizationMember, OrganizationMember.org_id == Organization.id)
                    .where(
                        OrganizationMember.user_id == owner.id,
                        Organization.type == "investor_firm",
                        Organization.deleted_at.is_(None),
                    )
                )
            ).scalars().first()
            if org is None:
                base_slug = re.sub(r"[^a-z0-9]+", "-", str(spec["name"]).lower()).strip("-")[:180]
                slug, suffix = base_slug, 1
                while (
                    await db.execute(select(Organization.id).where(Organization.slug == slug))
                ).first() is not None:
                    suffix += 1
                    slug = f"{base_slug}-{suffix}"
                org = Organization(
                    name=str(spec["name"]), slug=slug, type="investor_firm", city=str(spec["city"])
                )
                db.add(org)
                await db.flush()
                db.add(
                    OrganizationMember(
                        org_id=org.id,
                        user_id=owner.id,
                        role=OrgRole.owner,
                        status=MemberStatus.active,
                        is_founder=True,
                        joined_at=now,
                        last_active_at=now,
                    )
                )
                inv_firms_added += 1
            if org.summary is None:
                org.summary = str(spec["summary"])
            firm_by_email[owner_email] = org

            # 9d: thesis preferences (one row per firm). Fill-only.
            pref = (
                await db.execute(
                    select(InvestorPreference).where(InvestorPreference.investor_org_id == org.id)
                )
            ).scalar_one_or_none()
            if pref is None:
                db.add(
                    InvestorPreference(
                        investor_org_id=org.id,
                        investor_type=spec["investor_type"],
                        sectors=spec["sectors"],
                        stage_focus=spec["stage_focus"],
                        min_ticket=spec["min_ticket"],
                        max_ticket=spec["max_ticket"],
                    )
                )
                inv_prefs_added += 1
        if inv_firms_added or inv_prefs_added:
            await db.commit()

        # 9c: demo opted-in startups (org + public profile + open round).
        startup_by_name: dict[str, Organization] = {}
        if founder_org is not None:
            startup_by_name[founder_org.name] = founder_org
        for spec in STEP9C_STARTUPS:
            name = str(spec["name"])
            org = (
                await db.execute(
                    select(Organization).where(
                        Organization.name == name,
                        Organization.type == "startup",
                        Organization.deleted_at.is_(None),
                    )
                )
            ).scalars().first()
            if org is None:
                base_slug = re.sub(r"[^a-z0-9]+", "-", str(spec["slug_hint"])).strip("-")[:180]
                slug, suffix = base_slug, 1
                while (
                    await db.execute(select(Organization.id).where(Organization.slug == slug))
                ).first() is not None:
                    suffix += 1
                    slug = f"{base_slug}-{suffix}"
                org = Organization(
                    name=name, slug=slug, type="startup", city=str(spec["city"])
                )
                db.add(org)
                await db.flush()
                disc_startups_added += 1
            startup_by_name[name] = org

            profile = (
                await db.execute(
                    select(StartupProfile).where(StartupProfile.org_id == org.id)
                )
            ).scalar_one_or_none()
            if profile is None:
                db.add(StartupProfile(org_id=org.id, **spec["profile"]))  # type: ignore[arg-type]
            else:
                # Fill only the fields the discovery card renders, and only
                # where still empty, so dev edits survive a re-run.
                for key, value in spec["profile"].items():  # type: ignore[union-attr]
                    if getattr(profile, key) in (None, "", False):
                        setattr(profile, key, value)

            round_spec = spec["round"]
            exists = (
                await db.execute(
                    select(FundingRound.id).where(
                        FundingRound.org_id == org.id,
                        FundingRound.name == str(round_spec["name"]),
                        FundingRound.deleted_at.is_(None),
                    )
                )
            ).first()
            if exists is None:
                instrument = round_spec["instrument"]
                db.add(
                    FundingRound(
                        org_id=org.id,
                        name=str(round_spec["name"]),
                        round_type=round_spec["round_type"],
                        target_amount=round_spec["target_amount"],
                        committed_amount=round_spec["committed_amount"],
                        currency=str(round_spec["currency"]),
                        pre_money_valuation=None,
                        instrument=instrument if instrument is not None else None,
                        status=round_spec["status"],
                        opens_on=round_spec["opens_on"],
                        closes_on=round_spec["closes_on"],
                        min_raise=round_spec["min_raise"],
                        min_ticket=round_spec["min_ticket"],
                    )
                )
                disc_rounds_added += 1
        if disc_startups_added or disc_rounds_added:
            await db.commit()

        # 9d: saved searches + shortlist for the primary investor firm.
        primary_firm = firm_by_email.get("investor@forma.dev")
        if primary_firm is not None:
            for spec in STEP9D_SAVED_SEARCHES:
                exists = (
                    await db.execute(
                        select(SavedSearch.id).where(
                            SavedSearch.investor_org_id == primary_firm.id,
                            SavedSearch.name == str(spec["name"]),
                            SavedSearch.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                db.add(
                    SavedSearch(
                        investor_org_id=primary_firm.id,
                        name=str(spec["name"]),
                        criteria=spec["criteria"],
                        is_active=True,
                    )
                )
                saved_searches_added += 1

            for spec in STEP9D_SHORTLIST:
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                exists = (
                    await db.execute(
                        select(ShortlistEntry.id).where(
                            ShortlistEntry.investor_org_id == primary_firm.id,
                            ShortlistEntry.startup_org_id == target.id,
                            ShortlistEntry.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                db.add(
                    ShortlistEntry(
                        investor_org_id=primary_firm.id,
                        startup_org_id=target.id,
                        note=spec["note"],
                        status=ShortlistStatus(str(spec["status"])),
                    )
                )
                shortlist_added += 1
            if saved_searches_added or shortlist_added:
                await db.commit()

            # 9e: demo pipeline deals for the primary investor firm.
            for spec in STEP9E_DEALS:
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                exists = (
                    await db.execute(
                        select(InvestorDeal.id).where(
                            InvestorDeal.investor_org_id == primary_firm.id,
                            InvestorDeal.startup_org_id == target.id,
                            InvestorDeal.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                owner_user = (
                    await db.execute(select(User).where(User.primary_email == str(spec["owner"])))
                ).scalar_one_or_none()
                db.add(
                    InvestorDeal(
                        investor_org_id=primary_firm.id,
                        startup_org_id=target.id,
                        stage=PipelineStage(str(spec["stage"])),
                        probability=int(spec["probability"]),  # type: ignore[call-overload]
                        ticket_size=Decimal(str(spec["ticket"])),
                        currency="INR",
                        owner_id=owner_user.id if owner_user is not None else None,
                        next_step=spec["next_step"],
                        last_activity_at=now
                        - timedelta(days=int(spec["days_ago"])),  # type: ignore[call-overload]
                    )
                )
                deals_added += 1
            if deals_added:
                await db.commit()

        # -----------------------------------------------------------------
        # Steps 9f/9i/9j/9k/9l: demo records for the wired engagement,
        # offers, commitments/portfolio, diligence and dashboard pages.
        # Fill-only: existing rows are never duplicated or overwritten.
        # -----------------------------------------------------------------
        eng_requests_added = 0
        meetings_added = 0
        offers_added = 0
        commitments_added = 0
        holdings_added = 0
        checklists_added = 0
        diligence_items_added = 0
        activity_added = 0

        if primary_firm is not None:
            investor_user = (
                await db.execute(
                    select(User).where(User.primary_email == "investor@forma.dev")
                )
            ).scalar_one_or_none()

            # Resolve each startup's round once (one open round per 9c spec).
            async def _round_for(org_id: uuid.UUID, round_name: str):
                return (
                    await db.execute(
                        select(FundingRound).where(
                            FundingRound.org_id == org_id,
                            FundingRound.name == round_name,
                            FundingRound.deleted_at.is_(None),
                        )
                    )
                ).scalars().first()

            # 9f: engagement requests.
            for spec in STEP9F_REQUESTS:
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                exists = (
                    await db.execute(
                        select(InvestorEngagementRequest.id).where(
                            InvestorEngagementRequest.investor_org_id == primary_firm.id,
                            InvestorEngagementRequest.startup_org_id == target.id,
                            InvestorEngagementRequest.kind == spec["kind"],
                            InvestorEngagementRequest.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                owner_user = (
                    await db.execute(
                        select(User).where(User.primary_email == "investor@forma.dev")
                    )
                ).scalar_one_or_none()
                db.add(
                    InvestorEngagementRequest(
                        investor_org_id=primary_firm.id,
                        startup_org_id=target.id,
                        kind=spec["kind"],
                        ask=str(spec["ask"]),
                        message=spec.get("message"),
                        status=spec["status"],
                        response_note=spec.get("response_note"),
                        decline_reason=spec.get("decline_reason"),
                        expires_on=now + timedelta(days=14),
                        owner_id=owner_user.id if owner_user else None,
                        created_by=owner_user.id if owner_user else None,
                        created_at=now - timedelta(days=int(spec["days_ago"])),
                    )
                )
                eng_requests_added += 1

            # 9f: meetings.
            for spec in STEP9F_MEETINGS:
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                exists = (
                    await db.execute(
                        select(InvestorMeeting.id).where(
                            InvestorMeeting.investor_org_id == primary_firm.id,
                            InvestorMeeting.startup_org_id == target.id,
                            InvestorMeeting.meeting_type == spec["meeting_type"],
                            InvestorMeeting.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                owner_user = (
                    await db.execute(
                        select(User).where(User.primary_email == "investor@forma.dev")
                    )
                ).scalar_one_or_none()
                db.add(
                    InvestorMeeting(
                        investor_org_id=primary_firm.id,
                        startup_org_id=target.id,
                        meeting_type=spec["meeting_type"],
                        scheduled_at=(now + timedelta(days=int(spec["scheduled_in_days"]))).replace(
                            second=0, microsecond=0
                        ),
                        duration_minutes=int(spec["duration_minutes"]),
                        agenda=spec.get("agenda"),
                        status=spec["status"],
                        location=spec.get("location"),
                        organizer_org_id=primary_firm.id,
                        created_by=owner_user.id if owner_user else None,
                        created_at=now - timedelta(days=int(spec["days_ago"])),
                    )
                )
                meetings_added += 1
            if eng_requests_added or meetings_added:
                # Commit the 9f rows on their own: they must not depend on a
                # later block committing (re-runs add nothing to 9i, which
                # would otherwise leave these uncommitted).
                await db.commit()

            # 9i: offers (v2 row linked to its v1 parent for the counter).
            offer_ids_by_idx: dict[int, uuid.UUID] = {}
            for idx, spec in enumerate(STEP9I_OFFERS):
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                round_row = await _round_for(target.id, str(spec["round"]))
                if round_row is None:
                    continue
                exists = (
                    await db.execute(
                        select(InvestorOffer.id).where(
                            InvestorOffer.investor_org_id == primary_firm.id,
                            InvestorOffer.round_id == round_row.id,
                            InvestorOffer.version == int(spec["version"]),
                            InvestorOffer.deleted_at.is_(None),
                        )
                    )
                ).first()
                if exists is not None:
                    offer_ids_by_idx[idx] = exists
                    continue
                owner_user = (
                    await db.execute(
                        select(User).where(User.primary_email == "investor@forma.dev")
                    )
                ).scalar_one_or_none()
                parent_id = None
                parent_idx = spec.get("parent_of")
                if parent_idx is not None and parent_idx in offer_ids_by_idx:
                    parent_id = offer_ids_by_idx[int(parent_idx)]
                expires = spec.get("expires_on")
                offer_row = InvestorOffer(
                    investor_org_id=primary_firm.id,
                    round_id=round_row.id,
                    amount=Decimal(str(spec["amount"])),
                    currency="INR",
                    instrument=str(spec["instrument"]),
                    valuation_cap=(
                        Decimal(str(spec["valuation_cap"]))
                        if spec.get("valuation_cap") is not None
                        else None
                    ),
                    discount_pct=(
                        Decimal(str(spec["discount_pct"]))
                        if spec.get("discount_pct") is not None
                        else None
                    ),
                    version=int(spec["version"]),
                    parent_offer_id=parent_id,
                    status=spec["status"],
                    expires_on=date.fromisoformat(str(expires)) if expires else None,
                    owner_id=owner_user.id if owner_user else None,
                    notes=spec.get("notes"),
                    created_at=now - timedelta(days=int(spec["days_ago"])),
                )
                db.add(offer_row)
                await db.flush()
                offer_ids_by_idx[idx] = offer_row.id
                offers_added += 1
            if offers_added:
                await db.commit()

            # 9j: commitments (linked to the accepted offer where given).
            for spec in STEP9J_COMMITMENTS:
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                round_row = await _round_for(target.id, str(spec["round"]))
                if round_row is None:
                    continue
                exists = (
                    await db.execute(
                        select(Commitment.id).where(
                            Commitment.investor_org_id == primary_firm.id,
                            Commitment.round_id == round_row.id,
                            Commitment.reference == str(spec["reference"]),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                offer_id = None
                offer_idx = spec.get("offer_idx")
                if offer_idx is not None and offer_idx in offer_ids_by_idx:
                    offer_id = offer_ids_by_idx[int(offer_idx)]
                funded_on = spec.get("funded_on")
                wired_at = None
                if funded_on:
                    wired_at = datetime.now(UTC).replace(second=0, microsecond=0)
                db.add(
                    Commitment(
                        investor_org_id=primary_firm.id,
                        round_id=round_row.id,
                        offer_id=offer_id,
                        amount=Decimal(str(spec["amount"])),
                        currency="INR",
                        status=spec["status"],
                        committed_on=date.fromisoformat(str(spec["committed_on"])),
                        funded_on=date.fromisoformat(str(funded_on)) if funded_on else None,
                        wired_at=wired_at,
                        reference=str(spec["reference"]),
                        created_at=now - timedelta(days=int(spec["days_ago"])),
                    )
                )
                commitments_added += 1
            if commitments_added:
                await db.commit()

            # 9j: portfolio holdings (linked to the matching commitment).
            # Fetch the firm's commitments joined to their round once, keyed
            # by (startup org, amount), so each holding links to the pledge
            # it came from (commitments reference a round, not a startup).
            commitment_lookup: dict[tuple[uuid.UUID, Decimal], uuid.UUID] = {}
            for row in (
                await db.execute(
                    select(Commitment, FundingRound.org_id)
                    .join(FundingRound, FundingRound.id == Commitment.round_id)
                    .where(Commitment.investor_org_id == primary_firm.id)
                )
            ).all():
                commitment, startup_org_id = row
                commitment_lookup[(startup_org_id, commitment.amount)] = commitment.id
            for spec in STEP9J_HOLDINGS:
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                exists = (
                    await db.execute(
                        select(PortfolioHolding.id).where(
                            PortfolioHolding.investor_org_id == primary_firm.id,
                            PortfolioHolding.startup_org_id == target.id,
                            PortfolioHolding.invested_amount == Decimal(str(spec["invested_amount"])),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                commitment_id = commitment_lookup.get(
                    (target.id, Decimal(str(spec["invested_amount"])))
                )
                db.add(
                    PortfolioHolding(
                        investor_org_id=primary_firm.id,
                        startup_org_id=target.id,
                        commitment_id=commitment_id,
                        instrument=str(spec["instrument"]),
                        invested_amount=Decimal(str(spec["invested_amount"])),
                        currency="INR",
                        ownership_pct=(
                            Decimal(str(spec["ownership_pct"]))
                            if spec.get("ownership_pct") is not None
                            else None
                        ),
                        invested_on=date.fromisoformat(str(spec["invested_on"])),
                        status=str(spec["status"]),
                        exited_on=(
                            date.fromisoformat(str(spec["exited_on"]))
                            if spec.get("exited_on")
                            else None
                        ),
                        exit_value=(
                            Decimal(str(spec["exit_value"]))
                            if spec.get("exit_value") is not None
                            else None
                        ),
                        created_at=now - timedelta(days=int(spec["days_ago"])),
                    )
                )
                holdings_added += 1
            if holdings_added:
                await db.commit()

            # 9k: diligence checklists + items.
            for spec in STEP9K_CHECKLISTS:
                target = startup_by_name.get(str(spec["startup"]))
                if target is None:
                    continue
                cl = (
                    await db.execute(
                        select(InvestorDiligenceChecklist).where(
                            InvestorDiligenceChecklist.investor_org_id == primary_firm.id,
                            InvestorDiligenceChecklist.startup_org_id == target.id,
                            InvestorDiligenceChecklist.deleted_at.is_(None),
                        )
                    )
                ).scalars().first()
                if cl is None:
                    owner_user = (
                        await db.execute(
                            select(User).where(User.primary_email == "investor@forma.dev")
                        )
                    ).scalar_one_or_none()
                    cl = InvestorDiligenceChecklist(
                        investor_org_id=primary_firm.id,
                        startup_org_id=target.id,
                        overall_status=spec["overall"],
                        notes=spec.get("notes"),
                        owner_id=owner_user.id if owner_user else None,
                        created_by=owner_user.id if owner_user else None,
                        created_at=now,
                    )
                    db.add(cl)
                    await db.flush()
                    checklists_added += 1
                for item in spec["items"]:
                    exists = (
                        await db.execute(
                            select(InvestorDiligenceItem.id).where(
                                InvestorDiligenceItem.checklist_id == cl.id,
                                InvestorDiligenceItem.title == str(item["title"]),
                                InvestorDiligenceItem.deleted_at.is_(None),
                            )
                        )
                    ).first()
                    if exists is not None:
                        continue
                    db.add(
                        InvestorDiligenceItem(
                            checklist_id=cl.id,
                            investor_org_id=primary_firm.id,
                            startup_org_id=target.id,
                            item_type=item["item_type"],
                            title=str(item["title"]),
                            severity=item.get("severity"),
                            status=item["status"],
                            response=item.get("response"),
                            created_by=investor_user.id if investor_user else None,
                            created_at=now,
                        )
                    )
                    diligence_items_added += 1
            if checklists_added or diligence_items_added:
                await db.commit()

            # 9l: activity events for the primary investor firm.
            for spec in STEP9L_ACTIVITY:
                entity_id = None
                if spec.get("entity_type") == "offer":
                    # Link to the most recent offer on that entity if any.
                    entity_id = (
                        await db.execute(
                            select(InvestorOffer.id)
                            .where(InvestorOffer.investor_org_id == primary_firm.id)
                            .order_by(InvestorOffer.created_at.desc())
                            .limit(1)
                        )
                    ).scalars().first()
                exists = (
                    await db.execute(
                        select(ActivityEvent.id).where(
                            ActivityEvent.org_id == primary_firm.id,
                            ActivityEvent.summary == str(spec["summary"]),
                        )
                    )
                ).first()
                if exists is not None:
                    continue
                db.add(
                    ActivityEvent(
                        org_id=primary_firm.id,
                        user_id=investor_user.id if investor_user else None,
                        event_type=str(spec["event_type"]),
                        entity_type=spec.get("entity_type"),
                        entity_id=entity_id,
                        summary=str(spec["summary"]),
                        created_at=now - timedelta(days=int(spec["days_ago"])),
                    )
                )
                activity_added += 1
            if activity_added:
                await db.commit()

        await seed_step9_data_rooms(db, startup_by_name, founder_user, firm_by_email)

        # Step 9m: founder-org audit events for the startup investor hub's
        # recent-activity list. Fill-only by summary; never overwrites.
        hub_activity_added = 0
        for spec in STEP9M_ACTIVITY:
            exists = (
                await db.execute(
                    select(ActivityEvent.id).where(
                        ActivityEvent.org_id == founder_org.id,  # type: ignore[union-attr]
                        ActivityEvent.summary == str(spec["summary"]),
                    )
                )
            ).first()  # type: ignore[assignment]
            if exists is not None:
                continue
            db.add(
                ActivityEvent(
                    org_id=founder_org.id,  # type: ignore[union-attr]
                    user_id=founder_user.id if founder_user else None,
                    event_type=str(spec["event_type"]),
                    entity_type=spec.get("entity_type"),
                    summary=str(spec["summary"]),
                    created_at=now - timedelta(days=int(spec["days_ago"])),  # type: ignore[call-overload]
                )
            )
            hub_activity_added += 1
        if hub_activity_added:
            await db.commit()

        careers_owner = (await db.execute(select(User).where(User.primary_email == "employer@forma.dev"))).scalar_one_or_none()
        careers_candidate = (await db.execute(select(User).where(User.primary_email == "jobseeker@forma.dev"))).scalar_one_or_none()
        if careers_owner and careers_candidate:
            await seed_step7bc_careers(db, careers_owner, careers_candidate)
            await seed_step7lm(db, careers_candidate)
            await seed_step7no_resumes(db, careers_candidate)
            await seed_step7pq_practice(db, careers_candidate)

        # Step 7e/7f samples; after7bc so the jobseeker's applications exist.
        await seed_step7e7f(db)

        # Step 7g/7h samples; after 7d/7e/7f so the pipeline applications exist.
        await seed_step7g7h(db)

        # Step 7i/7j samples; after 7a so Northstar's team and jobs exist.
        await seed_step7i7j(db)

        # Step 7t samples for the founder's startup org (after the 5a profile
        # and 5i criteria bootstrap so the stage-criterion link resolves).
        await seed_step7t(db)

        # Step 15a: admin-console members for the four admin accounts.
        admin_members_added = await seed_step15a(db)

        # Step 15b: sample audit events and export requests (empty log only).
        audit_events_added, audit_exports_added = await seed_step15b(db)

        # Step 15c: demo accounts in suspended / under-review / verified states.
        users_15c_added, orgs_15c_added = await seed_step15c(db)

        # Step 15d: verification queue / expiring samples (after 15a and 15c).
        verifications_added = await seed_step15d(db)

        # Step 15e: moderation cases and user reports (after 15a admins and
        # the demo reporter accounts).
        cases_15e_added, reports_15e_added = await seed_step15e(db)

        # Step 15f: appeals of the resolved 15e cases, and disputes.
        appeals_15f_added, disputes_15f_added = await seed_step15f(db)

        # Step 15g: trust policies, rules, blocklists and fraud detections
        # (after 15e so the detection targets exist).
        (policies_15g_added, rules_15g_added, blocklists_15g_added,
         detections_15g_added) = await seed_step15g(db)

        # Step 15h: help articles, support categories and demo tickets.
        articles_15h_added, tickets_15h_added = await seed_step15h(db)

        # Step 15i: data subject / authority requests and consent notices.
        requests_15i_added, consents_15i_added, decisions_15i_added = await seed_step15i(db)

        # Step 15j: processing records, vendors and DPIAs.
        processing_15j_added, vendors_15j_added, dpias_15j_added = await seed_step15j(db)

        # Step 15k: compliance incidents, legal holds, trainings and calendar
        # (after 15a admins, the demo accounts and the 15h tickets).
        (incidents_15k_added, holds_15k_added, trainings_15k_added,
         calendar_15k_added) = await seed_step15k(db)

        # Step 15l: feature flags and platform limits.
        flags_15l_added, limits_15l_added = await seed_step15l(db)

        # Step 15m: integration providers, webhooks, system services,
        # incidents and alerts.
        (providers_15m_added, webhooks_15m_added, services_15m_added,
         incidents_15m_added, alerts_15m_added) = await seed_step15m(db)

        # Step 15n: opportunities, matching rules and fairness metrics.
        opps_15n_added, rules_15n_added, metrics_15n_added = await seed_step15n(db)

        # Step 15o: AI models and reviews (after 7p/7q so the completed
        # practice sessions exist, and 15a for the admin accounts).
        models_15o_added, reviews_15o_added = await seed_step15o(db)

        # Step 15p: templates, an announcement and a rubric, each with v1.
        content_15p_added = await seed_step15p(db)

        # Step 15q: backdated sign-ups for the analytics insights and M3
        # retention (the dashboard and analytics figures are computed).
        cohort_15q_added = await seed_step15q(db)

        # Step 10a-10d: community spaces, demo posts, comments and
        # helpful reactions (authors come from the base seed accounts).
        (spaces_10_added, members_10_added, posts_10_added,
         comments_10_added, reactions_10_added) = await seed_step10_community(db)

        # Step 10i-10k: demo AMAs with RSVPs and events with registrations.
        (amas_10_added, rsvps_10_added, events_10_added,
         event_regs_10_added) = await seed_step10ijk_events(db)

        # Community profile follow edges between the base accounts.
        follows_added = await seed_community_follows(db)

    await engine.dispose()

    print("Seeded (dev only):")
    for line in created:
        print(f"  + {line}")
    for line in skipped:
        print(f"  = {line} (already exists)")
    print(f"  + profile fields on {profile_filled} account(s)")
    print(f"  + {skills_added} skill(s)")
    print(f"  + admin console members (15a): {admin_members_added}")
    print(f"  + audit events (15b): {audit_events_added}")
    print(f"  + audit export requests (15b): {audit_exports_added}")
    print(f"  + demo accounts / organizations for the admin users pages (15c): "
          f"{users_15c_added} / {orgs_15c_added}")
    print(f"  + verification requests (15d): {verifications_added}")
    print(f"  + moderation cases / user reports (15e): {cases_15e_added} / {reports_15e_added}")
    print(f"  + appeals / disputes (15f): {appeals_15f_added} / {disputes_15f_added}")
    print(f"  + policies / rules / blocklists / fraud detections (15g): {policies_15g_added} / "
          f"{rules_15g_added} / {blocklists_15g_added} / {detections_15g_added}")
    print(f"  + help articles / support tickets (15h): {articles_15h_added} / {tickets_15h_added}")
    print(f"  + data requests / consent notices / consent decisions (15i): {requests_15i_added} / "
          f"{consents_15i_added} / {decisions_15i_added}")
    print(f"  + processing records / vendors / DPIAs (15j): {processing_15j_added} / "
          f"{vendors_15j_added} / {dpias_15j_added}")
    print(f"  + compliance incidents / legal holds / trainings / calendar items (15k): "
          f"{incidents_15k_added} / {holds_15k_added} / {trainings_15k_added} / {calendar_15k_added}")
    print(f"  + feature flags / platform limits (15l): {flags_15l_added} / {limits_15l_added}")
    print(f"  + providers / webhooks / services / incidents / alerts (15m): {providers_15m_added} / "
          f"{webhooks_15m_added} / {services_15m_added} / {incidents_15m_added} / {alerts_15m_added}")
    print(f"  + opportunities / matching rules / fairness metrics (15n): {opps_15n_added} / "
          f"{rules_15n_added} / {metrics_15n_added}")
    print(f"  + AI models / AI reviews (15o): {models_15o_added} / {reviews_15o_added}")
    print(f"  + content items (templates, announcements, rubrics) (15p): {content_15p_added}")
    print(f"  + backdated analytics cohort accounts (15q): {cohort_15q_added}")
    print(f"  + community spaces / members / posts / comments / reactions (10a-10d): "
          f"{spaces_10_added} / {members_10_added} / {posts_10_added} / "
          f"{comments_10_added} / {reactions_10_added}")
    print(f"  + AMAs / RSVPs / events / registrations (10i-10k): "
          f"{amas_10_added} / {rsvps_10_added} / {events_10_added} / "
          f"{event_regs_10_added}")
    print(f"  + community follow edges (profiles): {follows_added}")
    print(f"  + {readiness_added} readiness row(s)")
    print(f"  + {metrics_added} metric row(s) (5e)")
    print(f"  + {orgs_added} organisation(s) with owner memberships")
    print(f"  + startup profile (5a): {startup_profile_added}")
    print(f"  + extra org member (5a): {extra_members_added}")
    print(f"  + team states (3d deactivated member / pending invite): {team_state_added}")
    print(f"  + milestones (5b): {milestones_added}")
    print(f"  + funding rounds (9a): {funding_rounds_added}")
    print(f"  + tasks (5c): {tasks_added}")
    print(f"  + task labels (5d): {labels_added}")
    print(f"  + task label links (5d): {task_label_links_added}")
    print(f"  + readiness items (5f): {readiness_added}")
    print(f"  + mentor directory profiles (8a): {mentors8a_added}")
    print(f"  + mentorships (8b): {mentorships_added}")
    print(f"  + availability windows (8c): {availability_added}")
    print(f"  + sessions (8d): {sessions_added}")
    print(f"  + deliverables (8e): {deliverables_added}")
    print(f"  + earnings (8h): {earnings_added}")
    print(f"  + agreements (8g): {agreements_added}")
    print(f"  + stage tool progress (5i/5j): {tools_added}")
    print(f"  + market size (5l): {market_added}")
    print(f"  + competitors (5l): {competitors_added}")
    print(f"  + talent profile: {talent_added}")
    print(f"  + mentor profile: {mentor_added}")
    print(f"  + investor firms (9b): {inv_firms_added}")
    print(f"  + investor preferences (9d): {inv_prefs_added}")
    print(f"  + discovery startups (9c): {disc_startups_added}")
    print(f"  + discovery rounds (9c): {disc_rounds_added}")
    print(f"  + saved searches (9d): {saved_searches_added}")
    print(f"  + shortlist entries (9d): {shortlist_added}")
    print(f"  + pipeline deals (9e): {deals_added}")
    print(f"  + engagement requests (9f): {eng_requests_added}")
    print(f"  + meetings (9f): {meetings_added}")
    print(f"  + offers (9i): {offers_added}")
    print(f"  + commitments (9j): {commitments_added}")
    print(f"  + portfolio holdings (9j): {holdings_added}")
    print(f"  + diligence checklists (9k): {checklists_added}")
    print(f"  + diligence items (9k): {diligence_items_added}")
    print(f"  + activity events (9l): {activity_added}")
    print(f"  + hub activity events (9m): {hub_activity_added}")
    print(f"\nPassword for all seeded accounts: {DEV_PASSWORD}")


if __name__ == "__main__":
    asyncio.run(seed())
