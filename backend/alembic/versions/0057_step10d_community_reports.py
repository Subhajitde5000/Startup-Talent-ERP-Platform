"""Step 10d: community reports and moderation.

Revision ID: 0057_step10d_community_reports
Revises: 0056_step10c_community_comments

- ``community_space_members`` gains ``is_following``, ``muted_until``,
  ``banned_at`` and ``restriction_reason`` (mute / ban live on the member
  row, D14), plus a CHECK that a moderator row is following;
- ``community_posts`` gains ``pinned_at``, ``locked_at`` and
  ``removed_reason`` (all in schema.sql) and a partial index on pinned posts;
- ``community_comments`` gains ``removed_reason``;
- new ``user_reports`` for post / comment targets (D13).

Deviations from schema.sql are approved in the Step 10 plan (D13, D14) and
documented on the model (``app/models/community.py``, points 16-18).
Existing member rows are all follows, so ``is_following`` defaults to true.
``downgrade`` drops ``user_reports`` and every added column. Rows that
exist only to hold a restriction (not following) are deleted first, because
without the flag they would count as follows again.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0057_step10d_community_reports"
down_revision: str | None = "0056_step10c_community_comments"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
REASON_MAX = 500
REPORT_DESCRIPTION_MAX = 1000


def upgrade() -> None:
    op.add_column(
        "community_space_members",
        sa.Column("is_following", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column("community_space_members", sa.Column("muted_until", _DT))
    op.add_column("community_space_members", sa.Column("banned_at", _DT))
    op.add_column("community_space_members", sa.Column("restriction_reason", sa.String(REASON_MAX)))
    op.create_check_constraint(
        "community_space_members_moderator_follows",
        "community_space_members",
        "role_in_space = 'member' OR is_following",
    )

    op.add_column("community_posts", sa.Column("pinned_at", _DT))
    op.add_column("community_posts", sa.Column("locked_at", _DT))
    op.add_column("community_posts", sa.Column("removed_reason", sa.String(REASON_MAX)))
    op.create_index(
        "community_posts_pinned_idx",
        "community_posts",
        ["space_id", "pinned_at"],
        postgresql_where=sa.text("pinned_at IS NOT NULL"),
    )
    op.add_column("community_comments", sa.Column("removed_reason", sa.String(REASON_MAX)))

    op.create_table(
        "user_reports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("reporter_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("target_type", sa.String(16), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column("space_id", sa.Uuid(), sa.ForeignKey("community_spaces.id", ondelete="CASCADE")),
        sa.Column("category", sa.String(32), nullable=False),
        sa.Column("severity", sa.String(8), nullable=False, server_default="medium"),
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("description", sa.Text()),
        sa.Column("resolved_at", _DT),
        sa.Column("resolved_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "target_type IN ('post','comment')", name="user_reports_target_type_valid"
        ),
        sa.CheckConstraint(
            "category IN ('unsolicited_fundraising','pii_harvesting','upfront_fee_scam',"
            "'spam_commercial','harassment_abuse')",
            name="user_reports_category_valid",
        ),
        sa.CheckConstraint(
            "severity IN ('info','low','medium','high','critical')",
            name="user_reports_severity_valid",
        ),
        sa.CheckConstraint(
            "status IN ('open','actioned','dismissed')", name="user_reports_status_valid"
        ),
        sa.CheckConstraint(
            "(status = 'open') = (resolved_at IS NULL)", name="user_reports_resolution_check"
        ),
        sa.CheckConstraint(
            f"description IS NULL OR length(description) <= {REPORT_DESCRIPTION_MAX}",
            name="user_reports_description_check",
        ),
    )
    op.create_index(
        "user_reports_reporter_target_key",
        "user_reports",
        ["reporter_id", "target_type", "target_id"],
        unique=True,
    )
    op.create_index("user_reports_target_idx", "user_reports", ["target_type", "target_id"])
    op.create_index(
        "user_reports_queue_idx", "user_reports", ["space_id", "status", "created_at", "id"]
    )


def downgrade() -> None:
    op.drop_index("user_reports_queue_idx", table_name="user_reports")
    op.drop_index("user_reports_target_idx", table_name="user_reports")
    op.drop_index("user_reports_reporter_target_key", table_name="user_reports")
    op.drop_table("user_reports")

    op.drop_column("community_comments", "removed_reason")
    op.drop_index("community_posts_pinned_idx", table_name="community_posts")
    op.drop_column("community_posts", "removed_reason")
    op.drop_column("community_posts", "locked_at")
    op.drop_column("community_posts", "pinned_at")

    # Restriction-only rows are not follows; 0056 has no way to say so.
    op.execute("DELETE FROM community_space_members WHERE NOT is_following")
    op.drop_constraint(
        "community_space_members_moderator_follows", "community_space_members", type_="check"
    )
    op.drop_column("community_space_members", "restriction_reason")
    op.drop_column("community_space_members", "banned_at")
    op.drop_column("community_space_members", "muted_until")
    op.drop_column("community_space_members", "is_following")
