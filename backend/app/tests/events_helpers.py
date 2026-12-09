"""Shared helpers for the Step 10i-10k AMA and event tests (not a test
module)."""

from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityAma, CommunityRsvp
from app.models.events import Event, EventRegistration
from app.models.user import ReviewState, User, UserRole
from app.tests.verification_helpers import make_user

AMAS = "/api/v1/community/amas"
EVENTS = "/api/v1/events"


def in_hours(hours: float) -> datetime:
    return datetime.now(UTC) + timedelta(hours=hours)


def iso_in_hours(hours: float) -> str:
    return in_hours(hours).isoformat()


async def make_host(
    db: AsyncSession,
    email: str,
    *,
    role: UserRole = UserRole.mentor,
    verified: bool = True,
) -> User:
    """A user who may host: a mentor/investor with verification=verified."""
    user = await make_user(db, email, roles=(role,))
    if verified:
        user.verification = ReviewState.verified
        await db.commit()
    return user


async def make_ama(
    db: AsyncSession,
    host: User,
    *,
    title: str = "Scaling SaaS pricing in India",
    starts_in_hours: float = 24,
    ends_in_hours: float | None = None,
    status: str = "scheduled",
    attendee_count: int = 0,
) -> CommunityAma:
    if ends_in_hours is None:
        ends_in_hours = starts_in_hours + 1
    ama = CommunityAma(
        title=title,
        host_user_id=host.id,
        starts_at=in_hours(starts_in_hours),
        ends_at=in_hours(ends_in_hours),
        status=status,
        attendee_count=attendee_count,
    )
    db.add(ama)
    await db.commit()
    return ama


async def make_rsvp(db: AsyncSession, ama: CommunityAma, user: User) -> CommunityRsvp:
    row = CommunityRsvp(ama_id=ama.id, user_id=user.id)
    db.add(row)
    ama.attendee_count += 1
    await db.commit()
    return row


async def make_event(
    db: AsyncSession,
    host: User,
    *,
    name: str = "Founder office hours",
    status: str = "scheduled",
    access: str = "open",
    format_: str = "virtual",
    focus: str | None = None,
    capacity: int | None = None,
    starts_in_hours: float = 48,
    ends_in_hours: float | None = None,
    meeting_url: str | None = "https://meet.example.com/office-hours",
    host_org_id=None,
    attendee_count: int = 0,
) -> Event:
    if ends_in_hours is None:
        ends_in_hours = starts_in_hours + 1
    event = Event(
        host_user_id=host.id,
        host_org_id=host_org_id,
        name=name,
        status=status,
        access=access,
        format=format_,
        focus=focus,
        capacity=capacity,
        starts_at=in_hours(starts_in_hours),
        ends_at=in_hours(ends_in_hours),
        meeting_url=meeting_url,
        attendee_count=attendee_count,
    )
    db.add(event)
    await db.commit()
    return event


async def make_registration(
    db: AsyncSession,
    event: Event,
    user: User,
    *,
    status: str = "registered",
    registered_at: datetime | None = None,
    bump_counter: bool = True,
) -> EventRegistration:
    row = EventRegistration(event_id=event.id, user_id=user.id, status=status)
    if registered_at is not None:
        row.registered_at = registered_at
    db.add(row)
    if bump_counter and status in ("registered", "attended"):
        event.attendee_count += 1
    await db.commit()
    return row
