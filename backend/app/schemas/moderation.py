"""Reports and moderation (Step 15e): strict inputs, separate reporter and admin views.

Server-owned fields (case/report status, severity of a report, priority,
SLA, ``report_count``, ``subject_label``, the case link, assignee and the
``resolved_*`` columns) never appear in an input schema; every input
forbids extra keys, so sending one is a 422.

The reporter only gets a receipt: no case id, severity or admin notes. The
person reported never sees who reported them.
"""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.moderation import (
    CaseSource,
    CaseStatus,
    CaseType,
    ModerationTarget,
    ReportCategory,
    ResolutionAction,
    SeverityLevel,
)
from app.models.profile import CasePriority
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text

DESCRIPTION_MIN = 10
DESCRIPTION_MAX = 2000
NOTE_MAX = 2000

SlaState = Literal["ok", "at_risk", "breached"]
TriageStatus = Literal[CaseStatus.triaged, CaseStatus.in_review, CaseStatus.awaiting_info]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------- inputs


class ReportCreate(_Strict):
    """File a report. Only ``user``, ``organization``, ``job``,
    ``review``, ``post`` and ``comment`` (Step 10g) targets are accepted
    today (422 ``TARGET_NOT_SUPPORTED``)."""

    target_type: ModerationTarget
    target_id: UUID
    category: ReportCategory
    description: str = Field(min_length=DESCRIPTION_MIN, max_length=DESCRIPTION_MAX)

    @field_validator("description")
    @classmethod
    def _description(cls, value: str) -> str:
        cleaned = clean_text(value, DESCRIPTION_MAX)
        if cleaned is None or len(cleaned) < DESCRIPTION_MIN:
            raise ValueError(f"must be at least {DESCRIPTION_MIN} characters")
        return cleaned


class CaseCreate(AdminReasonRequest):
    """Staff-opened case; ``reason`` says why and is kept in the audit log."""

    subject_type: ModerationTarget
    subject_id: UUID
    severity: SeverityLevel = SeverityLevel.medium


class CaseUpdate(AdminReasonRequest):
    """Change at least one of priority, severity, the triage status or the
    trust policy (Step 15g; ``policy_id: null`` unlinks it). A priority
    change moves the SLA due time (creation + window)."""

    priority: CasePriority | None = None
    severity: SeverityLevel | None = None
    status: TriageStatus | None = None
    policy_id: UUID | None = None

    @model_validator(mode="after")
    def _something(self) -> "CaseUpdate":
        if (
            self.priority is None
            and self.severity is None
            and self.status is None
            and "policy_id" not in self.model_fields_set
        ):
            raise ValueError("Give at least one of priority, severity, status or policy_id.")
        return self


class CaseAssign(_Strict):
    """``assignee_id`` null = unassign. Support staff may only take or drop
    the case themselves; anything else needs a manager."""

    assignee_id: UUID | None
    reason: str | None = Field(default=None, max_length=500)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str | None) -> str | None:
        cleaned = clean_text(value, 500)
        if cleaned is not None and len(cleaned) < 3:
            raise ValueError("must be at least 3 characters")
        return cleaned


