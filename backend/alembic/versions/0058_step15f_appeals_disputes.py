"""Step 15f: appeals and disputes.

Revision ID: 0058_step15f_appeals_disputes
Revises: 0057_step15e_moderation

Two new tables: ``moderation_appeals`` (one appeal per resolved moderation
decision, decided by a manager who did not make the decision) and
``disputes`` (disagreements between two parties, recorded and resolved by
admin staff). Deviations from schema.sql are approved in the 15f plan and
documented on the models (``app/models/appeal.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0058_step15f_appeals_disputes"
down_revision: str | None = "0057_step15e_moderation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_PRIORITIES = "'low','normal','high','urgent','critical'"
_ADMIN = "admin_members.user_id"


def upgrade() -> None:
    op.create_table(
        "moderation_appeals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column(
            "organization_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="SET NULL"),
        ),
        sa.Column(
            "original_case_id",
            sa.Uuid(),
            sa.ForeignKey("moderation_cases.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("original_decision", sa.String(16), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("priority", sa.String(16), nullable=False, server_default="normal"),
        sa.Column("outcome", sa.String(16)),
        sa.Column("recorded_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("assigned_to", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("decided_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("decided_at", _DT),
        sa.Column("decision_note", sa.Text()),
        sa.Column("reversal", sa.JSON()),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "original_decision IN ('warned','removed','suspended')",
            name="moderation_appeal_decision_valid",
        ),
        sa.CheckConstraint(
            "status IN ('open','in_review','resolved')", name="moderation_appeal_status_valid"
        ),
        sa.CheckConstraint(f"priority IN ({_PRIORITIES})", name="moderation_appeal_priority_valid"),
        sa.CheckConstraint(
            "outcome IS NULL OR outcome IN ('upheld','overturned')",
            name="moderation_appeal_outcome_valid",
        ),
        sa.CheckConstraint(
            "(status = 'resolved') = (outcome IS NOT NULL AND decided_at IS NOT NULL)",
            name="moderation_appeal_decided",
        ),
    )
    op.create_index(
        "moderation_appeals_case_key", "moderation_appeals", ["original_case_id"], unique=True
    )
    op.create_index(
        "moderation_appeals_queue_idx", "moderation_appeals", ["status", "priority", "created_at"]
    )
    op.create_index("moderation_appeals_user_idx", "moderation_appeals", ["user_id"])
    op.create_index("moderation_appeals_org_idx", "moderation_appeals", ["organization_id"])
    op.create_index(
        "moderation_appeals_assignee_idx", "moderation_appeals", ["assigned_to", "status"]
    )

    op.create_table(
        "disputes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("claimant_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column(
            "claimant_org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="SET NULL")
        ),
        sa.Column("respondent_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column(
            "respondent_org_id",
            sa.Uuid(),
            sa.ForeignKey("organizations.id", ondelete="SET NULL"),
        ),
        sa.Column("context_type", sa.String(16)),
        sa.Column("context_id", sa.Uuid()),
        sa.Column("amount", sa.Numeric(14, 2)),
        sa.Column("currency", sa.String(3), nullable=False, server_default="INR"),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("reason", sa.Text()),
        sa.Column("deadline", sa.Date()),
        sa.Column("assigned_to", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("resolution", sa.Text()),
        sa.Column("resolution_outcome", sa.String(24)),
        sa.Column("resolved_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("resolved_at", _DT),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "status IN ('open','in_review','awaiting_info','resolved')",
            name="dispute_status_valid",
        ),
        sa.CheckConstraint(
            "context_type IS NULL OR context_type IN ('offer','hire','mentorship','deliverable')",
            name="dispute_context_valid",
        ),
        sa.CheckConstraint(
            "(context_type IS NULL) = (context_id IS NULL)", name="dispute_context_pair"
        ),
        sa.CheckConstraint(
            "resolution_outcome IS NULL OR resolution_outcome IN "
            "('claimant_favoured','respondent_favoured','split','withdrawn')",
            name="dispute_outcome_valid",
        ),
        sa.CheckConstraint(
            "(status = 'resolved') = (resolution_outcome IS NOT NULL AND resolved_at IS NOT NULL)",
            name="dispute_resolved",
        ),
        sa.CheckConstraint(
            "claimant_id IS NULL OR claimant_org_id IS NULL", name="dispute_claimant_one"
        ),
        sa.CheckConstraint(
            "respondent_id IS NULL OR respondent_org_id IS NULL",
            name="dispute_respondent_one",
        ),
        sa.CheckConstraint("amount IS NULL OR amount >= 0", name="dispute_amount_valid"),
        sa.CheckConstraint(
            "length(currency) = 3 AND upper(currency) = currency", name="dispute_currency_valid"
        ),
    )
    op.create_index("disputes_queue_idx", "disputes", ["status", "deadline"])
    op.create_index("disputes_assignee_idx", "disputes", ["assigned_to", "status"])
    for name, column in (
        ("disputes_claimant_org_idx", "claimant_org_id"),
        ("disputes_respondent_org_idx", "respondent_org_id"),
        ("disputes_claimant_idx", "claimant_id"),
        ("disputes_respondent_idx", "respondent_id"),
    ):
        op.create_index(
            name, "disputes", [column], postgresql_where=sa.text(f"{column} IS NOT NULL")
        )


def downgrade() -> None:
    for name in (
        "disputes_respondent_idx",
        "disputes_claimant_idx",
        "disputes_respondent_org_idx",
        "disputes_claimant_org_idx",
        "disputes_assignee_idx",
        "disputes_queue_idx",
    ):
        op.drop_index(name, table_name="disputes")
    op.drop_table("disputes")
    for name in (
        "moderation_appeals_assignee_idx",
        "moderation_appeals_org_idx",
        "moderation_appeals_user_idx",
        "moderation_appeals_queue_idx",
        "moderation_appeals_case_key",
    ):
        op.drop_index(name, table_name="moderation_appeals")
    op.drop_table("moderation_appeals")
