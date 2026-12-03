"""Step 15k: compliance operations.

Revision ID: 0064_step15k_compliance_ops
Revises: 0063_step15j_compliance

Four new tables: ``compliance_incidents`` (with the 72-hour regulator
clock), ``legal_holds``, ``compliance_trainings`` and
``compliance_calendar``. ``compliance_reports`` is deferred (plan K4: no
report generator exists). Deviations from schema.sql are approved in the
15k plan and documented on the models (``app/models/compliance_ops.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0064_step15k_compliance_ops"
down_revision: str | None = "0063_step15j_compliance"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_SEVERITY = "'info','low','medium','high','critical'"
_INCIDENT_TYPE = (
    "'personal_data_breach','security_incident','misuse_by_staff','vendor_incident','other'"
)
_INCIDENT_STATUS = "'open','investigating','contained','closed'"
_HOLD_TARGET = "'user','organization','support_ticket','moderation_case','data_request','other'"
_HOLD_REQUESTER = "'legal','compliance','regulator','law_enforcement','court'"
_CALENDAR_TYPE = (
    "'statutory_audit','regulatory_filing','contractual','technical_review',"
    "'internal_review','other'"
)


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def _admin(name: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL"))


def upgrade() -> None:
    op.create_table(
        "compliance_incidents",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("reference", sa.String(20), nullable=False),
        sa.Column("incident_type", sa.String(32), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("aware_at", _DT, nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("subject_count", sa.Integer(), nullable=False),
        sa.Column("notification_required", sa.Boolean(), nullable=False),
        sa.Column("notification_clock_due", _DT),
        sa.Column("regulator_notified_at", _DT),
        sa.Column("summary", sa.String(2000)),
        _admin("reported_by"),
        sa.Column("closed_at", _DT),
        *_timestamps(),
        sa.CheckConstraint(
            f"incident_type IN ({_INCIDENT_TYPE})", name="compliance_incident_type_valid"
        ),
        sa.CheckConstraint(f"severity IN ({_SEVERITY})", name="compliance_incident_severity_valid"),
        sa.CheckConstraint(
            f"status IN ({_INCIDENT_STATUS})", name="compliance_incident_status_valid"
        ),
        sa.CheckConstraint("subject_count >= 0", name="compliance_incident_subjects_valid"),
        sa.CheckConstraint(
            "(notification_required AND notification_clock_due IS NOT NULL)"
            " OR (NOT notification_required AND notification_clock_due IS NULL"
            " AND regulator_notified_at IS NULL)",
            name="compliance_incident_clock_valid",
        ),
        sa.CheckConstraint(
            "(status = 'closed') = (closed_at IS NOT NULL)",
            name="compliance_incident_closed_at_valid",
        ),
        sa.CheckConstraint(
            "status <> 'closed' OR NOT notification_required OR regulator_notified_at IS NOT NULL",
            name="compliance_incident_notified_before_close",
        ),
    )
    op.create_index(
        "compliance_incidents_reference_key", "compliance_incidents", ["reference"], unique=True
    )
    op.create_index(
        "compliance_incidents_open_idx",
        "compliance_incidents",
        ["status"],
        postgresql_where=sa.text("status <> 'closed'"),
        sqlite_where=sa.text("status <> 'closed'"),
    )

    op.create_table(
        "legal_holds",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("reference", sa.String(20), nullable=False),
        sa.Column("scope", sa.String(200), nullable=False),
        sa.Column("target_type", sa.String(24), nullable=False),
        sa.Column("target_id", sa.Uuid()),
        sa.Column("hold_reason", sa.String(1000), nullable=False),
        sa.Column("requested_by", sa.String(24), nullable=False),
        _admin("placed_by"),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("placed_at", _DT, nullable=False),
        _admin("released_by"),
        sa.Column("released_at", _DT),
        *_timestamps(),
        sa.CheckConstraint("status IN ('active','released')", name="legal_hold_status_valid"),
        sa.CheckConstraint(f"target_type IN ({_HOLD_TARGET})", name="legal_hold_target_type_valid"),
        sa.CheckConstraint(
            f"requested_by IN ({_HOLD_REQUESTER})", name="legal_hold_requested_by_valid"
        ),
        sa.CheckConstraint(
            "(target_type = 'other') = (target_id IS NULL)", name="legal_hold_target_valid"
        ),
        sa.CheckConstraint(
            "(status = 'released') = (released_at IS NOT NULL)",
            name="legal_hold_released_at_valid",
        ),
    )
    op.create_index("legal_holds_reference_key", "legal_holds", ["reference"], unique=True)
    op.create_index(
        "legal_holds_active_idx",
        "legal_holds",
        ["status"],
        postgresql_where=sa.text("status = 'active'"),
        sqlite_where=sa.text("status = 'active'"),
    )

    op.create_table(
        "compliance_trainings",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("scope", sa.String(120)),
        sa.Column("completion_pct", sa.Numeric(5, 2)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("renew_on", sa.Date()),
        *_timestamps(),
        sa.CheckConstraint(
            "status IN ('active','retired')", name="compliance_training_status_valid"
        ),
        sa.CheckConstraint(
            "completion_pct IS NULL OR (completion_pct >= 0 AND completion_pct <= 100)",
            name="compliance_training_completion_valid",
        ),
    )

    op.create_table(
        "compliance_calendar",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("due_date", sa.Date(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("item_type", sa.String(24), nullable=False),
        _admin("owner_id"),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("completed_at", _DT),
        *_timestamps(),
        sa.CheckConstraint(
            "status IN ('upcoming','done','waived')", name="compliance_calendar_status_valid"
        ),
        sa.CheckConstraint(
            f"item_type IN ({_CALENDAR_TYPE})", name="compliance_calendar_type_valid"
        ),
        sa.CheckConstraint(
            "(status = 'upcoming') = (completed_at IS NULL)",
            name="compliance_calendar_completed_at_valid",
        ),
    )
    op.create_index(
        "compliance_calendar_due_idx",
        "compliance_calendar",
        ["due_date"],
        postgresql_where=sa.text("status = 'upcoming'"),
        sqlite_where=sa.text("status = 'upcoming'"),
    )


def downgrade() -> None:
    op.drop_index("compliance_calendar_due_idx", table_name="compliance_calendar")
    op.drop_table("compliance_calendar")
    op.drop_table("compliance_trainings")
    op.drop_index("legal_holds_active_idx", table_name="legal_holds")
    op.drop_index("legal_holds_reference_key", table_name="legal_holds")
    op.drop_table("legal_holds")
    op.drop_index("compliance_incidents_open_idx", table_name="compliance_incidents")
    op.drop_index("compliance_incidents_reference_key", table_name="compliance_incidents")
    op.drop_table("compliance_incidents")
