"""Consent notices and decisions (Step 15i), strict inputs.

Server-owned fields (``status`` on create, ``published_at``,
``last_audited_at``, the opt-in figures; for decisions ``user_id``, ``ip``,
``user_agent``, ``accepted_at``) never appear in an input; every input
forbids extra keys.
"""

from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.consent import ConsentStatus
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text

KEY_PATTERN = r"^[a-z][a-z0-9_]{1,63}$"
VERSION_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$"
LANGUAGE_PATTERN = r"^[a-z]{2,3}(-[A-Z]{2})?$"
TITLE_MAX = 200
BODY_MAX = 50000


def _title(value: str) -> str:
    cleaned = clean_text(value, TITLE_MAX)
    if cleaned is None or len(cleaned) < 3:
        raise ValueError("must be at least 3 characters")
    return cleaned


class ConsentRecordCreate(AdminReasonRequest):
    """A new draft version. Publish it with ``PATCH {status: active}``."""

    key: str = Field(pattern=KEY_PATTERN)
    title: str = Field(min_length=3, max_length=TITLE_MAX)
    version: str = Field(pattern=VERSION_PATTERN)
    language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    body: str | None = Field(default=None, max_length=BODY_MAX)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        return _title(value)

    @field_validator("body")
    @classmethod
    def _body(cls, value: str | None) -> str | None:
        return clean_text(value, BODY_MAX)


class ConsentRecordUpdate(AdminReasonRequest):
    """Edit a draft, publish it (``status: active``; retires the active
    version with the same key and language), retire a version, or record
    an audit (``mark_audited: true``, active notices only). An active or
    retired notice's text never changes."""

    key: str | None = Field(default=None, pattern=KEY_PATTERN)
    title: str | None = Field(default=None, min_length=3, max_length=TITLE_MAX)
    version: str | None = Field(default=None, pattern=VERSION_PATTERN)
    language: str | None = Field(default=None, pattern=LANGUAGE_PATTERN)
    body: str | None = Field(default=None, max_length=BODY_MAX)
    status: Literal[ConsentStatus.active, ConsentStatus.retired] | None = None
    mark_audited: Literal[True] | None = None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str | None) -> str | None:
        return _title(value) if value is not None else None

    @field_validator("body")
    @classmethod
    def _body(cls, value: str | None) -> str | None:
        return clean_text(value, BODY_MAX)

    @model_validator(mode="after")
    def _something(self) -> "ConsentRecordUpdate":
        if not self.model_fields_set - {"reason"}:
            raise ValueError("Give at least one field to change.")
        for name in ("key", "title", "version", "language", "status", "mark_audited"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


class ConsentDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    accepted: bool


# --------------------------------------------------------------- admin views


class ConsentStats(BaseModel):
    """From each user's latest decision on this version. ``opt_in_rate`` is
    a percentage (2 decimals), null when nobody decided yet."""

    accepted: int
    withdrawn: int
    decided: int
    opt_in_rate: Decimal | None


class AdminConsentRecordItem(BaseModel):
    id: UUID
    key: str
    title: str
    version: str
    language: str
    status: ConsentStatus
    published_at: datetime | None
    last_audited_at: datetime | None
    stats: ConsentStats
    created_at: datetime
    updated_at: datetime


class AdminConsentRecordPage(BaseModel):
    items: list[AdminConsentRecordItem]
    total: int
    limit: int
    offset: int


class AdminConsentRecordDetail(AdminConsentRecordItem):
    body: str | None


# --------------------------------------------------------------- user views


class MyConsentDecision(BaseModel):
    accepted: bool
    decided_at: datetime


class MyConsentItem(BaseModel):
    """An active notice and my latest decision on this exact version
    (``decision: null`` = not decided yet, e.g. after a new version)."""

    id: UUID
    key: str
    title: str
    version: str
    language: str
    body: str | None
    published_at: datetime | None
    decision: MyConsentDecision | None


class MyConsentList(BaseModel):
    items: list[MyConsentItem]
