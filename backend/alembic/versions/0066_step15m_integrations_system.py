"""Step 15m: integrations and system status.

Revision ID: 0066_step15m_integrations_sys
Revises: 0065_step15l_platform_config

Five new tables: ``integration_providers``, ``webhook_endpoints``,
``system_services``, ``system_incidents`` and ``system_alerts``.
``webhook_events`` is not created here (plan M1): it belongs to Step 14c.
Deviations from schema.sql are approved in the 15m plan and documented on
the models (``app/models/integrations.py``, ``app/models/system_status.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0066_step15m_integrations_sys"
down_revision: str | None = "0065_step15l_platform_config"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_TEAM = "'product','platform','security','trust','ai_quality','payments','identity','hiring','data'"
_CATEGORY = "'payments','identity','communications','ai','storage','analytics','other'"
_PROVIDER_STATUS = "'active','degraded','disabled','failed'"
_SCHEME = "'hmac_sha256','jwt_rs256'"
_WEBHOOK_STATUS = "'active','paused','disabled'"
_SERVICE_STATUS = "'operational','maintenance','degraded','partial_outage','major_outage'"
_SEVERITY = "'critical','high','medium'"
_INCIDENT_STATE = "'open','investigating','identified','monitoring','resolved'"
_ALERT_STATE = "'firing','acknowledged','resolved'"


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def _admin(name: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL"))


def _key_check(column: str, name: str) -> sa.CheckConstraint:
    return sa.CheckConstraint(
        f"length({column}) BETWEEN 2 AND 63 AND {column} = lower({column})", name=name
    )


def upgrade() -> None:
    op.create_table(
        "integration_providers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("provider_key", sa.String(63), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("category", sa.String(24), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("quota_used_pct", sa.Numeric(5, 2)),
        sa.Column("secret_rotation_due", sa.Date()),
        sa.Column("fallback_enabled", sa.Boolean(), nullable=False),
        sa.Column("fallback_strategy", sa.String(200)),
        *_timestamps(),
        _key_check("provider_key", "integration_provider_key_valid"),
        sa.CheckConstraint(f"category IN ({_CATEGORY})", name="integration_category_valid"),
        sa.CheckConstraint(f"status IN ({_PROVIDER_STATUS})", name="integration_status_valid"),
        sa.CheckConstraint(
            "quota_used_pct IS NULL OR (quota_used_pct >= 0 AND quota_used_pct <= 100)",
            name="integration_quota_valid",
        ),
        sa.CheckConstraint(
            "NOT fallback_enabled OR fallback_strategy IS NOT NULL",
            name="integration_fallback_valid",
        ),
    )
    op.create_index(
        "integration_providers_key_key", "integration_providers", ["provider_key"], unique=True
    )
    op.create_index(
        "integration_providers_status_idx", "integration_providers", ["status", "category"]
    )

    op.create_table(
        "webhook_endpoints",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "provider_id",
            sa.Uuid(),
            sa.ForeignKey("integration_providers.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("endpoint_path", sa.String(200), nullable=False),
        sa.Column("signature_scheme", sa.String(16), nullable=False),
        sa.Column("secret_ref", sa.String(200)),
        sa.Column("delivery_rate_pct", sa.Numeric(5, 2)),
        sa.Column("avg_latency_ms", sa.Integer()),
        sa.Column("status", sa.String(16), nullable=False),
        *_timestamps(),
        sa.CheckConstraint(
            "endpoint_path LIKE '/webhooks/%' AND endpoint_path = lower(endpoint_path)",
            name="webhook_endpoint_path_valid",
        ),
        sa.CheckConstraint(
            f"signature_scheme IN ({_SCHEME})", name="webhook_endpoint_scheme_valid"
        ),
        sa.CheckConstraint(f"status IN ({_WEBHOOK_STATUS})", name="webhook_endpoint_status_valid"),
        sa.CheckConstraint(
            "delivery_rate_pct IS NULL OR (delivery_rate_pct >= 0 AND delivery_rate_pct <= 100)",
            name="webhook_endpoint_delivery_valid",
        ),
        sa.CheckConstraint(
            "avg_latency_ms IS NULL OR avg_latency_ms >= 0", name="webhook_endpoint_latency_valid"
        ),
    )
    op.create_index(
        "webhook_endpoints_path_key", "webhook_endpoints", ["endpoint_path"], unique=True
    )
    op.create_index("webhook_endpoints_provider_idx", "webhook_endpoints", ["provider_id"])

    op.create_table(
        "system_services",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("service_key", sa.String(63), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("tier", sa.SmallInteger(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("slo_attainment", sa.Numeric(5, 2)),
        sa.Column("p95_ms", sa.Integer()),
        sa.Column("error_rate_pct", sa.Numeric(6, 3)),
        sa.Column("owner", sa.String(16), nullable=False),
        sa.Column("checked_at", _DT, nullable=False),
        *_timestamps(),
        _key_check("service_key", "system_service_key_valid"),
        sa.CheckConstraint("tier BETWEEN 1 AND 3", name="system_service_tier_valid"),
        sa.CheckConstraint(f"status IN ({_SERVICE_STATUS})", name="system_service_status_valid"),
        sa.CheckConstraint(f"owner IN ({_TEAM})", name="system_service_owner_valid"),
        sa.CheckConstraint(
            "slo_attainment IS NULL OR (slo_attainment >= 0 AND slo_attainment <= 100)",
            name="system_service_slo_valid",
        ),
        sa.CheckConstraint("p95_ms IS NULL OR p95_ms >= 0", name="system_service_p95_valid"),
        sa.CheckConstraint(
            "error_rate_pct IS NULL OR (error_rate_pct >= 0 AND error_rate_pct <= 100)",
            name="system_service_error_rate_valid",
        ),
    )
    op.create_index("system_services_key_key", "system_services", ["service_key"], unique=True)

    op.create_table(
        "system_incidents",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("reference", sa.String(20), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("affected", sa.String(200)),
        sa.Column("impact", sa.String(1000)),
        sa.Column("started_at", _DT, nullable=False),
        sa.Column("resolved_at", _DT),
        _admin("opened_by"),
        *_timestamps(),
        sa.CheckConstraint(f"severity IN ({_SEVERITY})", name="incident_severity_valid"),
        sa.CheckConstraint(f"state IN ({_INCIDENT_STATE})", name="incident_state_valid"),
        sa.CheckConstraint(
            "(state = 'resolved') = (resolved_at IS NOT NULL)", name="incident_resolved_at_valid"
        ),
    )
    op.create_index(
        "system_incidents_reference_key", "system_incidents", ["reference"], unique=True
    )
    op.create_index(
        "system_incidents_open_idx",
        "system_incidents",
        ["state"],
        postgresql_where=sa.text("state <> 'resolved'"),
        sqlite_where=sa.text("state <> 'resolved'"),
    )

    op.create_table(
        "system_alerts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "service_id",
            sa.Uuid(),
            sa.ForeignKey("system_services.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("rule", sa.String(200), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column(
            "incident_id",
            sa.Uuid(),
            sa.ForeignKey("system_incidents.id", ondelete="SET NULL"),
        ),
        sa.Column("started_at", _DT, nullable=False),
        _admin("acknowledged_by"),
        sa.Column("acknowledged_at", _DT),
        _admin("resolved_by"),
        sa.Column("resolved_at", _DT),
        *_timestamps(),
        sa.CheckConstraint(f"severity IN ({_SEVERITY})", name="alert_severity_valid"),
        sa.CheckConstraint(f"state IN ({_ALERT_STATE})", name="alert_state_valid"),
        sa.CheckConstraint(
            "(state = 'resolved') = (resolved_at IS NOT NULL)", name="alert_resolved_at_valid"
        ),
        sa.CheckConstraint(
            "state <> 'acknowledged' OR acknowledged_at IS NOT NULL",
            name="alert_acknowledged_at_valid",
        ),
    )
    op.create_index("system_alerts_state_idx", "system_alerts", ["state", "started_at"])
    op.create_index("system_alerts_service_idx", "system_alerts", ["service_id"])
    op.create_index("system_alerts_incident_idx", "system_alerts", ["incident_id"])


def downgrade() -> None:
    op.drop_index("system_alerts_incident_idx", table_name="system_alerts")
    op.drop_index("system_alerts_service_idx", table_name="system_alerts")
    op.drop_index("system_alerts_state_idx", table_name="system_alerts")
    op.drop_table("system_alerts")
    op.drop_index("system_incidents_open_idx", table_name="system_incidents")
    op.drop_index("system_incidents_reference_key", table_name="system_incidents")
    op.drop_table("system_incidents")
    op.drop_index("system_services_key_key", table_name="system_services")
    op.drop_table("system_services")
    op.drop_index("webhook_endpoints_provider_idx", table_name="webhook_endpoints")
    op.drop_index("webhook_endpoints_path_key", table_name="webhook_endpoints")
    op.drop_table("webhook_endpoints")
    op.drop_index("integration_providers_status_idx", table_name="integration_providers")
    op.drop_index("integration_providers_key_key", table_name="integration_providers")
    op.drop_table("integration_providers")
