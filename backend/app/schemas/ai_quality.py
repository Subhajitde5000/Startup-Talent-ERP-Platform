"""Admin AI quality (Step 15o): request and response bodies.

Server-owned fields are never accepted (every request model forbids extra
fields): on models ``last_audited_at`` (use ``mark_audited``),
``updated_by`` and the usage figures; on reviews ``feature``, ``ai_score``,
``requested_by``, ``reviewer_id``, ``submitted_at``, ``sla_deadline``,
``status``, ``decided_at``, ids and timestamps.

The subject view (``AiReviewSubjectView``) is blinded: it carries the AI
output and what the user did, never the user's id, name or email.
"""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.ai_quality import (
    CATEGORY_MAX,
    DIMENSION_MAX,
    MODEL_NAME_MAX,
    NOTES_MAX,
    PROVIDER_MAX,
    RUBRIC_MAX,
    AiFeature,
    AiModelStatus,
    AiReviewDecision,
    AiReviewSource,
    AiReviewStatus,
    AiReviewSubject,
)
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.compliance import _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

# ------------------------------------------------------------------ models


def _model_name(value: str) -> str:
    cleaned = _required(value, MODEL_NAME_MAX)
    if any(c.isspace() or not c.isprintable() for c in cleaned):
        raise ValueError("no spaces or control characters")
    return cleaned


class AiModelCreate(AdminReasonRequest):
    """``model_name`` is the name the code reports in ``ai_usage_events``
    (e.g. ``llama-3.3-70b-versatile``). It and ``feature`` are fixed after
    creation; together they are unique (409 ``KEY_TAKEN``)."""

    model_name: str = Field(max_length=MODEL_NAME_MAX)
    feature: AiFeature
    provider: str | None = Field(default=None, max_length=PROVIDER_MAX)
    status: AiModelStatus = AiModelStatus.active

    @field_validator("model_name")
    @classmethod
    def _name(cls, value: str) -> str:
        return _model_name(value)

    @field_validator("provider")
    @classmethod
    def _provider(cls, value: str | None) -> str | None:
        return clean_text(value, PROVIDER_MAX)


class AiModelUpdate(_Update):
    """``mark_audited: true`` sets ``last_audited_at`` to now."""

    NOT_NULL = ("status",)

    provider: str | None = Field(default=None, max_length=PROVIDER_MAX)
    status: AiModelStatus | None = None
    mark_audited: Literal[True] | None = None

    @field_validator("provider")
    @classmethod
    def _provider(cls, value: str | None) -> str | None:
        return clean_text(value, PROVIDER_MAX)


class AiUsage(BaseModel):
    calls: int
    input_tokens: int
    output_tokens: int


class AiModelRead(BaseModel):
    id: UUID
    model_name: str
    feature: AiFeature
    provider: str | None
    status: AiModelStatus
    last_audited_at: datetime | None
    # Calls and tokens of this model for this feature in the last 30 days.
    usage_30d: AiUsage
    updated_by: ModerationPersonRef | None
    created_at: datetime
    updated_at: datetime


class AiUnregisteredModel(BaseModel):
    """A model the code used in the last 30 days that is not registered."""

    model_name: str
    feature: str
    usage_30d: AiUsage


class AiModelPage(BaseModel):
    items: list[AiModelRead]
    total: int
    limit: int
    offset: int
    unregistered: list[AiUnregisteredModel]


# ------------------------------------------------------------------ reviews


class AiReviewCreate(AdminReasonRequest):
    """The subject must exist and be a stored AI output: a completed
    practice session, or a resume tailoring run of a resume that is not
    deleted (422 at ``subject_id`` otherwise). One open or in-review review
    per subject (409 ``INVALID_STATE``)."""

    subject_type: AiReviewSubject
    subject_id: UUID
    source: AiReviewSource
    category: str | None = Field(default=None, max_length=CATEGORY_MAX)
    rubric_version: str | None = Field(default=None, max_length=RUBRIC_MAX)
    disputed_dimension: str | None = Field(default=None, max_length=DIMENSION_MAX)

    @field_validator("category")
    @classmethod
    def _category(cls, value: str | None) -> str | None:
        return clean_text(value, CATEGORY_MAX)

    @field_validator("rubric_version")
    @classmethod
    def _rubric(cls, value: str | None) -> str | None:
        return clean_text(value, RUBRIC_MAX)

    @field_validator("disputed_dimension")
    @classmethod
    def _dimension(cls, value: str | None) -> str | None:
        return clean_text(value, DIMENSION_MAX)


class AiReviewDecide(AdminReasonRequest):
    decision: AiReviewDecision
    human_score: int = Field(ge=0, le=100)
    decision_notes: str = Field(max_length=NOTES_MAX)

    @field_validator("decision_notes")
    @classmethod
    def _notes(cls, value: str) -> str:
        return _required(value, NOTES_MAX)


class AiReviewRead(BaseModel):
    id: UUID
    feature: AiFeature
    category: str | None
    source: AiReviewSource
    subject_type: AiReviewSubject
    subject_id: UUID
    submitted_at: datetime
    sla_deadline: datetime
    # Computed: still waiting (open / in review) after the SLA deadline.
    is_overdue: bool
    status: AiReviewStatus
    rubric_version: str | None
    ai_score: int | None
    disputed_dimension: str | None
    requested_by: ModerationPersonRef | None
    reviewer: ModerationPersonRef | None
    human_score: int | None
    decision: AiReviewDecision | None
    decision_notes: str | None
    decided_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AiReviewDetail(AiReviewRead):
    history: list[AdminCaseHistoryItem]


class AiReviewCounts(BaseModel):
    open: int
    in_review: int
    resolved: int
    closed: int
    # Open or in review past the SLA deadline.
    overdue: int


class AiReviewPage(BaseModel):
    items: list[AiReviewRead]
    total: int
    limit: int
    offset: int
    counts: AiReviewCounts


class AiQualityOverview(BaseModel):
    waiting: int
    overdue: int
    # Median hours from submission to decision, reviews decided in the last
    # 30 days; null when none.
    median_turnaround_hours: float | None
    decided_30d: int
    overturned_30d: int
    # overturned / decided in the last 30 days, in percent; null when none.
    overturn_rate_30d: float | None


# ------------------------------------------------------------ subject (blinded)


class AiPracticeTurn(BaseModel):
    speaker: str
    content: str
    question_index: int | None


class AiPracticeOutput(BaseModel):
    title: str | None
    target_role: str | None
    focus_area: str | None
    difficulty: str
    score: int | None
    clarity: int | None
    structure: int | None
    empathy: int | None
    technical_rigor: int | None
    feedback: str | None
    duration_sec: int | None
    completed_at: datetime | None
    turns: list[AiPracticeTurn]


class AiTailorOutput(BaseModel):
    job_title: str | None
    resume_target_role: str | None
    matched_keywords: list[str]
    missing_keywords: list[str]
    suggestions: list[dict[str, Any]]
    created_at: datetime


class AiReviewSubjectView(BaseModel):
    review_id: UUID
    subject_type: AiReviewSubject
    feature: AiFeature
    practice: AiPracticeOutput | None
    tailor: AiTailorOutput | None
