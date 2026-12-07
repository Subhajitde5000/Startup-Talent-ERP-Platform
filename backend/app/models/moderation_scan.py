"""Pre-publication content scans (Step 10g): ``moderation_scans``.

One row per server-side scan of a community post or comment (create or an
edit that changed the text). ``verdict`` is what happened:

- ``allow``: published;
- ``flag``: published as ``flagged`` and a 15e ``content`` case opened;
- ``block``: refused (422 ``CONTENT_BLOCKED``); nothing was saved.

``matched_rules`` lists the rules that matched: 15g policy rules (id, name,
severity, action and the rule phrases that matched) and the built-in
personal-data checks (key and name only - the matched number is never
stored). The text itself is never stored here.

Differences from ``database/schema.sql`` (approved in the 10g plan):

- ``risk_score`` dropped: there is no scoring model, so any number would be
  made up.
- ``target_id`` is nullable: a blocked new post or comment has no row to
  point at.
- ``author_id`` added (users, SET NULL): who wrote it, so blocked attempts
  can be traced per author.
- ``target_type`` is text + CHECK (the codebase convention), not the
  ``moderation_target`` enum. Index ``(author_id, created_at)`` added.
"""

import enum
import uuid
from datetime import datetime

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, Index, String, func, text
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.moderation import ModerationTarget


class ScanVerdict(enum.StrEnum):
    allow = "allow"
    flag = "flag"
    block = "block"


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


class ModerationScan(Base):
    __tablename__ = "moderation_scans"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    target_type: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    engine: Mapped[str] = mapped_column(
        String(32), nullable=False, default="rules", server_default="rules"
    )
    verdict: Mapped[str] = mapped_column(String(8), nullable=False)
    matched_rules: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"verdict IN ({_in(ScanVerdict)})", name="moderation_scan_verdict_valid"),
        CheckConstraint(
            f"target_type IN ({_in(ModerationTarget)})", name="moderation_scan_target_valid"
        ),
        Index("moderation_scans_target_idx", "target_type", "target_id", text("created_at DESC")),
        Index("moderation_scans_author_idx", "author_id", text("created_at DESC")),
    )
