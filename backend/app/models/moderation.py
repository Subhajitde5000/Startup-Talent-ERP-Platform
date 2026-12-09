"""Reports and moderation (Step 15e; schema.sql section 13 "TRUST & SAFETY").

Two tables:

``moderation_cases``
    One case per subject (user, organization, job, review, ...) and case
    type while it is active. User reports on the same subject join the open
    case and raise ``report_count``; staff can also open a case themselves.
    Support staff triage, assign and escalate; the resolution (dismissed,
    warned, removed, suspended) is recorded with what was actually changed
    (``enforcement``) so a later appeal (15f) can undo it exactly. Every
    server-side column is written only by ``moderation_service``.

``user_reports``
    One report by a signed-in user about a target. Category and description
    come from the reporter; severity, status and the case link are set by
    the server.

Deviations from schema.sql (approved in the 15e plan):

``moderation_cases``
- Enums are text + CHECK (15b/15d convention) instead of native PostgreSQL
  enums; values are the schema.sql values except where noted.
- ``case_type`` free text -> CHECK ``user_report/content/fraud/staff``
  (``appeal`` and ``dispute`` dropped: they get their own tables in 15f;
  ``content`` cases come from Step 10 scans and ``fraud`` from 15g).
- ``source`` free text -> CHECK ``user_report/automated_flag/
  provider_alert/staff``.
- ``policy_id`` -> ``trust_policies`` added by 15g (revision 0059, SET NULL).
- ``resolution`` free text -> ``resolution_action`` (CHECK) plus
  ``resolution_note``; added ``enforcement`` (what the resolution changed).
- Partial unique index: one active case per subject and case type.

``user_reports``
- ``category`` free text -> CHECK list (``ReportCategory``).
- Added ``dismiss_reason``; ``description`` NOT NULL.
- Partial unique index: one open report per reporter and target.
"""

import enum
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.profile import CasePriority


class CaseStatus(enum.StrEnum):
    open = "open"
    triaged = "triaged"
    in_review = "in_review"
    awaiting_info = "awaiting_info"
    resolved = "resolved"
    escalated = "escalated"
    closed = "closed"


class SeverityLevel(enum.StrEnum):
    info = "info"
    low = "low"
    medium = "medium"
    high = "high"
    critical = "critical"


class ModerationTarget(enum.StrEnum):
    user = "user"
    organization = "organization"
    job = "job"
    application = "application"
    post = "post"
    comment = "comment"
    message = "message"
    offer = "offer"
    document = "document"
    review = "review"


class CaseType(enum.StrEnum):
    user_report = "user_report"
    content = "content"
    fraud = "fraud"
    staff = "staff"


class CaseSource(enum.StrEnum):
    user_report = "user_report"
    automated_flag = "automated_flag"
    provider_alert = "provider_alert"
    staff = "staff"


class ResolutionAction(enum.StrEnum):
    dismissed = "dismissed"
    warned = "warned"
    removed = "removed"
    suspended = "suspended"


class ReportCategory(enum.StrEnum):
    spam = "spam"
    scam = "scam"
    impersonation = "impersonation"
    harassment = "harassment"
    inappropriate = "inappropriate"
    misleading = "misleading"
    discrimination = "discrimination"
    no_show = "no_show"
    confidentiality_breach = "confidentiality_breach"
    privacy = "privacy"
    other = "other"


# Targets that can be reported or opened as a case today (15e plan D1;
# post and comment arrived with Step 10g). Message waits for messaging;
# application, offer and document are private objects with their own
# visibility rules.
SUPPORTED_TARGETS: frozenset[ModerationTarget] = frozenset(
    {
        ModerationTarget.user,
        ModerationTarget.organization,
        ModerationTarget.job,
        ModerationTarget.review,
        ModerationTarget.post,
        ModerationTarget.comment,
    }
)


class ScanVerdict(enum.StrEnum):
    """Step 10g pre-publication scan outcome."""

    allow = "allow"
    flag = "flag"
    block = "block"

ACTIVE_STATUSES: tuple[CaseStatus, ...] = (
    CaseStatus.open,
    CaseStatus.triaged,
    CaseStatus.in_review,
    CaseStatus.awaiting_info,
    CaseStatus.escalated,
)

SEVERITY_RANK: dict[str, int] = {s.value: i for i, s in enumerate(SeverityLevel)}
PRIORITY_RANK: dict[str, int] = {p.value: i for i, p in enumerate(CasePriority)}

# D3: severity of a new report, from its category.
CATEGORY_SEVERITY: dict[ReportCategory, SeverityLevel] = {
    ReportCategory.scam: SeverityLevel.high,
    ReportCategory.impersonation: SeverityLevel.high,
    ReportCategory.harassment: SeverityLevel.medium,
    ReportCategory.discrimination: SeverityLevel.medium,
    ReportCategory.privacy: SeverityLevel.medium,
}

# D4: priority from severity, and the SLA window of each priority.
SEVERITY_PRIORITY: dict[SeverityLevel, CasePriority] = {
    SeverityLevel.critical: CasePriority.critical,
    SeverityLevel.high: CasePriority.high,
    SeverityLevel.medium: CasePriority.normal,
    SeverityLevel.low: CasePriority.low,
    SeverityLevel.info: CasePriority.low,
}
SLA_WINDOWS: dict[CasePriority, timedelta] = {
    CasePriority.critical: timedelta(hours=1),
    CasePriority.urgent: timedelta(hours=4),
    CasePriority.high: timedelta(hours=24),
    CasePriority.normal: timedelta(hours=72),
    CasePriority.low: timedelta(days=7),
}
# A case is "at risk" when less than this share of its window is left.
AT_RISK_SHARE = 0.25


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


