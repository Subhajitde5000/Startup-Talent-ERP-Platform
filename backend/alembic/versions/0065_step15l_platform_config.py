"""Step 15l: platform configuration.

Revision ID: 0065_step15l_platform_config
Revises: 0064_step15k_compliance_ops

Three new tables: ``feature_flags`` and ``platform_limits`` (registries
only, plans L1 / L2) and ``admin_preferences`` (each admin's own console
preferences, not in schema.sql). Deviations from schema.sql are approved
in the 15l plan and documented on the models
(``app/models/platform_config.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0065_step15l_platform_config"
down_revision: str | None = "0064_step15k_compliance_ops"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_TEAM = "'product','platform','security','trust','ai_quality','payments','identity','hiring','data'"
_FLAG_KIND = "'boolean','number','string','json'"
_FLAG_STATUS = "'off','on','staged','archived'"
# The seven non-empty subsets of development / staging / production, each
# stored in that order.
_ENVIRONMENTS = (
    "'development','staging','production','development,staging',"
    "'development,production','staging,production','development,staging,production'"
)
_SCOPE = "'global','org','user'"
_THEME = "'system','light','dark'"
_DENSITY = "'comfortable','compact'"
_FONT_SCALE = "'small','default','large'"
# The optional notification categories x channels (security and
# escalations are always on and have no columns).
_CHANNELS = tuple(
    f"{category}_{channel}"
    for category in ("sla_breaches", "approvals", "maintenance")
    for channel in ("in_app", "email", "push")
)


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def _admin(name: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL"))


def _key_check(column: str, name: str) -> sa.CheckConstraint:
    return sa.CheckConstraint(
        f"length({column}) BETWEEN 2 AND 63 AND {column} = lower({column})", name=name
    )


def upgrade() -> None:
    op.create_table(
        "feature_flags",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("key", sa.String(63), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.String(2000)),
        sa.Column("flag_type", sa.String(16), nullable=False),
        sa.Column("value", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("environments", sa.String(64), nullable=False),
        sa.Column("rollout_pct", sa.SmallInteger(), nullable=False),
        sa.Column("owner_team", sa.String(16), nullable=False),
        _admin("changed_by"),
        *_timestamps(),
        _key_check("key", "feature_flag_key_valid"),
        sa.CheckConstraint(f"flag_type IN ({_FLAG_KIND})", name="feature_flag_type_valid"),
        sa.CheckConstraint(f"status IN ({_FLAG_STATUS})", name="feature_flag_status_valid"),
        sa.CheckConstraint(
            f"environments IN ({_ENVIRONMENTS})", name="feature_flag_environments_valid"
        ),
        sa.CheckConstraint(
            "rollout_pct >= 0 AND rollout_pct <= 100", name="feature_flag_rollout_valid"
        ),
        sa.CheckConstraint(f"owner_team IN ({_TEAM})", name="feature_flag_owner_valid"),
    )
    op.create_index("feature_flags_key_key", "feature_flags", ["key"], unique=True)
    op.create_index("feature_flags_status_idx", "feature_flags", ["status", "owner_team"])

    op.create_table(
        "platform_limits",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("limit_key", sa.String(63), nullable=False),
        sa.Column("label", sa.String(200), nullable=False),
        sa.Column("value_num", sa.Numeric(18, 4)),
        sa.Column("value_text", sa.String(200)),
        sa.Column("unit", sa.String(32)),
        sa.Column("scope", sa.String(16), nullable=False),
        sa.Column("owner_team", sa.String(16), nullable=False),
        _admin("updated_by"),
        *_timestamps(),
        _key_check("limit_key", "platform_limit_key_valid"),
        sa.CheckConstraint(
            "(value_num IS NULL) <> (value_text IS NULL)", name="platform_limit_has_value"
        ),
        sa.CheckConstraint(
            "value_num IS NULL OR value_num >= 0", name="platform_limit_value_not_negative"
        ),
        sa.CheckConstraint(f"scope IN ({_SCOPE})", name="platform_limit_scope_valid"),
        sa.CheckConstraint(f"owner_team IN ({_TEAM})", name="platform_limit_owner_valid"),
    )
    op.create_index("platform_limits_key_key", "platform_limits", ["limit_key"], unique=True)

    op.create_table(
        "admin_preferences",
        sa.Column(
            "admin_id",
            sa.Uuid(),
            sa.ForeignKey(_ADMIN, ondelete="CASCADE"),
            primary_key=True,
        ),
        *[sa.Column(name, sa.Boolean(), nullable=False) for name in _CHANNELS],
        sa.Column("theme", sa.String(16), nullable=False),
        sa.Column("density", sa.String(16), nullable=False),
        sa.Column("font_scale", sa.String(16), nullable=False),
        sa.Column("high_contrast", sa.Boolean(), nullable=False),
        sa.Column("reduce_motion", sa.Boolean(), nullable=False),
        *_timestamps(),
        sa.CheckConstraint(f"theme IN ({_THEME})", name="admin_preferences_theme_valid"),
        sa.CheckConstraint(f"density IN ({_DENSITY})", name="admin_preferences_density_valid"),
        sa.CheckConstraint(
            f"font_scale IN ({_FONT_SCALE})", name="admin_preferences_font_scale_valid"
        ),
    )


def downgrade() -> None:
    op.drop_table("admin_preferences")
    op.drop_index("platform_limits_key_key", table_name="platform_limits")
    op.drop_table("platform_limits")
    op.drop_index("feature_flags_status_idx", table_name="feature_flags")
    op.drop_index("feature_flags_key_key", table_name="feature_flags")
    op.drop_table("feature_flags")
