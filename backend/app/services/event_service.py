"""Events core (Step 10j): hosts create, edit, publish and cancel.

Hosting is for verified mentors and investors (same bar as AMA hosting,
plan decision 1). Events are created as drafts — visible only to their
host — and published into the upcoming list. ``host_org_id`` must be an
organization the caller is an active owner/admin member of; a foreign org
id is a 404 (no existence leak, and the cross-org test rides on it).

``meeting_url`` is returned only to the host and to actively registered
users (registered/attended); everyone else gets ``None`` even when the
column is set. A platform admin cancelling someone else's event is
audited (``event.cancelled``).
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import (
    INVALID_STATE,
    conflict,
    forbidden,
    not_found,
    validation_error,
)
from app.models.audit import AuditAction, AuditTargetType
from app.models.events import (
    SEAT_STATUSES,
    Event,
    EventAccess,
    EventRegistration,
    EventStatus,
    RegistrationStatus,
)
from app.models.organization import MemberStatus, Organization, OrganizationMember, OrgRole
from app.models.user import User, UserRole
from app.schemas.events import (
    EventCreate,
    EventHostOrgRead,
    EventPage,
    EventRead,
    EventUpdate,
)
from app.services import audit_service
from app.services.community_ama_service import require_host_ability
from app.services.community_comment_service import decode_cursor, encode_cursor
from app.services.community_space_service import (
    author_card,
    enforce_write_limits,
    held_roles,
    require_verified_email,
)

# Statuses a host may still edit in.
EDITABLE_STATUSES = (EventStatus.draft.value, EventStatus.scheduled.value)
# Statuses a cancel can start from.
CANCELLABLE_STATUSES = (
    EventStatus.draft.value,
    EventStatus.scheduled.value,
    EventStatus.live.value,
)

_SEAT_VALUES = tuple(s.value for s in SEAT_STATUSES)


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def _is_platform_admin(db: AsyncSession, user: User) -> bool:
    return UserRole.admin.value in await held_roles(db, user)


async def event_or_404(db: AsyncSession, event_id: uuid.UUID, *, for_update: bool = False) -> Event:
    stmt = select(Event).where(Event.id == event_id, Event.deleted_at.is_(None))
    if for_update:
        stmt = stmt.with_for_update()
    event = (await db.execute(stmt)).scalar_one_or_none()
    if event is None:
        raise not_found("Event not found.")
    return event


async def visible_event_or_404(db: AsyncSession, user: User, event_id: uuid.UUID) -> Event:
    """A draft exists only for its host — everyone else gets a 404."""
    event = await event_or_404(db, event_id)
    if event.status == EventStatus.draft.value and event.host_user_id != user.id:
        raise not_found("Event not found.")
    return event


async def _owned_org_or_404(db: AsyncSession, user: User, org_id: uuid.UUID) -> Organization:
    """The organization, only if the caller is an active owner/admin
    member of it. A foreign or unknown org is a 404 (no existence leak)."""
    org = (
        await db.execute(
            select(Organization)
            .join(
                OrganizationMember,
                (OrganizationMember.org_id == Organization.id)
                & (OrganizationMember.user_id == user.id)
                & (OrganizationMember.status == MemberStatus.active)
                & (OrganizationMember.role.in_([OrgRole.owner, OrgRole.admin])),
            )
            .where(Organization.id == org_id, Organization.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if org is None:
        raise not_found("Organization not found.")
    return org


async def seats_taken(db: AsyncSession, event_id: uuid.UUID) -> int:
    return (
        await db.execute(
            select(func.count(EventRegistration.id)).where(
                EventRegistration.event_id == event_id,
                EventRegistration.status.in_(_SEAT_VALUES),
            )
        )
    ).scalar_one()


async def promote_waitlist(db: AsyncSession, event: Event) -> None:
    """Fill free seats from the waitlist, earliest RSVP first. Caller must
    hold the row lock on the event and commit afterwards."""
    taken = await seats_taken(db, event.id)
    while event.capacity is None or taken < event.capacity:
        nxt = (
            await db.execute(
                select(EventRegistration)
                .where(
                    EventRegistration.event_id == event.id,
                    EventRegistration.status == RegistrationStatus.waitlisted.value,
                )
                .order_by(EventRegistration.registered_at.asc(), EventRegistration.id.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if nxt is None:
            break
        nxt.status = RegistrationStatus.registered.value
        nxt.updated_at = _now()
        taken += 1
    event.attendee_count = taken


def _bookable(event: Event, *, is_member_of_host_org: bool) -> bool:
    if event.status != EventStatus.scheduled.value:
        return False
    if _aware(event.starts_at) <= _now():
        return False
    if event.access == EventAccess.open.value:
        return True
    if event.access == EventAccess.members.value:
        return is_member_of_host_org
    return False  # paid (Step 14) and invite (no invite mechanism yet)


async def _host_org_read(db: AsyncSession, event: Event) -> EventHostOrgRead | None:
    if event.host_org_id is None:
        return None
    org = (
        await db.execute(select(Organization).where(Organization.id == event.host_org_id))
    ).scalar_one_or_none()
    if org is None:
        return None
    return EventHostOrgRead(id=org.id, name=org.name, slug=org.slug)


async def _is_active_org_member(db: AsyncSession, user: User, org_id: uuid.UUID) -> bool:
    return (
        await db.execute(
            select(OrganizationMember.id).where(
                OrganizationMember.org_id == org_id,
                OrganizationMember.user_id == user.id,
                OrganizationMember.status == MemberStatus.active,
            )
        )
    ).scalar_one_or_none() is not None


async def event_read(
    db: AsyncSession,
    user: User,
    event: Event,
    *,
    my_registration: str | None | object = ...,
) -> EventRead:
    if my_registration is ...:
        my_registration = (
            await db.execute(
                select(EventRegistration.status).where(
                    EventRegistration.event_id == event.id,
                    EventRegistration.user_id == user.id,
                )
            )
        ).scalar_one_or_none()
    is_host = event.host_user_id == user.id
    actively_registered = my_registration in _SEAT_VALUES
    is_member = False
    if event.access == EventAccess.members.value and event.host_org_id is not None:
        is_member = await _is_active_org_member(db, user, event.host_org_id)
    host = None
    if event.host_user_id is not None:
        host = author_card(
            (
                await db.execute(select(User).where(User.id == event.host_user_id))
            ).scalar_one_or_none()
        )
    return EventRead(
        id=event.id,
        name=event.name,
        description=event.description,
        format=event.format,  # type: ignore[arg-type]
        focus=event.focus,
        access=event.access,  # type: ignore[arg-type]
        location=event.location,
        meeting_url=event.meeting_url if (is_host or actively_registered) else None,
        starts_at=event.starts_at,
        ends_at=event.ends_at,
        capacity=event.capacity,
        attendee_count=event.attendee_count,
        status=event.status,
        host=host,
        host_org=await _host_org_read(db, event),
        is_host=is_host,
        my_registration=my_registration,  # type: ignore[arg-type]
        bookable=_bookable(event, is_member_of_host_org=is_member),
        created_at=event.created_at,
    )


# ----------------------------------------------------------------- hosts


async def create_event(db: AsyncSession, user: User, data: EventCreate) -> EventRead:
    require_verified_email(user)
    await require_host_ability(db, user, events=True)
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if _aware(data.starts_at) <= _now():
        raise validation_error("starts_at must be in the future.")
    if data.host_org_id is not None:
        await _owned_org_or_404(db, user, data.host_org_id)
    event = Event(
        host_org_id=data.host_org_id,
        host_user_id=user.id,
        name=data.name,
        description=data.description,
        format=data.format.value,
        focus=data.focus,
        access=data.access.value,
        location=data.location,
        meeting_url=data.meeting_url,
        starts_at=data.starts_at,
        ends_at=data.ends_at,
        capacity=data.capacity,
    )
    db.add(event)
    await db.commit()
    await db.refresh(event)
    return await event_read(db, user, event, my_registration=None)


def _apply_filters(
    stmt: Select,
    *,
    format_: str | None,
    access: str | None,
    focus: str | None,
    q: str | None,
) -> Select:
    if format_ is not None:
        stmt = stmt.where(Event.format == format_)
    if access is not None:
        stmt = stmt.where(Event.access == access)
    if focus is not None:
        stmt = stmt.where(func.lower(Event.focus).contains(focus.lower()))
    if q is not None:
        stmt = stmt.where(func.lower(Event.name).contains(q.lower()))
    return stmt


async def list_events(
    db: AsyncSession,
    user: User,
    *,
    limit: int,
    cursor: str | None,
    format_: str | None = None,
    access: str | None = None,
    focus: str | None = None,
    q: str | None = None,
    mine: str | None = None,
) -> EventPage:
    """Upcoming scheduled events, soonest first, keyset on
    ``(starts_at, id)``. ``mine=hosting`` switches to the caller's own
    events (drafts and past included), newest first."""
    if mine == "hosting":
        stmt = (
            select(Event)
            .where(Event.host_user_id == user.id, Event.deleted_at.is_(None))
            .order_by(Event.starts_at.desc(), Event.id.desc())
            .limit(limit + 1)
        )
        if cursor is not None:
            before_starts, before_id = decode_cursor(cursor)
            stmt = stmt.where(
                (Event.starts_at < before_starts)
                | ((Event.starts_at == before_starts) & (Event.id < before_id))
            )
    else:
        stmt = (
            select(Event)
            .where(
                Event.status == EventStatus.scheduled.value,
                Event.deleted_at.is_(None),
                Event.starts_at > _now(),
            )
            .order_by(Event.starts_at.asc(), Event.id.asc())
            .limit(limit + 1)
        )
        if cursor is not None:
            after_starts, after_id = decode_cursor(cursor)
            stmt = stmt.where(
                (Event.starts_at > after_starts)
                | ((Event.starts_at == after_starts) & (Event.id > after_id))
            )
    stmt = _apply_filters(stmt, format_=format_, access=access, focus=focus, q=q)

    rows = list((await db.execute(stmt)).scalars())
    has_more = len(rows) > limit
    rows = rows[:limit]

    # The caller's registrations for this page, in one query.
    my_regs: dict[uuid.UUID, str] = {}
    if rows:
        my_regs = {
            event_id: status
            for event_id, status in (
                await db.execute(
                    select(EventRegistration.event_id, EventRegistration.status).where(
                        EventRegistration.user_id == user.id,
                        EventRegistration.event_id.in_([e.id for e in rows]),
                    )
                )
            ).all()
        }
    items = [
        await event_read(db, user, event, my_registration=my_regs.get(event.id)) for event in rows
    ]
    next_cursor = None
    if has_more and rows:
        last = rows[-1]
        next_cursor = encode_cursor(last.starts_at, last.id)
    return EventPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def get_event(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    event = await visible_event_or_404(db, user, event_id)
    return await event_read(db, user, event)


async def update_event(
    db: AsyncSession, user: User, event_id: uuid.UUID, data: EventUpdate
) -> EventRead:
    event = await event_or_404(db, event_id, for_update=True)
    if event.host_user_id != user.id:
        # Drafts 404 for everyone else; published events exist, so 403.
        if event.status == EventStatus.draft.value:
            raise not_found("Event not found.")
        raise forbidden("Only the host can edit this event.")
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if event.status not in EDITABLE_STATUSES:
        raise conflict("Only a draft or scheduled event can be edited.", INVALID_STATE)

    changes = data.model_dump(exclude_unset=True)
    is_draft = event.status == EventStatus.draft.value
    if ("access" in changes or "host_org_id" in changes) and not is_draft:
        raise conflict(
            "Access and host organization can only change while the event is a draft.",
            INVALID_STATE,
        )
    if "host_org_id" in changes and data.host_org_id is not None:
        await _owned_org_or_404(db, user, data.host_org_id)

    for field in ("name", "description", "format", "focus", "location", "meeting_url"):
        if field in changes:
            value = getattr(data, field)
            setattr(event, field, value.value if hasattr(value, "value") else value)
    if "access" in changes and data.access is not None:
        event.access = data.access.value
    if "host_org_id" in changes:
        event.host_org_id = data.host_org_id
    if "starts_at" in changes and data.starts_at is not None:
        if _aware(data.starts_at) <= _now():
            raise validation_error("starts_at must be in the future.")
        event.starts_at = data.starts_at
    if "ends_at" in changes:
        event.ends_at = data.ends_at
    if event.ends_at is not None and _aware(event.ends_at) <= _aware(event.starts_at):
        raise validation_error("ends_at must be after starts_at.")
    if "capacity" in changes:
        taken = await seats_taken(db, event.id)
        if data.capacity is not None and data.capacity < taken:
            raise validation_error(f"capacity cannot drop below the {taken} seats already taken.")
        event.capacity = data.capacity
    if event.access == EventAccess.members.value and event.host_org_id is None:
        raise validation_error("a members-only event needs host_org_id.")

    # A raised (or removed) capacity frees seats: promote the waitlist in
    # the same transaction.
    if "capacity" in changes and event.status == EventStatus.scheduled.value:
        await promote_waitlist(db, event)
    event.updated_at = _now()
    await db.commit()
    await db.refresh(event)
    return await event_read(db, user, event)


async def publish_event(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    event = await event_or_404(db, event_id)
    if event.host_user_id != user.id:
        if event.status == EventStatus.draft.value:
            raise not_found("Event not found.")
        raise forbidden("Only the host can publish this event.")
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if event.status != EventStatus.draft.value:
        raise conflict("Only a draft can be published.", INVALID_STATE)
    if _aware(event.starts_at) <= _now():
        raise validation_error("starts_at must be in the future to publish.")
    event.status = EventStatus.scheduled.value
    event.updated_at = _now()
    await db.commit()
    await db.refresh(event)
    return await event_read(db, user, event)


async def cancel_event(db: AsyncSession, user: User, event_id: uuid.UUID) -> EventRead:
    event = await event_or_404(db, event_id)
    is_host = event.host_user_id == user.id
    if not is_host:
        if event.status == EventStatus.draft.value:
            raise not_found("Event not found.")
        if not await _is_platform_admin(db, user):
            raise forbidden("Only the host can cancel this event.")
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if event.status not in CANCELLABLE_STATUSES:
        raise conflict("This event cannot be cancelled any more.", INVALID_STATE)
    event.status = EventStatus.cancelled.value
    event.updated_at = _now()
    if not is_host:
        # A platform admin acting on someone else's event is a trust action.
        await audit_service.record(
            db,
            audit_service.actor_for_moderator(user.id),
            AuditAction.event_cancelled,
            target_type=AuditTargetType.event,
            target_id=event.id,
        )
    await db.commit()
    await db.refresh(event)
    return await event_read(db, user, event)
