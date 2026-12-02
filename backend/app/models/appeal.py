"""Appeals and disputes (Step 15f; schema.sql section 13 "TRUST & SAFETY").

Two tables:

``moderation_appeals``
    A request to look again at one resolved moderation decision (15e). The
    appellant is the person the decision was about, the author of a removed
    review, or an organization (owner/admin) whose profile or job was acted
    on; support staff can also record an appeal received by email on their
    behalf (plan D2). One appeal per decision. A manager who did not make
    the original decision upholds or overturns it; an overturn undoes what
    the decision changed and keeps that in ``reversal`` (plan D3).

``disputes``
    A disagreement between two parties (users or organizations), recorded
    by admin staff (plan D5), optionally tied to the offer, hire, mentorship
    or deliverable it is about. Staff mediate and a manager resolves it with
    an outcome. No money moves here: there is no escrow (plan D6).

Every server-side column is written only by ``appeal_service`` /
``dispute_service``.

Deviations from schema.sql (approved in the 15f plan):

``moderation_appeals``
- Enums are text + CHECK (15b/15d/15e convention).
- ``original_case_id`` NOT NULL + UNIQUE, ON DELETE RESTRICT (schema.sql:
  nullable, SET NULL): an appeal without its decision means nothing.
- ``original_decision`` free text -> the 15e resolution action, copied by
  the server (never ``dismissed``: nothing to appeal).
- ``status`` limited to ``open/in_review/resolved``; ``outcome`` free text
  -> ``upheld/overturned``.
- Added ``organization_id``, ``recorded_by``, ``decided_by``,
  ``decision_note`` (shown to the appellant) and ``reversal``.
- ``submitted_at`` dropped (same as ``created_at``).

``disputes``
- ``parties`` (text copy of the names) dropped: built from the party
  columns. ``escrow_status`` dropped (no escrow until Step 14).
- Added ``claimant_org_id`` / ``respondent_org_id`` (one of user or
  organization per side; the database allows an empty side only after a
  hard delete), ``context_type`` + ``context_id``,
  ``resolution_outcome``, ``resolved_by``, ``resolved_at`` and
  ``created_by``.
- ``status`` limited to ``open/in_review/awaiting_info/resolved``.
"""

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.moderation import CaseStatus, ResolutionAction
from app.models.profile import CasePriority


class AppealOutcome(enum.StrEnum):
    upheld = "upheld"
    overturned = "overturned"


class DisputeContext(enum.StrEnum):
    offer = "offer"
    hire = "hire"
    mentorship = "mentorship"
    deliverable = "deliverable"


class DisputeOutcome(enum.StrEnum):
    claimant_favoured = "claimant_favoured"
    respondent_favoured = "respondent_favoured"
    split_decision = "split"  # member renamed: StrEnum.split shadows str.split
    withdrawn = "withdrawn"


APPEAL_STATUSES: tuple[CaseStatus, ...] = (
    CaseStatus.open,
    CaseStatus.in_review,
    CaseStatus.resolved,
)
APPEAL_PENDING: tuple[CaseStatus, ...] = (CaseStatus.open, CaseStatus.in_review)
# Decisions that can be appealed (``dismissed`` changed nothing).
APPEALABLE_ACTIONS: tuple[ResolutionAction, ...] = (
    ResolutionAction.warned,
    ResolutionAction.removed,
    ResolutionAction.suspended,
)

DISPUTE_STATUSES: tuple[CaseStatus, ...] = (
    CaseStatus.open,
    CaseStatus.in_review,
    CaseStatus.awaiting_info,
    CaseStatus.resolved,
)
DISPUTE_ACTIVE: tuple[CaseStatus, ...] = (
    CaseStatus.open,
    CaseStatus.in_review,
    CaseStatus.awaiting_info,
)


