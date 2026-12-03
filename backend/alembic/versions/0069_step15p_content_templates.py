"""Step 15p: content and templates.

Revision ID: 0069_step15p_content_templates
Revises: 0068_step15o_ai_quality

Two new tables: ``content_items`` (announcements, AI evaluation rubrics and
document templates) and ``content_versions`` (the append-only bodies).
Deviations from schema.sql are approved in the 15p plan and documented on
the models (``app/models/content.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence
from itertools import combinations

import sqlalchemy as sa

from alembic import op

revision: str = "0069_step15p_content_templates"
down_revision: str | None = "0068_step15o_ai_quality"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_TYPE = "'announcement','rubric','template'"
_STATUS = "'draft','under_review','published','archived'"
_CATEGORY = (
    "'offer_letters','employment_contracts','consulting_advisory',"
    "'internship_trainee','confidentiality_nda','contractor_freelance'"
)
# Every non-empty set of the non-admin roles, each stored in this order.
_ROLE_ORDER = ("startup", "mentor", "investor", "jobseeker", "employer")
_AUDIENCES = ",".join(
    "'" + ",".join(combo) + "'"
    for size in range(1, len(_ROLE_ORDER) + 1)
    for combo in combinations(_ROLE_ORDER, size)
)


def _admin(name: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL"))


def upgrade() -> None:
    op.create_table(
        "content_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("reference", sa.String(32), nullable=False),
        sa.Column("content_type", sa.String(16), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.String(1000)),
        sa.Column("category", sa.String(32)),
        sa.Column("audiences", sa.String(64), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("version", sa.String(16), nullable=False),
        _admin("owner_id"),
        sa.Column("published_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(f"content_type IN ({_TYPE})", name="content_item_type_valid"),
        sa.CheckConstraint(f"status IN ({_STATUS})", name="content_item_status_valid"),
        sa.CheckConstraint(f"audiences IN ({_AUDIENCES})", name="content_item_audiences_valid"),
        sa.CheckConstraint(
            f"category IS NULL OR category IN ({_CATEGORY})", name="content_item_category_valid"
        ),
        sa.CheckConstraint(
            "(content_type = 'template') = (category IS NOT NULL)",
            name="content_item_category_for_templates",
        ),
        sa.CheckConstraint(
            "status <> 'published' OR published_at IS NOT NULL",
            name="content_item_published_at",
        ),
    )
    op.create_index("content_items_reference_key", "content_items", ["reference"], unique=True)
    op.create_index("content_items_status_idx", "content_items", ["status", "content_type"])

    op.create_table(
        "content_versions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "content_id",
            sa.Uuid(),
            sa.ForeignKey("content_items.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.String(16), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        _admin("created_by"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("length(body) BETWEEN 1 AND 100000", name="content_version_body_length"),
    )
    op.create_index(
        "content_versions_unique", "content_versions", ["content_id", "version"], unique=True
    )
    op.create_index(
        "content_versions_content_idx", "content_versions", ["content_id", "created_at"]
    )


def downgrade() -> None:
    op.drop_index("content_versions_content_idx", table_name="content_versions")
    op.drop_index("content_versions_unique", table_name="content_versions")
    op.drop_table("content_versions")
    op.drop_index("content_items_status_idx", table_name="content_items")
    op.drop_index("content_items_reference_key", table_name="content_items")
    op.drop_table("content_items")
