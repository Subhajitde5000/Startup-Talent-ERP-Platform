"""Compliance registers (Step 15j; schema.sql section 15).

``data_processing_records``
    The record of processing activities: what personal data the platform
    processes, why, on which legal basis, who receives it and how long it
    is kept.

``compliance_vendors``
    Third parties that process personal data for the platform
    (sub-processors), with the region data goes to and the state of the
    data-processing terms.

``dpia_assessments``
    Data protection impact assessments for higher-risk systems. Drafted and
    sent to review by a manager; decided (approved, approved with
    conditions, rejected) by a different manager.

Managed by managers (``compliance.manage``), read by analysts and above
(``compliance.read``). No deletes: retire / terminate instead. Every write
is audited (category ``configuration``).

Deviations from schema.sql (approved in the 15j plan):

``data_processing_records``
- ``legal_basis`` NOT NULL and limited to ``LegalBasis`` (free text would
  make the register impossible to filter or check).
- Free-text columns capped at 500 characters; ``activity`` at 200.

``compliance_vendors``
- Added ``terms_expires_on`` (date): "terms expiring" is computed from it
  instead of being typed into ``terms``.
- ``risk_tier`` uses the portable String + CHECK pattern with the same
  values as the ``risk_tier`` enum.

``dpia_assessments``
- Added ``summary`` (the assessment itself), ``conditions`` (required for
  the new status ``approved_with_conditions``), ``created_by`` (the author,
  who may not decide it) and ``decided_at``.
- Default status ``draft`` (schema.sql defaults to ``in_review``, but an
  assessment is written before it is reviewed).
"""

import enum
import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Index, String, Text, func
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.verification import RiskTier


class LegalBasis(enum.StrEnum):
    """Lawful grounds for processing. Mapped to the DPDP Act 2023 in
    COMPLIANCE_RECORDS.md (consent and "certain legitimate uses")."""

    consent = "consent"
    contract = "contract"
    legal_obligation = "legal_obligation"
    legitimate_interest = "legitimate_interest"
    vital_interest = "vital_interest"
    public_task = "public_task"


class ProcessingStatus(enum.StrEnum):
    active = "active"
    under_review = "under_review"
    retired = "retired"


class VendorStatus(enum.StrEnum):
    active = "active"
    review_due = "review_due"
    terminated = "terminated"


class DpiaStatus(enum.StrEnum):
    draft = "draft"
    in_review = "in_review"
    approved = "approved"
    approved_with_conditions = "approved_with_conditions"
    rejected = "rejected"


DPIA_DECIDED: tuple[DpiaStatus, ...] = (
    DpiaStatus.approved,
    DpiaStatus.approved_with_conditions,
    DpiaStatus.rejected,
)


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


_DECIDED = ",".join(f"'{s.value}'" for s in DPIA_DECIDED)


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class DataProcessingRecord(Base):
    __tablename__ = "data_processing_records"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    activity: Mapped[str] = mapped_column(String(200), nullable=False)
    purpose: Mapped[str | None] = mapped_column(String(500))
    legal_basis: Mapped[str] = mapped_column(String(24), nullable=False)
    subject_types: Mapped[str | None] = mapped_column(String(500))
    recipients: Mapped[str | None] = mapped_column(String(500))
    retention: Mapped[str | None] = mapped_column(String(500))
    region: Mapped[str | None] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ProcessingStatus.active)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            f"status IN ({_in(ProcessingStatus)})", name="processing_record_status_valid"
        ),
        CheckConstraint(
            f"legal_basis IN ({_in(LegalBasis)})", name="processing_record_legal_basis_valid"
        ),
        Index("data_processing_records_status_idx", "status", "legal_basis"),
    )


class ComplianceVendor(Base):
    __tablename__ = "compliance_vendors"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    vendor: Mapped[str] = mapped_column(String(200), nullable=False)
    service: Mapped[str | None] = mapped_column(String(500))
    region: Mapped[str | None] = mapped_column(String(500))
    terms: Mapped[str | None] = mapped_column(String(500))
    terms_expires_on: Mapped[date | None] = mapped_column(Date)
    risk_tier: Mapped[str] = mapped_column(String(16), nullable=False, default=RiskTier.low)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=VendorStatus.active)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(VendorStatus)})", name="vendor_status_valid"),
        CheckConstraint(f"risk_tier IN ({_in(RiskTier)})", name="vendor_risk_tier_valid"),
        Index("compliance_vendors_status_idx", "status", "risk_tier"),
    )


class DpiaAssessment(Base):
    __tablename__ = "dpia_assessments"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    system_name: Mapped[str] = mapped_column(String(200), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text)
    risk_level: Mapped[str] = mapped_column(String(16), nullable=False, default=RiskTier.medium)
    residual_risk: Mapped[str | None] = mapped_column(String(16))
    reviewer_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default=DpiaStatus.draft)
    conditions: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    next_review_on: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(DpiaStatus)})", name="dpia_status_valid"),
        CheckConstraint(f"risk_level IN ({_in(RiskTier)})", name="dpia_risk_level_valid"),
        CheckConstraint(
            f"residual_risk IS NULL OR residual_risk IN ({_in(RiskTier)})",
            name="dpia_residual_risk_valid",
        ),
        CheckConstraint(
            "status <> 'approved_with_conditions' OR conditions IS NOT NULL",
            name="dpia_conditions_required",
        ),
        CheckConstraint(
            f"status NOT IN ({_DECIDED}) OR decided_at IS NOT NULL",
            name="dpia_decided_at_required",
        ),
        Index("dpia_assessments_status_idx", "status", "next_review_on"),
    )
