"""Shared helpers for the Step 15e moderation tests (not a test module)."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.job import Job, JobStatus
from app.models.job_application import JobApplication
from app.models.mentorship import Mentorship, MentorshipStatus
from app.models.moderation import (
    SEVERITY_PRIORITY,
    SLA_WINDOWS,
    CaseSource,
    CaseStatus,
    CaseType,
    ModerationCase,
    ReportCategory,
    SeverityLevel,
    UserReport,
)
from app.models.organization import Organization, OrgType
from app.models.session import MentoringSession, SessionStatus
from app.models.session_review import SessionReview
from app.models.user import User
from app.tests.verification_helpers import make_org, make_user

REPORTS = "/api/v1/reports"


async def make_job(
    db: AsyncSession,
    org: Organization,
    *,
    title: str = "Backend Engineer",
    status: JobStatus = JobStatus.open,
    deleted: bool = False,
) -> Job:
    now = datetime.now(UTC)
    job = Job(
        org_id=org.id,
        title=title,
        description="Build APIs. Deposit of 5000 required before interview.",
        status=status,
        posted_at=now if status != JobStatus.draft else None,
        deleted_at=now if deleted else None,
    )
    db.add(job)
    await db.commit()
    return job


async def apply_to(db: AsyncSession, job: Job, user: User) -> None:
    now = datetime.now(UTC)
    db.add(
        JobApplication(
            job_id=job.id,
            applicant_id=user.id,
            consent_share=True,
            accuracy_confirmed_at=now,
            consent_shared_at=now,
            profile_snapshot={},
            job_snapshot={},
            submission_fingerprint=uuid.uuid4().hex,
            stage_changed_at=now,
        )
    )
    await db.commit()


async def make_review(
    db: AsyncSession,
    *,
    mentor: User,
    reviewer: User,
    public: bool = True,
) -> SessionReview:
    """A completed session review written straight to the database."""
    startup = await make_org(
        db, f"Startup {uuid.uuid4().hex[:6]}", type=OrgType.startup, created_at=None
    )
    mentorship = Mentorship(
        mentor_id=mentor.id, startup_org_id=startup.id, status=MentorshipStatus.active
    )
    db.add(mentorship)
    await db.flush()
    session = MentoringSession(
        mentorship_id=mentorship.id,
        status=SessionStatus.completed,
        scheduled_at=datetime.now(UTC) - timedelta(days=2),
        completed_at=datetime.now(UTC) - timedelta(days=2),
    )
    db.add(session)
    await db.flush()
    review = SessionReview(
        session_id=session.id,
        reviewer_id=reviewer.id,
        rating=1,
        public_text="Mentor asked for payment on WhatsApp.",
        public_consent=public,
        anonymous=False,
    )
    db.add(review)
    await db.commit()
    return review


async def make_case(
    db: AsyncSession,
    *,
    subject_type: str,
    subject_id: uuid.UUID,
    label: str | None = "Subject",
    severity: SeverityLevel = SeverityLevel.medium,
    status: CaseStatus = CaseStatus.open,
    case_type: CaseType = CaseType.user_report,
    created_at: datetime | None = None,
    sla_due_at: datetime | None = None,
    assigned_to: uuid.UUID | None = None,
    report_count: int = 0,
) -> ModerationCase:
    now = created_at or datetime.now(UTC)
    priority = SEVERITY_PRIORITY[severity]
    c = ModerationCase(
        id=uuid.uuid4(),
        case_type=case_type,
        source=CaseSource.staff if case_type == CaseType.staff else CaseSource.user_report,
        severity=severity,
        subject_type=subject_type,
        subject_id=subject_id,
        subject_label=label,
        report_count=report_count,
        status=status,
        priority=priority,
        sla_due_at=sla_due_at or now + SLA_WINDOWS[priority],
        assigned_to=assigned_to,
        created_at=now,
        updated_at=now,
    )
    if status == CaseStatus.resolved:
        c.resolved_at = now
        c.resolution_action = "dismissed"
    db.add(c)
    await db.commit()
    return c


async def make_report(
    db: AsyncSession,
    case: ModerationCase,
    reporter: User | None,
    *,
    category: ReportCategory = ReportCategory.spam,
    severity: SeverityLevel = SeverityLevel.low,
    status: CaseStatus = CaseStatus.open,
    description: str = "This looks like a scam to me.",
) -> UserReport:
    report = UserReport(
        id=uuid.uuid4(),
        reporter_id=reporter.id if reporter is not None else None,
        target_type=case.subject_type,
        target_id=case.subject_id,
        category=category,
        severity=severity,
        status=status,
        description=description,
        case_id=case.id,
    )
    db.add(report)
    case.report_count += 1
    db.add(case)
    await db.commit()
    return report


async def events(db: AsyncSession, action: str) -> list[AuditEvent]:
    rows = await db.execute(
        select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id)
    )
    return list(rows.scalars())


async def user_by_email(db: AsyncSession, email: str) -> User:
    return (await db.execute(select(User).where(User.primary_email == email))).scalar_one()


__all__ = [
    "REPORTS",
    "apply_to",
    "events",
    "make_case",
    "make_job",
    "make_org",
    "make_report",
    "make_review",
    "make_user",
    "user_by_email",
]
