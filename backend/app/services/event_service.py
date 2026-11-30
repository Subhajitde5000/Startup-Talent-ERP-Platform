"""Step 10f: events and registrations (D16).

- Platform admins create, edit, cancel events, invite people and mark
  attendance; each action is audited in ``activity_events``. Any signed-in
  user can read events; ``meeting_url`` only reaches registered attendees
  and admins.
- Registering needs an active account with a verified email, before the
  registration deadline (``registration_closes_at``, else ``starts_at``).
  ``invite`` events take only invited users; ``members`` events (the
  frontend's "Priority access") only users holding one of ``allowed_roles``
  (an invitation also lets someone in).
- Seats: when an event is full, a registration is ``waitlisted``. Freeing a
  seat (a cancellation, a larger or removed capacity) promotes the oldest
  waitlisted rows. Every seat decision runs under a row lock on the event
  (``SELECT ... FOR UPDATE``) and ``attendee_count`` is recomputed from the
  rows in the same transaction, so concurrent requests can neither
  overbook nor drift the counter (a CHECK also forbids overbooking).
- Lists are keyset-paginated on ``(starts_at, id)``.
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import Select, func, select, tuple_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import decode_cursor, encode_cursor
from app.core.exceptions import AppException, conflict, forbidden, not_found
from app.models.activity import ActivityEventType
from app.models.event import (
    SEATED,
    Event,
    EventAccess,
    EventFormat,
    EventRegistration,
    EventStatus,
    RegistrationStatus,
)
from app.models.organization import Organization
from app.models.user import AccountStatus, User, UserRole
from app.schemas.event import (
    AttendanceStatus,
    EventAttendanceUpdate,
    EventCreate,
    EventPage,
    EventPhase,
    EventRead,
    EventRegistrationPage,
    EventRegistrationRead,
    EventUpdate,
    EventViewerRegistration,
    EventWhen,
)
from app.services import activity_service
from app.services.community_post_service import field_error, load_authors, rate_limit
from app.services.community_space_service import active_roles, aware

EVENT_MAX_DAYS = 14
_NOT_NULL_FIELDS = (
    "name",
    "host_name",
    "format",
    "access",
    "allowed_roles",
    "starts_at",
    "ends_at",
)
_CURSOR = "events"
_HOLDING = (
    RegistrationStatus.registered,
    RegistrationStatus.waitlisted,
    RegistrationStatus.attended,
    RegistrationStatus.no_show,
)


# ------------------------------------------------------------------ helpers


def _now() -> datetime:
    return datetime.now(UTC)


def _not_found() -> Exception:
    return not_found("Event not found.", code="EVENT_NOT_FOUND")


async def _get(db: AsyncSession, event_id: uuid.UUID) -> Event:
    # Fresh row: counter UPDATEs expire server-set columns (updated_at),
    # which must not lazy-load later in async code.
    event = await db.get(Event, event_id, populate_existing=True)
    if event is None:
        raise _not_found()
    return event


async def _lock(db: AsyncSession, event_id: uuid.UUID) -> Event:
    """The event row, locked until commit (a no-op on SQLite)."""
    event = (
        await db.execute(
            select(Event)
            .where(Event.id == event_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if event is None:
        raise _not_found()
    return event


def _closes_at(event: Event) -> datetime:
    return aware(event.registration_closes_at or event.starts_at)


def _registration_open(event: Event, now: datetime) -> bool:
    return event.status == EventStatus.scheduled and now < _closes_at(event)


def _phase(event: Event, now: datetime) -> EventPhase:
    if event.status == EventStatus.cancelled:
        return EventPhase.cancelled
    if aware(event.ends_at) <= now:
        return EventPhase.ended
    if aware(event.starts_at) <= now:
        return EventPhase.live
    return EventPhase.upcoming


async def _registration(
    db: AsyncSession, event_id: uuid.UUID, user_id: uuid.UUID
) -> EventRegistration | None:
    return (
        await db.execute(
            select(EventRegistration)
            .where(EventRegistration.event_id == event_id, EventRegistration.user_id == user_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _recount(db: AsyncSession, event: Event) -> None:
    """attendee_count = seated rows (caller holds the event lock)."""
    seated = (
        await db.execute(
            select(func.count()).where(
                EventRegistration.event_id == event.id, EventRegistration.status.in_(SEATED)
            )
        )
    ).scalar_one()
    await db.execute(update(Event).where(Event.id == event.id).values(attendee_count=seated))
    event.attendee_count = seated


async def _promote(db: AsyncSession, event: Event) -> int:
    """Move the oldest waitlisted rows into free seats (caller holds the lock
    and has just recounted). Returns how many were promoted."""
    R = EventRegistration
    stmt = (
        select(R.id)
        .where(R.event_id == event.id, R.status == RegistrationStatus.waitlisted.value)
        .order_by(R.registered_at, R.id)
    )
    if event.capacity is not None:
        free = event.capacity - event.attendee_count
        if free <= 0:
            return 0
        stmt = stmt.limit(free)
    ids = list((await db.execute(stmt)).scalars())
    if ids:
        await db.execute(
            update(R).where(R.id.in_(ids)).values(status=RegistrationStatus.registered.value)
        )
        await _recount(db, event)
    return len(ids)


async def _waitlist_positions(
    db: AsyncSession, regs: Sequence[EventRegistration]
) -> dict[uuid.UUID, int]:
    """1-based waitlist positions for the given waitlisted rows."""
    out: dict[uuid.UUID, int] = {}
    R = EventRegistration
    for reg in regs:
        if reg.status != RegistrationStatus.waitlisted:
            continue
        ahead = (
            await db.execute(
                select(func.count()).where(
                    R.event_id == reg.event_id,
                    R.status == RegistrationStatus.waitlisted.value,
                    tuple_(R.registered_at, R.id) < tuple_(reg.registered_at, reg.id),
                )
            )
        ).scalar_one()
        out[reg.id] = ahead + 1
    return out


def _audit(
    db: AsyncSession,
    admin: User,
    event_type: ActivityEventType,
    event: Event,
    summary: str,
    data: dict[str, Any] | None = None,
) -> None:
    activity_service.record(
        db,
        event_type=event_type,
        summary=summary,
        actor_id=admin.id,
        entity_type="event",
        entity_id=event.id,
        data=data,
    )


def _can_enter(event: Event, roles: set[UserRole], reg: EventRegistration | None) -> str | None:
    """Why the user may not register (an error code), or None."""
    invited = reg is not None and reg.status == RegistrationStatus.invited
    if event.access == EventAccess.invite and not invited:
        return "INVITE_ONLY"
    if (
        event.access == EventAccess.members
        and not invited
        and not roles & {UserRole(r) for r in event.allowed_roles}
    ):
        return "MEMBERS_ONLY"
    return None


async def _reads(db: AsyncSession, viewer: User, events: Sequence[Event]) -> list[EventRead]:
    """Batch-build reads: hosts, the viewer's rows, waitlist counts."""
    if not events:
        return []
    ids = [e.id for e in events]
    hosts = await load_authors(db, {e.host_user_id for e in events if e.host_user_id})
    regs = {
        r.event_id: r
        for r in (
            await db.execute(
                select(EventRegistration).where(
                    EventRegistration.user_id == viewer.id, EventRegistration.event_id.in_(ids)
                )
            )
        ).scalars()
    }
    waiting = {
        event_id: count
        for event_id, count in (
            await db.execute(
                select(EventRegistration.event_id, func.count())
                .where(
                    EventRegistration.event_id.in_(ids),
                    EventRegistration.status == RegistrationStatus.waitlisted.value,
                )
                .group_by(EventRegistration.event_id)
            )
        ).all()
    }
    positions = await _waitlist_positions(db, list(regs.values()))
    roles = await active_roles(db, viewer.id)
    is_admin = UserRole.admin in roles
    verified = viewer.status == AccountStatus.active and viewer.email_verified_at is not None
    now = _now()
    out = []
    for e in events:
        reg = regs.get(e.id)
        seated = reg is not None and reg.status in SEATED
        holding = reg is not None and reg.status in _HOLDING
        open_ = _registration_open(e, now)
        out.append(
            EventRead(
                id=e.id,
                name=e.name,
                description=e.description,
                host_name=e.host_name,
                host_org_id=e.host_org_id,
                host=hosts.get(e.host_user_id) if e.host_user_id else None,
                format=EventFormat(e.format),
                focus=e.focus,
                access=EventAccess(e.access),
                allowed_roles=[UserRole(r) for r in e.allowed_roles],
                location=e.location,
                meeting_url=e.meeting_url if seated or is_admin else None,
                starts_at=aware(e.starts_at),
                ends_at=aware(e.ends_at),
                registration_closes_at=aware(e.registration_closes_at)
                if e.registration_closes_at
                else None,
                capacity=e.capacity,
                attendee_count=e.attendee_count,
                seats_left=max(e.capacity - e.attendee_count, 0) if e.capacity else None,
                waitlist_count=waiting.get(e.id, 0),
                phase=_phase(e, now),
                registration_open=open_,
                viewer_registration=EventViewerRegistration(
                    status=RegistrationStatus(reg.status),
                    waitlist_position=positions.get(reg.id),
                    registered_at=aware(reg.registered_at),
                )
                if reg is not None
                else None,
                can_register=open_
                and verified
                and not holding
                and _can_enter(e, roles, reg) is None,
                created_at=e.created_at,
                updated_at=e.updated_at,
            )
        )
    return out


