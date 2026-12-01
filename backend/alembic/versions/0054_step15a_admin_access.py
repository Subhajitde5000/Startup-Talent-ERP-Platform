"""Step 15a: admin accounts and access.

Revision ID: 0054_step15a_admin_access
Revises: 0053_step8g_mentor_agreements

Two new tables, ``admin_members`` and ``user_mfa_factors``, plus one column
on the Step 2 table ``auth_sessions`` (``kind``: ``user`` | ``admin``) so an
admin session can never be refreshed into a user session or the reverse.
``downgrade`` removes exactly these. Deviations from schema.sql are approved
in the 15a plan and documented on the models (``app/models/admin.py``).

No rows are inserted: the first admin comes from
``scripts/bootstrap_admin.py`` and dev staff from ``scripts/seed_dev.py``,
never from a migration (AGENTS.md section 6).

NOTE: the reverted Step 10 work (PR #31) also chained ``0054_*`` onto
0053. Whichever of the two lands second must re-point its ``down_revision``.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0054_step15a_admin_access"
down_revision: str | None = "0053_step8g_mentor_agreements"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.add_column(
        "auth_sessions",
        sa.Column("kind", sa.String(8), nullable=False, server_default="user"),
    )
    op.create_check_constraint(
        "auth_sessions_kind_valid", "auth_sessions", "kind IN ('user','admin')"
    )

    op.create_table(
        "admin_members",
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            primary_key=True,
        ),
        sa.Column("permission_level", sa.String(16), nullable=False),
        sa.Column("department", sa.String(80)),
        sa.Column("ip_allowlist", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        sa.Column("session_ttl_min", sa.SmallInteger(), nullable=False, server_default="30"),
        sa.Column("emergency_phone", sa.String(32)),
        sa.Column("last_review_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("revoked_at", _DT),
        sa.CheckConstraint(
            "permission_level IN ('analyst','support','manager','super_admin')",
            name="admin_members_level_valid",
        ),
        sa.CheckConstraint(
            "session_ttl_min BETWEEN 5 AND 480", name="admin_members_session_ttl_range"
        ),
    )

    op.create_table(
        "user_mfa_factors",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("label", sa.String(80)),
        sa.Column("secret_encrypted", sa.Text()),
        sa.Column("code_hash", sa.String(64)),
        sa.Column("confirmed_at", _DT),
        sa.Column("last_used_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT),
        sa.CheckConstraint("kind IN ('totp','recovery_code')", name="user_mfa_factors_kind_valid"),
        sa.CheckConstraint(
            "(kind = 'totp' AND secret_encrypted IS NOT NULL AND code_hash IS NULL)"
            " OR (kind = 'recovery_code' AND code_hash IS NOT NULL"
            " AND secret_encrypted IS NULL)",
            name="user_mfa_factors_secret_matches_kind",
        ),
    )
    op.create_index(
        "user_mfa_user_idx",
        "user_mfa_factors",
        ["user_id"],
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "user_mfa_one_totp_idx",
        "user_mfa_factors",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("kind = 'totp' AND deleted_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("user_mfa_one_totp_idx", table_name="user_mfa_factors")
    op.drop_index("user_mfa_user_idx", table_name="user_mfa_factors")
    op.drop_table("user_mfa_factors")
    op.drop_table("admin_members")
    op.drop_constraint("auth_sessions_kind_valid", "auth_sessions", type_="check")
    op.drop_column("auth_sessions", "kind")
