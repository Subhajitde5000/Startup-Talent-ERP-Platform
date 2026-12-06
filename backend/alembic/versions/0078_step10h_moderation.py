"""Step 10h: community moderation (hide / restore, mutes, member audit rows).

Revision ID: 0078_step10h_moderation
Revises: 0077_step10g_content_scan

- ``community_posts`` / ``community_comments``: ``moderated_by``,
  ``moderated_at`` and ``moderated_via``; comments gain ``removed_reason`` like posts.
- ``community_mutes`` (GAP table, approved in the 10e-10h plan).
- ``audit_events``: actor role ``member`` and source app ``app`` for space
  moderators and hosts acting in the member app.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0078_step10h_moderation"
down_revision: str | None = "0077_step10g_content_scan"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ROLES = "'analyst','support','manager','super_admin','system'"
_APPS = "'admin','cli'"


def _audit_checks(roles: str, apps: str, *, not_valid: bool) -> None:
    op.drop_constraint("audit_actor_role_valid", "audit_events", type_="check")
    op.drop_constraint("audit_source_app_valid", "audit_events", type_="check")
    suffix = " NOT VALID" if not_valid else ""
    # Raw SQL so the downgrade can keep existing member rows (the audit log
    # is append-only and hash-chained: its rows are never rewritten).
    op.execute(
        f"ALTER TABLE audit_events ADD CONSTRAINT audit_actor_role_valid "
        f"CHECK (actor_role IN ({roles})){suffix}"
    )
    op.execute(
        f"ALTER TABLE audit_events ADD CONSTRAINT audit_source_app_valid "
        f"CHECK (source_app IN ({apps})){suffix}"
    )


def _moderation_columns(table: str) -> None:
    op.add_column(
        table, sa.Column("moderated_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"))
    )
    op.add_column(table, sa.Column("moderated_at", _DT))
    op.add_column(table, sa.Column("moderated_via", sa.String(8)))
    op.create_check_constraint(
        f"{table}_moderated_via_valid",
        table,
        "moderated_via IS NULL OR moderated_via IN ('space','admin','case')",
    )


def upgrade() -> None:
    op.add_column("community_comments", sa.Column("removed_reason", sa.String(500)))
    _moderation_columns("community_posts")
    _moderation_columns("community_comments")

    op.create_table(
        "community_mutes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("reason", sa.String(500), nullable=False),
        sa.Column("muted_until", _DT, nullable=False),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("lifted_at", _DT),
        sa.Column("lifted_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.CheckConstraint(
            "length(trim(reason)) BETWEEN 3 AND 500", name="community_mutes_reason_check"
        ),
        sa.CheckConstraint("muted_until > created_at", name="community_mutes_until_check"),
    )
    op.create_index(
        "community_mutes_active_key",
        "community_mutes",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("lifted_at IS NULL"),
        sqlite_where=sa.text("lifted_at IS NULL"),
    )
    op.create_index(
        "community_mutes_user_idx", "community_mutes", ["user_id", sa.text("created_at DESC")]
    )

    _audit_checks(f"{_ROLES},'member'", f"{_APPS},'app'", not_valid=False)


def downgrade() -> None:
    # NOT VALID: rows written by members since the upgrade stay untouched.
    _audit_checks(_ROLES, _APPS, not_valid=True)
    op.drop_index("community_mutes_user_idx", table_name="community_mutes")
    op.drop_index("community_mutes_active_key", table_name="community_mutes")
    op.drop_table("community_mutes")
    for table in ("community_comments", "community_posts"):
        op.drop_constraint(f"{table}_moderated_via_valid", table, type_="check")
        op.drop_column(table, "moderated_via")
        op.drop_column(table, "moderated_at")
        op.drop_column(table, "moderated_by")
    op.drop_column("community_comments", "removed_reason")
