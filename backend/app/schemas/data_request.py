"""Data requests (Step 15i): admin queue, strict inputs.

Server-owned fields (``received_at``, ``fulfilled_at``,
``records_identified``, the initial ``status``, the rights-request
deadline) never appear in an input; every input forbids extra keys.
Closing records a decision only: nothing is exported or erased here (plan
I4; erasure is the 15c delete-user action, export packages are Step 17).
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.profile import CasePriority, DataRequestStatus, DataRequestType
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

AUTHORITY_MAX = 160
LABEL_MAX = 320
SCOPE_MAX = 4000
NOTE_MAX = 2000
SCOPE_PREVIEW = 300

RequestKind = Literal["rights", "authority"]
WorkStatus = Literal[
    DataRequestStatus.received, DataRequestStatus.verifying, DataRequestStatus.in_progress
]
CloseOutcome = Literal[
    DataRequestStatus.fulfilled, DataRequestStatus.rejected, DataRequestStatus.expired
]


class _Fields(AdminReasonRequest):
    @field_validator("authority", check_fields=False)
    @classmethod
    def _authority(cls, value: str | None) -> str | None:
        return clean_text(value, AUTHORITY_MAX)

    @field_validator("data_subject_label", check_fields=False)
    @classmethod
    def _label(cls, value: str | None) -> str | None:
        return clean_text(value, LABEL_MAX)

    @field_validator("scope", check_fields=False)
    @classmethod
    def _scope(cls, value: str | None) -> str | None:
        return clean_text(value, SCOPE_MAX)


class DataRequestCreate(_Fields):
    """Record a request received outside the product (email, letter,
    notice). A data subject is a linked account (``data_subject_id``), a
    free-text label (who or what it is about), or both.

    Rights requests are due ``DATA_REQUEST_DUE_DAYS`` after receipt (set by
    the server). Authority requests (manager only) need ``authority`` and
    the ``due_at`` from the notice."""

    request_type: DataRequestType
    authority: str | None = Field(default=None, max_length=AUTHORITY_MAX)
    data_subject_id: UUID | None = None
    data_subject_label: str | None = Field(default=None, max_length=LABEL_MAX)
    scope: str | None = Field(default=None, max_length=SCOPE_MAX)
    priority: CasePriority = CasePriority.normal
    due_at: datetime | None = None

    @model_validator(mode="after")
    def _subject(self) -> "DataRequestCreate":
        if self.data_subject_id is None and self.data_subject_label is None:
            raise ValueError("Give data_subject_id, data_subject_label or both.")
        return self


class DataRequestUpdate(_Fields):
    """Change one or more fields. ``assignee_id: null`` releases it.
    Support staff may take or release a request themselves and work it;
    changing ``due_at`` or assigning someone else needs a manager."""

    status: WorkStatus | None = None
    priority: CasePriority | None = None
    authority: str | None = Field(default=None, max_length=AUTHORITY_MAX)
    data_subject_id: UUID | None = None
    data_subject_label: str | None = Field(default=None, max_length=LABEL_MAX)
    scope: str | None = Field(default=None, max_length=SCOPE_MAX)
    due_at: datetime | None = None
    assignee_id: UUID | None = None

    @model_validator(mode="after")
    def _something(self) -> "DataRequestUpdate":
        if not self.model_fields_set - {"reason"}:
            raise ValueError("Give at least one field to change.")
        for name in ("status", "priority", "due_at"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


class DataRequestClose(AdminReasonRequest):
    """Close with an outcome (manager). ``note`` is required for
    ``rejected`` / ``expired`` (why) and kept on the request."""

    outcome: CloseOutcome
    note: str | None = Field(default=None, max_length=NOTE_MAX)

    @field_validator("note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        return clean_text(value, NOTE_MAX)

    @model_validator(mode="after")
    def _needs_note(self) -> "DataRequestClose":
        if self.outcome != DataRequestStatus.fulfilled and not self.note:
            raise ValueError("Give a note explaining why the request is rejected or expired.")
        return self


# --------------------------------------------------------------- views


class DataSubjectRef(BaseModel):
    """The linked account; names are null when it is gone."""

    id: UUID
    display_name: str | None
    email: str | None
    deleted: bool


class AdminDataRequestListItem(BaseModel):
    id: UUID
    request_type: DataRequestType
    kind: RequestKind
    authority: str | None
    data_subject: DataSubjectRef | None
    data_subject_label: str | None
    scope_preview: str | None = Field(description=f"Scope, at most {SCOPE_PREVIEW} characters.")
    status: DataRequestStatus
    priority: CasePriority
    received_at: datetime
    due_at: datetime
    overdue: bool
    days_left: int | None = Field(description="Whole days to the deadline; null once closed.")
    fulfilled_at: datetime | None
    records_identified: int
    assigned_to: ModerationPersonRef | None
    updated_at: datetime


class AdminDataRequestCounts(BaseModel):
    """Queue-wide totals (not affected by the list filters)."""

    open: int
    overdue: int
    due_within_7_days: int
    authority_open: int
    unassigned: int
    closed_last_30_days: int


class AdminDataRequestPage(BaseModel):
    items: list[AdminDataRequestListItem]
    total: int
    limit: int
    offset: int
    counts: AdminDataRequestCounts


class RecordArea(BaseModel):
    area: str
    label: str
    count: int


class RecordInventory(BaseModel):
    """Live counts of what the platform holds about the linked account
    (plan I4). ``total`` is what ``records_identified`` snapshots."""

    areas: list[RecordArea]
    total: int


class AdminDataRequestDetail(AdminDataRequestListItem):
    scope: str | None
    rejection_reason: str | None
    inventory: RecordInventory | None
    history: list[AdminCaseHistoryItem]
