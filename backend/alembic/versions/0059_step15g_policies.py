"""Step 15g (part 1): trust policies, rules and blocklists.

Revision ID: 0059_step15g_policies
Revises: 0058_step15f_appeals_disputes

Three new tables (``trust_policies``, ``policy_blocklists``,
``policy_rules``) and the ``moderation_cases.policy_id`` link that 15e left
out until ``trust_policies`` existed. Deviations from schema.sql are
approved in the 15g plan and documented on the models
(``app/models/policy.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0059_step15g_policies"
down_revision: str | None = "0058_step15f_appeals_disputes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_SEVERITIES = "'info','low','medium','high','critical'"
_ACTIONS = "'allow','flag','hide','remove','restrict','suspend','escalate'"
_SURFACES = (
    "'job_posting','screening_question','message','offer_letter','assessment',"
    "'profile','mentorship_session','applicant_note','data_room','review'"
)
_RULE_TYPES = "'keyword','blocklist','regex','classifier','heuristic'"


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table(
        "trust_policies",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("version", sa.String(20), nullable=False),
        sa.Column("category", sa.String(60), nullable=False),
        sa.Column("effective_date", sa.Date()),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("summary", sa.Text()),
        sa.Column("surfaces", sa.JSON(), nullable=False),
        sa.Column("actions", sa.JSON(), nullable=False),
        sa.Column(
            "owner_id",
            sa.Uuid(),
            sa.ForeignKey("admin_members.user_id", ondelete="SET NULL"),
        ),
        *_timestamps(),
        sa.CheckConstraint(
            "status IN ('draft','active','retired')", name="trust_policy_status_valid"
        ),
        sa.CheckConstraint(f"severity IN ({_SEVERITIES})", name="trust_policy_severity_valid"),
        sa.UniqueConstraint("title", "version", name="trust_policy_version_unique"),
    )
    op.create_index("trust_policies_status_idx", "trust_policies", ["status", "category"])

    op.create_table(
        "policy_blocklists",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("category", sa.String(60), nullable=False),
        sa.Column("entries", sa.JSON(), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("name", name="policy_blocklists_name_key"),
    )

    op.create_table(
        "policy_rules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "policy_id",
            sa.Uuid(),
            sa.ForeignKey("trust_policies.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("rule_type", sa.String(16), nullable=False),
        sa.Column("surface", sa.String(32)),
        sa.Column("severity", sa.String(16), nullable=False),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("pattern", sa.Text()),
        sa.Column(
            "blocklist_id",
            sa.Uuid(),
            sa.ForeignKey("policy_blocklists.id", ondelete="RESTRICT"),
        ),
        *_timestamps(),
        sa.CheckConstraint("state IN ('active','paused','draft')", name="policy_rule_state_valid"),
        sa.CheckConstraint(f"rule_type IN ({_RULE_TYPES})", name="policy_rule_type_valid"),
        sa.CheckConstraint(f"severity IN ({_SEVERITIES})", name="policy_rule_severity_valid"),
        sa.CheckConstraint(f"action IN ({_ACTIONS})", name="policy_rule_action_valid"),
        sa.CheckConstraint(
            f"surface IS NULL OR surface IN ({_SURFACES})", name="policy_rule_surface_valid"
        ),
        sa.CheckConstraint(
            "state = 'draft' OR rule_type IN ('blocklist','keyword')",
            name="policy_rule_executable",
        ),
        sa.CheckConstraint(
            "(rule_type = 'blocklist') = (blocklist_id IS NOT NULL)",
            name="policy_rule_blocklist_pair",
        ),
    )
    op.create_index("policy_rules_policy_idx", "policy_rules", ["policy_id", "state"])
    op.create_index("policy_rules_blocklist_idx", "policy_rules", ["blocklist_id"])

    op.add_column(
        "moderation_cases",
        sa.Column(
            "policy_id",
            sa.Uuid(),
            sa.ForeignKey(
                "trust_policies.id",
                ondelete="SET NULL",
                name="moderation_cases_policy_id_fkey",
            ),
        ),
    )
    op.create_index("moderation_cases_policy_idx", "moderation_cases", ["policy_id"])


def downgrade() -> None:
    op.drop_index("moderation_cases_policy_idx", table_name="moderation_cases")
    op.drop_constraint("moderation_cases_policy_id_fkey", "moderation_cases", type_="foreignkey")
    op.drop_column("moderation_cases", "policy_id")
    op.drop_index("policy_rules_blocklist_idx", table_name="policy_rules")
    op.drop_index("policy_rules_policy_idx", table_name="policy_rules")
    op.drop_table("policy_rules")
    op.drop_table("policy_blocklists")
    op.drop_index("trust_policies_status_idx", table_name="trust_policies")
    op.drop_table("trust_policies")
