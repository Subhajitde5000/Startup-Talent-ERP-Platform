"""AI quality (Step 15o; schema.sql section 16).

``ai_models``
    The registry of the AI models behind each AI feature (interview practice
    turns, practice scoring, resume tailoring): provider, status and when a
    person last audited it. Reads add the last 30 days of calls and tokens
    from ``ai_usage_events`` (Step 7o).

``ai_reviews``
    The human review queue for AI outputs: a practice session's score or a
    resume tailoring run. Staff open a review (from a user's appeal, an
    escalation or a QA sample), a manager claims it, looks at the blinded
    output and records a decision with a human score. The opener cannot
    claim or decide it. A decision is recorded only: it does not change the
    user's score and nobody is notified (plan O3).

Read by analysts and above (``ai_quality.read``; the output under review
only by managers, ``ai_quality.review``, and every look is audited as
sensitive access). Reviews are opened by support and above
(``ai_quality.open``); claimed, decided and closed by managers and above
(``ai_quality.review``). Models are added and changed by managers and above
(``ai_quality.models.manage``). No deletes. Every write is audited.

Deviations from schema.sql (approved in the 15o plan):

``ai_models``
- ``surface`` became ``feature``: one of the AI features that exist
  (``practice_turn``, ``practice_score``, ``resume_tailor``), the same names
  ``ai_usage_events.feature`` uses, so usage can be joined. Unique on
  ``(model_name, feature)`` as before.
- ``last_audited_at`` is set by the server ("mark audited"), never sent.
- Added ``updated_by``; ``model_name`` capped at 128 (as
  ``ai_usage_events.model``), ``provider`` at 100.

``ai_reviews``
- ``subject_type moderation_target`` became ``practice_session`` /
  ``resume_ats_run``: the only stored AI outputs. ``subject_id`` is
  required. Only completed sessions and tailoring runs (not the rule-based
  ATS check) of a resume that is not deleted can be reviewed.
- ``feature`` is derived from the subject and ``ai_score`` copied from it
  by the server (a tailoring run has no score).
- ``source`` is ``user_appeal`` / ``escalation`` / ``qa_sample``.
- ``status`` is open / in_review / resolved / closed (``case_status``
  without ``dismissed``: closing without a decision is ``closed``).
- ``sla_deadline`` is set by the server: 5 business days after submission.
- ``decision`` is ``confirm`` / ``overturn`` / ``recalibrate``; added
  ``human_score`` (0-100) and ``decision_notes``.
- One open or in-review review per subject (partial unique index).
- ``category``, ``rubric_version`` and ``disputed_dimension`` capped.
"""

import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

MODEL_NAME_MAX = 128
PROVIDER_MAX = 100
CATEGORY_MAX = 120
RUBRIC_MAX = 64
DIMENSION_MAX = 200
NOTES_MAX = 2000
SLA_BUSINESS_DAYS = 5


class AiFeature(enum.StrEnum):
    practice_turn = "practice_turn"
    practice_score = "practice_score"
    resume_tailor = "resume_tailor"


class AiModelStatus(enum.StrEnum):
    active = "active"
    degraded = "degraded"
    disabled = "disabled"
    retired = "retired"


class AiReviewSubject(enum.StrEnum):
    practice_session = "practice_session"
    resume_ats_run = "resume_ats_run"


class AiReviewSource(enum.StrEnum):
    user_appeal = "user_appeal"
    escalation = "escalation"
    qa_sample = "qa_sample"


class AiReviewStatus(enum.StrEnum):
    open = "open"
    in_review = "in_review"
    resolved = "resolved"
    closed = "closed"


AI_REVIEW_WAITING = (AiReviewStatus.open, AiReviewStatus.in_review)


class AiReviewDecision(enum.StrEnum):
    confirm = "confirm"
    overturn = "overturn"
    recalibrate = "recalibrate"


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


def _admin_fk() -> Mapped[uuid.UUID | None]:
    return mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


_WAITING_SQL = "status IN ('open','in_review')"


class AiModel(Base):
    __tablename__ = "ai_models"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    model_name: Mapped[str] = mapped_column(String(MODEL_NAME_MAX), nullable=False)
    feature: Mapped[str] = mapped_column(String(32), nullable=False)
    provider: Mapped[str | None] = mapped_column(String(PROVIDER_MAX))
    last_audited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=AiModelStatus.active)
    updated_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"feature IN ({_in(AiFeature)})", name="ai_model_feature_valid"),
        CheckConstraint(f"status IN ({_in(AiModelStatus)})", name="ai_model_status_valid"),
        CheckConstraint("length(model_name) >= 2", name="ai_model_name_valid"),
        Index("ai_models_key", "model_name", "feature", unique=True),
    )


class AiReview(Base):
    __tablename__ = "ai_reviews"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    feature: Mapped[str] = mapped_column(String(32), nullable=False)
    category: Mapped[str | None] = mapped_column(String(CATEGORY_MAX))
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    requested_by: Mapped[uuid.UUID | None] = _admin_fk()
    subject_type: Mapped[str] = mapped_column(String(32), nullable=False)
    subject_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    sla_deadline: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=AiReviewStatus.open)
    rubric_version: Mapped[str | None] = mapped_column(String(RUBRIC_MAX))
    ai_score: Mapped[int | None] = mapped_column(SmallInteger)
    disputed_dimension: Mapped[str | None] = mapped_column(String(DIMENSION_MAX))
    reviewer_id: Mapped[uuid.UUID | None] = _admin_fk()
    human_score: Mapped[int | None] = mapped_column(SmallInteger)
    decision: Mapped[str | None] = mapped_column(String(16))
    decision_notes: Mapped[str | None] = mapped_column(String(NOTES_MAX))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"feature IN ({_in(AiFeature)})", name="ai_review_feature_valid"),
        CheckConstraint(f"source IN ({_in(AiReviewSource)})", name="ai_review_source_valid"),
        CheckConstraint(
            f"subject_type IN ({_in(AiReviewSubject)})", name="ai_review_subject_valid"
        ),
        CheckConstraint(f"status IN ({_in(AiReviewStatus)})", name="ai_review_status_valid"),
        CheckConstraint(
            f"decision IS NULL OR decision IN ({_in(AiReviewDecision)})",
            name="ai_review_decision_valid",
        ),
        CheckConstraint(
            "ai_score IS NULL OR (ai_score >= 0 AND ai_score <= 100)",
            name="ai_review_ai_score_valid",
        ),
        CheckConstraint(
            "human_score IS NULL OR (human_score >= 0 AND human_score <= 100)",
            name="ai_review_human_score_valid",
        ),
        # A resolved review has its decision; nothing else has one.
        CheckConstraint(
            "(status = 'resolved') = (decision IS NOT NULL AND decided_at IS NOT NULL "
            "AND human_score IS NOT NULL)",
            name="ai_review_decided",
        ),
        CheckConstraint("sla_deadline > submitted_at", name="ai_review_sla_after_submit"),
        Index("ai_reviews_queue_idx", "status", "sla_deadline"),
        Index(
            "ai_reviews_one_waiting",
            "subject_type",
            "subject_id",
            unique=True,
            postgresql_where=text(_WAITING_SQL),
            sqlite_where=text(_WAITING_SQL),
        ),
        Index("ai_reviews_decided_idx", "decided_at"),
    )
