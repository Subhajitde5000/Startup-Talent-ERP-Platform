"""Integrations (Step 15m; schema.sql section 16).

``integration_providers``
    Third-party services the platform depends on (payments, identity,
    email / SMS, AI, storage, analytics), with their status, quota use,
    the next secret rotation date and the fallback plan. The page's
    "credentials" and "failover" tabs are views of these fields (plan M3).

``webhook_endpoints``
    The platform's incoming webhook routes per provider: path, signature
    scheme, a reference to where the signing secret is kept (never the
    secret) and the delivery figures.

Both are records kept by admins (plan M2): no job polls the providers and
nothing is measured automatically yet. Read by analysts and above
(``integrations.read``), written by managers and above
(``integrations.manage``). No deletes: disable instead. Every write is
audited (category ``configuration``).

Deviations from schema.sql (approved in the 15m plan):

``integration_providers``
- ``provider_key`` uses the 15l key rule (2-63 lowercase letters, digits,
  hyphens) and is fixed after creation.
- ``category`` limited to ``IntegrationCategory`` (was free text).
- ``quota_text`` replaced by ``quota_used_pct`` (0-100) and ``rotation``
  by ``secret_rotation_due`` (a date): both can then be sorted, filtered
  and warned on ("credentials expiring" is computed).
- Added ``fallback_strategy`` (the failover tab), required when
  ``fallback_enabled``.

``webhook_endpoints``
- ``endpoint_url`` renamed ``endpoint_path``: these are the platform's own
  routes (``/webhooks/...``), not external URLs. Unique.
- ``provider_id`` is fixed after creation, and the FK is RESTRICT instead
  of CASCADE: there are no deletes, and an endpoint must never disappear
  silently with its provider.
- Added ``signature_scheme`` (the page shows it).
- ``secret_ref`` is write-only in the API (reads say whether it is set).
- ``delivery_rate_pct`` checked to 0-100, ``avg_latency_ms`` to >= 0.

``webhook_events`` is not created here (plan M1): it belongs to Step 14c,
where incoming webhooks are received and stored.
"""

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

NAME_MAX = 200
FALLBACK_MAX = 200
PATH_MAX = 200
SECRET_REF_MAX = 200
ENDPOINT_PATH_PATTERN = r"^/webhooks/[a-z0-9]+(?:[-_/][a-z0-9]+)*$"
SECRET_REF_PATTERN = r"^[a-z][a-z0-9+.-]*:\S+$"


class IntegrationCategory(enum.StrEnum):
    payments = "payments"
    identity = "identity"
    communications = "communications"
    ai = "ai"
    storage = "storage"
    analytics = "analytics"
    other = "other"


class ProviderStatus(enum.StrEnum):
    active = "active"
    degraded = "degraded"
    disabled = "disabled"
    failed = "failed"


class SignatureScheme(enum.StrEnum):
    hmac_sha256 = "hmac_sha256"
    jwt_rs256 = "jwt_rs256"


class WebhookStatus(enum.StrEnum):
    active = "active"
    paused = "paused"
    disabled = "disabled"


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class IntegrationProvider(Base):
    __tablename__ = "integration_providers"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    provider_key: Mapped[str] = mapped_column(String(63), nullable=False)
    name: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    category: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ProviderStatus.active)
    quota_used_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    secret_rotation_due: Mapped[date | None] = mapped_column(Date)
    fallback_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fallback_strategy: Mapped[str | None] = mapped_column(String(FALLBACK_MAX))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            "length(provider_key) BETWEEN 2 AND 63 AND provider_key = lower(provider_key)",
            name="integration_provider_key_valid",
        ),
        CheckConstraint(
            f"category IN ({_in(IntegrationCategory)})", name="integration_category_valid"
        ),
        CheckConstraint(f"status IN ({_in(ProviderStatus)})", name="integration_status_valid"),
        CheckConstraint(
            "quota_used_pct IS NULL OR (quota_used_pct >= 0 AND quota_used_pct <= 100)",
            name="integration_quota_valid",
        ),
        CheckConstraint(
            "NOT fallback_enabled OR fallback_strategy IS NOT NULL",
            name="integration_fallback_valid",
        ),
        Index("integration_providers_key_key", "provider_key", unique=True),
        Index("integration_providers_status_idx", "status", "category"),
    )


class WebhookEndpoint(Base):
    __tablename__ = "webhook_endpoints"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    provider_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("integration_providers.id", ondelete="RESTRICT"),
        nullable=False,
    )
    endpoint_path: Mapped[str] = mapped_column(String(PATH_MAX), nullable=False)
    signature_scheme: Mapped[str] = mapped_column(String(16), nullable=False)
    secret_ref: Mapped[str | None] = mapped_column(String(SECRET_REF_MAX))
    delivery_rate_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    avg_latency_ms: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=WebhookStatus.active)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            "endpoint_path LIKE '/webhooks/%' AND endpoint_path = lower(endpoint_path)",
            name="webhook_endpoint_path_valid",
        ),
        CheckConstraint(
            f"signature_scheme IN ({_in(SignatureScheme)})", name="webhook_endpoint_scheme_valid"
        ),
        CheckConstraint(f"status IN ({_in(WebhookStatus)})", name="webhook_endpoint_status_valid"),
        CheckConstraint(
            "delivery_rate_pct IS NULL OR (delivery_rate_pct >= 0 AND delivery_rate_pct <= 100)",
            name="webhook_endpoint_delivery_valid",
        ),
        CheckConstraint(
            "avg_latency_ms IS NULL OR avg_latency_ms >= 0", name="webhook_endpoint_latency_valid"
        ),
        Index("webhook_endpoints_path_key", "endpoint_path", unique=True),
        Index("webhook_endpoints_provider_idx", "provider_id"),
    )
