"""Step 15b: admin audit log.

Revision ID: 0055_step15b_audit_log
Revises: 0054_step15a_admin_access

Three new tables: ``audit_events`` (hash-chained, append-only),
``audit_integrity_checks`` (insert-only) and ``audit_export_requests``.
On PostgreSQL a trigger function ``audit_append_only()`` and two triggers
per insert-only table refuse UPDATE, DELETE and TRUNCATE. ``downgrade``
removes exactly these objects. Deviations from schema.sql are approved in
the 15b plan and documented on the models (``app/models/audit.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later.

No rows are inserted (AGENTS.md section 6).
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0055_step15b_audit_log"
down_revision: str | None = "0054_step15a_admin_access"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_BIGINT = sa.BigInteger().with_variant(sa.Integer(), "sqlite")

_FUNCTION = """
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit table % is append-only (% refused)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$
"""
_TABLES = ("audit_events", "audit_integrity_checks")


def upgrade() -> None:
    op.create_table(
        "audit_events",
        sa.Column("id", _BIGINT, primary_key=True, autoincrement=False),
        sa.Column("created_at", _DT, nullable=False),
        sa.Column("actor_id", sa.Uuid()),
        sa.Column("actor_role", sa.String(16), nullable=False),
        sa.Column("permission", sa.String(64)),
        sa.Column("category", sa.String(32), nullable=False),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("target_type", sa.String(32)),
        sa.Column("target_id", sa.Uuid()),
        sa.Column("target_field", sa.String(64)),
        sa.Column("org_id", sa.Uuid()),
        sa.Column("case_id", sa.Uuid()),
        sa.Column("reason", sa.Text()),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("before_state", sa.JSON()),
        sa.Column("after_state", sa.JSON()),
        sa.Column("ip", sa.String(45)),
        sa.Column("device", sa.String(255)),
        sa.Column("session_id", sa.Uuid()),
        sa.Column("source_app", sa.String(16), nullable=False),
        sa.Column("source_route", sa.String(255)),
        sa.Column("request_id", sa.String(64)),
        sa.Column("prev_hash", sa.String(64), nullable=False),
        sa.Column("row_hash", sa.String(64), nullable=False),
        sa.CheckConstraint(
            "category IN ('admin_action','sensitive_access','security','configuration',"
            "'money','moderation','verification','system')",
            name="audit_category_valid",
        ),
        sa.CheckConstraint(
            "outcome IN ('success','failure','partial','denied')", name="audit_outcome_valid"
        ),
        sa.CheckConstraint(
            "actor_role IN ('analyst','support','manager','super_admin','system')",
            name="audit_actor_role_valid",
        ),
        sa.CheckConstraint("source_app IN ('admin','cli')", name="audit_source_app_valid"),
        sa.CheckConstraint(
            "length(prev_hash) = 64 AND length(row_hash) = 64", name="audit_hash_length"
        ),
    )
    op.create_index("audit_events_created_idx", "audit_events", [sa.text("created_at DESC")])
    op.create_index(
        "audit_events_actor_idx", "audit_events", ["actor_id", sa.text("created_at DESC")]
    )
    op.create_index(
        "audit_events_target_idx",
        "audit_events",
        ["target_type", "target_id", sa.text("created_at DESC")],
    )
    op.create_index(
        "audit_events_category_idx", "audit_events", ["category", sa.text("created_at DESC")]
    )
    op.create_index("audit_events_org_idx", "audit_events", ["org_id", sa.text("created_at DESC")])

    op.create_table(
        "audit_integrity_checks",
        sa.Column("id", _BIGINT, sa.Identity(always=True), primary_key=True),
        sa.Column("mode", sa.String(16), nullable=False),
        sa.Column("from_id", sa.BigInteger(), nullable=False),
        sa.Column("verified_through", sa.BigInteger(), nullable=False),
        sa.Column("head_hash", sa.String(64)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("gap_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("mismatch_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("started_by", sa.Uuid()),
        sa.Column("checked_at", _DT, nullable=False),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("status IN ('ok','gaps','failed')", name="audit_integrity_status_valid"),
        sa.CheckConstraint("mode IN ('incremental','full')", name="audit_integrity_mode_valid"),
        sa.CheckConstraint(
            "gap_count >= 0 AND mismatch_count >= 0", name="audit_integrity_counts_valid"
        ),
    )
    op.create_index(
        "audit_integrity_checked_idx", "audit_integrity_checks", [sa.text("checked_at DESC")]
    )

    op.create_table(
        "audit_export_requests",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("scope", sa.JSON(), nullable=False),
        sa.Column("purpose", sa.Text(), nullable=False),
        sa.Column(
            "requester_id",
            sa.Uuid(),
            sa.ForeignKey("admin_members.user_id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("format", sa.String(8), nullable=False, server_default="csv"),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column(
            "approver_id",
            sa.Uuid(),
            sa.ForeignKey("admin_members.user_id", ondelete="RESTRICT"),
        ),
        sa.Column("decided_at", _DT),
        sa.Column("decision_note", sa.Text()),
        sa.Column("row_count", sa.Integer()),
        sa.Column("file_id", sa.Uuid(), sa.ForeignKey("files.id", ondelete="SET NULL")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("expires_at", _DT),
        sa.CheckConstraint(
            "status IN ('pending','approved','processing','ready','expired','denied','failed')",
            name="audit_export_status_valid",
        ),
        sa.CheckConstraint("format IN ('csv')", name="audit_export_format_valid"),
        sa.CheckConstraint(
            "length(purpose) BETWEEN 10 AND 500", name="audit_export_purpose_length"
        ),
        sa.CheckConstraint(
            "approver_id IS NULL OR approver_id <> requester_id",
            name="audit_export_maker_checker",
        ),
        sa.CheckConstraint(
            "status NOT IN ('approved','processing','ready','expired','denied','failed')"
            " OR (approver_id IS NOT NULL AND decided_at IS NOT NULL)",
            name="audit_export_decided",
        ),
        sa.CheckConstraint(
            "status <> 'ready' OR (file_id IS NOT NULL AND expires_at IS NOT NULL)",
            name="audit_export_ready_valid",
        ),
    )
    op.create_index(
        "audit_export_requests_requester_idx",
        "audit_export_requests",
        ["requester_id", sa.text("created_at DESC")],
    )
    op.create_index(
        "audit_export_requests_status_idx",
        "audit_export_requests",
        ["status", sa.text("created_at DESC")],
    )

    if op.get_bind().dialect.name == "postgresql":
        op.execute(_FUNCTION)
        for table in _TABLES:
            op.execute(
                f"CREATE TRIGGER {table}_no_change BEFORE UPDATE OR DELETE ON {table} "
                "FOR EACH ROW EXECUTE FUNCTION audit_append_only()"
            )
            op.execute(
                f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
                "FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only()"
            )


def downgrade() -> None:
    # DROP TABLE removes the triggers with the table; the function goes last.
    op.drop_index("audit_export_requests_status_idx", table_name="audit_export_requests")
    op.drop_index("audit_export_requests_requester_idx", table_name="audit_export_requests")
    op.drop_table("audit_export_requests")
    op.drop_index("audit_integrity_checked_idx", table_name="audit_integrity_checks")
    op.drop_table("audit_integrity_checks")
    for index in (
        "audit_events_org_idx",
        "audit_events_category_idx",
        "audit_events_target_idx",
        "audit_events_actor_idx",
        "audit_events_created_idx",
    ):
        op.drop_index(index, table_name="audit_events")
    op.drop_table("audit_events")
    if op.get_bind().dialect.name == "postgresql":
        op.execute("DROP FUNCTION IF EXISTS audit_append_only()")
