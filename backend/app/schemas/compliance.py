"""Compliance registers (Step 15j): strict inputs and views.

Server-owned fields (ids, ``created_by``, ``decided_at``, timestamps, the
computed ``terms_state`` / ``review_overdue``) never appear in an input;
every input forbids extra keys and needs a reason (3-500 characters).
"""

from datetime import date, datetime
from typing import ClassVar, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.compliance import (
    DpiaStatus,
    LegalBasis,
    ProcessingStatus,
    VendorStatus,
)
from app.models.verification import RiskTier
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

NAME_MAX = 200
FIELD_MAX = 500
TEXT_MAX = 50000

TermsState = Literal["none", "current", "expiring", "expired"]


def _required(value: str, limit: int) -> str:
    cleaned = clean_text(value, limit)
    if cleaned is None or len(cleaned) < 2:
        raise ValueError("must be at least 2 characters")
    return cleaned


class _Update(AdminReasonRequest):
    """At least one field; required columns cannot be nulled."""

    NOT_NULL: ClassVar[tuple[str, ...]] = ()

    @model_validator(mode="after")
    def _something(self) -> "_Update":
        if not self.model_fields_set - {"reason"}:
            raise ValueError("Give at least one field to change.")
        for name in self.NOT_NULL:
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


# ------------------------------------------------------------ processing records


