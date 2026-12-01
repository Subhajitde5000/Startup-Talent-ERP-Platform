"""Verifications (Step 15d; schema.sql section 13 "TRUST & SAFETY").

Two tables:

``verifications``
    One request to verify a user (identity, kyc, founder, mentor, investor)
    or an organization (company, dpiit, investor). Exactly one of
    ``subject_user_id`` / ``subject_org_id`` is set. Submitted by the user
    themselves or by an owner/admin of the organization; decided by admin
    staff (manager and above). Every server-side column is written only by
    ``verification_service``.

``verification_checks``
    The fixed list of checks for the request type (``CHECK_TEMPLATES``),
    created at submission. Document checks carry the applicant's evidence
    file; support staff set each result.

Deviations from schema.sql (approved in the 15d plan):

``verifications``
- ``checks_passed``, ``checks_total`` and ``checks_summary`` dropped: they
  are counted from ``verification_checks`` on read, never stored (no stale
  counters).
- ``status`` is text + CHECK with ``pending/verified/rejected/expired/
  revoked`` instead of the ``review_state`` enum: a request is never
  "unverified", and an approval taken back needs its own state.
- ``risk`` is text + CHECK with the ``risk_tier`` values (15b convention).
- Added ``submitted_by`` (who sent an organization request),
  ``decision_reason`` (internal reviewer note, admins only) and
  ``applicant_message`` (shown to the applicant on reject/revoke).
- Partial unique indexes: one pending request per subject and type.
- Subject indexes for the per-subject history lists.

``verification_checks``
- Added ``updated_at``, ``checked_by`` and a unique
  (``verification_id``, ``check_name``).
"""

import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class VerificationType(enum.StrEnum):
    identity = "identity"
    company = "company"
    founder = "founder"
    investor = "investor"
    kyc = "kyc"
    mentor = "mentor"
    dpiit = "dpiit"


class VerificationStatus(enum.StrEnum):
    pending = "pending"
    verified = "verified"
    rejected = "rejected"
    expired = "expired"
    revoked = "revoked"


class RiskTier(enum.StrEnum):
    low = "low"
    medium = "medium"
    high = "high"
    critical = "critical"


class CheckResult(enum.StrEnum):
    pending = "pending"
    passed = "passed"
    failed = "failed"
    skipped = "skipped"


# Fixed check list per type (plan decision 1). ``True`` = a document check:
# the applicant must attach an evidence file for it when submitting.
CHECK_TEMPLATES: dict[VerificationType, tuple[tuple[str, bool], ...]] = {
    VerificationType.identity: (
        ("id_document", True),
        ("name_match", False),
        ("sanctions_screen", False),
    ),
    VerificationType.kyc: (
        ("id_document", True),
        ("address_proof", True),
        ("pan_check", False),
        ("sanctions_screen", False),
    ),
    VerificationType.founder: (
        ("id_document", True),
        ("founder_role_proof", True),
        ("sanctions_screen", False),
    ),
    VerificationType.mentor: (
        ("id_document", True),
        ("credentials_proof", True),
        ("professional_reference", False),
    ),
    VerificationType.investor: (
        ("id_document", True),
        ("accreditation_proof", True),
        ("source_of_funds", True),
        ("sanctions_screen", False),
    ),
    VerificationType.company: (
        ("registry_record", True),
        ("tax_registration", True),
        ("authorised_signatory", True),
        ("domain_email", False),
        ("sanctions_screen", False),
    ),
    VerificationType.dpiit: (
        ("dpiit_certificate", True),
        ("registry_record", True),
    ),
}


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


class Verification(Base):
    __tablename__ = "verifications"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    subject_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE")
    )
    subject_org_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="CASCADE")
    )
    verification_type: Mapped[str] = mapped_column(String(16), nullable=False)
    # Snapshots taken by the server at submission (display name / org name,
    # user region / org city + region); never written by a client.
    applicant_name: Mapped[str | None] = mapped_column(String(200))
    region: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=VerificationStatus.pending
    )
    risk: Mapped[str] = mapped_column(String(16), nullable=False, default=RiskTier.low)
    sla_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_reason: Mapped[str | None] = mapped_column(Text)
    applicant_message: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            f"verification_type IN ({_in(VerificationType)})", name="verification_type_valid"
        ),
        CheckConstraint(
            "(subject_user_id IS NULL) <> (subject_org_id IS NULL)",
            name="verification_has_one_subject",
        ),
        CheckConstraint(f"status IN ({_in(VerificationStatus)})", name="verification_status_valid"),
        CheckConstraint(f"risk IN ({_in(RiskTier)})", name="verification_risk_valid"),
        CheckConstraint(
            "status = 'pending' OR reviewed_at IS NOT NULL",
            name="verification_decided",
        ),
        Index("verifications_queue_idx", "status", "sla_due_at"),
        Index("verifications_type_idx", "verification_type", "status"),
        Index(
            "verifications_expiry_idx",
            "expires_at",
            sqlite_where=text("status = 'verified' AND expires_at IS NOT NULL"),
            postgresql_where=text("status = 'verified' AND expires_at IS NOT NULL"),
        ),
        Index("verifications_user_idx", "subject_user_id", created_at.desc()),
        Index("verifications_org_idx", "subject_org_id", created_at.desc()),
        Index(
            "verifications_user_pending_key",
            "subject_user_id",
            "verification_type",
            unique=True,
            sqlite_where=text("status = 'pending' AND subject_user_id IS NOT NULL"),
            postgresql_where=text("status = 'pending' AND subject_user_id IS NOT NULL"),
        ),
        Index(
            "verifications_org_pending_key",
            "subject_org_id",
            "verification_type",
            unique=True,
            sqlite_where=text("status = 'pending' AND subject_org_id IS NOT NULL"),
            postgresql_where=text("status = 'pending' AND subject_org_id IS NOT NULL"),
        ),
    )


class VerificationCheck(Base):
    __tablename__ = "verification_checks"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    verification_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("verifications.id", ondelete="CASCADE"), nullable=False
    )
    check_name: Mapped[str] = mapped_column(String(48), nullable=False)
    # ``manual`` for every check today (no outside vendor yet).
    provider: Mapped[str | None] = mapped_column(String(48))
    result: Mapped[str] = mapped_column(String(16), nullable=False, default=CheckResult.pending)
    detail: Mapped[str | None] = mapped_column(Text)
    evidence_file_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("files.id", ondelete="SET NULL")
    )
    checked_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"result IN ({_in(CheckResult)})", name="verification_check_result_valid"),
        UniqueConstraint("verification_id", "check_name", name="verification_checks_name_key"),
        Index("verification_checks_verification_idx", "verification_id"),
    )
