"""Step 10g: stored pre-publication moderation scans.

Revision ID: 0076_step10g_moderation_scans
Revises: 0075_step10ef_feed_polls

``moderation_scans`` follows schema.sql (section 11): one row per scanned
piece of content. Only rule ids and the risk score are stored — never the
scanned text (plan D3). ``target_id`` is a plain uuid (no FK): a blocked
post is never inserted, yet its scan row remains as evidence.

Deviations (same conventions as 15b-15e): native enum
``moderation_target`` -> text + CHECK with the ``ModerationTarget``
values; ``score_100`` domain -> smallint + CHECK 0-100.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0076_step10g_moderation_scans"
down_revision: str | None = "0075_step10ef_feed_polls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_TARGETS = (
    "'user','organization','job','application','post','comment',"
    "'message','offer','document','review'"
)


def upgrade() -> None:
    op.create_table(
        "moderation_scans",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("target_type", sa.String(16), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("engine", sa.String(32), nullable=False, server_default="rules"),
        sa.Column("risk_score", sa.SmallInteger(), nullable=True),
        sa.Column("verdict", sa.String(8), nullable=False),
        sa.Column("matched_rules", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"target_type IN ({_TARGETS})", name="moderation_scan_target_valid"),
        sa.CheckConstraint(
            "risk_score IS NULL OR (risk_score >= 0 AND risk_score <= 100)",
            name="moderation_scan_risk_valid",
        ),
        sa.CheckConstraint(
            "verdict IN ('allow','flag','block')", name="moderation_scan_verdict_valid"
        ),
    )
    op.create_index(
        "moderation_scans_target_idx",
        "moderation_scans",
        ["target_type", "target_id", sa.text("created_at DESC")],
    )


def downgrade() -> None:
    op.drop_index("moderation_scans_target_idx", table_name="moderation_scans")
    op.drop_table("moderation_scans")
