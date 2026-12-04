"""Step 15n: opportunities and matching.

Revision ID: 0067_step15n_opportunities
Revises: 0066_step15m_integrations_sys

Three new tables: ``opportunities`` (grants, accelerators and incubators
shown to startups), ``matching_rules`` (a registry of ranking weights and
caps, plan N2) and ``fairness_metrics`` (append-only measurements recorded
by staff). ``opportunity_applications`` from schema.sql is deferred (no
startup apply flow exists yet). Deviations from schema.sql are approved in
the 15n plan and documented on the models (``app/models/opportunities.py``,
``app/models/matching.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence
from itertools import combinations

import sqlalchemy as sa

from alembic import op

revision: str = "0067_step15n_opportunities"
down_revision: str | None = "0066_step15m_integrations_sys"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_CATEGORY = (
    "'government_grant','biotech_healthtech_grant','global_accelerator',"
    "'regional_incubator','state_seed_fund','non_dilutive_award'"
)
_VERIFICATION = "'government','partner','state_government','dpiit'"
_OPP_STATUS = "'draft','under_review','active','paused','archived'"
# Every non-empty set of startup stages, each stored in this order.
_STAGE_ORDER = ("idea", "prototype", "early_revenue", "growth", "mature")
_STAGES = ",".join(
    "'" + ",".join(combo) + "'"
    for size in range(1, len(_STAGE_ORDER) + 1)
    for combo in combinations(_STAGE_ORDER, size)
)
_SURFACE = "'investor_discover','job_recommendations','mentor_matching','job_search'"
_KIND = "'weight','cap'"
_RULE_STATUS = "'active','paused','draft'"
_FAIRNESS_STATUS = "'ok','watch','breach'"
_UNIT = "'percent','count'"


def _admin(name: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL"))


def _key_check(column: str, name: str) -> sa.CheckConstraint:
    return sa.CheckConstraint(
        f"length({column}) BETWEEN 2 AND 63 AND {column} = lower({column})", name=name
    )


def upgrade() -> None:
    op.create_table(
        "opportunities",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("reference", sa.String(32), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("category", sa.String(32), nullable=False),
        sa.Column("provider", sa.String(200)),
        sa.Column("support_summary", sa.String(200), nullable=False),
        sa.Column("grant_amount", sa.Numeric(14, 2)),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("stages", sa.String(64), nullable=False),
        sa.Column("deadline", sa.Date()),
        sa.Column("verification_source", sa.String(16), nullable=False),
        sa.Column("url", sa.String(500)),
        sa.Column("description", sa.String(4000)),
        sa.Column("status", sa.String(16), nullable=False),
        _admin("created_by"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"category IN ({_CATEGORY})", name="opportunity_category_valid"),
        sa.CheckConstraint(f"stages IN ({_STAGES})", name="opportunity_stages_valid"),
        sa.CheckConstraint(
            f"verification_source IN ({_VERIFICATION})", name="opportunity_verification_valid"
        ),
        sa.CheckConstraint(f"status IN ({_OPP_STATUS})", name="opportunity_status_valid"),
        sa.CheckConstraint(
            "grant_amount IS NULL OR grant_amount >= 0", name="opportunity_amount_not_negative"
        ),
        sa.CheckConstraint(
            "length(currency) = 3 AND currency = upper(currency)",
            name="opportunity_currency_valid",
        ),
    )
    op.create_index("opportunities_reference_key", "opportunities", ["reference"], unique=True)
    op.create_index("opportunities_status_idx", "opportunities", ["status", "deadline"])

    op.create_table(
        "matching_rules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("key", sa.String(63), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("surface", sa.String(32), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("weight", sa.Numeric(5, 2), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("description", sa.String(2000)),
        sa.Column("fairness_check", sa.String(200)),
        _admin("updated_by"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        _key_check("key", "matching_rule_key_valid"),
        sa.CheckConstraint(f"surface IN ({_SURFACE})", name="matching_rule_surface_valid"),
        sa.CheckConstraint(f"kind IN ({_KIND})", name="matching_rule_kind_valid"),
        sa.CheckConstraint("weight >= 0 AND weight <= 100", name="matching_rule_weight_valid"),
        sa.CheckConstraint(f"status IN ({_RULE_STATUS})", name="matching_rule_status_valid"),
    )
    op.create_index("matching_rules_key_key", "matching_rules", ["key"], unique=True)
    op.create_index("matching_rules_surface_idx", "matching_rules", ["surface", "status"])

    op.create_table(
        "fairness_metrics",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("metric_key", sa.String(63), nullable=False),
        sa.Column("label", sa.String(200), nullable=False),
        sa.Column("surface", sa.String(32)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("value", sa.Numeric(14, 4)),
        sa.Column("unit", sa.String(16)),
        sa.Column("note", sa.String(300)),
        sa.Column("measured_at", _DT, nullable=False),
        _admin("recorded_by"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        _key_check("metric_key", "fairness_metric_key_valid"),
        sa.CheckConstraint(
            f"surface IS NULL OR surface IN ({_SURFACE})", name="fairness_metric_surface_valid"
        ),
        sa.CheckConstraint(f"status IN ({_FAIRNESS_STATUS})", name="fairness_status_valid"),
        sa.CheckConstraint(f"unit IS NULL OR unit IN ({_UNIT})", name="fairness_metric_unit_valid"),
        sa.CheckConstraint(
            "(value IS NULL) = (unit IS NULL)", name="fairness_metric_value_has_unit"
        ),
        sa.CheckConstraint(
            "value IS NULL OR value >= 0", name="fairness_metric_value_not_negative"
        ),
        sa.CheckConstraint(
            "unit IS NULL OR unit <> 'percent' OR value <= 100",
            name="fairness_metric_percent_valid",
        ),
    )
    op.create_index("fairness_metrics_key_idx", "fairness_metrics", ["metric_key", "measured_at"])
    op.create_index("fairness_metrics_recent_idx", "fairness_metrics", ["measured_at"])


def downgrade() -> None:
    op.drop_index("fairness_metrics_recent_idx", table_name="fairness_metrics")
    op.drop_index("fairness_metrics_key_idx", table_name="fairness_metrics")
    op.drop_table("fairness_metrics")
    op.drop_index("matching_rules_surface_idx", table_name="matching_rules")
    op.drop_index("matching_rules_key_key", table_name="matching_rules")
    op.drop_table("matching_rules")
    op.drop_index("opportunities_status_idx", table_name="opportunities")
    op.drop_index("opportunities_reference_key", table_name="opportunities")
    op.drop_table("opportunities")
