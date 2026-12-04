"""Admin matching rules and fairness metrics (Step 15n).

Server-owned fields (``id``, ``updated_by``, ``recorded_by``,
``created_at``, ``updated_at``) are never accepted: every request model
forbids extra fields. A rule's ``key`` is fixed after creation.
"""

from datetime import datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    Field,
    field_validator,
    model_validator,
)

from app.models.matching import (
    FAIRNESS_CHECK_MAX,
    NAME_MAX,
    NOTE_MAX,
    RULE_DESCRIPTION_MAX,
    FairnessStatus,
    FairnessUnit,
    MatchingRuleKind,
    MatchingRuleStatus,
    MatchingSurface,
)
from app.schemas.admin import AdminReasonRequest, _Strict
from app.schemas.common import clean_text
from app.schemas.compliance import _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef
from app.schemas.platform_config import ConfigKey

# Quantized so the audit row, the response and the stored value read the same.
Weight = Annotated[
    Decimal,
    Field(ge=0, le=100, max_digits=5, decimal_places=2),
    AfterValidator(lambda v: v.quantize(Decimal("0.01"))),
]
MetricValue = Annotated[
    Decimal,
    Field(ge=0, max_digits=14, decimal_places=4),
    AfterValidator(lambda v: v.quantize(Decimal("0.0001"))),
]
MAX_CALIBRATION = 50

# ------------------------------------------------------------ matching rules


class _RuleFields(AdminReasonRequest):
    @field_validator("name", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("description", check_fields=False)
    @classmethod
    def _description(cls, value: str | None) -> str | None:
        return clean_text(value, RULE_DESCRIPTION_MAX)

    @field_validator("fairness_check", check_fields=False)
    @classmethod
    def _fairness(cls, value: str | None) -> str | None:
        return clean_text(value, FAIRNESS_CHECK_MAX)


class MatchingRuleCreate(_RuleFields):
    key: ConfigKey
    name: str = Field(max_length=NAME_MAX)
    surface: MatchingSurface
    kind: MatchingRuleKind = MatchingRuleKind.weight
    weight: Weight
    status: MatchingRuleStatus = MatchingRuleStatus.draft
    description: str | None = Field(default=None, max_length=RULE_DESCRIPTION_MAX)
    fairness_check: str | None = Field(default=None, max_length=FAIRNESS_CHECK_MAX)


class MatchingRuleUpdate(_RuleFields, _Update):
    NOT_NULL = ("name", "surface", "kind", "weight", "status")

    name: str | None = Field(default=None, max_length=NAME_MAX)
    surface: MatchingSurface | None = None
    kind: MatchingRuleKind | None = None
    weight: Weight | None = None
    status: MatchingRuleStatus | None = None
    description: str | None = Field(default=None, max_length=RULE_DESCRIPTION_MAX)
    fairness_check: str | None = Field(default=None, max_length=FAIRNESS_CHECK_MAX)


class MatchingCalibrationItem(_Strict):
    id: UUID
    weight: Weight


class MatchingCalibration(AdminReasonRequest):
    """New weights for several rules at once: all or nothing, one audit row
    per rule that changes. Rules whose weight is already the given one are
    left alone; if none changes it is a 409."""

    rules: list[MatchingCalibrationItem] = Field(min_length=1, max_length=MAX_CALIBRATION)

    @field_validator("rules")
    @classmethod
    def _unique(cls, value: list[MatchingCalibrationItem]) -> list[MatchingCalibrationItem]:
        if len({item.id for item in value}) != len(value):
            raise ValueError("each rule at most once")
        return value


class MatchingRuleRead(BaseModel):
    id: UUID
    key: str
    name: str
    surface: MatchingSurface
    kind: MatchingRuleKind
    weight: Decimal
    status: MatchingRuleStatus
    description: str | None
    fairness_check: str | None
    updated_by: ModerationPersonRef | None
    created_at: datetime
    updated_at: datetime


class MatchingRuleDetail(MatchingRuleRead):
    history: list[AdminCaseHistoryItem]


class MatchingRuleCounts(BaseModel):
    active: int
    paused: int
    draft: int


class MatchingRulePage(BaseModel):
    items: list[MatchingRuleRead]
    total: int
    limit: int
    offset: int
    counts: MatchingRuleCounts


class MatchingCalibrationResult(BaseModel):
    items: list[MatchingRuleRead]
    changed: int


# ------------------------------------------------------------ fairness metrics


class FairnessMetricCreate(AdminReasonRequest):
    """``value`` and ``unit`` go together; a percent is at most 100.
    ``measured_at`` defaults to now and cannot be in the future."""

    metric_key: ConfigKey
    label: str = Field(max_length=NAME_MAX)
    surface: MatchingSurface | None = None
    status: FairnessStatus = FairnessStatus.ok
    value: MetricValue | None = None
    unit: FairnessUnit | None = None
    note: str | None = Field(default=None, max_length=NOTE_MAX)
    measured_at: AwareDatetime | None = None

    @field_validator("label")
    @classmethod
    def _label(cls, value: str) -> str:
        return _required(value, NAME_MAX)

    @field_validator("note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        return clean_text(value, NOTE_MAX)

    @model_validator(mode="after")
    def _value_unit(self) -> "FairnessMetricCreate":
        if (self.value is None) != (self.unit is None):
            raise ValueError("Give value and unit together, or neither.")
        if self.unit == FairnessUnit.percent and self.value is not None and self.value > 100:
            raise ValueError("A percent value is at most 100.")
        return self


class FairnessMetricRead(BaseModel):
    id: UUID
    metric_key: str
    label: str
    surface: MatchingSurface | None
    status: FairnessStatus
    value: Decimal | None
    unit: FairnessUnit | None
    note: str | None
    measured_at: datetime
    recorded_by: ModerationPersonRef | None
    created_at: datetime


class FairnessMetricPage(BaseModel):
    """``items``: measurements newest first (filtered, paged). ``latest``:
    the newest measurement of every metric (same filters, not paged)."""

    items: list[FairnessMetricRead]
    total: int
    limit: int
    offset: int
    latest: list[FairnessMetricRead]
