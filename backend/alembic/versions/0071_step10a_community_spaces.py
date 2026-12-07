"""Step 10a: community spaces and membership.

Revision ID: 0071_step10a_community_spaces
Revises: 0070_step15q_notifications_read

Two new tables: ``community_spaces`` (reference data created by the
bootstrap command and managed by admin; ``allowed_roles`` empty = every
role) and ``community_space_members`` (join/follow state plus per-space
moderators and hosts). Deviations from schema.sql are approved in the
10a-10d plan and documented on the models (``app/models/community.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted; the
starting spaces come from ``scripts/bootstrap_community_spaces.py``.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0071_step10a_community_spaces"
down_revision: str | None = "0070_step15q_notifications_read"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_CATEGORIES = "'discussion','question','showcase','announcement','ama','feedback'"
_SPACE_ROLES = "'member','moderator','host'"


def upgrade() -> None:
    op.create_table(
        "community_spaces",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slug", sa.String(80), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("category", sa.String(16), nullable=False, server_default="discussion"),
        sa.Column("description", sa.Text()),
        sa.Column("rules", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("audience", sa.String(120)),
        sa.Column("allowed_roles", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("allowed_post_types", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column(
            "anonymous_allowed", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column("icon", sa.String(40)),
        sa.Column("member_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("display_order", sa.SmallInteger(), nullable=False, server_default="0"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"category IN ({_CATEGORIES})", name="community_space_category"),
        sa.CheckConstraint("member_count >= 0", name="community_space_member_count"),
    )
    op.create_index("community_spaces_slug_key", "community_spaces", ["slug"], unique=True)
    op.create_index(
        "community_spaces_order_idx",
        "community_spaces",
        ["display_order"],
        postgresql_where=sa.text("NOT is_archived"),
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
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("role_in_space", sa.String(16), nullable=False, server_default="member"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"role_in_space IN ({_SPACE_ROLES})", name="space_role_valid"),
    )
    op.create_index("community_space_members_user_idx", "community_space_members", ["user_id"])


def downgrade() -> None:
    op.drop_table("community_space_members")
    op.drop_table("community_spaces")
