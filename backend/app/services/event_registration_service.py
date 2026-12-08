"""Event registrations (Step 10k): register, cancel, waitlist, attendance.

Capacity is enforced under a ``SELECT ... FOR UPDATE`` row lock on the
event: concurrent registrations serialize on the lock, the seat count is
recomputed inside the transaction, and the unique ``(event_id, user_id)``
index decides any duplicate race — no overbooking (concurrency test on
PostgreSQL). ``attendee_count`` always equals the rows holding a seat
(``registered`` + ``attended``) and is never trusted from a client.

Cancelling a seat promotes the earliest waitlisted member in the same
transaction. Paid events are not bookable until the Step 14 billing flow
(409 NOT_BOOKABLE); invite-only events have no invite mechanism yet
(409 INVITE_ONLY, approved plan gap). The mentor "recommend event" action
is a Step 12 notification and is deferred with it.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import (
    INVALID_STATE,
    INVITE_ONLY,
    NOT_BOOKABLE,
    SELF_ACTION,
    conflict,
    forbidden,
    not_found,
)
from app.models.events import (
    Event,
    EventAccess,
    EventRegistration,
    EventStatus,
    RegistrationStatus,
)
from app.models.organization import MemberStatus, OrganizationMember
from app.models.user import User
from app.schemas.events import (
    AttendanceSet,
    EventRead,
    MyRegistrationPage,
    MyRegistrationRead,
    RegistrationPage,
    RegistrationRead,
)
from app.services.community_comment_service import decode_cursor, encode_cursor
from app.services.community_space_service import (
    author_card,
    enforce_write_limits,
    require_verified_email,
)
from app.services.event_service import (
    _is_platform_admin,
    event_or_404,
    event_read,
    promote_waitlist,
    seats_taken,
    visible_event_or_404,
)

# Registration row states that may still be cancelled by the member.
_CANCELLABLE = (RegistrationStatus.registered.value, RegistrationStatus.waitlisted.value)
# Row states attendance marking may start from.
_MARKABLE = (
    RegistrationStatus.registered.value,
    RegistrationStatus.attended.value,
    RegistrationStatus.no_show.value,
)


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def _my_row(
    db: AsyncSession, event_id: uuid.UUID, user_id: uuid.UUID
) -> EventRegistration | None:
    return (
        await db.execute(
            select(EventRegistration).where(
                EventRegistration.event_id == event_id,
                EventRegistration.user_id == user_id,
            )
        )
    ).scalar_one_or_none()


async def _require_open_for_registration(db: AsyncSession, user: User, event: Event) -> None:
    if event.host_user_id == user.id:
        raise conflict("Hosts do not register for their own event.", SELF_ACTION)
    if event.status != EventStatus.scheduled.value:
        raise conflict("This event is not open for registration.", INVALID_STATE)
    if _aware(event.starts_at) <= _now():
        raise conflict("This event has already started.", INVALID_STATE)
    if event.access == EventAccess.paid.value:
        raise conflict(
            "Paid events cannot be booked yet (billing arrives in a later step).",
            NOT_BOOKABLE,
        )
    if event.access == EventAccess.invite.value:
        raise conflict("This event is invite-only.", INVITE_ONLY)
    if event.access == EventAccess.members.value:
        is_member = (
            await db.execute(
                select(OrganizationMember.id).where(
                    OrganizationMember.org_id == event.host_org_id,
                    OrganizationMember.user_id == user.id,
                    OrganizationMember.status == MemberStatus.active,
                )
            )
        ).scalar_one_or_none() is not None
        if not is_member:
            raise forbidden("This event is only open to members of the host organization.")


async def register(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    """Idempotent for an already-active registration. The seat decision
    happens under the event row lock."""
    require_verified_email(user)
    await enforce_write_limits(user, "rsvp", get_settings().EVENTS_RSVP_LIMIT)
    # Visibility first (a foreign draft stays a 404), then the lock.
    await visible_event_or_404(db, user, event_id)
    event = await event_or_404(db, event_id, for_update=True)
    await _require_open_for_registration(db, user, event)

    row = await _my_row(db, event.id, user.id)
    if row is not None and row.status in (
        RegistrationStatus.registered.value,
        RegistrationStatus.waitlisted.value,
        RegistrationStatus.attended.value,
    ):
        await db.commit()  # releases the lock; nothing changed
        return await event_read(db, user, event, my_registration=row.status)

    taken = await seats_taken(db, event.id)
    status = (
        RegistrationStatus.registered.value
        if event.capacity is None or taken < event.capacity
        else RegistrationStatus.waitlisted.value
    )
    if row is not None:
        # Re-register after a cancel (or an old no-show): reuse the row so
        # the unique (event_id, user_id) index stays honest.
        row.status = status
        row.registered_at = _now()
        row.attended_at = None
        row.updated_at = _now()
    else:
        db.add(EventRegistration(event_id=event.id, user_id=user.id, status=status))
    if status == RegistrationStatus.registered.value:
        event.attendee_count = taken + 1
        event.updated_at = _now()
    try:
        await db.commit()
    except IntegrityError:
        # Concurrent duplicate: the unique index decided the race.
        await db.rollback()
        event = await event_or_404(db, event_id)
        row = await _my_row(db, event.id, user.id)
        return await event_read(db, user, event, my_registration=row.status if row else None)
    return await event_read(db, user, event, my_registration=status)


async def cancel_registration(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    """Cancel my seat or waitlist spot; a freed seat promotes the earliest
    waitlisted member in the same transaction."""
    await enforce_write_limits(user, "rsvp", get_settings().EVENTS_RSVP_LIMIT)
    await visible_event_or_404(db, user, event_id)
    event = await event_or_404(db, event_id, for_update=True)
    row = await _my_row(db, event.id, user.id)
    if row is None:
        await db.commit()
        raise not_found("You are not registered for this event.")
    if row.status == RegistrationStatus.cancelled.value:
        await db.commit()  # idempotent
        return await event_read(db, user, event, my_registration=row.status)
    if row.status not in _CANCELLABLE:
        await db.commit()
        raise conflict("This registration can no longer be cancelled.", INVALID_STATE)

    freed_seat = row.status == RegistrationStatus.registered.value
    row.status = RegistrationStatus.cancelled.value
    row.updated_at = _now()
    if freed_seat:
        await promote_waitlist(db, event)
        event.updated_at = _now()
    await db.commit()
    return await event_read(db, user, event, my_registration=row.status)


async def my_registrations(
    db: AsyncSession, user: User, *, limit: int, cursor: str | None
) -> MyRegistrationPage:
    """The caller's registrations (any status), newest first, keyset on
    ``(registered_at, id)``."""
    stmt = (
        select(EventRegistration, Event)
        .join(Event, Event.id == EventRegistration.event_id)
        .where(EventRegistration.user_id == user.id, Event.deleted_at.is_(None))
        .order_by(EventRegistration.registered_at.desc(), EventRegistration.id.desc())
        .limit(limit + 1)
    )
    if cursor is not None:
        before_at, before_id = decode_cursor(cursor)
        stmt = stmt.where(
            (EventRegistration.registered_at < before_at)
            | ((EventRegistration.registered_at == before_at) & (EventRegistration.id < before_id))
        )
    rows = list((await db.execute(stmt)).all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    items = [
        MyRegistrationRead(
            id=reg.id,
            status=reg.status,
            registered_at=reg.registered_at,
            attended_at=reg.attended_at,
            event=await event_read(db, user, event, my_registration=reg.status),
        )
        for reg, event in rows
    ]
    next_cursor = None
    if has_more and rows:
        last_reg = rows[-1][0]
        next_cursor = encode_cursor(last_reg.registered_at, last_reg.id)
    return MyRegistrationPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def _require_host_or_admin(db: AsyncSession, user: User, event: Event) -> None:
    if event.host_user_id == user.id:
        return
    if event.status == EventStatus.draft.value:
        raise not_found("Event not found.")
    if not await _is_platform_admin(db, user):
        raise forbidden("Only the host can see this.")


async def list_registrations(
    db: AsyncSession, user: User, event_id: uuid.UUID, *, limit: int, cursor: str | None
) -> RegistrationPage:
    """The host's attendee list (cancelled rows left out), earliest
    registration first."""
    event = await event_or_404(db, event_id)
    await _require_host_or_admin(db, user, event)
    stmt = (
        select(EventRegistration, User)
        .join(User, User.id == EventRegistration.user_id, isouter=True)
        .where(
            EventRegistration.event_id == event.id,
            EventRegistration.status != RegistrationStatus.cancelled.value,
        )
        .order_by(EventRegistration.registered_at.asc(), EventRegistration.id.asc())
        .limit(limit + 1)
    )
    if cursor is not None:
        after_at, after_id = decode_cursor(cursor)
        stmt = stmt.where(
            (EventRegistration.registered_at > after_at)
            | ((EventRegistration.registered_at == after_at) & (EventRegistration.id > after_id))
        )
    rows = list((await db.execute(stmt)).all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    items = [
        RegistrationRead(
            id=reg.id,
            status=reg.status,
            registered_at=reg.registered_at,
            attended_at=reg.attended_at,
            user=author_card(attendee),
        )
        for reg, attendee in rows
    ]
    next_cursor = None
    if has_more and rows:
        last_reg = rows[-1][0]
        next_cursor = encode_cursor(last_reg.registered_at, last_reg.id)
    return RegistrationPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def set_attendance(
    db: AsyncSession,
    user: User,
    event_id: uuid.UUID,
    registration_id: uuid.UUID,
    data: AttendanceSet,
) -> RegistrationRead:
    """Host (or platform admin) marks attended / no-show, after the event
    has started. A waitlisted or cancelled row never held a seat, so it
    cannot be marked."""
    event = await event_or_404(db, event_id, for_update=True)
    await _require_host_or_admin(db, user, event)
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if event.status == EventStatus.cancelled.value:
        raise conflict("This event was cancelled.", INVALID_STATE)
    if _aware(event.starts_at) > _now():
        raise conflict("Attendance can be marked once the event has started.", INVALID_STATE)
    row = (
        await db.execute(
            select(EventRegistration).where(
                EventRegistration.id == registration_id,
                EventRegistration.event_id == event.id,  # cross-event IDOR guard
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise not_found("Registration not found.")
    if row.status not in _MARKABLE:
        raise conflict("Only a registered attendee can be marked.", INVALID_STATE)

    row.status = (
        RegistrationStatus.attended.value
        if data.status == "attended"
        else RegistrationStatus.no_show.value
    )
    row.attended_at = _now() if data.status == "attended" else None
    row.updated_at = _now()
    await db.flush()
    # Keep the counter equal to the seat-holding rows (a no-show frees a
    # seat after the fact; nobody can register any more at this point).
    event.attendee_count = await seats_taken(db, event.id)
    event.updated_at = _now()
    await db.commit()
    attendee = (await db.execute(select(User).where(User.id == row.user_id))).scalar_one_or_none()
    return RegistrationRead(
        id=row.id,
        status=row.status,
        registered_at=row.registered_at,
        attended_at=row.attended_at,
        user=author_card(attendee),
    )
