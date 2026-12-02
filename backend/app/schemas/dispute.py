"""Disputes (Step 15f): admin-only, strict inputs.

Server-owned fields (status ``resolved``, ``resolution_outcome``,
``resolved_*``, ``created_by``) never appear in an input; every input
forbids extra keys. Money is ``Decimal`` (at most 14 digits, 2 places),
never float. No escrow exists: resolving records an outcome only.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.appeal import DisputeContext, DisputeOutcome
from app.models.moderation import CaseStatus
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

TITLE_MAX = 200
DETAILS_MAX = 4000
RESOLUTION_MAX = 4000
CURRENCY_PATTERN = r"^[A-Z]{3}$"
_AMOUNT = Field(default=None, ge=0, le=Decimal("999999999999.99"), max_digits=14, decimal_places=2)

PartyType = Literal["user", "organization"]
DisputeWorkStatus = Literal[CaseStatus.open, CaseStatus.in_review, CaseStatus.awaiting_info]


def _title(value: str) -> str:
    cleaned = clean_text(value, TITLE_MAX)
    if cleaned is None or len(cleaned) < 3:
        raise ValueError("must be at least 3 characters")
    return cleaned


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PartyIn(_Strict):
    type: PartyType
    id: UUID


# --------------------------------------------------------------- inputs


class DisputeCreate(AdminReasonRequest):
    """Record a dispute. With a context, both parties must be the two sides
    of it (offer/hire: the employer organization and the candidate;
    mentorship/deliverable: the startup organization and the mentor)."""

    title: str = Field(min_length=3, max_length=TITLE_MAX)
    claimant: PartyIn
    respondent: PartyIn
    context_type: DisputeContext | None = None
    context_id: UUID | None = None
    amount: Decimal | None = _AMOUNT
    currency: str = Field(default="INR", pattern=CURRENCY_PATTERN)
    details: str | None = Field(default=None, max_length=DETAILS_MAX)
    deadline: date | None = None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        return _title(value)

    @field_validator("details")
    @classmethod
    def _details(cls, value: str | None) -> str | None:
        return clean_text(value, DETAILS_MAX)

    @model_validator(mode="after")
    def _shape(self) -> "DisputeCreate":
        if (self.context_type is None) != (self.context_id is None):
            raise ValueError("Give both context_type and context_id, or neither.")
        if self.claimant.type == self.respondent.type and self.claimant.id == self.respondent.id:
            raise ValueError("The claimant and the respondent must be different.")
        return self


class DisputeUpdate(AdminReasonRequest):
    """Change one or more fields. ``deadline: null`` clears it;
    ``assignee_id: null`` unassigns. Support staff may only take or drop
    the dispute themselves; anything else needs a manager."""

    title: str | None = Field(default=None, min_length=3, max_length=TITLE_MAX)
    status: DisputeWorkStatus | None = None
    deadline: date | None = None
    amount: Decimal | None = _AMOUNT
    currency: str | None = Field(default=None, pattern=CURRENCY_PATTERN)
    details: str | None = Field(default=None, max_length=DETAILS_MAX)
    assignee_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str | None) -> str | None:
        return _title(value) if value is not None else None

    @field_validator("details")
    @classmethod
    def _details(cls, value: str | None) -> str | None:
        return clean_text(value, DETAILS_MAX)

    @model_validator(mode="after")
    def _something(self) -> "DisputeUpdate":
        if not self.model_fields_set - {"reason"}:
            raise ValueError("Give at least one field to change.")
        for name in ("title", "status", "currency"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


class DisputeResolve(AdminReasonRequest):
    """Close the dispute with an outcome. ``resolution`` explains it (kept
    on the dispute); ``reason`` goes to the audit log. No money moves."""

    outcome: DisputeOutcome
    resolution: str = Field(min_length=3, max_length=RESOLUTION_MAX)

    @field_validator("resolution")
    @classmethod
    def _resolution(cls, value: str) -> str:
        cleaned = clean_text(value, RESOLUTION_MAX)
        if cleaned is None or len(cleaned) < 3:
            raise ValueError("must be at least 3 characters")
        return cleaned


# --------------------------------------------------------------- views


class PartyRef(BaseModel):
    """``name`` is null when the account or organization is gone."""

    type: PartyType
    id: UUID
    name: str | None
    email: str | None = None


class DisputeContextRef(BaseModel):
    type: DisputeContext
    id: UUID
    label: str | None


class AdminDisputeListItem(BaseModel):
    id: UUID
    title: str
    claimant: PartyRef | None
    respondent: PartyRef | None
    context: DisputeContextRef | None
    amount: Decimal | None
    currency: str
    status: CaseStatus
    deadline: date | None
    overdue: bool
    assigned_to: ModerationPersonRef | None
    resolution_outcome: DisputeOutcome | None
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AdminDisputeCounts(BaseModel):
    """Registry-wide totals (not affected by the list filters)."""

    total: int
    active: int
    overdue: int
    resolved: int


class AdminDisputePage(BaseModel):
    items: list[AdminDisputeListItem]
    total: int
    limit: int
    offset: int
    counts: AdminDisputeCounts


class AdminDisputeDetail(AdminDisputeListItem):
    details: str | None
    resolution: str | None
    resolved_by: ModerationPersonRef | None
    created_by: ModerationPersonRef | None
    history: list[AdminCaseHistoryItem]
