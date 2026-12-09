"""AMAs and RSVPs (Step 10i).

Scheduling is for verified hosts only: a holder of the mentor or investor
role whose account verification is ``verified`` (plan decision 1), or a
platform admin. Everyone signed in can list upcoming AMAs; RSVPs need a
verified email and are rate-limited.

``attendee_count`` moves in the same transaction as the RSVP row, under a
row lock on the AMA, and is never trusted from a client. RSVP and cancel
are idempotent. A platform admin cancelling someone else's AMA is audited
(``community.ama.cancelled``); reminders are Step 12 (``notify()``), the
calendar link stays client-side.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import INVALID_STATE, conflict, forbidden, not_found, validation_error
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import AmaStatus, CommunityAma, CommunityRsvp
from app.models.user import ReviewState, User, UserRole
from app.schemas.community import AmaCreate, AmaPage, AmaRead, AmaUpdate
from app.services import audit_service
from app.services.community_comment_service import decode_cursor, encode_cursor
from app.services.community_space_service import (
    author_card,
    enforce_write_limits,
    held_roles,
    require_verified_email,
)

# Roles whose VERIFIED holders may schedule an AMA (plan decision 1).
HOST_ROLES: frozenset[str] = frozenset({UserRole.mentor.value, UserRole.investor.value})


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def _is_platform_admin(db: AsyncSession, user: User) -> bool:
    return UserRole.admin.value in await held_roles(db, user)


async def require_host_ability(db: AsyncSession, user: User, *, events: bool = False) -> None:
    """Verified mentor/investor — else 403. Platform admins may schedule
    AMAs (plan permission table) but do not create events."""
    roles = await held_roles(db, user)
    if not events and UserRole.admin.value in roles:
        return
    if roles & HOST_ROLES and user.verification == ReviewState.verified:
        return
    noun = "create an event" if events else "schedule an AMA"
    raise forbidden(f"Only verified mentors and investors can {noun}.")


async def _ama_or_404(
    db: AsyncSession, ama_id: uuid.UUID, *, for_update: bool = False
) -> CommunityAma:
    stmt = select(CommunityAma).where(CommunityAma.id == ama_id)
    if for_update:
        stmt = stmt.with_for_update()
    ama = (await db.execute(stmt)).scalar_one_or_none()
    if ama is None:
        raise not_found("AMA not found.")
    return ama


async def _host_of(db: AsyncSession, ama: CommunityAma) -> User | None:
    if ama.host_user_id is None:
        return None
    return (await db.execute(select(User).where(User.id == ama.host_user_id))).scalar_one_or_none()


async def _read(
    db: AsyncSession, user: User, ama: CommunityAma, *, my_rsvp: bool | None = None
) -> AmaRead:
    if my_rsvp is None:
        my_rsvp = (
            await db.execute(
                select(CommunityRsvp.user_id).where(
                    CommunityRsvp.ama_id == ama.id, CommunityRsvp.user_id == user.id
                )
            )
        ).scalar_one_or_none() is not None
    return AmaRead(
        id=ama.id,
        title=ama.title,
        topic=ama.topic,
        host=author_card(await _host_of(db, ama)),
        starts_at=ama.starts_at,
        ends_at=ama.ends_at,
        attendee_count=ama.attendee_count,
        status=ama.status,
        my_rsvp=my_rsvp,
        is_host=ama.host_user_id == user.id,
        created_at=ama.created_at,
    )


# ------------------------------------------------------------- scheduling


async def schedule(db: AsyncSession, user: User, data: AmaCreate) -> AmaRead:
    require_verified_email(user)
    await require_host_ability(db, user)
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if _aware(data.starts_at) <= _now():
        raise validation_error("starts_at must be in the future.")
    ama = CommunityAma(
        title=data.title,
        topic=data.topic,
        host_user_id=user.id,
        starts_at=data.starts_at,
        ends_at=data.ends_at,
    )
    db.add(ama)
    await db.commit()
    await db.refresh(ama)
    return await _read(db, user, ama, my_rsvp=False)


async def list_upcoming(db: AsyncSession, user: User, *, limit: int, cursor: str | None) -> AmaPage:
    """Scheduled AMAs that have not ended yet, soonest first, keyset on
    ``(starts_at, id)``."""
    now = _now()
    stmt = (
        select(CommunityAma)
        .where(
            CommunityAma.status == AmaStatus.scheduled.value,
            (CommunityAma.starts_at > now)
            | (CommunityAma.ends_at.is_not(None) & (CommunityAma.ends_at > now)),
        )
        .order_by(CommunityAma.starts_at.asc(), CommunityAma.id.asc())
        .limit(limit + 1)
    )
    if cursor is not None:
        after_starts, after_id = decode_cursor(cursor)
        stmt = stmt.where(
            (CommunityAma.starts_at > after_starts)
            | ((CommunityAma.starts_at == after_starts) & (CommunityAma.id > after_id))
        )
    rows = list((await db.execute(stmt)).scalars())
    has_more = len(rows) > limit
    rows = rows[:limit]

    rsvped: set[uuid.UUID] = set()
    if rows:
        rsvped = {
            row
            for row in (
                await db.execute(
                    select(CommunityRsvp.ama_id).where(
                        CommunityRsvp.user_id == user.id,
                        CommunityRsvp.ama_id.in_([a.id for a in rows]),
                    )
                )
            ).scalars()
        }
    items = [await _read(db, user, ama, my_rsvp=ama.id in rsvped) for ama in rows]
    next_cursor = None
    if has_more and rows:
        last = rows[-1]
        next_cursor = encode_cursor(last.starts_at, last.id)
    return AmaPage(items=items, next_cursor=next_cursor, has_more=has_more)


async def update_ama(db: AsyncSession, user: User, ama_id: uuid.UUID, data: AmaUpdate) -> AmaRead:
    ama = await _ama_or_404(db, ama_id)
    if ama.host_user_id != user.id and not await _is_platform_admin(db, user):
        raise forbidden("Only the host can edit this AMA.")
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if ama.status != AmaStatus.scheduled.value:
        raise conflict("Only a scheduled AMA can be edited.", INVALID_STATE)
    if _aware(ama.starts_at) <= _now():
        raise conflict("This AMA has already started.", INVALID_STATE)

    changes = data.model_dump(exclude_unset=True)
    if "title" in changes and data.title is not None:
        ama.title = data.title
    if "topic" in changes:
        ama.topic = data.topic
    if "starts_at" in changes and data.starts_at is not None:
        if _aware(data.starts_at) <= _now():
            raise validation_error("starts_at must be in the future.")
        ama.starts_at = data.starts_at
    if "ends_at" in changes:
        ama.ends_at = data.ends_at
    if ama.ends_at is not None and _aware(ama.ends_at) <= _aware(ama.starts_at):
        raise validation_error("ends_at must be after starts_at.")
    ama.updated_at = _now()
    await db.commit()
    await db.refresh(ama)
    return await _read(db, user, ama)


async def cancel(db: AsyncSession, user: User, ama_id: uuid.UUID) -> AmaRead:
    ama = await _ama_or_404(db, ama_id)
    is_host = ama.host_user_id == user.id
    if not is_host and not await _is_platform_admin(db, user):
        raise forbidden("Only the host can cancel this AMA.")
    await enforce_write_limits(user, "events", get_settings().EVENTS_WRITE_LIMIT)
    if ama.status != AmaStatus.scheduled.value:
        raise conflict("Only a scheduled AMA can be cancelled.", INVALID_STATE)
    ama.status = AmaStatus.cancelled.value
    ama.updated_at = _now()
    if not is_host:
        # A platform admin acting on someone else's AMA is a trust action.
        await audit_service.record(
            db,
            audit_service.actor_for_moderator(user.id),
            AuditAction.community_ama_cancelled,
            target_type=AuditTargetType.community_ama,
            target_id=ama.id,
        )
    await db.commit()
    await db.refresh(ama)
    return await _read(db, user, ama)


# ------------------------------------------------------------------ RSVPs


async def rsvp(db: AsyncSession, user: User, ama_id: uuid.UUID) -> AmaRead:
    """Idempotent. Allowed while the AMA is scheduled and not over."""
    require_verified_email(user)
    await enforce_write_limits(user, "rsvp", get_settings().EVENTS_RSVP_LIMIT)
    ama = await _ama_or_404(db, ama_id, for_update=True)
    if ama.status != AmaStatus.scheduled.value:
        raise conflict("This AMA is not open for RSVPs.", INVALID_STATE)
    ends = ama.ends_at or ama.starts_at
    if _aware(ends) <= _now():
        raise conflict("This AMA is already over.", INVALID_STATE)

    existing = (
        await db.execute(
            select(CommunityRsvp.user_id).where(
                CommunityRsvp.ama_id == ama.id, CommunityRsvp.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        await db.commit()  # releases the row lock; nothing changed
        return await _read(db, user, ama, my_rsvp=True)

    db.add(CommunityRsvp(ama_id=ama.id, user_id=user.id))
    ama.attendee_count += 1
    ama.updated_at = _now()
    try:
        await db.commit()
    except IntegrityError:
        # Concurrent duplicate: the PK (ama_id, user_id) decided the race.
        await db.rollback()
        ama = await _ama_or_404(db, ama_id)
    return await _read(db, user, ama, my_rsvp=True)


async def cancel_rsvp(db: AsyncSession, user: User, ama_id: uuid.UUID) -> AmaRead:
    """Idempotent: removing a missing RSVP is a no-op."""
    await enforce_write_limits(user, "rsvp", get_settings().EVENTS_RSVP_LIMIT)
    ama = await _ama_or_404(db, ama_id, for_update=True)
    row = (
        await db.execute(
            select(CommunityRsvp).where(
                CommunityRsvp.ama_id == ama.id, CommunityRsvp.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if row is not None:
        await db.delete(row)
        ama.attendee_count = max(0, ama.attendee_count - 1)
        ama.updated_at = _now()
    await db.commit()  # also releases the row lock on the no-op path
    return await _read(db, user, ama, my_rsvp=False)
