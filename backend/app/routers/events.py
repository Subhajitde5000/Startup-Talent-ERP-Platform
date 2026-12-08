"""Events router (Step 10j/10k): thin HTTP layer.

Hosting (create/edit/publish/cancel, attendee list, attendance marking)
is host-only (platform admins may cancel and read lists); registration is
open to signed-in members with a verified email, within the event's
access rule. A draft event is a 404 for everyone but its host, and the
meeting link never reaches an unregistered caller.
"""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.events import EventAccess, EventFormat
from app.models.user import User
from app.schemas.events import (
    AttendanceSet,
    EventCreate,
    EventPage,
    EventRead,
    EventUpdate,
    MyRegistrationPage,
    RegistrationPage,
    RegistrationRead,
)
from app.services import event_registration_service, event_service

router = APIRouter(prefix="/events", tags=["events"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.post(
    "",
    response_model=EventRead,
    status_code=201,
    summary="Create an event (as a draft)",
    description=(
        "Verified mentors and investors only. host_org_id must be an organization "
        "the caller is an active owner/admin member of; a members-only event "
        "requires it."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not a verified host, or email not verified"},
        404: {"description": "host_org_id is not an organization the caller administers"},
        422: {"description": "Invalid input"},
        429: {"description": "Too many host actions"},
    },
)
async def create_event(data: EventCreate, db: DB, user: Actor) -> EventRead:
    return await event_service.create_event(db, user, data)


@router.get(
    "",
    response_model=EventPage,
    summary="List upcoming events",
    description=(
        "Published (scheduled) future events, soonest first, cursor pagination on "
        "(starts_at, id), with format/access/focus/name filters. mine=hosting "
        "switches to the caller's own events (drafts and past included), newest "
        "first."
    ),
    responses={401: {"description": "Not signed in"}},
)
async def list_events(
    db: DB,
    user: Actor,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    cursor: Annotated[str | None, Query()] = None,
    format: Annotated[EventFormat | None, Query()] = None,  # noqa: A002
    access: Annotated[EventAccess | None, Query()] = None,
    focus: Annotated[str | None, Query(max_length=120)] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    mine: Annotated[Literal["hosting"] | None, Query()] = None,
) -> EventPage:
    return await event_service.list_events(
        db,
        user,
        limit=limit,
        cursor=cursor,
        format_=format.value if format else None,
        access=access.value if access else None,
        focus=focus,
        q=q,
        mine=mine,
    )


@router.get(
    "/registrations/mine",
    response_model=MyRegistrationPage,
    summary="My event registrations",
    description="Every registration of the caller (any status), newest first.",
    responses={401: {"description": "Not signed in"}},
)
async def my_registrations(
    db: DB,
    user: Actor,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    cursor: Annotated[str | None, Query()] = None,
) -> MyRegistrationPage:
    return await event_registration_service.my_registrations(db, user, limit=limit, cursor=cursor)


@router.get(
    "/{event_id}",
    response_model=EventRead,
    summary="Event detail",
    description=(
        "Drafts are a 404 for everyone but their host. The meeting link appears "
        "only for the host and actively registered callers."
    ),
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Unknown event, or a draft of another host"},
    },
)
async def get_event(event_id: uuid.UUID, db: DB, user: Actor) -> EventRead:
    return await event_service.get_event(db, user, event_id)


@router.patch(
    "/{event_id}",
    response_model=EventRead,
    summary="Edit an event (host only)",
    description=(
        "Drafts and scheduled events only. Access and host organization change "
        "only while it is a draft; capacity can never drop below the seats "
        "already taken, and raising it promotes the waitlist."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the host"},
        404: {"description": "Unknown event, or a draft of another host"},
        409: {"description": "Not editable any more"},
        422: {"description": "Invalid input"},
        429: {"description": "Too many host actions"},
    },
)
async def update_event(event_id: uuid.UUID, data: EventUpdate, db: DB, user: Actor) -> EventRead:
    return await event_service.update_event(db, user, event_id, data)


@router.post(
    "/{event_id}/publish",
    response_model=EventRead,
    summary="Publish a draft event (host only)",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the host"},
        404: {"description": "Unknown event, or a draft of another host"},
        409: {"description": "Not a draft"},
        422: {"description": "The start time is already in the past"},
        429: {"description": "Too many host actions"},
    },
)
async def publish_event(event_id: uuid.UUID, db: DB, user: Actor) -> EventRead:
    return await event_service.publish_event(db, user, event_id)


@router.post(
    "/{event_id}/cancel",
    response_model=EventRead,
    summary="Cancel an event (host or platform admin)",
    description="An admin cancelling someone else's event is audit-logged.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the host"},
        404: {"description": "Unknown event, or a draft of another host"},
        409: {"description": "Already completed or cancelled"},
        429: {"description": "Too many host actions"},
    },
)
async def cancel_event(event_id: uuid.UUID, db: DB, user: Actor) -> EventRead:
    return await event_service.cancel_event(db, user, event_id)


@router.put(
    "/{event_id}/registration",
    response_model=EventRead,
    summary="Register for an event",
    description=(
        "Idempotent for an active registration. A full event waitlists the "
        "caller; capacity is enforced under a row lock (no overbooking). Paid "
        "events are not bookable until the billing step; invite-only events have "
        "no invite mechanism yet; members-only events need an active membership "
        "of the host organization."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified, or not a member of the host organization"},
        404: {"description": "Unknown event, or a draft of another host"},
        409: {"description": "Not open for registration / paid / invite-only / own event"},
        429: {"description": "Too many registrations"},
    },
)
async def register(event_id: uuid.UUID, db: DB, user: Actor) -> EventRead:
    return await event_registration_service.register(db, user, event_id)


@router.delete(
    "/{event_id}/registration",
    response_model=EventRead,
    summary="Cancel my registration",
    description="A freed seat promotes the earliest waitlisted member in the same transaction.",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Unknown event, or no registration"},
        409: {"description": "Attendance already marked"},
        429: {"description": "Too many registrations"},
    },
)
async def cancel_registration(event_id: uuid.UUID, db: DB, user: Actor) -> EventRead:
    return await event_registration_service.cancel_registration(db, user, event_id)


@router.get(
    "/{event_id}/registrations",
    response_model=RegistrationPage,
    summary="List registrations (host or platform admin)",
    description="Seats, waitlist and attendance; cancelled rows are left out.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the host"},
        404: {"description": "Unknown event, or a draft of another host"},
    },
)
async def list_registrations(
    event_id: uuid.UUID,
    db: DB,
    user: Actor,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: Annotated[str | None, Query()] = None,
) -> RegistrationPage:
    return await event_registration_service.list_registrations(
        db, user, event_id, limit=limit, cursor=cursor
    )


@router.patch(
    "/{event_id}/registrations/{registration_id}",
    response_model=RegistrationRead,
    summary="Mark attended / no-show (host or platform admin)",
    description="Allowed once the event has started; only rows that held a seat.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the host"},
        404: {"description": "Unknown event or registration"},
        409: {"description": "Event not started, cancelled, or the row never held a seat"},
        429: {"description": "Too many host actions"},
    },
)
async def set_attendance(
    event_id: uuid.UUID,
    registration_id: uuid.UUID,
    data: AttendanceSet,
    db: DB,
    user: Actor,
) -> RegistrationRead:
    return await event_registration_service.set_attendance(
        db, user, event_id, registration_id, data
    )
