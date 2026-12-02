"""Fraud detections and security alerts (Step 15g, part 2): strict schemas.

Detections and alerts are produced by the system; staff only review them.
No input can set a target, score, signals, automated action, occurrences
or who reviewed (every input forbids extra keys, 422).
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.fraud import AlertStatus, AlertType, DetectionOutcome, DetectionStatus, ThreatType
from app.models.moderation import ModerationTarget, SeverityLevel
from app.models.policy import PolicyAction
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import AdminCaseHistoryItem, AdminReporter, ModerationPersonRef

NOTE_MAX = 4000


class DetectionReview(AdminReasonRequest):
    """``confirmed`` with a user, organization, job or review target opens
    (or joins) a 15e moderation case of type ``fraud``; the detection links
    to it. ``false_positive`` closes the detection only. ``note`` is kept
    on the detection; ``reason`` goes to the audit log."""

    outcome: DetectionOutcome
    note: str | None = Field(default=None, max_length=NOTE_MAX)

    @field_validator("note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        return clean_text(value, NOTE_MAX)


AlertDecision = Literal[AlertStatus.acknowledged, AlertStatus.resolved, AlertStatus.false_positive]


class AlertUpdate(AdminReasonRequest):
    """Acknowledge (still active, repeats keep counting), resolve or mark a
    false positive. ``reason`` is kept on the alert and in the audit log."""

    status: AlertDecision


# --------------------------------------------------------------- views


class DetectionTarget(BaseModel):
    type: ModerationTarget
    id: UUID
    label: str | None


class AdminDetectionListItem(BaseModel):
    id: UUID
    threat_type: ThreatType
    target: DetectionTarget | None
    target_label: str | None
    risk_score: int
    signals: list[str]
    automated_action: PolicyAction | None
    status: DetectionStatus
    outcome: DetectionOutcome | None
    case_id: UUID | None
    detected_at: datetime
    reviewed_at: datetime | None


class AdminDetectionCounts(BaseModel):
    """Registry-wide totals (not affected by the list filters)."""

    total: int
    open: int
    high_risk_open: int
    confirmed: int
    false_positive: int


class AdminDetectionPage(BaseModel):
    items: list[AdminDetectionListItem]
    total: int
    limit: int
    offset: int
    counts: AdminDetectionCounts


class AdminDetectionDetail(AdminDetectionListItem):
    review_note: str | None
    reviewed_by: ModerationPersonRef | None
    history: list[AdminCaseHistoryItem]


class AdminAlertItem(BaseModel):
    id: UUID
    alert_type: AlertType
    severity: SeverityLevel
    summary: str
    detail: str | None
    user: AdminReporter | None
    ip: str | None
    status: AlertStatus
    status_reason: str | None
    occurrences: int
    last_seen_at: datetime
    resolved_by: ModerationPersonRef | None
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AdminAlertCounts(BaseModel):
    total: int
    open: int
    acknowledged: int
    critical_active: int


class AdminAlertPage(BaseModel):
    items: list[AdminAlertItem]
    total: int
    limit: int
    offset: int
    counts: AdminAlertCounts
