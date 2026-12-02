"""Step 15e: reports and moderation.

Revision ID: 0057_step15e_moderation
Revises: 0056_step15d_verifications

Two new tables: ``moderation_cases`` (one active case per subject and case
type, with queue, assignment, SLA and resolution) and ``user_reports``
(reports filed by signed-in users, linked to a case). Deviations from
schema.sql are approved in the 15e plan and documented on the models
(``app/models/moderation.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0057_step15e_moderation"
down_revision: str | None = "0056_step15d_verifications"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_STATUSES = "'open','triaged','in_review','awaiting_info','resolved','escalated','closed'"
_ACTIVE = "'open','triaged','in_review','awaiting_info','escalated'"
_PRIORITIES = "'low','normal','high','urgent','critical'"
_SEVERITIES = "'info','low','medium','high','critical'"
_TARGETS = (
    "'user','organization','job','application','post','comment','message','offer',"
    "'document','review'"
)
_CASE_TYPES = "'user_report','content','fraud','staff'"
_SOURCES = "'user_report','automated_flag','provider_alert','staff'"
_ACTIONS = "'dismissed','warned','removed','suspended'"
_CATEGORIES = (
    "'spam','scam','impersonation','harassment','inappropriate','misleading',"
    "'discrimination','no_show','confidentiality_breach','privacy','other'"
)


def upgrade() -> None:
    op.create_table(
        "moderation_cases",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("case_type", sa.String(16), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False, server_default="medium"),
        sa.Column("subject_type", sa.String(16), nullable=False),
        sa.Column("subject_id", sa.Uuid(), nullable=False),
        sa.Column("subject_label", sa.String(200)),
        sa.Column("report_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("priority", sa.String(16), nullable=False, server_default="normal"),
        sa.Column(
            "assigned_to",
            sa.Uuid(),
            sa.ForeignKey("admin_members.user_id", ondelete="SET NULL"),
        ),
        sa.Column("sla_due_at", _DT),
        sa.Column("resolution_action", sa.String(16)),
        sa.Column("resolution_note", sa.Text()),
        sa.Column("enforcement", sa.JSON()),
        sa.Column(
            "resolved_by",
            sa.Uuid(),
            sa.ForeignKey("admin_members.user_id", ondelete="SET NULL"),
        ),
        sa.Column("resolved_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"case_type IN ({_CASE_TYPES})", name="moderation_case_type_valid"),
        sa.CheckConstraint(f"source IN ({_SOURCES})", name="moderation_case_source_valid"),
        sa.CheckConstraint(f"severity IN ({_SEVERITIES})", name="moderation_case_severity_valid"),
        sa.CheckConstraint(f"subject_type IN ({_TARGETS})", name="moderation_case_subject_valid"),
        sa.CheckConstraint(f"status IN ({_STATUSES})", name="moderation_case_status_valid"),
        sa.CheckConstraint(f"priority IN ({_PRIORITIES})", name="moderation_case_priority_valid"),
        sa.CheckConstraint(
            f"resolution_action IS NULL OR resolution_action IN ({_ACTIONS})",
            name="moderation_case_resolution_valid",
        ),
        sa.CheckConstraint("report_count >= 0", name="moderation_case_report_count_valid"),
        sa.CheckConstraint(
            "status <> 'resolved' OR (resolved_at IS NOT NULL AND resolution_action IS NOT NULL)",
            name="moderation_case_resolved",
        ),
    )
    op.create_index(
        "moderation_cases_queue_idx", "moderation_cases", ["status", "priority", "sla_due_at"]
    )
    op.create_index(
        "moderation_cases_subject_idx", "moderation_cases", ["subject_type", "subject_id"]
    )
    op.create_index("moderation_cases_type_idx", "moderation_cases", ["case_type", "status"])
    op.create_index("moderation_cases_assignee_idx", "moderation_cases", ["assigned_to", "status"])
    op.create_index(
        "moderation_cases_active_subject_key",
        "moderation_cases",
        ["subject_type", "subject_id", "case_type"],
        unique=True,
        sqlite_where=sa.text(f"status IN ({_ACTIVE})"),
        postgresql_where=sa.text(f"status IN ({_ACTIVE})"),
    )

    op.create_table(
        "user_reports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("reporter_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("target_type", sa.String(16), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("category", sa.String(32), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False, server_default="medium"),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("case_id", sa.Uuid(), sa.ForeignKey("moderation_cases.id", ondelete="SET NULL")),
        sa.Column("dismiss_reason", sa.Text()),
        sa.Column("resolved_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"target_type IN ({_TARGETS})", name="user_report_target_valid"),
        sa.CheckConstraint(f"category IN ({_CATEGORIES})", name="user_report_category_valid"),
        sa.CheckConstraint(f"severity IN ({_SEVERITIES})", name="user_report_severity_valid"),
        sa.CheckConstraint(f"status IN ({_STATUSES})", name="user_report_status_valid"),
    )
    op.create_index("user_reports_queue_idx", "user_reports", ["status", "severity", "created_at"])
    op.create_index("user_reports_target_idx", "user_reports", ["target_type", "target_id"])
    op.create_index("user_reports_case_idx", "user_reports", ["case_id"])
    op.create_index(
        "user_reports_open_key",
        "user_reports",
        ["reporter_id", "target_type", "target_id"],
        unique=True,
        sqlite_where=sa.text("status = 'open' AND reporter_id IS NOT NULL"),
        postgresql_where=sa.text("status = 'open' AND reporter_id IS NOT NULL"),
    )


def downgrade() -> None:
    for name in (
        "user_reports_open_key",
        "user_reports_case_idx",
        "user_reports_target_idx",
        "user_reports_queue_idx",
    ):
        op.drop_index(name, table_name="user_reports")
    op.drop_table("user_reports")
    for name in (
        "moderation_cases_active_subject_key",
        "moderation_cases_assignee_idx",
        "moderation_cases_type_idx",
        "moderation_cases_subject_idx",
        "moderation_cases_queue_idx",
    ):
        op.drop_index(name, table_name="moderation_cases")
    op.drop_table("moderation_cases")
