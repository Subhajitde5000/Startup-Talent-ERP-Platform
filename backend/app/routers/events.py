"""Step 10f router: events and registrations.

- ``/events``                                   list / read (any signed-in user);
- ``/events`` POST, ``/events/{event_id}`` PATCH / DELETE (cancel)
                                                platform admin only (D16);
- ``/events/{event_id}/registration``           register / accept an invitation,
                                                or cancel / decline (the caller);
- ``/events/{event_id}/registrations``          admin: who registered;
- ``/events/{event_id}/invitations/{user_id}``  admin: invite someone;
- ``/events/{event_id}/registrations/{user_id}/attendance``
                                                admin: attended / no-show.

Thin layer (AGENTS.md section 3): rules live in ``event_service``.
"""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user, require_role
from app.db.session import get_db
from app.models.event import EventFormat, RegistrationStatus
from app.models.user import User, UserRole
from app.schemas.event import (
    EventAttendanceUpdate,
    EventCreate,
    EventPage,
    EventRead,
    EventRegistrationPage,
    EventRegistrationRead,
    EventUpdate,
    EventWhen,
)
from app.services import event_service

router = APIRouter(prefix="/events", tags=["events"])

DB = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
Admin = Annotated[User, Depends(require_role(UserRole.admin))]

_ADMIN: dict[int | str, dict[str, Any]] = {403: {"description": "Platform admin only."}}
_MISSING: dict[int | str, dict[str, Any]] = {
    404: {"description": "No such event (EVENT_NOT_FOUND)."}
}


@router.get(
    "",
    response_model=EventPage,
    summary="Events (cursor pagination)",
    responses={422: {"description": "Bad filter or cursor (INVALID_CURSOR)."}},
)
async def list_events(
    db: DB,
    user: CurrentUser,
    when: EventWhen = EventWhen.upcoming,
    format: EventFormat | None = None,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> EventPage:
    """``upcoming`` (live included) and ``mine`` / ``invitations`` soonest
    first; ``past`` most recent first. Pass ``next_cursor`` back with the
    same ``when`` and ``format``."""
    return await event_service.list_events(
        db, user, when=when, event_format=format, cursor=cursor, limit=limit
    )


@router.get("/{event_id}", response_model=EventRead, summary="Read one event", responses=_MISSING)
async def get_event(event_id: uuid.UUID, db: DB, user: CurrentUser) -> EventRead:
    return await event_service.get_event(db, user, event_id)


@router.post(
    "",
    response_model=EventRead,
    status_code=201,
    summary="Create an event",
    responses={**_ADMIN, 422: {"description": "Invalid input, times or role rules."}},
)
async def create_event(payload: EventCreate, db: DB, admin: Admin) -> EventRead:
    return await event_service.create_event(db, admin, payload)


@router.patch(
    "/{event_id}",
    response_model=EventRead,
    summary="Edit an event",
    responses={
        **_ADMIN,
        **_MISSING,
        409: {"description": "Cancelled (EVENT_CANCELLED)."},
        422: {"description": "Invalid input, or capacity below the seats taken."},
    },
)
async def update_event(
    event_id: uuid.UUID, payload: EventUpdate, db: DB, admin: Admin
) -> EventRead:
    """A larger (or removed) capacity promotes the waitlist."""
    return await event_service.update_event(db, admin, event_id, payload)


@router.delete(
    "/{event_id}",
    status_code=204,
    summary="Cancel an event",
    responses={**_ADMIN, **_MISSING, 409: {"description": "Already ended (EVENT_ENDED)."}},
)
async def cancel_event(event_id: uuid.UUID, db: DB, admin: Admin) -> Response:
    """Idempotent. The event stays readable, marked cancelled."""
    await event_service.cancel_event(db, admin, event_id)
    return Response(status_code=204)


_REGISTER: dict[int | str, dict[str, Any]] = {
    **_MISSING,
    403: {
        "description": "Unverified account, invitation-only (INVITE_ONLY) or "
        "selected roles only (MEMBERS_ONLY)."
    },
    409: {"description": "EVENT_CANCELLED, REGISTRATION_CLOSED or EVENT_STARTED."},
    429: {"description": "Too many registration changes."},
}


@router.put(
    "/{event_id}/registration",
    response_model=EventRead,
    summary="Register, or accept an invitation",
    responses=_REGISTER,
)
async def register(event_id: uuid.UUID, db: DB, user: CurrentUser) -> EventRead:
    """Idempotent. A full event puts you on the waitlist
    (``viewer_registration.status`` = waitlisted, with your position)."""
    return await event_service.register(db, user, event_id)


@router.delete(
    "/{event_id}/registration",
    response_model=EventRead,
    summary="Cancel your registration, or decline an invitation",
    responses=_REGISTER,
)
async def cancel_registration(event_id: uuid.UUID, db: DB, user: CurrentUser) -> EventRead:
    """Idempotent; allowed until the event starts. A freed seat goes to the
    oldest waitlisted registration."""
    return await event_service.cancel_registration(db, user, event_id)


@router.get(
    "/{event_id}/registrations",
    response_model=EventRegistrationPage,
    summary="Who registered (oldest first)",
    responses={**_ADMIN, **_MISSING},
)
async def list_registrations(
    event_id: uuid.UUID,
    db: DB,
    admin: Admin,
    status: RegistrationStatus | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> EventRegistrationPage:
    return await event_service.list_registrations(
        db, admin, event_id, status=status, limit=limit, offset=offset
    )


@router.put(
    "/{event_id}/invitations/{user_id}",
    response_model=EventRegistrationRead,
    summary="Invite a user",
    responses={
        **_ADMIN,
        404: {"description": "EVENT_NOT_FOUND or USER_NOT_FOUND."},
        409: {
            "description": "EVENT_CANCELLED, REGISTRATION_CLOSED or already registered "
            "(ALREADY_REGISTERED)."
        },
    },
)
async def invite(
    event_id: uuid.UUID, user_id: uuid.UUID, db: DB, admin: Admin
) -> EventRegistrationRead:
    """Idempotent while the invitation is open. The user accepts with
    ``PUT /events/{event_id}/registration``."""
    return await event_service.invite(db, admin, event_id, user_id)


@router.put(
    "/{event_id}/registrations/{user_id}/attendance",
    response_model=EventRegistrationRead,
    summary="Mark a registered attendee attended or no-show",
    responses={
        **_ADMIN,
        404: {"description": "EVENT_NOT_FOUND or REGISTRATION_NOT_FOUND."},
        409: {"description": "EVENT_NOT_STARTED, EVENT_CANCELLED or NOT_REGISTERED."},
    },
)
async def mark_attendance(
    event_id: uuid.UUID,
    user_id: uuid.UUID,
    payload: EventAttendanceUpdate,
    db: DB,
    admin: Admin,
) -> EventRegistrationRead:
    return await event_service.mark_attendance(db, admin, event_id, user_id, payload)
