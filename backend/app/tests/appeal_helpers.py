"""Shared helpers for the Step 15f appeal and dispute tests (not a test module)."""

import uuid
from datetime import UTC, datetime
from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.mentorship import Mentorship, MentorshipStatus
from app.models.moderation import CaseStatus, ModerationCase
from app.models.organization import Organization
from app.models.user import User
from app.tests.admin_helpers import ADMIN
from app.tests.moderation_helpers import make_case

APPEALS = "/api/v1/appeals"
DECISIONS = "/api/v1/moderation/decisions"
A = f"{ADMIN}/appeals"
D = f"{ADMIN}/disputes"
REASON = {"reason": "Checked against policy POL-001"}
STATEMENT = "I was not the person who posted that. Please look again at my account."


async def decided_case(
    db: AsyncSession,
    *,
    subject_type: str,
    subject_id: uuid.UUID,
    action: str = "warned",
    resolved_at: datetime | None = None,
    resolved_by: uuid.UUID | None = None,
    enforcement: dict[str, Any] | None = None,
    label: str | None = "Subject",
) -> ModerationCase:
    """A resolved case written straight to the database (no enforcement
    is applied; use the 15e resolve endpoint for that)."""
    c = await make_case(
        db,
        subject_type=subject_type,
        subject_id=subject_id,
        label=label,
        status=CaseStatus.resolved,
    )
    c.resolution_action = action
    c.resolved_at = resolved_at or datetime.now(UTC)
    c.resolved_by = resolved_by
    c.enforcement = enforcement
    await db.commit()
    return c


async def resolve_via_api(
    client: AsyncClient, case: ModerationCase, action: str, headers: dict[str, str]
) -> None:
    resp = await client.post(
        f"{ADMIN}/moderation/cases/{case.id}/resolve",
        json={**REASON, "action": action},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text


async def make_mentorship(db: AsyncSession, mentor: User, startup: Organization) -> Mentorship:
    m = Mentorship(mentor_id=mentor.id, startup_org_id=startup.id, status=MentorshipStatus.active)
    db.add(m)
    await db.commit()
    return m


__all__ = [
    "A",
    "APPEALS",
    "D",
    "DECISIONS",
    "REASON",
    "STATEMENT",
    "decided_case",
    "make_mentorship",
    "resolve_via_api",
]
