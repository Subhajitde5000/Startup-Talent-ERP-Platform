"""Step 15d: verifications.

Revision ID: 0056_step15d_verifications
Revises: 0055_step15b_audit_log

Two new tables: ``verifications`` (one request per user or organization
subject) and ``verification_checks`` (the fixed check list of a request).
Deviations from schema.sql are approved in the 15d plan and documented on
the models (``app/models/verification.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0056_step15d_verifications"
down_revision: str | None = "0055_step15b_audit_log"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_TYPES = "'identity','company','founder','investor','kyc','mentor','dpiit'"
_STATUSES = "'pending','verified','rejected','expired','revoked'"
_RISKS = "'low','medium','high','critical'"
_RESULTS = "'pending','passed','failed','skipped'"


def upgrade() -> None:
    op.create_table(
        "verifications",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("subject_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column(
            "subject_org_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE")
        ),
        sa.Column("verification_type", sa.String(16), nullable=False),
        sa.Column("applicant_name", sa.String(200)),
        sa.Column("region", sa.String(120)),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("risk", sa.String(16), nullable=False, server_default="low"),
        sa.Column("sla_due_at", _DT),
        sa.Column("submitted_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("submitted_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("reviewed_at", _DT),
        sa.Column("decision_reason", sa.Text()),
        sa.Column("applicant_message", sa.Text()),
        sa.Column("expires_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"verification_type IN ({_TYPES})", name="verification_type_valid"),
        sa.CheckConstraint(
            "(subject_user_id IS NULL) <> (subject_org_id IS NULL)",
            name="verification_has_one_subject",
        ),
        sa.CheckConstraint(f"status IN ({_STATUSES})", name="verification_status_valid"),
        sa.CheckConstraint(f"risk IN ({_RISKS})", name="verification_risk_valid"),
        sa.CheckConstraint(
            "status = 'pending' OR reviewed_at IS NOT NULL", name="verification_decided"
        ),
    )
    op.create_index("verifications_queue_idx", "verifications", ["status", "sla_due_at"])
    op.create_index("verifications_type_idx", "verifications", ["verification_type", "status"])
    op.create_index(
        "verifications_expiry_idx",
        "verifications",
        ["expires_at"],
        sqlite_where=sa.text("status = 'verified' AND expires_at IS NOT NULL"),
        postgresql_where=sa.text("status = 'verified' AND expires_at IS NOT NULL"),
    )
    op.create_index(
        "verifications_user_idx", "verifications", ["subject_user_id", sa.text("created_at DESC")]
    )
    op.create_index(
        "verifications_org_idx", "verifications", ["subject_org_id", sa.text("created_at DESC")]
    )
    op.create_index(
        "verifications_user_pending_key",
        "verifications",
        ["subject_user_id", "verification_type"],
        unique=True,
        sqlite_where=sa.text("status = 'pending' AND subject_user_id IS NOT NULL"),
        postgresql_where=sa.text("status = 'pending' AND subject_user_id IS NOT NULL"),
    )
    op.create_index(
        "verifications_org_pending_key",
        "verifications",
        ["subject_org_id", "verification_type"],
        unique=True,
        sqlite_where=sa.text("status = 'pending' AND subject_org_id IS NOT NULL"),
        postgresql_where=sa.text("status = 'pending' AND subject_org_id IS NOT NULL"),
    )

    op.create_table(
        "verification_checks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "verification_id",
            sa.Uuid(),
            sa.ForeignKey("verifications.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("check_name", sa.String(48), nullable=False),
        sa.Column("provider", sa.String(48)),
        sa.Column("result", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("detail", sa.Text()),
        sa.Column("evidence_file_id", sa.Uuid(), sa.ForeignKey("files.id", ondelete="SET NULL")),
        sa.Column("checked_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("checked_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"result IN ({_RESULTS})", name="verification_check_result_valid"),
        sa.UniqueConstraint("verification_id", "check_name", name="verification_checks_name_key"),
    )
    op.create_index(
        "verification_checks_verification_idx", "verification_checks", ["verification_id"]
    )


def downgrade() -> None:
    op.drop_index("verification_checks_verification_idx", table_name="verification_checks")
    op.drop_table("verification_checks")
    for name in (
        "verifications_org_pending_key",
        "verifications_user_pending_key",
        "verifications_org_idx",
        "verifications_user_idx",
        "verifications_expiry_idx",
        "verifications_type_idx",
        "verifications_queue_idx",
    ):
        op.drop_index(name, table_name="verifications")
    op.drop_table("verifications")
