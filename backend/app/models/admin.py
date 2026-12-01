"""Admin console operators and MFA factors (Step 15a; schema.sql section 2).

Deviations from schema.sql (approved in the 15a plan):

``admin_members``
- ``mfa_required`` is dropped: BUILD_PLAN requires MFA for every admin, so a
  per-member opt-out would only be a hole.
- ``ip_allowlist`` is a JSON list of CIDR strings instead of ``inet[]``.
  The project already stores ``inet`` as text (see ``app/models/user.py``)
  so the same models run on PostgreSQL and SQLite; entries are validated
  with ``ipaddress`` in the schema layer. Empty list = no IP restriction.
- ``permission_level`` is VARCHAR + CHECK (the project's enum convention).
- ``session_ttl_min`` is the IDLE timeout of an admin session (plan A2); the
  absolute cap is ``ADMIN_SESSION_MAX_HOURS``.

``user_mfa_factors``
- ``kind`` is narrowed to ``totp`` and ``recovery_code`` (the only two kinds
  15a builds). sms/webauthn widen the CHECK when they land.
- ``code_hash`` is added for recovery codes (SHA-256 hex). A hash does not
  belong in a column called ``secret_encrypted``, which holds the AES-GCM
  ciphertext of a TOTP secret. A CHECK ties each kind to its column.
- ``last_used_at`` on a TOTP row is the start of the last accepted 30-second
  time step, which is what blocks replay of the same code.
- One live TOTP factor per user (partial unique index).
"""

import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class AdminPermissionLevel(enum.StrEnum):
    analyst = "analyst"
    support = "support"
    manager = "manager"
    super_admin = "super_admin"


# Higher rank includes every lower level's rights.
LEVEL_RANK: dict[AdminPermissionLevel, int] = {
    AdminPermissionLevel.analyst: 1,
    AdminPermissionLevel.support: 2,
    AdminPermissionLevel.manager: 3,
    AdminPermissionLevel.super_admin: 4,
}


class MfaFactorKind(enum.StrEnum):
    totp = "totp"
    recovery_code = "recovery_code"


class AdminMember(Base):
    __tablename__ = "admin_members"

    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        primary_key=True,
    )
    permission_level: Mapped[AdminPermissionLevel] = mapped_column(
        SAEnum(AdminPermissionLevel, name="admin_permission_level", native_enum=False, length=16),
        nullable=False,
    )
    department: Mapped[str | None] = mapped_column(String(80), nullable=True)
    ip_allowlist: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    session_ttl_min: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=30, server_default=text("30")
    )
    emergency_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_review_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint(
            "permission_level IN ('analyst','support','manager','super_admin')",
            name="admin_members_level_valid",
        ),
        CheckConstraint(
            "session_ttl_min BETWEEN 5 AND 480", name="admin_members_session_ttl_range"
        ),
    )


class UserMfaFactor(Base):
    __tablename__ = "user_mfa_factors"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[MfaFactorKind] = mapped_column(
        SAEnum(MfaFactorKind, name="mfa_factor_kind", native_enum=False, length=16),
        nullable=False,
    )
    label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    code_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint("kind IN ('totp','recovery_code')", name="user_mfa_factors_kind_valid"),
        CheckConstraint(
            "(kind = 'totp' AND secret_encrypted IS NOT NULL AND code_hash IS NULL)"
            " OR (kind = 'recovery_code' AND code_hash IS NOT NULL"
            " AND secret_encrypted IS NULL)",
            name="user_mfa_factors_secret_matches_kind",
        ),
        Index(
            "user_mfa_user_idx",
            "user_id",
            postgresql_where=text("deleted_at IS NULL"),
            sqlite_where=text("deleted_at IS NULL"),
        ),
        # At most one live authenticator per user: a re-enrollment soft-deletes
        # the old row first, so a second live TOTP can only be a bug.
        Index(
            "user_mfa_one_totp_idx",
            "user_id",
            unique=True,
            postgresql_where=text("kind = 'totp' AND deleted_at IS NULL"),
            sqlite_where=text("kind = 'totp' AND deleted_at IS NULL"),
        ),
    )
