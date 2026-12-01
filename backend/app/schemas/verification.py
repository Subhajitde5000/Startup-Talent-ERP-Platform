"""Verification requests (Step 15d): strict inputs, separate admin and applicant views.

Server-owned fields (status, risk, applicant name/region snapshots, SLA,
submitter, reviewer, expiry, subject ids, the check list, provider and
``checked_*``) never appear in an input schema; every input forbids extra
keys, so sending one is a 422.

The applicant view leaves out risk, the internal decision reason, the
reviewer and each check's provider and reviewer notes.
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.verification import CheckResult, RiskTier, VerificationStatus, VerificationType
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text

MAX_DOCUMENTS = 10
MESSAGE_MAX = 1000

SubjectKind = Literal["user", "organization"]
# Queue tabs of /admin/verifications (derived from type and org type).
VerificationCategory = Literal["startup", "mentor", "investor", "employer"]
# ``available``: ready and clean; ``not_ready``: still scanning or blocked;
# ``deleted``: the owner deleted the file after submitting (plan D12).
EvidenceState = Literal["available", "not_ready", "deleted"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _message(value: str | None) -> str | None:
    return clean_text(value, MESSAGE_MAX)


# --------------------------------------------------------------- inputs


class VerificationDocument(_Strict):
    check_name: str = Field(min_length=1, max_length=48)
    file_id: UUID


class VerificationCreate(_Strict):
    """Submit a request for the signed-in user or for an organization."""

    verification_type: VerificationType
    documents: list[VerificationDocument] = Field(default_factory=list, max_length=MAX_DOCUMENTS)


class VerificationCheckUpdate(AdminReasonRequest):
    result: CheckResult
    detail: str | None = Field(default=None, max_length=MESSAGE_MAX)

    @field_validator("detail")
    @classmethod
    def _detail(cls, value: str | None) -> str | None:
        return _message(value)


class VerificationDecision(AdminReasonRequest):
    """Approve: ``reason`` is the internal note, never shown to the applicant."""


class VerificationRejection(AdminReasonRequest):
    """Reject or revoke. ``applicant_message`` is what the applicant sees
    (for example what to fix before sending again); ``reason`` stays internal."""

    applicant_message: str | None = Field(default=None, max_length=MESSAGE_MAX)

    @field_validator("applicant_message")
    @classmethod
    def _applicant_message(cls, value: str | None) -> str | None:
        return _message(value)


# --------------------------------------------------------------- admin views


class AdminVerificationPersonRef(BaseModel):
    id: UUID
    display_name: str


class AdminEvidence(BaseModel):
    file_id: UUID | None
    file_name: str | None
    mime_type: str | None
    # Null when the file is deleted.
    byte_size: int | None
    # When the upload was confirmed (falls back to when it was reserved).
    uploaded_at: datetime | None
    state: EvidenceState


class AdminVerificationCheck(BaseModel):
    id: UUID
    check_name: str
    requires_document: bool
    provider: str | None
    result: CheckResult
    detail: str | None
    evidence: AdminEvidence | None
    checked_by: AdminVerificationPersonRef | None
    checked_at: datetime | None
    updated_at: datetime


class AdminVerificationListItem(BaseModel):
    id: UUID
    verification_type: VerificationType
    subject_kind: SubjectKind
    subject_id: UUID
    category: VerificationCategory | None
    applicant_name: str | None
    # The user's current sign-in email; null for organization requests.
    subject_email: str | None
    region: str | None
    status: VerificationStatus
    risk: RiskTier
    checks_total: int
    checks_passed: int
    checks_failed: int
    checks_pending: int
    sla_due_at: datetime | None
    sla_breached: bool
    submitted_at: datetime
    reviewed_at: datetime | None
    expires_at: datetime | None


class AdminVerificationPage(BaseModel):
    items: list[AdminVerificationListItem]
    total: int
    limit: int
    offset: int


class AdminVerificationSummary(BaseModel):
    """Head-of-queue numbers (analyst and above)."""

    pending: int
    sla_breached: int
    high_risk_pending: int
    expiring_within_30_days: int
    verified: int
    approved_last_7_days: int
    rejected_last_7_days: int
    # Mean hours from submission to approve/reject, over decisions made in the
    # last 7 days; null when there were none. Revocations are not counted.
    avg_turnaround_hours_7d: float | None
    pending_by_type: dict[VerificationType, int]


class AdminVerificationSubject(BaseModel):
    kind: SubjectKind
    id: UUID
    name: str
    # Users only.
    email: str | None
    roles: list[str]
    # Organizations only.
    org_type: str | None
    status: str
    # users.verification, or "verified"/"unverified" from organizations.verified_at.
    current_verification: str
    verified_at: datetime | None
    created_at: datetime
    deleted: bool


class AdminVerificationHistoryItem(BaseModel):
    id: UUID
    verification_type: VerificationType
    status: VerificationStatus
    submitted_at: datetime
    reviewed_at: datetime | None
    expires_at: datetime | None


class AdminVerificationDetail(AdminVerificationListItem):
    submitted_by: AdminVerificationPersonRef | None
    reviewed_by: AdminVerificationPersonRef | None
    decision_reason: str | None
    applicant_message: str | None
    created_at: datetime
    updated_at: datetime
    checks: list[AdminVerificationCheck]
    subject: AdminVerificationSubject
    # The subject's five most recent other requests.
    history: list[AdminVerificationHistoryItem]


# --------------------------------------------------------------- applicant views


class MyVerificationCheck(BaseModel):
    check_name: str
    requires_document: bool
    result: CheckResult
    evidence_file_id: UUID | None
    evidence_state: EvidenceState | None


class MyVerification(BaseModel):
    id: UUID
    verification_type: VerificationType
    subject_kind: SubjectKind
    status: VerificationStatus
    submitted_at: datetime
    reviewed_at: datetime | None
    expires_at: datetime | None
    applicant_message: str | None
    checks: list[MyVerificationCheck]


class VerificationRequirement(BaseModel):
    check_name: str
    requires_document: bool


class VerificationOption(BaseModel):
    """One verification type the subject is eligible for."""

    verification_type: VerificationType
    can_submit: bool
    # ``PENDING`` (one is open), ``VERIFIED`` (renewal opens later) or
    # ``ROLE`` (organization members below owner/admin cannot submit).
    blocked_reason: Literal["PENDING", "VERIFIED", "ROLE"] | None
    renewal_opens_at: datetime | None
    checks: list[VerificationRequirement]
    accepted_file_kinds: list[str]


class MyVerificationPage(BaseModel):
    items: list[MyVerification]
    total: int
    limit: int
    offset: int
    options: list[VerificationOption]
