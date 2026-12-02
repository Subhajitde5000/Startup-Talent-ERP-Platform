"""Fraud detections and security alerts (Step 15g, part 2).

Differences from ``database/schema.sql`` (approved in the 15g plan):

``fraud_detections``
- ``threat_type`` free text -> fixed list (``ThreatType``); ``target_type``
  uses the 15e moderation targets plus null (a cluster, an endpoint);
  ``target_label`` at most 200.
- ``risk_score`` 0-100 (CHECK, the ``score_100`` domain); ``signals``
  text[] -> JSON list of short strings; ``automated_action`` holds a
  ``policy_action``.
- ``status`` is ``open`` / ``in_review`` / ``resolved`` (the subset of
  ``case_status`` a detection uses).
- Added ``outcome`` (``confirmed`` / ``false_positive``), ``review_note``
  and ``case_id`` (the 15e case a confirmed detection opened or joined).
  CHECK: resolved <=> outcome and ``reviewed_at`` are set.
- Target, score, signals and automated action are written by the detector
  only; no API input can set them. No detector exists yet (D13): rows come
  from a later engine.

``security_alerts``
- ``alert_type`` free text -> fixed list (``AlertType``); ``ip`` inet ->
  String(45) (IPv6 text, SQLite runs the tests).
- Added ``resolved_by``, ``status_reason`` (why staff changed it),
  ``occurrences`` and ``last_seen_at``: a repeat of an open or acknowledged
  alert of the same type for the same user is counted on that alert
  instead of adding a row.
- ``summary`` at most 200, ``detail`` text.
- Partial index for the open queue kept (status not resolved / dismissed).
"""

import enum
import uuid
from datetime import datetime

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
from app.models.moderation import ModerationTarget, SeverityLevel
from app.models.policy import PolicyAction


class ThreatType(enum.StrEnum):
    synthetic_identity = "synthetic_identity"
    account_takeover = "account_takeover"
    credential_stuffing = "credential_stuffing"
    forged_document = "forged_document"
    payment_fraud = "payment_fraud"
    fake_funding = "fake_funding"
    scam_job = "scam_job"
    referral_abuse = "referral_abuse"
    location_spoofing = "location_spoofing"
    other = "other"


class DetectionStatus(enum.StrEnum):
    open = "open"
    in_review = "in_review"
    resolved = "resolved"


class DetectionOutcome(enum.StrEnum):
    confirmed = "confirmed"
    false_positive = "false_positive"


class AlertType(enum.StrEnum):
    refresh_token_reuse = "refresh_token_reuse"
    admin_refresh_token_reuse = "admin_refresh_token_reuse"
    brute_force = "brute_force"
    impossible_travel = "impossible_travel"
    other = "other"


class AlertStatus(enum.StrEnum):
    open = "open"
    acknowledged = "acknowledged"
    resolved = "resolved"
    false_positive = "false_positive"


ALERT_ACTIVE: tuple[AlertStatus, ...] = (AlertStatus.open, AlertStatus.acknowledged)
SIGNALS_MAX = 20
SIGNAL_MAX_LEN = 200


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


class FraudDetection(Base):
    __tablename__ = "fraud_detections"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    threat_type: Mapped[str] = mapped_column(String(32), nullable=False)
    target_type: Mapped[str | None] = mapped_column(String(16))
    target_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    target_label: Mapped[str | None] = mapped_column(String(200))
    risk_score: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    signals: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    automated_action: Mapped[str | None] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=DetectionStatus.open)
    outcome: Mapped[str | None] = mapped_column(String(16))
    review_note: Mapped[str | None] = mapped_column(Text)
    case_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("moderation_cases.id", ondelete="SET NULL")
    )
    detected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"threat_type IN ({_in(ThreatType)})", name="fraud_threat_type_valid"),
        CheckConstraint(
            f"target_type IS NULL OR target_type IN ({_in(ModerationTarget)})",
            name="fraud_target_type_valid",
        ),
        CheckConstraint("(target_type IS NULL) = (target_id IS NULL)", name="fraud_target_pair"),
        CheckConstraint("risk_score BETWEEN 0 AND 100", name="fraud_risk_score_valid"),
        CheckConstraint(
            f"automated_action IS NULL OR automated_action IN ({_in(PolicyAction)})",
            name="fraud_action_valid",
        ),
        CheckConstraint(f"status IN ({_in(DetectionStatus)})", name="fraud_status_valid"),
        CheckConstraint(
            f"outcome IS NULL OR outcome IN ({_in(DetectionOutcome)})",
            name="fraud_outcome_valid",
        ),
        CheckConstraint(
            "(status = 'resolved') = (outcome IS NOT NULL AND reviewed_at IS NOT NULL)",
            name="fraud_resolved",
        ),
        Index("fraud_detections_queue_idx", "status", risk_score.desc()),
        Index("fraud_detections_target_idx", "target_type", "target_id"),
    )


class SecurityAlert(Base):
    __tablename__ = "security_alerts"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    alert_type: Mapped[str] = mapped_column(String(32), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SeverityLevel.medium)
    summary: Mapped[str] = mapped_column(String(200), nullable=False)
    detail: Mapped[str | None] = mapped_column(Text)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    ip: Mapped[str | None] = mapped_column(String(45))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=AlertStatus.open)
    status_reason: Mapped[str | None] = mapped_column(Text)
    occurrences: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"alert_type IN ({_in(AlertType)})", name="security_alert_type_valid"),
        CheckConstraint(
            f"severity IN ({_in(SeverityLevel)})", name="security_alert_severity_valid"
        ),
        CheckConstraint(f"status IN ({_in(AlertStatus)})", name="security_alert_status_valid"),
        CheckConstraint("occurrences >= 1", name="security_alert_occurrences_valid"),
        Index(
            "security_alerts_open_idx",
            "status",
            "severity",
            sqlite_where=text("status IN ('open','acknowledged')"),
            postgresql_where=text("status IN ('open','acknowledged')"),
        ),
        Index("security_alerts_dedupe_idx", "alert_type", "user_id", "status"),
    )
