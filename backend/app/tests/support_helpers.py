"""Shared helpers for the Step 15h support and help tests (not a test module)."""

import uuid
from datetime import UTC, datetime

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.support import (
    SupportTicket,
    SupportTicketCategory,
    SupportTicketMessage,
    TicketStatus,
)
from app.models.user import User
from app.tests.admin_helpers import ADMIN

TICKETS = "/api/v1/support/tickets"
CATEGORIES = "/api/v1/support/categories"
HELP = "/api/v1/help/articles"
A_TICKETS = f"{ADMIN}/support/tickets"
A_HELP = f"{ADMIN}/help/articles"
REASON = {"reason": "Triaged from the support queue"}


async def make_category(
    db: AsyncSession, key: str = "category_product_help", *, active: bool = True
) -> SupportTicketCategory:
    c = SupportTicketCategory(key=key, label=key.replace("_", " ").title(), is_active=active)
    db.add(c)
    await db.commit()
    return c


async def raise_ticket(
    client: AsyncClient,
    headers: dict[str, str],
    *,
    subject: str = "Cannot upload my resume",
    body: str = "The upload button spins forever on Chrome.",
    **extra: object,
) -> dict:
    resp = await client.post(
        TICKETS, json={"subject": subject, "body": body, **extra}, headers=headers
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def ticket_row(
    db: AsyncSession,
    requester: User | None,
    *,
    subject: str = "Written straight to the database",
    status: TicketStatus = TicketStatus.new,
    priority: str = "normal",
    sla_target_at: datetime | None = None,
    assigned_to: uuid.UUID | None = None,
) -> SupportTicket:
    now = datetime.now(UTC)
    t = SupportTicket(
        id=uuid.uuid4(),
        ticket_number=f"TCK-{now.year}-{uuid.uuid4().hex[:6].upper()}",
        requester_id=requester.id if requester is not None else None,
        channel="in_app",
        subject=subject,
        priority=priority,
        status=status,
        sla_target_at=sla_target_at,
        assigned_to=assigned_to,
        created_at=now,
        updated_at=now,
    )
    db.add(t)
    await db.flush()
    db.add(
        SupportTicketMessage(
            ticket_id=t.id,
            author_id=t.requester_id,
            from_staff=False,
            body="First message from the requester.",
            created_at=now,
        )
    )
    await db.commit()
    return t


__all__ = [
    "A_HELP",
    "A_TICKETS",
    "CATEGORIES",
    "HELP",
    "REASON",
    "TICKETS",
    "make_category",
    "raise_ticket",
    "ticket_row",
]
