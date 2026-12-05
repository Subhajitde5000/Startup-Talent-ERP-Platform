"""Step 10c: community comments and the accepted answer.

Revision ID: 0073_step10c_community_comments
Revises: 0072_step10b_community_posts

One new table, ``community_comments``, plus ``community_posts.
accepted_comment_id`` with its foreign key (the circular relation, added
through ``batch_alter_table`` so SQLite can rebuild the table). Deviations
from schema.sql are documented on the model.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0073_step10c_community_comments"
down_revision: str | None = "0072_step10b_community_posts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_STATUS = "'draft','published','flagged','hidden','removed'"
_ROLES = "'startup','mentor','investor','jobseeker','employer'"
_FK = "community_posts_accepted_comment_fk"


def upgrade() -> None:
    op.create_table(
        "community_comments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "parent_id", sa.Uuid(), sa.ForeignKey("community_comments.id", ondelete="CASCADE")
        ),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("author_role", sa.String(16), nullable=False),
        sa.Column("is_anonymous", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("helpful_votes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("edited_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT),
        sa.CheckConstraint(f"status IN ({_STATUS})", name="community_comments_status_valid"),
        sa.CheckConstraint(
            f"author_role IN ({_ROLES})", name="community_comments_author_role_valid"
        ),
        sa.CheckConstraint(
            "length(trim(body)) BETWEEN 1 AND 5000", name="community_comments_body_check"
        ),
        sa.CheckConstraint("helpful_votes >= 0", name="community_comments_helpful_check"),
        sa.CheckConstraint(
            "parent_id IS NULL OR parent_id <> id", name="community_comments_parent_check"
        ),
    )
    op.create_index(
        "community_comments_post_idx", "community_comments", ["post_id", "created_at", "id"]
    )
    op.create_index(
        "community_comments_parent_idx", "community_comments", ["parent_id", "created_at", "id"]
    )
    op.create_index("community_comments_author_idx", "community_comments", ["author_id"])

    with op.batch_alter_table("community_posts") as batch:
        batch.add_column(sa.Column("accepted_comment_id", sa.Uuid()))
        batch.create_foreign_key(
            _FK, "community_comments", ["accepted_comment_id"], ["id"], ondelete="SET NULL"
        )


def downgrade() -> None:
    with op.batch_alter_table("community_posts") as batch:
        batch.drop_constraint(_FK, type_="foreignkey")
        batch.drop_column("accepted_comment_id")
    op.drop_index("community_comments_author_idx", table_name="community_comments")
    op.drop_index("community_comments_parent_idx", table_name="community_comments")
    op.drop_index("community_comments_post_idx", table_name="community_comments")
    op.drop_table("community_comments")