async def _read_one(db: AsyncSession, viewer: User, event: Event) -> EventRead:
    (read,) = await _reads(db, viewer, [event])
    return read


# ------------------------------------------------------------------ reads


async def list_events(
    db: AsyncSession,
    user: User,
    *,
    when: EventWhen,
    event_format: EventFormat | None,
    cursor: str | None,
    limit: int,
) -> EventPage:
    E, R = Event, EventRegistration
    now = _now()
    kind = f"{_CURSOR}:{when}:{event_format or ''}"
    stmt: Select[Any] = select(E)
    if when == EventWhen.past:
        stmt = stmt.where(E.ends_at <= now, E.status == EventStatus.scheduled.value)
    else:
        stmt = stmt.where(E.ends_at > now)
        if when == EventWhen.upcoming:
            stmt = stmt.where(E.status == EventStatus.scheduled.value)
        else:
            wanted = (
                [RegistrationStatus.registered.value, RegistrationStatus.waitlisted.value]
                if when == EventWhen.mine
                else [RegistrationStatus.invited.value]
            )
            stmt = stmt.join(R, (R.event_id == E.id) & (R.user_id == user.id)).where(
                R.status.in_(wanted)
            )
            if when == EventWhen.invitations:
                stmt = stmt.where(E.status == EventStatus.scheduled.value)
    if event_format is not None:
        stmt = stmt.where(E.format == event_format.value)
    past = when == EventWhen.past
    if cursor is not None:
        after = decode_cursor(cursor, kind, ("datetime", "uuid"))
        key = tuple_(E.starts_at, E.id)
        stmt = stmt.where(key < tuple(after) if past else key > tuple(after))
    order = (E.starts_at.desc(), E.id.desc()) if past else (E.starts_at.asc(), E.id.asc())
    rows = list((await db.execute(stmt.order_by(*order).limit(limit + 1))).scalars())
    more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = encode_cursor(kind, [rows[-1].starts_at, rows[-1].id]) if more else None
    return EventPage(items=await _reads(db, user, rows), next_cursor=next_cursor)


