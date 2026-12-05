"""Step 10a: community spaces and membership.

Revision ID: 0071_step10a_community_spaces
Revises: 0070_step15q_notifications_read

Two new tables: ``community_spaces`` and ``community_space_members``.
Deviations from schema.sql are approved in the 10a-10d plan and documented
on the models (``app/models/community.py``). Spaces are reference data
created by ``scripts/bootstrap_community.py``; no rows are inserted here.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0071_step10a_community_spaces"
down_revision: str | None = "0070_step15q_notifications_read"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "community_spaces",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slug", sa.String(64), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.String(1000)),
        sa.Column("rules", sa.JSON(), nullable=False),
        sa.Column("audience", sa.String(120)),
        sa.Column("allowed_roles", sa.JSON(), nullable=False),
        sa.Column("allowed_post_types", sa.JSON(), nullable=False),
        sa.Column("anonymous_allowed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("icon", sa.String(40)),
        sa.Column("member_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("display_order", sa.SmallInteger(), nullable=False, server_default="0"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("member_count >= 0", name="community_spaces_member_count_check"),
        sa.CheckConstraint("slug = lower(slug)", name="community_spaces_slug_lower_check"),
        sa.CheckConstraint("length(trim(name)) >= 2", name="community_spaces_name_check"),
    )
    op.create_index("community_spaces_slug_key", "community_spaces", ["slug"], unique=True)
    op.create_index(
        "community_spaces_order_idx",
        "community_spaces",
        ["display_order"],
        postgresql_where=sa.text("NOT is_archived"),
        sqlite_where=sa.text("NOT is_archived"),
    )

    op.create_table(
        "community_space_members",
        sa.Column(
            "space_id",
            sa.Uuid(),
            sa.ForeignKey("community_spaces.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("role_in_space", sa.String(16), nullable=False, server_default="member"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "role_in_space IN ('member','moderator','host')", name="space_role_valid"
        ),
    )
    op.create_index("community_space_members_user_idx", "community_space_members", ["user_id"])


def downgrade() -> None:
    op.drop_index("community_space_members_user_idx", table_name="community_space_members")
    op.drop_table("community_space_members")
    op.drop_index("community_spaces_order_idx", table_name="community_spaces")
    op.drop_index("community_spaces_slug_key", table_name="community_spaces")
    op.drop_table("community_spaces")
