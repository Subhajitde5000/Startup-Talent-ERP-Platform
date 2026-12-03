"""Integrations (Step 15m): strict inputs and views.

Server-owned fields (ids, timestamps, the computed ``rotation_state``) never
appear in an input; ``provider_key`` and a webhook's ``provider_id`` are
fixed after creation. Every input forbids extra keys and needs a reason
(3-500 characters). ``secret_ref`` is write-only: reads return
``secret_ref_set``.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.integrations import (
    ENDPOINT_PATH_PATTERN,
    FALLBACK_MAX,
    NAME_MAX,
    PATH_MAX,
    SECRET_REF_MAX,
    SECRET_REF_PATTERN,
    IntegrationCategory,
    ProviderStatus,
    SignatureScheme,
    WebhookStatus,
)
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.compliance import _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem
from app.schemas.platform_config import ConfigKey

RotationState = Literal["none", "current", "due_soon", "overdue"]
Percent = Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)]
EndpointPath = Annotated[
    str, Field(min_length=11, max_length=PATH_MAX, pattern=ENDPOINT_PATH_PATTERN)
]
SecretRef = Annotated[
    str, Field(min_length=3, max_length=SECRET_REF_MAX, pattern=SECRET_REF_PATTERN)
]
LatencyMs = Annotated[int, Field(ge=0, le=3_600_000)]


# ------------------------------------------------------------ providers


class _ProviderFields(AdminReasonRequest):
    @field_validator("name", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None

    @field_validator("fallback_strategy", check_fields=False)
    @classmethod
    def _fallback(cls, value: str | None) -> str | None:
        return clean_text(value, FALLBACK_MAX)


class ProviderCreate(_ProviderFields):
    """``fallback_strategy`` is required when ``fallback_enabled``."""

    provider_key: ConfigKey
    name: str = Field(max_length=NAME_MAX)
    category: IntegrationCategory
    status: ProviderStatus = ProviderStatus.active
    quota_used_pct: Percent | None = None
    secret_rotation_due: date | None = None
    fallback_enabled: bool = False
    fallback_strategy: str | None = Field(default=None, max_length=FALLBACK_MAX)

    @model_validator(mode="after")
    def _fallback_needs_strategy(self) -> "ProviderCreate":
        if self.fallback_enabled and self.fallback_strategy is None:
            raise ValueError("Describe the fallback_strategy to enable the fallback.")
        return self


class ProviderUpdate(_ProviderFields, _Update):
    NOT_NULL = ("name", "category", "status", "fallback_enabled")

    name: str | None = Field(default=None, max_length=NAME_MAX)
    category: IntegrationCategory | None = None
    status: ProviderStatus | None = None
    quota_used_pct: Percent | None = None
    secret_rotation_due: date | None = None
    fallback_enabled: bool | None = None
    fallback_strategy: str | None = Field(default=None, max_length=FALLBACK_MAX)


class ProviderRead(BaseModel):
    id: UUID
    provider_key: str
    name: str
    category: IntegrationCategory
    status: ProviderStatus
    quota_used_pct: Decimal | None
    secret_rotation_due: date | None
    rotation_state: RotationState
    fallback_enabled: bool
    fallback_strategy: str | None
    webhook_count: int
    created_at: datetime
    updated_at: datetime


class ProviderDetail(ProviderRead):
    history: list[AdminCaseHistoryItem]


class ProviderCounts(BaseModel):
    active: int
    degraded: int
    disabled: int
    failed: int
    rotation_due_soon: int
    rotation_overdue: int


class ProviderPage(BaseModel):
    items: list[ProviderRead]
    total: int
    limit: int
    offset: int
    counts: ProviderCounts


# ------------------------------------------------------------ webhook endpoints


class WebhookCreate(AdminReasonRequest):
    provider_id: UUID
    endpoint_path: EndpointPath
    signature_scheme: SignatureScheme
    secret_ref: SecretRef | None = None
    delivery_rate_pct: Percent | None = None
    avg_latency_ms: LatencyMs | None = None
    status: WebhookStatus = WebhookStatus.active


class WebhookUpdate(_Update):
    """``secret_ref`` null clears the reference."""

    NOT_NULL = ("endpoint_path", "signature_scheme", "status")

    endpoint_path: EndpointPath | None = None
    signature_scheme: SignatureScheme | None = None
    secret_ref: SecretRef | None = None
    delivery_rate_pct: Percent | None = None
    avg_latency_ms: LatencyMs | None = None
    status: WebhookStatus | None = None


class ProviderRef(BaseModel):
    id: UUID
    provider_key: str
    name: str


class WebhookRead(BaseModel):
    id: UUID
    provider: ProviderRef
    endpoint_path: str
    signature_scheme: SignatureScheme
    secret_ref_set: bool
    delivery_rate_pct: Decimal | None
    avg_latency_ms: int | None
    status: WebhookStatus
    created_at: datetime
    updated_at: datetime


class WebhookDetail(WebhookRead):
    history: list[AdminCaseHistoryItem]


class WebhookCounts(BaseModel):
    active: int
    paused: int
    disabled: int
    # Mean over active endpoints with a figure; null when there is none.
    avg_delivery_rate_pct: Decimal | None


class WebhookPage(BaseModel):
    items: list[WebhookRead]
    total: int
    limit: int
    offset: int
    counts: WebhookCounts
