"""Help centre and support tickets (Step 15h; schema.sql "Help centre + support").

Four tables:

``help_articles``
    Public help articles (``/help``) and internal staff runbooks
    (``audience = 'admin'``, shown on ``/admin/help`` only, never served by
    the public routes). ``audience`` null = everyone (plan H8).

``support_ticket_categories``
    Reference data, inserted by ``scripts/bootstrap_support_categories.py``
    (never by a migration, plan H10).

``support_tickets`` / ``support_ticket_messages``
    A signed-in user raises a ticket in the app (plan H4); staff answer it.
    Internal notes (``is_internal``) are staff-only and never reach the
    requester.

Every server-side column (ticket number, requester, role, channel, SLA
target, first response, resolution time, ``from_staff``) is written only by
``support_service``.

Deviations from schema.sql (approved in the 15h plan):

``help_articles``
- ``slug`` citext -> String(120), lower-case ``[a-z0-9-]`` enforced by the
  API (unique index kept). ``title`` <= 200, ``topic`` a short key (<= 40).
- Added ``summary`` (<= 300, the card excerpt on ``/help``) and
  ``updated_by`` (the admin who last changed it).
- ``view_count`` / ``helpful_count`` dropped (no page shows them; a correct
  count needs a per-user dedupe table).
- ``status`` default ``draft`` (schema.sql: ``published``): a new article
  is not public until someone publishes it.

``support_tickets``
- ``status``: ``new / open / pending / on_hold / escalated / resolved /
  closed`` (schema.sql ``ticket_status`` has no ``new`` or ``escalated``,
  plan H1). ``closed`` is final.
- ``sla_state`` dropped: computed on read from ``sla_target_at``,
  ``first_response_at`` and the status (plan H2), like 15e cases.
- ``ticket_number`` is ``TCK-YYYY-`` + 6 random characters (plan H3).
- ``priority`` / ``channel`` / ``requester_role`` are text + CHECK (the
  15b-15g convention instead of native enums).

``support_ticket_messages``
- ``file_id`` dropped (no attachments yet, plan H6).
- Added ``from_staff``: which side wrote the message, kept even when the
  author's account is later removed.
"""

import enum
import uuid
from datetime import datetime, timedelta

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
from app.models.user import UserRole


class HelpArticleStatus(enum.StrEnum):
    draft = "draft"
    published = "published"
    archived = "archived"


class TicketStatus(enum.StrEnum):
    new = "new"
    open = "open"
    pending = "pending"
    on_hold = "on_hold"
    escalated = "escalated"
    resolved = "resolved"
    closed = "closed"


class TicketPriority(enum.StrEnum):
    low = "low"
    normal = "normal"
    high = "high"
    urgent = "urgent"


class SupportChannel(enum.StrEnum):
    email = "email"
    chat = "chat"
    phone = "phone"
    in_app = "in_app"
    social = "social"


class TicketSlaState(enum.StrEnum):
    on_track = "on_track"
    at_risk = "at_risk"
    breached = "breached"
    met = "met"
    paused = "paused"


# Waiting on staff (the queue); ``pending`` waits on the requester.
TICKET_OPEN: tuple[TicketStatus, ...] = (
    TicketStatus.new,
    TicketStatus.open,
    TicketStatus.pending,
    TicketStatus.on_hold,
    TicketStatus.escalated,
)
TICKET_DONE: tuple[TicketStatus, ...] = (TicketStatus.resolved, TicketStatus.closed)
# The share of the first-response window left at which a ticket is at risk.
SLA_AT_RISK_SHARE = 0.25
INTERNAL_AUDIENCE = UserRole.admin


def sla_window(priority: str, hours: dict[str, int]) -> timedelta:
    return timedelta(hours=hours[priority])


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


class HelpArticle(Base):
    __tablename__ = "help_articles"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    slug: Mapped[str] = mapped_column(String(120), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    topic: Mapped[str | None] = mapped_column(String(40))
    audience: Mapped[str | None] = mapped_column(String(16))
    summary: Mapped[str | None] = mapped_column(String(300))
    body: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=HelpArticleStatus.draft)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(HelpArticleStatus)})", name="help_article_status_valid"),
        CheckConstraint(
            f"audience IS NULL OR audience IN ({_in(UserRole)})", name="help_article_audience_valid"
        ),
        CheckConstraint(
            "status <> 'published' OR body IS NOT NULL", name="help_article_published_body"
        ),
        Index("help_articles_slug_key", "slug", unique=True),
        Index("help_articles_list_idx", "status", "audience", "topic"),
    )


class SupportTicketCategory(Base):
    __tablename__ = "support_ticket_categories"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    key: Mapped[str] = mapped_column(String(64), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (Index("support_ticket_categories_key_key", "key", unique=True),)


class SupportTicket(Base):
    __tablename__ = "support_tickets"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    ticket_number: Mapped[str] = mapped_column(String(20), nullable=False)
    requester_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    requester_org: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="SET NULL")
    )
    requester_role: Mapped[str | None] = mapped_column(String(16))
    channel: Mapped[str] = mapped_column(String(16), nullable=False, default=SupportChannel.in_app)
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("support_ticket_categories.id", ondelete="SET NULL")
    )
    priority: Mapped[str] = mapped_column(String(16), nullable=False, default=TicketPriority.normal)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=TicketStatus.new)
    assigned_to: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    sla_target_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    first_response_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(TicketStatus)})", name="support_ticket_status_valid"),
        CheckConstraint(
            f"priority IN ({_in(TicketPriority)})", name="support_ticket_priority_valid"
        ),
        CheckConstraint(f"channel IN ({_in(SupportChannel)})", name="support_ticket_channel_valid"),
        CheckConstraint(
            f"requester_role IS NULL OR requester_role IN ({_in(UserRole)})",
            name="support_ticket_role_valid",
        ),
        Index("support_tickets_number_key", "ticket_number", unique=True),
        Index("support_tickets_queue_idx", "status", "priority", "sla_target_at"),
        Index("support_tickets_requester_idx", "requester_id", created_at.desc()),
        Index("support_tickets_assignee_idx", "assigned_to", "status"),
    )


class SupportTicketMessage(Base):
    __tablename__ = "support_ticket_messages"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    ticket_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("support_tickets.id", ondelete="CASCADE"),
        nullable=False,
    )
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    from_staff: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_internal: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        # An internal note is always written by staff.
        CheckConstraint("NOT is_internal OR from_staff", name="support_message_internal_staff"),
        Index("support_ticket_messages_ticket_idx", "ticket_id", "created_at"),
    )
