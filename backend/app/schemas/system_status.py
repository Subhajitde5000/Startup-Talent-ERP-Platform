"""System status (Step 15m): strict inputs and views.

Server-owned fields (ids, references, ``checked_at``, ``opened_by``,
``resolved_at``, ``acknowledged_by`` / ``acknowledged_at`` /
``resolved_by``, timestamps) never appear in an input; ``service_key`` and
an alert's ``service_id`` are fixed after creation. Every input forbids
extra keys and needs a reason (3-500 characters).
"""

from datetime import datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, field_validator

from app.models.platform_config import PlatformTeam
from app.models.system_status import (
    AFFECTED_MAX,
    IMPACT_MAX,
    NAME_MAX,
    AlertState,
    ServiceStatus,
    SystemIncidentState,
    SystemSeverity,
)
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.compliance import _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef
from app.schemas.platform_config import ConfigKey

Tier = Annotated[int, Field(ge=1, le=3)]
Percent = Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)]
ErrorRate = Annotated[Decimal, Field(ge=0, le=100, max_digits=6, decimal_places=3)]
Millis = Annotated[int, Field(ge=0, le=3_600_000)]


class _Named(AdminReasonRequest):
    @field_validator("name", "title", "rule", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, NAME_MAX) if value is not None else None


# ------------------------------------------------------------ services


class ServiceCreate(_Named):
    """Manager and above. ``checked_at`` starts now."""

    service_key: ConfigKey
    name: str = Field(max_length=NAME_MAX)
    tier: Tier = 1
    owner: PlatformTeam
    status: ServiceStatus = ServiceStatus.operational
    slo_attainment: Percent | None = None
    p95_ms: Millis | None = None
    error_rate_pct: ErrorRate | None = None


class ServiceUpdate(_Named, _Update):
    """Manager and above: what the service is. Health has its own route."""

    NOT_NULL = ("name", "tier", "owner")

    name: str | None = Field(default=None, max_length=NAME_MAX)
    tier: Tier | None = None
    owner: PlatformTeam | None = None


class ServiceHealthUpdate(_Update):
    """Support and above: status and figures (null clears a figure).
    ``checked_at`` becomes now."""

    NOT_NULL = ("status",)

    status: ServiceStatus | None = None
    slo_attainment: Percent | None = None
    p95_ms: Millis | None = None
    error_rate_pct: ErrorRate | None = None


class ServiceRead(BaseModel):
    id: UUID
    service_key: str
    name: str
    tier: int
    owner: PlatformTeam
    status: ServiceStatus
    slo_attainment: Decimal | None
    p95_ms: int | None
    error_rate_pct: Decimal | None
    checked_at: datetime
    open_alerts: int
    created_at: datetime
    updated_at: datetime


class ServiceDetail(ServiceRead):
    history: list[AdminCaseHistoryItem]


class ServiceCounts(BaseModel):
    operational: int
    maintenance: int
    degraded: int
    partial_outage: int
    major_outage: int


class ServicePage(BaseModel):
    items: list[ServiceRead]
    total: int
    limit: int
    offset: int
    counts: ServiceCounts


# ------------------------------------------------------------ incidents


class _IncidentFields(_Named):
    @field_validator("affected", check_fields=False)
    @classmethod
    def _affected(cls, value: str | None) -> str | None:
        return clean_text(value, AFFECTED_MAX)

    @field_validator("impact", check_fields=False)
    @classmethod
    def _impact(cls, value: str | None) -> str | None:
        return clean_text(value, IMPACT_MAX)


class SystemIncidentCreate(_IncidentFields):
    """Opened by you. ``started_at`` defaults to now and cannot be in the
    future. Cannot be created resolved."""

    title: str = Field(max_length=NAME_MAX)
    severity: SystemSeverity = SystemSeverity.medium
    state: SystemIncidentState = SystemIncidentState.open
    affected: str | None = Field(default=None, max_length=AFFECTED_MAX)
    impact: str | None = Field(default=None, max_length=IMPACT_MAX)
    started_at: AwareDatetime | None = None

    @field_validator("state")
    @classmethod
    def _not_resolved(cls, value: SystemIncidentState) -> SystemIncidentState:
        if value == SystemIncidentState.resolved:
            raise ValueError("A new incident cannot be resolved.")
        return value


class SystemIncidentUpdate(_IncidentFields, _Update):
    """Any move between the unresolved states; ``resolved`` is final."""

    NOT_NULL = ("title", "severity", "state", "started_at")

    title: str | None = Field(default=None, max_length=NAME_MAX)
    severity: SystemSeverity | None = None
    state: SystemIncidentState | None = None
    affected: str | None = Field(default=None, max_length=AFFECTED_MAX)
    impact: str | None = Field(default=None, max_length=IMPACT_MAX)
    started_at: AwareDatetime | None = None


class SystemIncidentRead(BaseModel):
    id: UUID
    reference: str
    title: str
    severity: SystemSeverity
    state: SystemIncidentState
    affected: str | None
    impact: str | None
    started_at: datetime
    resolved_at: datetime | None
    opened_by: ModerationPersonRef | None
    alert_count: int
    created_at: datetime
    updated_at: datetime


class SystemIncidentDetail(SystemIncidentRead):
    history: list[AdminCaseHistoryItem]


class SystemIncidentCounts(BaseModel):
    open: int
    investigating: int
    identified: int
    monitoring: int
    resolved: int


class SystemIncidentPage(BaseModel):
    items: list[SystemIncidentRead]
    total: int
    limit: int
    offset: int
    counts: SystemIncidentCounts


# ------------------------------------------------------------ alerts


class SystemAlertCreate(_Named):
    """Raised ``firing``. The service and the incident (when given) must
    exist (422)."""

    service_id: UUID
    rule: str = Field(max_length=NAME_MAX)
    severity: SystemSeverity = SystemSeverity.medium
    started_at: AwareDatetime | None = None
    incident_id: UUID | None = None


class SystemAlertUpdate(_Named, _Update):
    """firing -> acknowledged -> resolved (or firing -> resolved); resolved is
    final. ``incident_id`` null unlinks."""

    NOT_NULL = ("rule", "severity", "state")

    rule: str | None = Field(default=None, max_length=NAME_MAX)
    severity: SystemSeverity | None = None
    state: AlertState | None = None
    incident_id: UUID | None = None


class ServiceRef(BaseModel):
    id: UUID
    service_key: str
    name: str


class IncidentRef(BaseModel):
    id: UUID
    reference: str
    state: SystemIncidentState


class SystemAlertRead(BaseModel):
    id: UUID
    service: ServiceRef
    rule: str
    severity: SystemSeverity
    state: AlertState
    incident: IncidentRef | None
    started_at: datetime
    acknowledged_by: ModerationPersonRef | None
    acknowledged_at: datetime | None
    resolved_by: ModerationPersonRef | None
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime


class SystemAlertDetail(SystemAlertRead):
    history: list[AdminCaseHistoryItem]


class SystemAlertCounts(BaseModel):
    firing: int
    acknowledged: int
    resolved: int


class SystemAlertPage(BaseModel):
    items: list[SystemAlertRead]
    total: int
    limit: int
    offset: int
    counts: SystemAlertCounts


# ------------------------------------------------------------ summary


class SystemSummary(BaseModel):
    # Worst status among tier-1 services; null when there are none.
    overall_status: ServiceStatus | None
    services: ServiceCounts
    tier1_not_operational: int
    open_incidents: int
    open_incidents_by_severity: dict[SystemSeverity, int]
    firing_alerts: int
    acknowledged_alerts: int