class _ProcessingFields(AdminReasonRequest):
    @field_validator("activity", check_fields=False)
    @classmethod
    def _activity(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator(
        "purpose", "subject_types", "recipients", "retention", "region", check_fields=False
    )
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return clean_text(value, FIELD_MAX)


class ProcessingRecordCreate(_ProcessingFields):
    activity: str = Field(max_length=NAME_MAX)
    purpose: str | None = Field(default=None, max_length=FIELD_MAX)
    legal_basis: LegalBasis
    subject_types: str | None = Field(default=None, max_length=FIELD_MAX)
    recipients: str | None = Field(default=None, max_length=FIELD_MAX)
    retention: str | None = Field(default=None, max_length=FIELD_MAX)
    region: str | None = Field(default=None, max_length=FIELD_MAX)
    status: ProcessingStatus = ProcessingStatus.active


class ProcessingRecordUpdate(_ProcessingFields, _Update):
    NOT_NULL = ("activity", "legal_basis", "status")

    activity: str | None = Field(default=None, max_length=NAME_MAX)
    purpose: str | None = Field(default=None, max_length=FIELD_MAX)
    legal_basis: LegalBasis | None = None
    subject_types: str | None = Field(default=None, max_length=FIELD_MAX)
    recipients: str | None = Field(default=None, max_length=FIELD_MAX)
    retention: str | None = Field(default=None, max_length=FIELD_MAX)
    region: str | None = Field(default=None, max_length=FIELD_MAX)
    status: ProcessingStatus | None = None


class ProcessingRecordRead(BaseModel):
    id: UUID
    activity: str
    purpose: str | None
    legal_basis: LegalBasis
    subject_types: str | None
    recipients: str | None
    retention: str | None
    region: str | None
    status: ProcessingStatus
    created_at: datetime
    updated_at: datetime


class ProcessingRecordDetail(ProcessingRecordRead):
    history: list[AdminCaseHistoryItem]


class ProcessingCounts(BaseModel):
    active: int
    under_review: int
    retired: int


class ProcessingRecordPage(BaseModel):
    items: list[ProcessingRecordRead]
    total: int
    limit: int
    offset: int
    counts: ProcessingCounts


# ------------------------------------------------------------ vendors


class _VendorFields(AdminReasonRequest):
    @field_validator("vendor", check_fields=False)
    @classmethod
    def _vendor(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("service", "region", "terms", check_fields=False)
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return clean_text(value, FIELD_MAX)


class VendorCreate(_VendorFields):
    vendor: str = Field(max_length=NAME_MAX)
    service: str | None = Field(default=None, max_length=FIELD_MAX)
    region: str | None = Field(default=None, max_length=FIELD_MAX)
    terms: str | None = Field(default=None, max_length=FIELD_MAX)
    terms_expires_on: date | None = None
    risk_tier: RiskTier = RiskTier.low
    status: VendorStatus = VendorStatus.active


class VendorUpdate(_VendorFields, _Update):
    NOT_NULL = ("vendor", "risk_tier", "status")

    vendor: str | None = Field(default=None, max_length=NAME_MAX)
    service: str | None = Field(default=None, max_length=FIELD_MAX)
    region: str | None = Field(default=None, max_length=FIELD_MAX)
    terms: str | None = Field(default=None, max_length=FIELD_MAX)
    terms_expires_on: date | None = None
    risk_tier: RiskTier | None = None
    status: VendorStatus | None = None


class VendorRead(BaseModel):
    id: UUID
    vendor: str
    service: str | None
    region: str | None
    terms: str | None
    terms_expires_on: date | None
    terms_state: TermsState = Field(
        description="none (no date), current, expiring (within the warning window), expired."
    )
    risk_tier: RiskTier
    status: VendorStatus
    created_at: datetime
    updated_at: datetime


class VendorDetail(VendorRead):
    history: list[AdminCaseHistoryItem]


class VendorCounts(BaseModel):
    active: int
    review_due: int
    terminated: int
    terms_expiring: int
    terms_expired: int
    high_risk: int = Field(description="Not terminated, risk tier high or critical.")


class VendorPage(BaseModel):
    items: list[VendorRead]
    total: int
    limit: int
    offset: int
    counts: VendorCounts


# ------------------------------------------------------------ DPIAs

DpiaOpenStatus = Literal[DpiaStatus.draft, DpiaStatus.in_review]


class _DpiaFields(AdminReasonRequest):
    @field_validator("system_name", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("summary", "conditions", check_fields=False)
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        return clean_text(value, TEXT_MAX)


class DpiaCreate(_DpiaFields):
    """You are recorded as the author and cannot decide it yourself."""

    system_name: str = Field(max_length=NAME_MAX)
    summary: str | None = Field(default=None, max_length=TEXT_MAX)
    risk_level: RiskTier = RiskTier.medium
    residual_risk: RiskTier | None = None
    reviewer_id: UUID | None = None
    next_review_on: date | None = None
    status: DpiaOpenStatus = DpiaStatus.draft


class DpiaUpdate(_DpiaFields, _Update):
    """Edit an open assessment, send it to review (``in_review``), decide it
    (``approved`` / ``approved_with_conditions`` / ``rejected``; not your
    own; conditions required for the conditional outcome), or reopen a
    decided one (``in_review``; only ``reviewer_id`` and
    ``next_review_on`` change on a decided assessment otherwise)."""

    NOT_NULL = ("system_name", "risk_level", "status")

    system_name: str | None = Field(default=None, max_length=NAME_MAX)
    summary: str | None = Field(default=None, max_length=TEXT_MAX)
    risk_level: RiskTier | None = None
    residual_risk: RiskTier | None = None
    reviewer_id: UUID | None = None
    next_review_on: date | None = None
    status: DpiaStatus | None = None
    conditions: str | None = Field(default=None, max_length=TEXT_MAX)


class DpiaRead(BaseModel):
    id: UUID
    system_name: str
    risk_level: RiskTier
    residual_risk: RiskTier | None
    status: DpiaStatus
    reviewer: ModerationPersonRef | None
    created_by: ModerationPersonRef | None
    decided_at: datetime | None
    next_review_on: date | None
    review_overdue: bool = Field(description="Decided and next_review_on is in the past.")
    created_at: datetime
    updated_at: datetime


class DpiaDetail(DpiaRead):
    summary: str | None
    conditions: str | None
    history: list[AdminCaseHistoryItem]


class DpiaCounts(BaseModel):
    draft: int
    in_review: int
    approved: int
    approved_with_conditions: int
    rejected: int
    review_overdue: int


class DpiaPage(BaseModel):
    items: list[DpiaRead]
    total: int
    limit: int
    offset: int
    counts: DpiaCounts