async def get_event(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    return await _read_one(db, user, await _get(db, event_id))


# ------------------------------------------------------------------ admin


async def _check_hosts(db: AsyncSession, changes: dict[str, Any]) -> None:
    org_id = changes.get("host_org_id")
    if org_id is not None and await db.get(Organization, org_id) is None:
        raise field_error("host_org_id", "No such organisation.")
    user_id = changes.get("host_user_id")
    if user_id is not None:
        host = await db.get(User, user_id)
        if host is None or host.deleted_at is not None or host.status != AccountStatus.active:
            raise field_error("host_user_id", "The host must be an active user.")


def _check_shape(
    access: EventAccess,
    roles: list,
    starts_at: datetime,
    ends_at: datetime,
    closes_at: datetime | None,
) -> None:
    if access == EventAccess.members and not roles:
        raise field_error("allowed_roles", "A members event needs at least one role.")
    if access != EventAccess.members and roles:
        raise field_error("allowed_roles", "Only members events limit roles.")
    if ends_at <= starts_at:
        raise field_error("ends_at", "The event must end after it starts.")
    if ends_at - starts_at > timedelta(days=EVENT_MAX_DAYS):
        raise field_error("ends_at", f"An event can last at most {EVENT_MAX_DAYS} days.")
    if closes_at is not None and closes_at > starts_at:
        raise field_error(
            "registration_closes_at", "Registration must close before the event starts."
        )


async def create_event(db: AsyncSession, admin: User, payload: EventCreate) -> EventRead:
    data = payload.model_dump()
    for field in ("starts_at", "ends_at", "registration_closes_at"):
        if data[field] is not None:
            data[field] = data[field].astimezone(UTC)
    if data["starts_at"] <= _now():
        raise field_error("starts_at", "The event must start in the future.")
    access = payload.access or EventAccess.open
    roles = [r.value for r in payload.allowed_roles or []]
    _check_shape(access, roles, data["starts_at"], data["ends_at"], data["registration_closes_at"])
    await _check_hosts(db, data)
    event = Event(
        name=payload.name,
        description=payload.description,
        host_name=payload.host_name,
        host_org_id=payload.host_org_id,
        host_user_id=payload.host_user_id,
        format=(payload.format or EventFormat.virtual).value,
        focus=payload.focus,
        access=access.value,
        allowed_roles=roles,
        location=payload.location,
        meeting_url=str(payload.meeting_url) if payload.meeting_url else None,
        starts_at=data["starts_at"],
        ends_at=data["ends_at"],
        registration_closes_at=data["registration_closes_at"],
        capacity=payload.capacity,
    )
    db.add(event)
    await db.flush()
    _audit(
        db,
        admin,
        ActivityEventType.event_created,
        event,
        f"Created the event {event.name}",
        {"starts_at": data["starts_at"].isoformat(), "access": access.value},
    )
    await db.commit()
    await db.refresh(event)
    return await _read_one(db, admin, event)


async def update_event(
    db: AsyncSession, admin: User, event_id: uuid.UUID, payload: EventUpdate
) -> EventRead:
    changes = payload.model_dump(exclude_unset=True)
    for field in _NOT_NULL_FIELDS:
        if field in changes and changes[field] is None:
            raise field_error(field, "This field cannot be null.")
    event = await _lock(db, event_id)
    if not changes:
        return await _read_one(db, admin, event)
    if event.status == EventStatus.cancelled:
        raise conflict("This event was cancelled.", code="EVENT_CANCELLED")
    for field in ("starts_at", "ends_at", "registration_closes_at"):
        if changes.get(field) is not None:
            changes[field] = changes[field].astimezone(UTC)
    if "starts_at" in changes and changes["starts_at"] != aware(event.starts_at):
        if changes["starts_at"] <= _now():
            raise field_error("starts_at", "A new start time must be in the future.")
    if "allowed_roles" in changes:
        changes["allowed_roles"] = [r.value for r in changes["allowed_roles"]]
    for field in ("format", "access"):
        if field in changes:
            changes[field] = changes[field].value
    if "meeting_url" in changes and changes["meeting_url"] is not None:
        changes["meeting_url"] = str(changes["meeting_url"])
    closes = (
        changes["registration_closes_at"]
        if "registration_closes_at" in changes
        else (aware(event.registration_closes_at) if event.registration_closes_at else None)
    )
    _check_shape(
        EventAccess(changes.get("access", event.access)),
        changes.get("allowed_roles", event.allowed_roles),
        changes.get("starts_at", aware(event.starts_at)),
        changes.get("ends_at", aware(event.ends_at)),
        closes,
    )
    await _check_hosts(db, changes)
    if "capacity" in changes and changes["capacity"] is not None:
        if changes["capacity"] < event.attendee_count:
            raise field_error(
                "capacity",
                f"{event.attendee_count} seats are already taken; capacity cannot go below that.",
            )
    for field, value in changes.items():
        setattr(event, field, value)
    await db.flush()
    promoted = 0
    if "capacity" in changes and event.status == EventStatus.scheduled:
        promoted = await _promote(db, event)
    _audit(
        db,
        admin,
        ActivityEventType.event_updated,
        event,
        f"Updated the event {event.name}",
        {"fields": sorted(changes), "promoted": promoted},
    )
    await db.commit()
    await db.refresh(event)
    return await _read_one(db, admin, event)


async def cancel_event(db: AsyncSession, admin: User, event_id: uuid.UUID) -> None:
    """Idempotent; the event and its registrations stay readable."""
    event = await _lock(db, event_id)
    if event.status == EventStatus.cancelled:
        return
    if aware(event.ends_at) <= _now():
        raise conflict("This event has already ended.", code="EVENT_ENDED")
    event.status = EventStatus.cancelled
    _audit(
        db,
        admin,
        ActivityEventType.event_cancelled,
        event,
        f"Cancelled the event {event.name}",
        {"attendee_count": event.attendee_count},
    )
    await db.commit()


async def _registration_reads(
    db: AsyncSession, regs: Sequence[EventRegistration]
) -> list[EventRegistrationRead]:
    users = await load_authors(db, {r.user_id for r in regs})
    positions = await _waitlist_positions(db, regs)
    return [
        EventRegistrationRead(
            id=r.id,
            user=users.get(r.user_id),
            status=RegistrationStatus(r.status),
            waitlist_position=positions.get(r.id),
            registered_at=aware(r.registered_at),
            attended_at=aware(r.attended_at) if r.attended_at else None,
        )
        for r in regs
    ]


async def list_registrations(
    db: AsyncSession,
    admin: User,
    event_id: uuid.UUID,
    *,
    status: RegistrationStatus | None,
    limit: int,
    offset: int,
) -> EventRegistrationPage:
    await _get(db, event_id)
    R = EventRegistration
    where = [R.event_id == event_id]
    if status is not None:
        where.append(R.status == status.value)
    total = (await db.execute(select(func.count()).where(*where))).scalar_one()
    rows = list(
        (
            await db.execute(
                select(R).where(*where).order_by(R.registered_at, R.id).limit(limit).offset(offset)
            )
        ).scalars()
    )
    return EventRegistrationPage(
        items=await _registration_reads(db, rows), total=total, limit=limit, offset=offset
    )


async def invite(
    db: AsyncSession, admin: User, event_id: uuid.UUID, user_id: uuid.UUID
) -> EventRegistrationRead:
    """Invite a user (any access type). Idempotent for an open invitation."""
    event = await _lock(db, event_id)
    if event.status == EventStatus.cancelled:
        raise conflict("This event was cancelled.", code="EVENT_CANCELLED")
    if not _registration_open(event, _now()):
        raise conflict("Registration for this event has closed.", code="REGISTRATION_CLOSED")
    target = await db.get(User, user_id)
    if target is None or target.deleted_at is not None or target.status != AccountStatus.active:
        raise not_found("User not found.", code="USER_NOT_FOUND")
    reg = await _registration(db, event.id, target.id)
    if reg is not None and reg.status in _HOLDING:
        raise conflict("This user is already registered.", code="ALREADY_REGISTERED")
    if reg is None or reg.status != RegistrationStatus.invited:
        if reg is None:
            reg = EventRegistration(
                event_id=event.id, user_id=target.id, status=RegistrationStatus.invited.value
            )
            db.add(reg)
        else:
            reg.status = RegistrationStatus.invited
            reg.registered_at = _now()
        await db.flush()
        _audit(
            db,
            admin,
            ActivityEventType.event_invitation_sent,
            event,
            f"Invited {target.display_name} to {event.name}",
            {"user_id": str(target.id)},
        )
        await db.commit()
        await db.refresh(reg)
    (read,) = await _registration_reads(db, [reg])
    return read


async def mark_attendance(
    db: AsyncSession,
    admin: User,
    event_id: uuid.UUID,
    user_id: uuid.UUID,
    payload: EventAttendanceUpdate,
) -> EventRegistrationRead:
    event = await _lock(db, event_id)
    if aware(event.starts_at) > _now():
        raise conflict("Attendance can be marked once the event starts.", code="EVENT_NOT_STARTED")
    if event.status == EventStatus.cancelled:
        raise conflict("This event was cancelled.", code="EVENT_CANCELLED")
    reg = await _registration(db, event.id, user_id)
    if reg is None:
        raise not_found("This user has no registration.", code="REGISTRATION_NOT_FOUND")
    allowed = (
        RegistrationStatus.registered,
        RegistrationStatus.attended,
        RegistrationStatus.no_show,
    )
    if reg.status not in allowed:
        raise conflict(
            "Only a registered attendee can be marked attended or no-show.",
            code="NOT_REGISTERED",
        )
    if payload.status == AttendanceStatus.attended:
        reg.status = RegistrationStatus.attended
        reg.attended_at = reg.attended_at or _now()
    else:
        reg.status = RegistrationStatus.no_show
        reg.attended_at = None
    await db.flush()
    await _recount(db, event)
    _audit(
        db,
        admin,
        ActivityEventType.event_attendance_marked,
        event,
        f"Marked attendance for {event.name}",
        {"user_id": str(user_id), "status": str(payload.status)},
    )
    await db.commit()
    await db.refresh(reg)
    (read,) = await _registration_reads(db, [reg])
    return read


# ------------------------------------------------------------------ the caller


async def register(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    """Register, or accept an invitation. Idempotent while holding a seat or
    a waitlist place. Full events waitlist the caller."""
    settings = get_settings()
    await rate_limit(
        user,
        "event_registration",
        settings.EVENT_REGISTRATION_LIMIT,
        settings.EVENT_REGISTRATION_WINDOW_SECONDS,
        "Too many registration changes. Please slow down.",
    )
    event = await _lock(db, event_id)
    if event.status == EventStatus.cancelled:
        raise conflict("This event was cancelled.", code="EVENT_CANCELLED")
    if not _registration_open(event, _now()):
        raise conflict("Registration for this event has closed.", code="REGISTRATION_CLOSED")
    if user.status != AccountStatus.active or user.email_verified_at is None:
        raise forbidden("Registering needs an active account with a verified email.")
    reg = await _registration(db, event.id, user.id)
    if reg is not None and reg.status in _HOLDING:
        await db.commit()  # release the lock
        return await get_event(db, user, event_id)
    reason = _can_enter(event, await active_roles(db, user.id), reg)
    if reason == "INVITE_ONLY":
        raise AppException("INVITE_ONLY", "This event is invitation only.", 403)
    if reason == "MEMBERS_ONLY":
        raise AppException("MEMBERS_ONLY", "This event is open to selected roles only.", 403)
    full = event.capacity is not None and event.attendee_count >= event.capacity
    status = RegistrationStatus.waitlisted if full else RegistrationStatus.registered
    if reg is None:
        db.add(EventRegistration(event_id=event.id, user_id=user.id, status=status.value))
    else:
        reg.status = status
        reg.registered_at = _now()  # back of the waitlist after a cancellation
    try:
        await db.flush()
    except IntegrityError:
        # SQLite only (PostgreSQL serialises on the lock): a concurrent
        # request by the same user inserted first.
        await db.rollback()
        await db.refresh(user)
        return await get_event(db, user, event_id)
    await _recount(db, event)
    await db.commit()
    return await get_event(db, user, event_id)


async def cancel_registration(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    """Cancel a registration or waitlist place, or decline an invitation.
    Idempotent. A freed seat goes to the oldest waitlisted registration."""
    settings = get_settings()
    await rate_limit(
        user,
        "event_registration",
        settings.EVENT_REGISTRATION_LIMIT,
        settings.EVENT_REGISTRATION_WINDOW_SECONDS,
        "Too many registration changes. Please slow down.",
    )
    event = await _lock(db, event_id)
    reg = await _registration(db, event.id, user.id)
    if reg is None or reg.status == RegistrationStatus.cancelled:
        await db.commit()  # release the lock
        return await get_event(db, user, event_id)
    if reg.status in (RegistrationStatus.attended, RegistrationStatus.no_show) or (
        aware(event.starts_at) <= _now()
    ):
        raise conflict("The event has started; registrations are final.", code="EVENT_STARTED")
    reg.status = RegistrationStatus.cancelled
    await db.flush()
    await _recount(db, event)
    if event.status == EventStatus.scheduled:
        await _promote(db, event)
    await db.commit()
    return await get_event(db, user, event_id)
