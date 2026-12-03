"""System status (Step 15m; schema.sql section 16).

``system_services``
    The platform's own services with tier, owning team, status and the
    latest SLO / latency / error figures.

``system_incidents``
    Platform outages and degradations (``INC-YYYY-xxxxxx``), from open to
    resolved.

``system_alerts``
    Alerts on a service, optionally linked to an incident; acknowledged and
    resolved by staff.

Records kept by staff (plan M2): no monitoring system feeds them yet, so
status, metrics and alerts are entered by hand. Read by analysts and above
(``system.read``). Incidents, alerts and service health are written by
support and above (``system.operate``: the people on call); creating a
service or changing its name, tier or owner by managers and above
(``system.manage``). No deletes. Every write is audited (category
``system``).

Severities are the SEV scale of the page: SEV1 = ``critical``, SEV2 =
``high``, SEV3 = ``medium`` (the ``severity_level`` names, limited to
these three).

Deviations from schema.sql (approved in the 15m plan):

``system_services``
- ``service_key`` uses the 15l key rule and is fixed after creation.
- ``status`` (``service_status``) as String + CHECK; ``tier`` checked to
  1-3; ``owner`` required and limited to the 15l ``PlatformTeam`` values.
- ``slo_attainment`` and ``error_rate_pct`` checked to 0-100, ``p95_ms`` to
  >= 0. ``error_rate_pct`` is numeric(6,3) (schema.sql's (5,3) cannot hold
  100). ``checked_at`` is set by the server when health is recorded.

``system_incidents``
- Added ``reference`` (unique) and ``opened_by``.
- ``severity`` limited to critical / high / medium (SEV1-3).
- ``resolved_at`` is set by the server, present exactly when resolved.
- ``affected`` capped at 200 characters, ``impact`` at 1000.

``system_alerts``
- ``service_id`` NOT NULL with RESTRICT (was nullable, CASCADE): an alert
  is always about a service, and there are no deletes.
- ``severity`` limited to critical / high / medium (SEV1-3).
- Added ``acknowledged_by`` / ``acknowledged_at`` / ``resolved_by``
  (server-set); ``resolved_at`` present exactly when resolved.
"""

import enum
import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.platform_config import PlatformTeam

NAME_MAX = 200
AFFECTED_MAX = 200
IMPACT_MAX = 1000


class ServiceStatus(enum.StrEnum):
    """schema.sql ``service_status``, best to worst (``maintenance`` is
    planned, so it ranks below any unplanned problem)."""

    operational = "operational"
    maintenance = "maintenance"
    degraded = "degraded"
    partial_outage = "partial_outage"
    major_outage = "major_outage"


class SystemSeverity(enum.StrEnum):
    """SEV1 = critical, SEV2 = high, SEV3 = medium."""

    critical = "critical"
    high = "high"
    medium = "medium"


class SystemIncidentState(enum.StrEnum):
    open = "open"
    investigating = "investigating"
    identified = "identified"
    monitoring = "monitoring"
    resolved = "resolved"


class AlertState(enum.StrEnum):
    firing = "firing"
    acknowledged = "acknowledged"
    resolved = "resolved"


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


class SystemService(Base):
    __tablename__ = "system_services"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    service_key: Mapped[str] = mapped_column(String(63), nullable=False)
    name: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    tier: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=1)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=ServiceStatus.operational
    )
    slo_attainment: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    p95_ms: Mapped[int | None] = mapped_column(Integer)
    error_rate_pct: Mapped[Decimal | None] = mapped_column(Numeric(6, 3))
    owner: Mapped[str] = mapped_column(String(16), nullable=False)
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            "length(service_key) BETWEEN 2 AND 63 AND service_key = lower(service_key)",
            name="system_service_key_valid",
        ),
        CheckConstraint("tier BETWEEN 1 AND 3", name="system_service_tier_valid"),
        CheckConstraint(f"status IN ({_in(ServiceStatus)})", name="system_service_status_valid"),
        CheckConstraint(f"owner IN ({_in(PlatformTeam)})", name="system_service_owner_valid"),
        CheckConstraint(
            "slo_attainment IS NULL OR (slo_attainment >= 0 AND slo_attainment <= 100)",
            name="system_service_slo_valid",
        ),
        CheckConstraint("p95_ms IS NULL OR p95_ms >= 0", name="system_service_p95_valid"),
        CheckConstraint(
            "error_rate_pct IS NULL OR (error_rate_pct >= 0 AND error_rate_pct <= 100)",
            name="system_service_error_rate_valid",
        ),
        Index("system_services_key_key", "service_key", unique=True),
    )


class SystemIncident(Base):
    __tablename__ = "system_incidents"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reference: Mapped[str] = mapped_column(String(20), nullable=False)
    title: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SystemSeverity.medium)
    state: Mapped[str] = mapped_column(String(16), nullable=False, default=SystemIncidentState.open)
    affected: Mapped[str | None] = mapped_column(String(AFFECTED_MAX))
    impact: Mapped[str | None] = mapped_column(String(IMPACT_MAX))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    opened_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"severity IN ({_in(SystemSeverity)})", name="incident_severity_valid"),
        CheckConstraint(f"state IN ({_in(SystemIncidentState)})", name="incident_state_valid"),
        CheckConstraint(
            "(state = 'resolved') = (resolved_at IS NOT NULL)", name="incident_resolved_at_valid"
        ),
        Index("system_incidents_reference_key", "reference", unique=True),
        Index(
            "system_incidents_open_idx",
            "state",
            postgresql_where=text("state <> 'resolved'"),
            sqlite_where=text("state <> 'resolved'"),
        ),
    )


class SystemAlert(Base):
    __tablename__ = "system_alerts"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    service_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("system_services.id", ondelete="RESTRICT"),
        nullable=False,
    )
    rule: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SystemSeverity.medium)
    state: Mapped[str] = mapped_column(String(16), nullable=False, default=AlertState.firing)
    incident_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("system_incidents.id", ondelete="SET NULL")
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    acknowledged_by: Mapped[uuid.UUID | None] = _admin_fk()
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[uuid.UUID | None] = _admin_fk()
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"severity IN ({_in(SystemSeverity)})", name="alert_severity_valid"),
        CheckConstraint(f"state IN ({_in(AlertState)})", name="alert_state_valid"),
        CheckConstraint(
            "(state = 'resolved') = (resolved_at IS NOT NULL)", name="alert_resolved_at_valid"
        ),
        CheckConstraint(
            "state <> 'acknowledged' OR acknowledged_at IS NOT NULL",
            name="alert_acknowledged_at_valid",
        ),
        Index("system_alerts_state_idx", "state", "started_at"),
        Index("system_alerts_service_idx", "service_id"),
        Index("system_alerts_incident_idx", "incident_id"),
    )
