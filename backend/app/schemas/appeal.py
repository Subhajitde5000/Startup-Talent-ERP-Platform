"""Appeals (Step 15f): strict inputs, separate appellant and admin views.

Server-owned fields (status, outcome, priority, original decision, the
appellant and organization, assignee, ``decided_*``, ``recorded_by`` and
``reversal``) never appear in an input schema; every input forbids extra
keys, so sending one is a 422.

The appellant sees the decision, the categories it was reported for and the
outcome with the manager's ``decision_note``; never who reported, the staff
notes or who decided.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.appeal import AppealOutcome
from app.models.moderation import CaseStatus, ReportCategory, ResolutionAction
from app.models.profile import CasePriority
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import (
    AdminCaseHistoryItem,
    AdminCaseListItem,
    AdminReporter,
    ModerationPersonRef,
    ModerationSubjectRef,
)

APPEAL_TEXT_MIN = 20
APPEAL_TEXT_MAX = 4000
DECISION_NOTE_MAX = 4000


def _appeal_text(value: str) -> str:
    cleaned = clean_text(value, APPEAL_TEXT_MAX)
    if cleaned is None or len(cleaned) < APPEAL_TEXT_MIN:
        raise ValueError(f"must be at least {APPEAL_TEXT_MIN} characters")
    return cleaned


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------- inputs


class AppealCreate(_Strict):
    """Appeal one decision listed by ``GET /moderation/decisions``."""

    case_id: UUID
    reason: str = Field(min_length=APPEAL_TEXT_MIN, max_length=APPEAL_TEXT_MAX)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        return _appeal_text(value)


class AdminAppealRecord(AdminReasonRequest):
    """Type in an appeal received outside the product (email, letter) for
    the person or organization the decision was about. ``statement`` is
    the appellant's text; ``reason`` (why staff record it) goes to the
    audit log."""

    case_id: UUID
    statement: str = Field(min_length=APPEAL_TEXT_MIN, max_length=APPEAL_TEXT_MAX)

    @field_validator("statement")
    @classmethod
    def _statement(cls, value: str) -> str:
        return _appeal_text(value)


class AppealDecide(AdminReasonRequest):
    """``overturned`` undoes the decision (restore the account or
    organization, reopen the job, show the review again). ``decision_note``
    is shown to the appellant; ``reason`` stays in the audit log."""

    outcome: AppealOutcome
    decision_note: str | None = Field(default=None, max_length=DECISION_NOTE_MAX)

    @field_validator("decision_note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        return clean_text(value, DECISION_NOTE_MAX)


# --------------------------------------------------------------- appellant view


class MyAppeal(BaseModel):
    id: UUID
    case_id: UUID
    status: CaseStatus
    outcome: AppealOutcome | None
    original_decision: ResolutionAction
    reason: str
    created_at: datetime
    decided_at: datetime | None
    decision_note: str | None


class MyDecision(BaseModel):
    """A resolved moderation decision about me, my review or my organization."""

    case_id: UUID
    subject: ModerationSubjectRef
    organization_id: UUID | None
    action: ResolutionAction
    categories: list[ReportCategory]
    resolved_at: datetime
    appealable: bool
    appeal_deadline: datetime
    appeal: MyAppeal | None


class MyDecisionPage(BaseModel):
    items: list[MyDecision]
    total: int
    limit: int
    offset: int
    # Only with ``organization_id``: open, in-review and awaiting-info
    # disputes the organization is a party to.
    active_disputes: int | None = None


# --------------------------------------------------------------- admin views


class AdminOrgRef(BaseModel):
    id: UUID
    name: str


class AdminAppealListItem(BaseModel):
    id: UUID
    case_id: UUID
    appellant: AdminReporter | None
    organization: AdminOrgRef | None
    subject: ModerationSubjectRef
    original_decision: ResolutionAction
    priority: CasePriority
    status: CaseStatus
    outcome: AppealOutcome | None
    assigned_to: ModerationPersonRef | None
    recorded_by: ModerationPersonRef | None
    created_at: datetime
    decided_at: datetime | None
    updated_at: datetime


class AdminAppealCounts(BaseModel):
    """Registry-wide totals (not affected by the list filters)."""

    total: int
    pending: int
    upheld: int
    overturned: int


class AdminAppealPage(BaseModel):
    items: list[AdminAppealListItem]
    total: int
    limit: int
    offset: int
    counts: AdminAppealCounts


class AdminAppealDetail(AdminAppealListItem):
    reason: str
    decision_note: str | None
    decided_by: ModerationPersonRef | None
    reversal: dict[str, Any] | None
    case: AdminCaseListItem
    case_resolution_note: str | None
    case_resolved_by: ModerationPersonRef | None
    case_enforcement: dict[str, Any] | None
    history: list[AdminCaseHistoryItem]
