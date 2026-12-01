"""Step 10a: community spaces and space membership.

Revision ID: 0054_step10a_community_spaces
Revises: 0053_step8g_mentor_agreements

Two new tables, ``community_spaces`` and ``community_space_members``;
``downgrade`` drops both. Deviations from schema.sql are approved in the
Step 10 plan (D1, D2, D5) and documented on the model
(``app/models/community.py``): ``category`` is ``open`` / ``lounge``, the
list columns are JSON, ``slug`` uses a ``lower(slug)`` unique index instead
of citext, ``role_in_space`` is ``member`` / ``moderator``, and the
membership table gains ``updated_at``.

No data is inserted: the demo spaces belong to the dev seed script, never
to a migration (AGENTS.md section 6).
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0054_step10a_community_spaces"
down_revision: str | None = "0053_step8g_mentor_agreements"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "community_spaces",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slug", sa.String(80), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("category", sa.String(8), nullable=False, server_default="open"),
        sa.Column("description", sa.Text()),
        sa.Column("rules", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        sa.Column("audience", sa.String(200)),
        sa.Column("allowed_roles", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        sa.Column(
            "allowed_post_types",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[\"discussion\"]'"),
        ),
        sa.Column(
            "anonymous_allowed", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column("icon", sa.String(40)),
        sa.Column("member_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("display_order", sa.SmallInteger(), nullable=False, server_default="0"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("category IN ('open','lounge')", name="community_spaces_category_valid"),
        sa.CheckConstraint("member_count >= 0", name="community_spaces_member_count_check"),
        sa.CheckConstraint(
            "length(trim(name)) BETWEEN 2 AND 120", name="community_spaces_name_check"
        ),
        sa.CheckConstraint("length(slug) BETWEEN 2 AND 80", name="community_spaces_slug_check"),
    )
    op.create_index(
        "community_spaces_slug_key",
        "community_spaces",
        [sa.text("lower(slug)")],
        unique=True,
    )
    # The space list is ordered by display_order and skips archived rows.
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
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("role_in_space", sa.String(16), nullable=False, server_default="member"),
        sa.Column("joined_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "role_in_space IN ('member','moderator')", name="community_space_members_role_valid"
        ),
    )
    # "Spaces I follow" and moderator lookups go by user.
    op.create_index("community_space_members_user_idx", "community_space_members", ["user_id"])


def downgrade() -> None:
    op.drop_index("community_space_members_user_idx", table_name="community_space_members")
    op.drop_table("community_space_members")
    op.drop_index("community_spaces_order_idx", table_name="community_spaces")
    op.drop_index("community_spaces_slug_key", table_name="community_spaces")
    op.drop_table("community_spaces")
