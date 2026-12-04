"""Step 15j: compliance registers.

Revision ID: 0063_step15j_compliance
Revises: 0062_step15i_data_req_consent

Three new tables: ``data_processing_records`` (record of processing
activities), ``compliance_vendors`` (sub-processors) and
``dpia_assessments`` (impact assessments). Deviations from schema.sql are
approved in the 15j plan and documented on the models
(``app/models/compliance.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0063_step15j_compliance"
down_revision: str | None = "0062_step15i_data_req_consent"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_RISK = "'low','medium','high','critical'"
_BASIS = (
    "'consent','contract','legal_obligation','legitimate_interest','vital_interest','public_task'"
)
_DPIA = "'draft','in_review','approved','approved_with_conditions','rejected'"
_DECIDED = "'approved','approved_with_conditions','rejected'"


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table(
        "data_processing_records",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("activity", sa.String(200), nullable=False),
        sa.Column("purpose", sa.String(500)),
        sa.Column("legal_basis", sa.String(24), nullable=False),
        sa.Column("subject_types", sa.String(500)),
        sa.Column("recipients", sa.String(500)),
        sa.Column("retention", sa.String(500)),
        sa.Column("region", sa.String(500)),
        sa.Column("status", sa.String(16), nullable=False),
        *_timestamps(),
        sa.CheckConstraint(
            "status IN ('active','under_review','retired')",
            name="processing_record_status_valid",
        ),
        sa.CheckConstraint(
            f"legal_basis IN ({_BASIS})", name="processing_record_legal_basis_valid"
        ),
    )
    op.create_index(
        "data_processing_records_status_idx",
        "data_processing_records",
        ["status", "legal_basis"],
    )

    op.create_table(
        "compliance_vendors",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("vendor", sa.String(200), nullable=False),
        sa.Column("service", sa.String(500)),
        sa.Column("region", sa.String(500)),
        sa.Column("terms", sa.String(500)),
        sa.Column("terms_expires_on", sa.Date()),
        sa.Column("risk_tier", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        *_timestamps(),
        sa.CheckConstraint(
            "status IN ('active','review_due','terminated')", name="vendor_status_valid"
        ),
        sa.CheckConstraint(f"risk_tier IN ({_RISK})", name="vendor_risk_tier_valid"),
    )
    op.create_index("compliance_vendors_status_idx", "compliance_vendors", ["status", "risk_tier"])

    op.create_table(
        "dpia_assessments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("system_name", sa.String(200), nullable=False),
        sa.Column("summary", sa.Text()),
        sa.Column("risk_level", sa.String(16), nullable=False),
        sa.Column("residual_risk", sa.String(16)),
        sa.Column("reviewer_id", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("conditions", sa.Text()),
        sa.Column("decided_at", _DT),
        sa.Column("next_review_on", sa.Date()),
        *_timestamps(),
        sa.CheckConstraint(f"status IN ({_DPIA})", name="dpia_status_valid"),
        sa.CheckConstraint(f"risk_level IN ({_RISK})", name="dpia_risk_level_valid"),
        sa.CheckConstraint(
            f"residual_risk IS NULL OR residual_risk IN ({_RISK})",
            name="dpia_residual_risk_valid",
        ),
        sa.CheckConstraint(
            "status <> 'approved_with_conditions' OR conditions IS NOT NULL",
            name="dpia_conditions_required",
        ),
        sa.CheckConstraint(
            f"status NOT IN ({_DECIDED}) OR decided_at IS NOT NULL",
            name="dpia_decided_at_required",
        ),
    )
    op.create_index("dpia_assessments_status_idx", "dpia_assessments", ["status", "next_review_on"])


def downgrade() -> None:
    op.drop_index("dpia_assessments_status_idx", table_name="dpia_assessments")
    op.drop_table("dpia_assessments")
    op.drop_index("compliance_vendors_status_idx", table_name="compliance_vendors")
    op.drop_table("compliance_vendors")
    op.drop_index("data_processing_records_status_idx", table_name="data_processing_records")
    op.drop_table("data_processing_records")
