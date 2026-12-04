"""Admin opportunities (Step 15n): request and response bodies.

Server-owned fields (``id``, ``reference``, ``created_by``, ``created_at``,
``updated_at``, ``is_expired``) are never accepted: every request model
forbids extra fields, so sending one is a 422.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import AfterValidator, BaseModel, Field, field_validator

from app.models.opportunities import (
    DESCRIPTION_MAX,
    NAME_MAX,
    PROVIDER_MAX,
    SUMMARY_MAX,
    URL_MAX,
    OpportunityCategory,
    OpportunityStatus,
    VerificationSource,
)
from app.models.startup import StartupStage
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.compliance import _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

Stages = Annotated[list[StartupStage], Field(min_length=1, max_length=len(StartupStage))]
# Quantized so the audit row, the response and the stored value read the same.
Amount = Annotated[
    Decimal,
    Field(ge=0, max_digits=14, decimal_places=2),
    AfterValidator(lambda v: v.quantize(Decimal("0.01"))),
]
Currency = Annotated[str, Field(min_length=3, max_length=3, pattern=r"^[A-Z]{3}$")]
# A new listing starts as a draft or goes straight to review; going live is
# a manager's separate step.
NewStatus = Literal[OpportunityStatus.draft, OpportunityStatus.under_review]


def https_url(value: str | None, limit: int) -> str | None:
    """Blank -> None; otherwise an absolute https:// link with a host."""
    cleaned = clean_text(value, limit)
    if cleaned is None:
        return None
    parts = urlsplit(cleaned)
    if parts.scheme != "https" or not parts.hostname or any(c.isspace() for c in cleaned):
        raise ValueError("must be an https:// link")
    return cleaned


class _OpportunityFields(AdminReasonRequest):
    @field_validator("name", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("support_summary", check_fields=False)
    @classmethod
    def _summary(cls, value: str | None) -> str | None:
        return _required(value, SUMMARY_MAX) if value is not None else None

    @field_validator("provider", check_fields=False)
    @classmethod
    def _provider(cls, value: str | None) -> str | None:
        return clean_text(value, PROVIDER_MAX)

    @field_validator("description", check_fields=False)
    @classmethod
    def _description(cls, value: str | None) -> str | None:
        return clean_text(value, DESCRIPTION_MAX)

    @field_validator("url", check_fields=False)
    @classmethod
    def _url(cls, value: str | None) -> str | None:
        return https_url(value, URL_MAX)

    @field_validator("stages", check_fields=False)
    @classmethod
    def _stages(cls, value: list[StartupStage] | None) -> list[StartupStage] | None:
        if value is None:
            return None
        if len(set(value)) != len(value):
            raise ValueError("each stage at most once")
        return value


class OpportunityCreate(_OpportunityFields):
    """The deadline, when given, must not be in the past (checked by the
    service against today's date)."""

    name: str = Field(max_length=NAME_MAX)
    category: OpportunityCategory
    provider: str | None = Field(default=None, max_length=PROVIDER_MAX)
    support_summary: str = Field(max_length=SUMMARY_MAX)
    grant_amount: Amount | None = None
    currency: Currency = "INR"
    stages: Stages
    deadline: date | None = None
    verification_source: VerificationSource
    url: str | None = Field(default=None, max_length=URL_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    status: NewStatus = OpportunityStatus.draft


class OpportunityUpdate(_OpportunityFields, _Update):
    """Moving to active / paused / archived, or editing a listing that is
    active or paused, needs a manager. Archived is final."""

    NOT_NULL = (
        "name",
        "category",
        "support_summary",
        "currency",
        "stages",
        "verification_source",
        "status",
    )

    name: str | None = Field(default=None, max_length=NAME_MAX)
    category: OpportunityCategory | None = None
    provider: str | None = Field(default=None, max_length=PROVIDER_MAX)
    support_summary: str | None = Field(default=None, max_length=SUMMARY_MAX)
    grant_amount: Amount | None = None
    currency: Currency | None = None
    stages: Stages | None = None
    deadline: date | None = None
    verification_source: VerificationSource | None = None
    url: str | None = Field(default=None, max_length=URL_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    status: OpportunityStatus | None = None


class OpportunityRead(BaseModel):
    id: UUID
    reference: str
    name: str
    category: OpportunityCategory
    provider: str | None
    support_summary: str
    grant_amount: Decimal | None
    currency: str
    stages: list[StartupStage]
    deadline: date | None
    verification_source: VerificationSource
    url: str | None
    description: str | None
    status: OpportunityStatus
    # Computed: the deadline has passed (today in UTC). Not stored.
    is_expired: bool
    created_by: ModerationPersonRef | None
    created_at: datetime
    updated_at: datetime


class OpportunityDetail(OpportunityRead):
    history: list[AdminCaseHistoryItem]


class OpportunityCounts(BaseModel):
    draft: int
    under_review: int
    active: int
    paused: int
    archived: int
    # Active listings whose deadline has passed (also counted in ``active``).
    expired: int


class OpportunityPage(BaseModel):
    items: list[OpportunityRead]
    total: int
    limit: int
    offset: int
    counts: OpportunityCounts