_ACTIVE_SQL = ",".join(f"'{s.value}'" for s in ACTIVE_STATUSES)


class ModerationCase(Base):
    __tablename__ = "moderation_cases"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    case_type: Mapped[str] = mapped_column(String(16), nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SeverityLevel.medium)
    subject_type: Mapped[str] = mapped_column(String(16), nullable=False)
    subject_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    # Snapshot taken by the server (job title, display name, org name).
    subject_label: Mapped[str | None] = mapped_column(String(200))
    report_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=CaseStatus.open)
    priority: Mapped[str] = mapped_column(String(16), nullable=False, default=CasePriority.normal)
    assigned_to: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    sla_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolution_action: Mapped[str | None] = mapped_column(String(16))
    resolution_note: Mapped[str | None] = mapped_column(Text)
    # What the resolution changed, e.g. {"job_status_before": "open"}.
    enforcement: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Step 15g: the trust policy the case is about (set by staff, optional).
    policy_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("trust_policies.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"case_type IN ({_in(CaseType)})", name="moderation_case_type_valid"),
        CheckConstraint(f"source IN ({_in(CaseSource)})", name="moderation_case_source_valid"),
        CheckConstraint(
            f"severity IN ({_in(SeverityLevel)})", name="moderation_case_severity_valid"
        ),
        CheckConstraint(
            f"subject_type IN ({_in(ModerationTarget)})", name="moderation_case_subject_valid"
        ),
        CheckConstraint(f"status IN ({_in(CaseStatus)})", name="moderation_case_status_valid"),
        CheckConstraint(
            f"priority IN ({_in(CasePriority)})", name="moderation_case_priority_valid"
        ),
        CheckConstraint(
            f"resolution_action IS NULL OR resolution_action IN ({_in(ResolutionAction)})",
            name="moderation_case_resolution_valid",
        ),
        CheckConstraint("report_count >= 0", name="moderation_case_report_count_valid"),
        CheckConstraint(
            "status <> 'resolved' OR (resolved_at IS NOT NULL AND resolution_action IS NOT NULL)",
            name="moderation_case_resolved",
        ),
        Index("moderation_cases_queue_idx", "status", "priority", "sla_due_at"),
        Index("moderation_cases_subject_idx", "subject_type", "subject_id"),
        Index("moderation_cases_type_idx", "case_type", "status"),
        Index("moderation_cases_assignee_idx", "assigned_to", "status"),
        Index("moderation_cases_policy_idx", "policy_id"),
        Index(
            "moderation_cases_active_subject_key",
            "subject_type",
            "subject_id",
            "case_type",
            unique=True,
            sqlite_where=text(f"status IN ({_ACTIVE_SQL})"),
            postgresql_where=text(f"status IN ({_ACTIVE_SQL})"),
        ),
    )


class UserReport(Base):
    __tablename__ = "user_reports"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reporter_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    target_type: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SeverityLevel.medium)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=CaseStatus.open)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    case_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("moderation_cases.id", ondelete="SET NULL")
    )
    dismiss_reason: Mapped[str | None] = mapped_column(Text)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            f"target_type IN ({_in(ModerationTarget)})", name="user_report_target_valid"
        ),
        CheckConstraint(f"category IN ({_in(ReportCategory)})", name="user_report_category_valid"),
        CheckConstraint(f"severity IN ({_in(SeverityLevel)})", name="user_report_severity_valid"),
        CheckConstraint(f"status IN ({_in(CaseStatus)})", name="user_report_status_valid"),
        Index("user_reports_queue_idx", "status", "severity", "created_at"),
        Index("user_reports_target_idx", "target_type", "target_id"),
        Index("user_reports_case_idx", "case_id"),
        Index(
            "user_reports_open_key",
            "reporter_id",
            "target_type",
            "target_id",
            unique=True,
            sqlite_where=text("status = 'open' AND reporter_id IS NOT NULL"),
            postgresql_where=text("status = 'open' AND reporter_id IS NOT NULL"),
        ),
    )


class ModerationScan(Base):
    """Step 10g: one stored pre-publication scan per piece of content.

    Only rule ids and the risk score are kept - never the scanned text
    (plan D3). ``target_id`` has no FK on purpose: a blocked post is
    never inserted, yet its scan row remains as evidence.
    """

    __tablename__ = "moderation_scans"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    target_type: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    engine: Mapped[str] = mapped_column(String(32), nullable=False, default="rules")
    risk_score: Mapped[int | None] = mapped_column(SmallInteger)
    verdict: Mapped[str] = mapped_column(String(8), nullable=False)
    matched_rules: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            f"target_type IN ({_in(ModerationTarget)})", name="moderation_scan_target_valid"
        ),
        CheckConstraint(
            "risk_score IS NULL OR (risk_score >= 0 AND risk_score <= 100)",
            name="moderation_scan_risk_valid",
        ),
        CheckConstraint(f"verdict IN ({_in(ScanVerdict)})", name="moderation_scan_verdict_valid"),
        Index("moderation_scans_target_idx", "target_type", "target_id", "created_at"),
    )
