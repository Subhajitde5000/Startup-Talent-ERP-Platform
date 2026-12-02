"""Consent notices and per-user consent decisions (Step 15i; schema.sql section 15).

``consent_records``
    One version of a notice a user agrees to (privacy notice, marketing
    emails, AI interview recording), in one language. Drafted and published
    by managers. At most one ``active`` version per ``key`` and language;
    publishing a new one retires the previous one. An active notice cannot
    be edited (publish a new version instead), so what a user agreed to is
    always the stored text.

``user_consents``
    Append-only: every accept or withdraw is a new row (never updated or
    deleted, plan I8). The latest row per user and notice is the current
    decision. ``ip`` / ``user_agent`` are written by the server from the
    request, never by the client.

Deviations from schema.sql (approved in the 15i plan):

``consent_records``
- Added ``key`` (stable machine name, e.g. ``privacy_notice``), ``body``
  (the notice text; without it there is no proof of what was agreed to),
  ``published_at``.
- ``opt_in_rate`` dropped: computed from ``user_consents`` on read (I7).
- ``language`` NOT NULL, default ``en`` (a NULL never collides in the
  unique index, so two "no language" versions could coexist). The unique
  key is ``(key, version, language)`` instead of ``(title, version,
  language)``: the title is display text and may be reworded.
- Partial unique index: one active version per ``(key, language)``.

``user_consents``
- ``ip`` inet -> String(45) (IPv6 text; SQLite runs the tests);
  ``user_agent`` capped at 255.
- Added index ``(consent_id, user_id, accepted_at)`` for the opt-in rate.
"""

import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ConsentStatus(enum.StrEnum):
    draft = "draft"
    active = "active"
    retired = "retired"


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


class ConsentRecord(Base):
    __tablename__ = "consent_records"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    key: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    version: Mapped[str] = mapped_column(String(32), nullable=False)
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    body: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ConsentStatus.draft)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_audited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(ConsentStatus)})", name="consent_status_valid"),
        CheckConstraint(
            "status <> 'active' OR (body IS NOT NULL AND published_at IS NOT NULL)",
            name="consent_published_body",
        ),
        Index("consent_records_version_key", "key", "version", "language", unique=True),
        Index(
            "consent_records_active_key",
            "key",
            "language",
            unique=True,
            postgresql_where=text("status = 'active'"),
            sqlite_where=text("status = 'active'"),
        ),
    )


class UserConsent(Base):
    __tablename__ = "user_consents"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    consent_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("consent_records.id", ondelete="RESTRICT"),
        nullable=False,
    )
    accepted: Mapped[bool] = mapped_column(Boolean, nullable=False)
    ip: Mapped[str | None] = mapped_column(String(45))
    user_agent: Mapped[str | None] = mapped_column(String(255))
    accepted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        Index("user_consents_user_idx", "user_id", accepted_at.desc()),
        Index("user_consents_consent_idx", "consent_id", "user_id", accepted_at.desc()),
    )
