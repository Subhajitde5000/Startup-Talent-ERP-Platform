"""Step 10g: community content scan and reports on posts and comments.

Revision ID: 0077_step10g_content_scan
Revises: 0076_step10f_community_polls

- ``moderation_scans`` (schema.sql section 13; deviations on the model):
  flag / block decisions only, rule identities only, never the text.
- ``user_reports.category`` gains ``solicitation`` (fundraising offers).
- ``policy_rules.surface`` gains ``community`` (rules that run on posts and
  comments).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0077_step10g_content_scan"
down_revision: str | None = "0076_step10f_community_polls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")

_CATEGORIES = (
    "'spam','scam','impersonation','harassment','inappropriate','misleading',"
    "'discrimination','no_show','confidentiality_breach','privacy',{extra}'other'"
)
_SURFACES = (
    "'job_posting','screening_question','message','offer_letter','assessment','profile',"
    "'mentorship_session','applicant_note','data_room','review'{extra}"
)


def _category_check(extra: str) -> None:
    op.drop_constraint("user_report_category_valid", "user_reports", type_="check")
    op.create_check_constraint(
        "user_report_category_valid",
        "user_reports",
        f"category IN ({_CATEGORIES.format(extra=extra)})",
    )


def _surface_check(extra: str) -> None:
    op.drop_constraint("policy_rule_surface_valid", "policy_rules", type_="check")
    op.create_check_constraint(
        "policy_rule_surface_valid",
        "policy_rules",
        f"surface IS NULL OR surface IN ({_SURFACES.format(extra=extra)})",
    )


def upgrade() -> None:
    op.create_table(
        "moderation_scans",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("target_type", sa.String(16), nullable=False),
        sa.Column("target_id", sa.Uuid()),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("trigger", sa.String(8), nullable=False),
        sa.Column("engine", sa.String(16), nullable=False, server_default=sa.text("'rules'")),
        sa.Column("verdict", sa.String(8), nullable=False),
        sa.Column("matched_rules", _JSON, nullable=False, server_default=sa.text("'[]'")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "target_type IN ('post','comment')", name="moderation_scan_target_valid"
        ),
        sa.CheckConstraint("verdict IN ('flag','block')", name="moderation_scan_verdict_valid"),
        sa.CheckConstraint("trigger IN ('create','edit')", name="moderation_scan_trigger_valid"),
    )
    op.create_index(
        "moderation_scans_target_idx",
        "moderation_scans",
        ["target_type", "target_id", sa.text("created_at DESC")],
    )
    op.create_index(
        "moderation_scans_actor_idx", "moderation_scans", ["actor_id", sa.text("created_at DESC")]
    )
    _category_check("'solicitation',")
    _surface_check(",'community'")


def downgrade() -> None:
    # Values the older CHECKs do not know: keep the rows, map them back.
    op.execute("UPDATE user_reports SET category = 'other' WHERE category = 'solicitation'")
    op.execute(
        "UPDATE policy_rules SET surface = NULL, state = 'paused' WHERE surface = 'community'"
    )
    _surface_check("")
    _category_check("")
    op.drop_index("moderation_scans_actor_idx", table_name="moderation_scans")
    op.drop_index("moderation_scans_target_idx", table_name="moderation_scans")
    op.drop_table("moderation_scans")