class CaseResolve(AdminReasonRequest):
    """``dismissed`` / ``warned`` record the decision only. ``suspended``
    (user or organization) and ``removed`` (job: closed; review: hidden)
    change the subject and need a manager."""

    action: ResolutionAction
    note: str | None = Field(default=None, max_length=NOTE_MAX)

    @field_validator("note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        return clean_text(value, NOTE_MAX)


# --------------------------------------------------------------- reporter view


class ReportReceipt(BaseModel):
    id: UUID
    target_type: ModerationTarget
    target_id: UUID
    category: ReportCategory
    status: CaseStatus
    created_at: datetime


class MyReport(ReportReceipt):
    """One of my reports (Step 10g). ``outcome``: null while it is open,
    ``action_taken`` when the case led to a warning, removal or suspension,
    ``no_action`` when the report or its case was dismissed. Nothing about
    who acted or why."""

    label: str | None
    outcome: Literal["action_taken", "no_action"] | None
    resolved_at: datetime | None


class MyReportPage(BaseModel):
    items: list[MyReport]
    total: int
    limit: int
    offset: int


# --------------------------------------------------------------- admin views


class ModerationPersonRef(BaseModel):
    id: UUID
    display_name: str


class ModerationSubjectRef(BaseModel):
    type: ModerationTarget
    id: UUID
    label: str | None


class AdminCaseListItem(BaseModel):
    id: UUID
    case_type: CaseType
    source: CaseSource
    severity: SeverityLevel
    priority: CasePriority
    status: CaseStatus
    subject: ModerationSubjectRef
    report_count: int
    # Distinct categories of the case's reports (most frequent first).
    categories: list[ReportCategory]
    sla_due_at: datetime | None
    # Only for active cases; null once resolved or closed.
    sla_state: SlaState | None
    assigned_to: ModerationPersonRef | None
    resolution_action: ResolutionAction | None
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AdminCasePage(BaseModel):
    items: list[AdminCaseListItem]
    total: int
    limit: int
    offset: int


class AdminCaseSubject(BaseModel):
    """Live state of the subject (it may have changed since the case opened)."""

    type: ModerationTarget
    id: UUID
    label: str | None
    exists: bool
    # users/orgs: account status; jobs: job status; reviews: visible/removed.
    status: str | None
    # Short text to judge the content by (headline, summary, job
    # description, review text), at most 500 characters.
    preview: str | None
    org_id: UUID | None
    org_name: str | None


class AdminReporter(BaseModel):
    id: UUID
    display_name: str
    email: str


class AdminCaseReport(BaseModel):
    id: UUID
    category: ReportCategory
    severity: SeverityLevel
    status: CaseStatus
    description: str
    # Null when the reporter deleted their account.
    reporter: AdminReporter | None
    dismiss_reason: str | None
    created_at: datetime
    resolved_at: datetime | None


class AdminCaseHistoryItem(BaseModel):
    id: int
    created_at: datetime
    action: str
    actor: ModerationPersonRef | None
    actor_role: str
    reason: str | None
    before: dict[str, Any] | None
    after: dict[str, Any] | None


class CasePolicyRef(BaseModel):
    """Step 15g: the trust policy a case is linked to."""

    id: UUID
    title: str
    version: str


class AdminCaseDetail(AdminCaseListItem):
    policy: CasePolicyRef | None = None
    resolution_note: str | None
    enforcement: dict[str, Any] | None
    resolved_by: ModerationPersonRef | None
    subject_detail: AdminCaseSubject
    reports: list[AdminCaseReport]
    reports_total: int
    history: list[AdminCaseHistoryItem]


class AdminModerationSummary(BaseModel):
    active_cases: int
    by_status: dict[CaseStatus, int]
    by_severity: dict[SeverityLevel, int]
    sla_breached: int
    sla_at_risk: int
    unassigned: int
    open_reports: int
    reports_last_24h: int
    resolved_last_7_days: int
    avg_resolution_hours_7d: float | None
    # Step 15f: appeals waiting for a decision, and disputes not resolved.
    pending_appeals: int = 0
    open_disputes: int = 0


class AdminReportListItem(BaseModel):
    id: UUID
    target: ModerationSubjectRef
    category: ReportCategory
    severity: SeverityLevel
    status: CaseStatus
    description: str
    reporter: AdminReporter | None
    case_id: UUID | None
    case_status: CaseStatus | None
    # The decision on the owning case once it is resolved (phase B: the
    # reports console shows "actioned" vs "dismissed").
    case_resolution_action: ResolutionAction | None
    dismiss_reason: str | None
    created_at: datetime
    resolved_at: datetime | None


class AdminReportCounts(BaseModel):
    """Registry-wide totals, independent of the list filters.

    ``actioned``: resolved with the case decided as warned, removed or
    suspended. ``dismissed``: dismissed on its own, or resolved with the case
    dismissed.
    """

    total: int
    open: int
    actioned: int
    dismissed: int


class AdminReportPage(BaseModel):
    items: list[AdminReportListItem]
    total: int
    limit: int
    offset: int
    counts: AdminReportCounts


class AdminReportDetail(AdminReportListItem):
    case: AdminCaseListItem | None
