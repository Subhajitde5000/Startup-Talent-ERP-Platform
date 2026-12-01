"""Audit log schemas (Step 15b).

Request models use ``extra="forbid"``: every audit column, and on exports
``status``, ``requester_id``, ``approver_id``, ``decided_at``, ``file_id``,
``row_count`` and ``expires_at``, is server-controlled, so sending one is a
visible 422 instead of being silently dropped.
"""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.audit import (
    AuditAction,
    AuditActorRole,
    AuditCategory,
    AuditOutcome,
    AuditSourceApp,
    AuditTargetType,
    ExportStatus,
    IntegrityMode,
    IntegrityStatus,
)
from app.schemas.common import clean_text


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ------------------------------------------------------------------ events


class AuditEventRead(BaseModel):
    id: int
    created_at: datetime
    actor_id: UUID | None
    actor_role: AuditActorRole
    # Current display name of the actor (joined at read time; not stored).
    actor_name: str | None
    permission: str | None
    category: AuditCategory
    action: str
    target_type: str | None
    target_id: UUID | None
    target_field: str | None
    org_id: UUID | None
    case_id: UUID | None
    reason: str | None
    outcome: AuditOutcome
    source_app: AuditSourceApp
    source_route: str | None
    request_id: str | None


class AuditEventDetail(AuditEventRead):
    before_state: dict[str, Any] | None
    after_state: dict[str, Any] | None
    ip: str | None
    device: str | None
    session_id: UUID | None
    prev_hash: str
    row_hash: str


class AuditEventPage(BaseModel):
    items: list[AuditEventRead]
    total: int
    limit: int
    offset: int


# ------------------------------------------------------------------ integrity


class AuditIntegrityCheckCreate(_Strict):
    mode: IntegrityMode = IntegrityMode.incremental


class AuditIntegrityCheckRead(BaseModel):
    id: int
    mode: IntegrityMode
    status: IntegrityStatus
    from_id: int
    verified_through: int
    gap_count: int
    mismatch_count: int
    head_hash: str | None
    started_by: UUID | None
    source: Literal["admin", "cli"]
    checked_at: datetime


class AuditIntegrityCheckPage(BaseModel):
    items: list[AuditIntegrityCheckRead]
    total: int
    limit: int
    offset: int


class AuditSummary(BaseModel):
    since: datetime
    events_24h: int
    privileged_actions_24h: int
    denied_24h: int
    chain_head_id: int | None
    latest_integrity_check: AuditIntegrityCheckRead | None


# ------------------------------------------------------------------ exports


class AuditExportScope(_Strict):
    """The rows an export will contain. ``from`` and ``to`` are required."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    start: datetime = Field(alias="from")
    end: datetime = Field(alias="to")
    category: AuditCategory | None = None
    outcome: AuditOutcome | None = None
    action: AuditAction | None = None
    actor_id: UUID | None = None
    target_type: AuditTargetType | None = None
    target_id: UUID | None = None
    org_id: UUID | None = None
    q: str | None = Field(default=None, max_length=100)


class AuditExportCreate(_Strict):
    scope: AuditExportScope
    purpose: str = Field(min_length=10, max_length=500)
    format: Literal["csv"] = "csv"

    @field_validator("purpose")
    @classmethod
    def _purpose(cls, value: str) -> str:
        cleaned = clean_text(value, 500)
        if cleaned is None or len(cleaned) < 10:
            raise ValueError("must be at least 10 characters")
        return cleaned


class AuditExportApprove(_Strict):
    note: str | None = Field(default=None, max_length=500)

    @field_validator("note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        return clean_text(value, 500)


class AuditExportRead(BaseModel):
    id: UUID
    scope: dict[str, Any]
    purpose: str
    format: str
    status: ExportStatus
    requester_id: UUID
    requester_name: str | None
    approver_id: UUID | None
    approver_name: str | None
    decided_at: datetime | None
    decision_note: str | None
    row_count: int | None
    created_at: datetime
    updated_at: datetime
    expires_at: datetime | None
    # Computed for the signed-in admin from the row's real state.
    can_decide: bool
    can_download: bool


class AuditExportPage(BaseModel):
    items: list[AuditExportRead]
    total: int
    limit: int
    offset: int


class AuditExportDownload(BaseModel):
    url: str
    expires_in: int
    file_name: str
