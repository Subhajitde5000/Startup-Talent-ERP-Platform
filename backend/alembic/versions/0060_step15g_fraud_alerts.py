"""Step 15g (part 2): fraud detections and security alerts.

Revision ID: 0060_step15g_fraud_alerts
Revises: 0059_step15g_policies

Two new tables: ``fraud_detections`` (reviewed by staff; a confirmed
detection opens or joins a 15e moderation case) and ``security_alerts``
(raised by the system, e.g. refresh-token reuse; repeats are counted on the
open alert). Deviations from schema.sql are approved in the 15g plan and
documented on the models (``app/models/fraud.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0060_step15g_fraud_alerts"
down_revision: str | None = "0059_step15g_policies"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_SEVERITIES = "'info','low','medium','high','critical'"
_TARGETS = (
    "'user','organization','job','application','post','comment','message','offer',"
    "'document','review'"
)
_THREATS = (
    "'synthetic_identity','account_takeover','credential_stuffing','forged_document',"
    "'payment_fraud','fake_funding','scam_job','referral_abuse','location_spoofing','other'"
)
_ACTIONS = "'allow','flag','hide','remove','restrict','suspend','escalate'"
_ALERTS = (
    "'refresh_token_reuse','admin_refresh_token_reuse','brute_force','impossible_travel','other'"
)
_OPEN = "status IN ('open','acknowledged')"


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table(
        "fraud_detections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("threat_type", sa.String(32), nullable=False),
        sa.Column("target_type", sa.String(16)),
        sa.Column("target_id", sa.Uuid()),
        sa.Column("target_label", sa.String(200)),
        sa.Column("risk_score", sa.SmallInteger(), nullable=False),
        sa.Column("signals", sa.JSON(), nullable=False),
        sa.Column("automated_action", sa.String(16)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("outcome", sa.String(16)),
        sa.Column("review_note", sa.Text()),
        sa.Column("case_id", sa.Uuid(), sa.ForeignKey("moderation_cases.id", ondelete="SET NULL")),
        sa.Column("detected_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("reviewed_at", _DT),
        *_timestamps(),
        sa.CheckConstraint(f"threat_type IN ({_THREATS})", name="fraud_threat_type_valid"),
        sa.CheckConstraint(
            f"target_type IS NULL OR target_type IN ({_TARGETS})", name="fraud_target_type_valid"
        ),
        sa.CheckConstraint("(target_type IS NULL) = (target_id IS NULL)", name="fraud_target_pair"),
        sa.CheckConstraint("risk_score BETWEEN 0 AND 100", name="fraud_risk_score_valid"),
        sa.CheckConstraint(
            f"automated_action IS NULL OR automated_action IN ({_ACTIONS})",
            name="fraud_action_valid",
        ),
        sa.CheckConstraint("status IN ('open','in_review','resolved')", name="fraud_status_valid"),
        sa.CheckConstraint(
            "outcome IS NULL OR outcome IN ('confirmed','false_positive')",
            name="fraud_outcome_valid",
        ),
        sa.CheckConstraint(
            "(status = 'resolved') = (outcome IS NOT NULL AND reviewed_at IS NOT NULL)",
            name="fraud_resolved",
        ),
    )
    op.create_index(
        "fraud_detections_queue_idx",
        "fraud_detections",
        ["status", sa.text("risk_score DESC")],
    )
    op.create_index("fraud_detections_target_idx", "fraud_detections", ["target_type", "target_id"])

    op.create_table(
        "security_alerts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("alert_type", sa.String(32), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("summary", sa.String(200), nullable=False),
        sa.Column("detail", sa.Text()),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("ip", sa.String(45)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("status_reason", sa.Text()),
        sa.Column("occurrences", sa.Integer(), nullable=False),
        sa.Column("last_seen_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("resolved_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("resolved_at", _DT),
        *_timestamps(),
        sa.CheckConstraint(f"alert_type IN ({_ALERTS})", name="security_alert_type_valid"),
        sa.CheckConstraint(f"severity IN ({_SEVERITIES})", name="security_alert_severity_valid"),
        sa.CheckConstraint(
            "status IN ('open','acknowledged','resolved','false_positive')",
            name="security_alert_status_valid",
        ),
        sa.CheckConstraint("occurrences >= 1", name="security_alert_occurrences_valid"),
    )
    op.create_index(
        "security_alerts_open_idx",
        "security_alerts",
        ["status", "severity"],
        postgresql_where=sa.text(_OPEN),
        sqlite_where=sa.text(_OPEN),
    )
    op.create_index(
        "security_alerts_dedupe_idx", "security_alerts", ["alert_type", "user_id", "status"]
    )


def downgrade() -> None:
    op.drop_index("security_alerts_dedupe_idx", table_name="security_alerts")
    op.drop_index("security_alerts_open_idx", table_name="security_alerts")
    op.drop_table("security_alerts")
    op.drop_index("fraud_detections_target_idx", table_name="fraud_detections")
    op.drop_index("fraud_detections_queue_idx", table_name="fraud_detections")
    op.drop_table("fraud_detections")
