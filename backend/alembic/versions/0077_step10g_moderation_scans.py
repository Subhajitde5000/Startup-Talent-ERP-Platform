"""Step 10g: pre-publication scans; community reports.

Revision ID: 0077_step10g_moderation_scans
Revises: 0076_step10f_community_polls

- New table ``moderation_scans`` (deviations from schema.sql on the model:
  no ``risk_score``, nullable ``target_id``, ``author_id`` added, text +
  CHECK instead of the enum).
- ``user_reports.category`` CHECK gains ``unsolicited_fundraising`` (plan
  D16), and a new index ``user_reports_reporter_idx (reporter_id,
  created_at DESC)`` serves "my reports".
- ``policy_rules.surface`` CHECK gains ``community_post`` and
  ``community_comment`` (the scan's 15g surfaces, D10).

The scan rules themselves are reference data created by
``scripts/bootstrap_community.py``, not here. No rows are inserted.

Downgrade refuses to run while reports or rules use the new values.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0077_step10g_moderation_scans"
down_revision: str | None = "0076_step10f_community_polls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_TARGETS = (
    "'user','organization','job','application','post','comment','message','offer',"
    "'document','review'"
)
_CATEGORIES = (
    "'spam','scam','impersonation','harassment','inappropriate','misleading',"
    "'discrimination','no_show','confidentiality_breach','privacy','other'"
)
_SURFACES = (
    "'job_posting','screening_question','message','offer_letter','assessment',"
    "'profile','mentorship_session','applicant_note','data_room','review'"
)
_NEW_CATEGORY = "'unsolicited_fundraising'"
_NEW_SURFACES = "'community_post','community_comment'"
_CATEGORY_CHECK = "user_report_category_valid"
_SURFACE_CHECK = "policy_rule_surface_valid"


def upgrade() -> None:
    op.create_table(
        "moderation_scans",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("target_type", sa.String(16), nullable=False),
        sa.Column("target_id", sa.Uuid()),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("engine", sa.String(32), nullable=False, server_default="rules"),
        sa.Column("verdict", sa.String(8), nullable=False),
        sa.Column("matched_rules", sa.JSON(), nullable=False),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "verdict IN ('allow','flag','block')", name="moderation_scan_verdict_valid"
        ),
        sa.CheckConstraint(f"target_type IN ({_TARGETS})", name="moderation_scan_target_valid"),
    )
    op.create_index(
        "moderation_scans_target_idx",
        "moderation_scans",
        ["target_type", "target_id", sa.text("created_at DESC")],
    )
    op.create_index(
        "moderation_scans_author_idx", "moderation_scans", ["author_id", sa.text("created_at DESC")]
    )

    op.drop_constraint(_CATEGORY_CHECK, "user_reports", type_="check")
    op.create_check_constraint(
        _CATEGORY_CHECK, "user_reports", f"category IN ({_CATEGORIES},{_NEW_CATEGORY})"
    )
    op.create_index(
        "user_reports_reporter_idx", "user_reports", ["reporter_id", sa.text("created_at DESC")]
    )

    op.drop_constraint(_SURFACE_CHECK, "policy_rules", type_="check")
    op.create_check_constraint(
        _SURFACE_CHECK,
        "policy_rules",
        f"surface IS NULL OR surface IN ({_SURFACES},{_NEW_SURFACES})",
    )


def downgrade() -> None:
    conn = op.get_bind()
    if conn.execute(
        sa.text(f"SELECT 1 FROM user_reports WHERE category IN ({_NEW_CATEGORY})")
    ).first():
        raise RuntimeError("Reports use 'unsolicited_fundraising'; recategorise them first.")
    if conn.execute(
        sa.text(f"SELECT 1 FROM policy_rules WHERE surface IN ({_NEW_SURFACES})")
    ).first():
        raise RuntimeError("Policy rules use a community surface; change them first.")
    op.drop_constraint(_SURFACE_CHECK, "policy_rules", type_="check")
    op.create_check_constraint(
        _SURFACE_CHECK, "policy_rules", f"surface IS NULL OR surface IN ({_SURFACES})"
    )
    op.drop_index("user_reports_reporter_idx", table_name="user_reports")
    op.drop_constraint(_CATEGORY_CHECK, "user_reports", type_="check")
    op.create_check_constraint(_CATEGORY_CHECK, "user_reports", f"category IN ({_CATEGORIES})")
    op.drop_index("moderation_scans_author_idx", table_name="moderation_scans")
    op.drop_index("moderation_scans_target_idx", table_name="moderation_scans")
    op.drop_table("moderation_scans")
