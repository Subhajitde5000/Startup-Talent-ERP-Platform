"""Platform configuration (Step 15l; schema.sql section 16).

``feature_flags``
    The flag registry: one row per flag key with its type, value, rollout
    percentage, environments, owning team and status. A registry only (plan
    L1): application code does not read these rows yet, so changing a flag
    here documents and plans the change; it does not switch behaviour.

``platform_limits``
    The limit registry: named quotas and throttles with a number or a text
    value, a unit, a scope and an owning team. A registry only as well:
    the limits the API enforces today stay in ``app/core/config.py`` and
    the environment (plan L2).

``admin_preferences``
    Each admin's own console preferences (notification channels per
    category, theme, density, font size, contrast, motion). One row per
    admin, created on the first change; until then the defaults apply.

Flags and limits are read by analysts and above (``config.read``). Flags
are written by managers and above (``flags.manage``), limits by super
admins (``limits.manage``). Preferences are read and changed by the admin
they belong to (``admin.profile.manage_own``). No deletes: archive a flag.
Every write is audited.

Deviations from schema.sql (approved in the 15l plan):

``feature_flags``
- ``key``: 2-63 characters of lowercase letters, digits and hyphens (no
  leading / trailing hyphen), fixed after creation. The database checks
  length and lowercase; the API checks the full pattern.
- ``environments`` is a sorted, comma-separated string checked against the
  seven non-empty subsets of development / staging / production, instead
  of ``text[]``: the same CHECK works on PostgreSQL and on the SQLite test
  database, and an empty or unknown environment cannot be stored.
- Added ``owner_team`` (the page shows and filters by the owning team).
- ``value`` is checked against ``flag_type`` by the API (boolean, number,
  string up to 500 characters, JSON object or array up to 8 KB).
- ``name`` capped at 200 characters, ``description`` at 2000.
- ``archived`` is final (enforced by the API).

``platform_limits``
- ``platform_limit_has_value`` is "exactly one" of ``value_num`` /
  ``value_text`` (schema.sql allowed both, leaving it unclear which one
  applies).
- ``limit_key`` uses the same key rule as flags and is fixed after creation.
- ``value_num`` cannot be negative (a quota or throttle below zero has no
  meaning).
- Added ``owner_team``; ``label`` capped at 200, ``value_text`` at 200,
  ``unit`` at 32.

``admin_preferences``
- New table (not in schema.sql): the settings page needs somewhere to keep
  notification and display choices. The two locked categories (security
  and escalations) have no columns: they are always on, on every channel.
- Step 15q added ``notifications_read_at`` (migration 0070): the "Mark all
  read" time of /admin/notifications.
"""

import enum
import uuid
from datetime import datetime
from decimal import Decimal
from itertools import combinations
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    SmallInteger,
    String,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

KEY_PATTERN = r"^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$"
NAME_MAX = 200
DESCRIPTION_MAX = 2000
STRING_VALUE_MAX = 500
JSON_VALUE_MAX_BYTES = 8192
LIMIT_TEXT_MAX = 200
UNIT_MAX = 32


class PlatformTeam(enum.StrEnum):
    """Owning teams for flags, limits and (Step 15m) system services."""

    product = "product"
    platform = "platform"
    security = "security"
    trust = "trust"
    ai_quality = "ai_quality"
    payments = "payments"
    identity = "identity"
    hiring = "hiring"
    data = "data"


class FlagKind(enum.StrEnum):
    """schema.sql ``flag_kind``."""

    boolean = "boolean"
    number = "number"
    string = "string"
    json = "json"


class FlagStatus(enum.StrEnum):
    off = "off"
    on = "on"
    staged = "staged"
    archived = "archived"


class FlagEnvironment(enum.StrEnum):
    development = "development"
    staging = "staging"
    production = "production"


class LimitScope(enum.StrEnum):
    global_ = "global"
    org = "org"
    user = "user"


class Theme(enum.StrEnum):
    system = "system"
    light = "light"
    dark = "dark"


class Density(enum.StrEnum):
    comfortable = "comfortable"
    compact = "compact"


class FontScale(enum.StrEnum):
    small = "small"
    default = "default"
    large = "large"


class NotificationCategory(enum.StrEnum):
    """Order is the display order on the settings page."""

    security = "security"
    escalations = "escalations"
    sla_breaches = "sla_breaches"
    approvals = "approvals"
    maintenance = "maintenance"


class NotificationChannel(enum.StrEnum):
    in_app = "in_app"
    email = "email"
    push = "push"


# Always on, on every channel; cannot be switched off.
LOCKED_CATEGORIES: tuple[NotificationCategory, ...] = (
    NotificationCategory.security,
    NotificationCategory.escalations,
)
OPTIONAL_CATEGORIES: tuple[NotificationCategory, ...] = tuple(
    c for c in NotificationCategory if c not in LOCKED_CATEGORIES
)
# Column defaults: what an admin gets before changing anything.
CHANNEL_DEFAULTS: dict[NotificationCategory, dict[NotificationChannel, bool]] = {
    NotificationCategory.sla_breaches: {
        NotificationChannel.in_app: True,
        NotificationChannel.email: True,
        NotificationChannel.push: False,
    },
    NotificationCategory.approvals: {
        NotificationChannel.in_app: True,
        NotificationChannel.email: False,
        NotificationChannel.push: False,
    },
    NotificationCategory.maintenance: {
        NotificationChannel.in_app: True,
        NotificationChannel.email: False,
        NotificationChannel.push: False,
    },
}


def channel_column(category: NotificationCategory, channel: NotificationChannel) -> str:
    return f"{category.value}_{channel.value}"


