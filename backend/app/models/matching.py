"""Matching rules and fairness metrics (Step 15n; schema.sql section 16).

``matching_rules``
    The registry of ranking weights and caps per surface (/admin/matching).
    A registry only (plan N2): the investor discover, job recommendation,
    mentor matching and job search code does not read these rows yet, so
    changing a weight here documents and plans the change; it does not
    re-rank anything.

``fairness_metrics``
    Fairness measurements recorded by staff (append-only). No job computes
    them yet; each row is what a person measured and when.

Read by analysts and above (``matching.read``), written by managers and
above (``matching.manage``). No deletes: pause a rule; a metric is never
changed, record a new measurement. Every write is audited.

Deviations from schema.sql (approved in the 15n plan):

``matching_rules``
- Added ``key`` (unique slug, fixed after creation) and ``kind`` (``weight``
  or ``cap``): the page has both ranking weights and exposure caps.
- ``surface`` is one of the four ranked surfaces that exist in the product.
- ``weight`` is a percentage 0-100 (schema.sql allowed any non-negative
  number with no unit).
- Added ``updated_by``; ``fairness_check`` capped at 200 characters.

``fairness_metrics``
- Added ``metric_key`` (slug) and ``label`` so a series of measurements of
  the same metric can be grouped; ``value`` + ``unit`` (percent or count,
  both or neither, a percent at most 100); ``note``; ``recorded_by``.
  ``surface`` is optional.
"""

import enum
import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, String, func
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

NAME_MAX = 200
RULE_DESCRIPTION_MAX = 2000
FAIRNESS_CHECK_MAX = 200
NOTE_MAX = 300


class MatchingSurface(enum.StrEnum):
    investor_discover = "investor_discover"
    job_recommendations = "job_recommendations"
    mentor_matching = "mentor_matching"
    job_search = "job_search"


class MatchingRuleKind(enum.StrEnum):
    weight = "weight"
    cap = "cap"


class MatchingRuleStatus(enum.StrEnum):
    active = "active"
    paused = "paused"
    draft = "draft"


class FairnessStatus(enum.StrEnum):
    ok = "ok"
    watch = "watch"
    breach = "breach"


class FairnessUnit(enum.StrEnum):
    percent = "percent"
    count_ = "count"  # trailing underscore: "count" would shadow str.count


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


def _key_check(column: str, name: str) -> CheckConstraint:
    # Length and lowercase only (SQLite has no regex); the API checks the
    # 15l KEY_PATTERN (app/models/platform_config.py).
    return CheckConstraint(
        f"length({column}) BETWEEN 2 AND 63 AND {column} = lower({column})", name=name
    )


class MatchingRule(Base):
    __tablename__ = "matching_rules"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    key: Mapped[str] = mapped_column(String(63), nullable=False)
    name: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    surface: Mapped[str] = mapped_column(String(32), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default=MatchingRuleKind.weight)
    weight: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=MatchingRuleStatus.draft
    )
    description: Mapped[str | None] = mapped_column(String(RULE_DESCRIPTION_MAX))
    fairness_check: Mapped[str | None] = mapped_column(String(FAIRNESS_CHECK_MAX))
    updated_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        _key_check("key", "matching_rule_key_valid"),
        CheckConstraint(f"surface IN ({_in(MatchingSurface)})", name="matching_rule_surface_valid"),
        CheckConstraint(f"kind IN ({_in(MatchingRuleKind)})", name="matching_rule_kind_valid"),
        CheckConstraint("weight >= 0 AND weight <= 100", name="matching_rule_weight_valid"),
        CheckConstraint(
            f"status IN ({_in(MatchingRuleStatus)})", name="matching_rule_status_valid"
        ),
        Index("matching_rules_key_key", "key", unique=True),
        Index("matching_rules_surface_idx", "surface", "status"),
    )


class FairnessMetric(Base):
    __tablename__ = "fairness_metrics"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    metric_key: Mapped[str] = mapped_column(String(63), nullable=False)
    label: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    surface: Mapped[str | None] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=FairnessStatus.ok)
    value: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    unit: Mapped[str | None] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(String(NOTE_MAX))
    measured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    recorded_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()

    __table_args__ = (
        _key_check("metric_key", "fairness_metric_key_valid"),
        CheckConstraint(
            f"surface IS NULL OR surface IN ({_in(MatchingSurface)})",
            name="fairness_metric_surface_valid",
        ),
        CheckConstraint(f"status IN ({_in(FairnessStatus)})", name="fairness_status_valid"),
        CheckConstraint(
            f"unit IS NULL OR unit IN ({_in(FairnessUnit)})", name="fairness_metric_unit_valid"
        ),
        CheckConstraint("(value IS NULL) = (unit IS NULL)", name="fairness_metric_value_has_unit"),
        CheckConstraint("value IS NULL OR value >= 0", name="fairness_metric_value_not_negative"),
        CheckConstraint(
            "unit IS NULL OR unit <> 'percent' OR value <= 100",
            name="fairness_metric_percent_valid",
        ),
        Index("fairness_metrics_key_idx", "metric_key", "measured_at"),
        Index("fairness_metrics_recent_idx", "measured_at"),
    )