def _in(values: tuple[enum.StrEnum, ...] | type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


class ModerationAppeal(Base):
    __tablename__ = "moderation_appeals"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # The person appealing (null for an organization's appeal recorded by
    # staff, or after the account is deleted).
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    # Set when the appeal is made for an organization (its profile or job).
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="SET NULL")
    )
    original_case_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("moderation_cases.id", ondelete="RESTRICT"),
        nullable=False,
    )
    original_decision: Mapped[str] = mapped_column(String(16), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=CaseStatus.open)
    priority: Mapped[str] = mapped_column(String(16), nullable=False, default=CasePriority.normal)
    outcome: Mapped[str | None] = mapped_column(String(16))
    # Staff member who typed in an appeal received outside the product.
    recorded_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    assigned_to: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    decided_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Shown to the appellant with the outcome.
    decision_note: Mapped[str | None] = mapped_column(Text)
    # What an overturn undid, e.g. {"user_restored": true}.
    reversal: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            f"original_decision IN ({_in(APPEALABLE_ACTIONS)})",
            name="moderation_appeal_decision_valid",
        ),
        CheckConstraint(
            f"status IN ({_in(APPEAL_STATUSES)})", name="moderation_appeal_status_valid"
        ),
        CheckConstraint(
            f"priority IN ({_in(CasePriority)})", name="moderation_appeal_priority_valid"
        ),
        CheckConstraint(
            f"outcome IS NULL OR outcome IN ({_in(AppealOutcome)})",
            name="moderation_appeal_outcome_valid",
        ),
        CheckConstraint(
            "(status = 'resolved') = (outcome IS NOT NULL AND decided_at IS NOT NULL)",
            name="moderation_appeal_decided",
        ),
        Index("moderation_appeals_case_key", "original_case_id", unique=True),
        Index("moderation_appeals_queue_idx", "status", "priority", "created_at"),
        Index("moderation_appeals_user_idx", "user_id"),
        Index("moderation_appeals_org_idx", "organization_id"),
        Index("moderation_appeals_assignee_idx", "assigned_to", "status"),
    )


class Dispute(Base):
    __tablename__ = "disputes"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    claimant_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    claimant_org_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="SET NULL")
    )
    respondent_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    respondent_org_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="SET NULL")
    )
    context_type: Mapped[str | None] = mapped_column(String(16))
    context_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    amount: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=CaseStatus.open)
    # What the dispute is about (API field ``details``).
    reason: Mapped[str | None] = mapped_column(Text)
    deadline: Mapped[date | None] = mapped_column(Date)
    assigned_to: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    resolution: Mapped[str | None] = mapped_column(Text)
    resolution_outcome: Mapped[str | None] = mapped_column(String(24))
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(DISPUTE_STATUSES)})", name="dispute_status_valid"),
        CheckConstraint(
            f"context_type IS NULL OR context_type IN ({_in(DisputeContext)})",
            name="dispute_context_valid",
        ),
        CheckConstraint(
            "(context_type IS NULL) = (context_id IS NULL)", name="dispute_context_pair"
        ),
        CheckConstraint(
            f"resolution_outcome IS NULL OR resolution_outcome IN ({_in(DisputeOutcome)})",
            name="dispute_outcome_valid",
        ),
        CheckConstraint(
            "(status = 'resolved') = (resolution_outcome IS NOT NULL AND resolved_at IS NOT NULL)",
            name="dispute_resolved",
        ),
        # At most one of user / organization per side. The service requires
        # exactly one on create; "at most" lets a hard-deleted account or
        # organization (ON DELETE SET NULL) leave the side empty instead of
        # blocking the deletion.
        CheckConstraint(
            "claimant_id IS NULL OR claimant_org_id IS NULL", name="dispute_claimant_one"
        ),
        CheckConstraint(
            "respondent_id IS NULL OR respondent_org_id IS NULL",
            name="dispute_respondent_one",
        ),
        CheckConstraint("amount IS NULL OR amount >= 0", name="dispute_amount_valid"),
        CheckConstraint(
            "length(currency) = 3 AND upper(currency) = currency", name="dispute_currency_valid"
        ),
        Index("disputes_queue_idx", "status", "deadline"),
        Index("disputes_assignee_idx", "assigned_to", "status"),
        # Lookups by party ("active disputes" for an organization, staff
        # conflict checks). Partial: most rows have one side null.
        Index(
            "disputes_claimant_org_idx",
            "claimant_org_id",
            postgresql_where=text("claimant_org_id IS NOT NULL"),
        ),
        Index(
            "disputes_respondent_org_idx",
            "respondent_org_id",
            postgresql_where=text("respondent_org_id IS NOT NULL"),
        ),
        Index(
            "disputes_claimant_idx", "claimant_id", postgresql_where=text("claimant_id IS NOT NULL")
        ),
        Index(
            "disputes_respondent_idx",
            "respondent_id",
            postgresql_where=text("respondent_id IS NOT NULL"),
        ),
    )