def environments_value(values: set[FlagEnvironment] | list[FlagEnvironment]) -> str:
    """The stored form: unique, in enum order, comma-separated."""
    chosen = set(values)
    return ",".join(e.value for e in FlagEnvironment if e in chosen)


def environments_list(stored: str) -> list[FlagEnvironment]:
    return [FlagEnvironment(v) for v in stored.split(",") if v]


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


ENVIRONMENT_SETS = ",".join(
    f"'{environments_value(list(combo))}'"
    for size in range(1, len(FlagEnvironment) + 1)
    for combo in combinations(FlagEnvironment, size)
)


def _admin_fk() -> Mapped[uuid.UUID | None]:
    return mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


def _key_check(column: str, name: str) -> CheckConstraint:
    # Length and lowercase only: SQLite has no regex operator, so the full
    # KEY_PATTERN (allowed characters, no edge hyphen) is checked by the API,
    # like help-article slugs.
    return CheckConstraint(
        f"length({column}) BETWEEN 2 AND 63 AND {column} = lower({column})", name=name
    )


class FeatureFlag(Base):
    __tablename__ = "feature_flags"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    key: Mapped[str] = mapped_column(String(63), nullable=False)
    name: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    description: Mapped[str | None] = mapped_column(String(DESCRIPTION_MAX))
    flag_type: Mapped[str] = mapped_column(String(16), nullable=False, default=FlagKind.boolean)
    value: Mapped[Any] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=FlagStatus.off)
    environments: Mapped[str] = mapped_column(
        String(64), nullable=False, default=FlagEnvironment.production.value
    )
    rollout_pct: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    owner_team: Mapped[str] = mapped_column(String(16), nullable=False)
    changed_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        _key_check("key", "feature_flag_key_valid"),
        CheckConstraint(f"flag_type IN ({_in(FlagKind)})", name="feature_flag_type_valid"),
        CheckConstraint(f"status IN ({_in(FlagStatus)})", name="feature_flag_status_valid"),
        CheckConstraint(
            f"environments IN ({ENVIRONMENT_SETS})", name="feature_flag_environments_valid"
        ),
        CheckConstraint(
            "rollout_pct >= 0 AND rollout_pct <= 100", name="feature_flag_rollout_valid"
        ),
        CheckConstraint(f"owner_team IN ({_in(PlatformTeam)})", name="feature_flag_owner_valid"),
        Index("feature_flags_key_key", "key", unique=True),
        Index("feature_flags_status_idx", "status", "owner_team"),
    )


class PlatformLimit(Base):
    __tablename__ = "platform_limits"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    limit_key: Mapped[str] = mapped_column(String(63), nullable=False)
    label: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    value_num: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    value_text: Mapped[str | None] = mapped_column(String(LIMIT_TEXT_MAX))
    unit: Mapped[str | None] = mapped_column(String(UNIT_MAX))
    scope: Mapped[str] = mapped_column(String(16), nullable=False, default=LimitScope.global_)
    owner_team: Mapped[str] = mapped_column(String(16), nullable=False)
    updated_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        _key_check("limit_key", "platform_limit_key_valid"),
        CheckConstraint(
            "(value_num IS NULL) <> (value_text IS NULL)", name="platform_limit_has_value"
        ),
        CheckConstraint(
            "value_num IS NULL OR value_num >= 0", name="platform_limit_value_not_negative"
        ),
        CheckConstraint(f"scope IN ({_in(LimitScope)})", name="platform_limit_scope_valid"),
        CheckConstraint(f"owner_team IN ({_in(PlatformTeam)})", name="platform_limit_owner_valid"),
        Index("platform_limits_key_key", "limit_key", unique=True),
    )


def _channel(category: NotificationCategory, channel: NotificationChannel) -> Mapped[bool]:
    return mapped_column(Boolean, nullable=False, default=CHANNEL_DEFAULTS[category][channel])


_C = NotificationCategory
_CH = NotificationChannel


class AdminPreferences(Base):
    __tablename__ = "admin_preferences"

    admin_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("admin_members.user_id", ondelete="CASCADE"),
        primary_key=True,
    )
    sla_breaches_in_app: Mapped[bool] = _channel(_C.sla_breaches, _CH.in_app)
    sla_breaches_email: Mapped[bool] = _channel(_C.sla_breaches, _CH.email)
    sla_breaches_push: Mapped[bool] = _channel(_C.sla_breaches, _CH.push)
    approvals_in_app: Mapped[bool] = _channel(_C.approvals, _CH.in_app)
    approvals_email: Mapped[bool] = _channel(_C.approvals, _CH.email)
    approvals_push: Mapped[bool] = _channel(_C.approvals, _CH.push)
    maintenance_in_app: Mapped[bool] = _channel(_C.maintenance, _CH.in_app)
    maintenance_email: Mapped[bool] = _channel(_C.maintenance, _CH.email)
    maintenance_push: Mapped[bool] = _channel(_C.maintenance, _CH.push)
    theme: Mapped[str] = mapped_column(String(16), nullable=False, default=Theme.system)
    density: Mapped[str] = mapped_column(String(16), nullable=False, default=Density.comfortable)
    font_scale: Mapped[str] = mapped_column(String(16), nullable=False, default=FontScale.default)
    high_contrast: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reduce_motion: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Step 15q: when this admin last pressed "Mark all read" on
    # /admin/notifications. Notifications are worked out on read from the
    # queues (nothing is stored per item); one whose ``occurred_at`` is
    # later than this is unread. Null = never.
    notifications_read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"theme IN ({_in(Theme)})", name="admin_preferences_theme_valid"),
        CheckConstraint(f"density IN ({_in(Density)})", name="admin_preferences_density_valid"),
        CheckConstraint(
            f"font_scale IN ({_in(FontScale)})", name="admin_preferences_font_scale_valid"
        ),
    )
