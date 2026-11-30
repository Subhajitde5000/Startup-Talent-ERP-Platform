"""Step 10e: community AMAs and RSVPs (D15).

- Platform admins schedule, edit and cancel AMAs (router dependency); every
  change is audited in ``activity_events``. Cancelling keeps the row, so
  people who RSVP'd still see it in their list, marked cancelled.
- Any signed-in user can read AMAs; AMAs are platform-wide, not tied to a
  space. RSVPs need an active account with a verified email, like writing.
- ``attendee_count`` is the number of RSVP rows. It moves only by atomic
  UPDATEs in the same transaction as a row that was really inserted or
  deleted, so repeated or concurrent RSVPs cannot drift it.
- Lists are keyset-paginated: ``upcoming`` (not ended, soonest first),
  ``past`` (most recent first) and ``mine`` (the caller's RSVPs that have
  not ended, cancelled ones included).
- Times are stored in UTC. An AMA lasts at most ``AMA_MAX_HOURS``.
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import Select, delete, select, tuple_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import decode_cursor, encode_cursor
from app.core.exceptions import conflict, forbidden, not_found
from app.models.activity import ActivityEventType
from app.models.community import CommunityAma, CommunityRsvp
from app.models.user import AccountStatus, User
from app.schemas.community import (
    AmaWhen,
    CommunityAmaCreate,
    CommunityAmaPage,
    CommunityAmaRead,
    CommunityAmaUpdate,
)
from app.services import activity_service
from app.services.community_post_service import field_error, load_authors, rate_limit
from app.services.community_space_service import aware

AMA_MAX_HOURS = 8
_NOT_NULL_FIELDS = ("title", "host_user_id", "starts_at", "ends_at")
_CURSOR = "community_amas"


# ------------------------------------------------------------------ helpers


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC)


def _not_found() -> Exception:
    return not_found("AMA not found.", code="AMA_NOT_FOUND")


async def _get(db: AsyncSession, ama_id: uuid.UUID) -> CommunityAma:
    ama = await db.get(CommunityAma, ama_id)
    if ama is None:
        raise _not_found()
    return ama


def _ended(ama: CommunityAma, now: datetime) -> bool:
    return aware(ama.ends_at) <= now


async def _check_host(db: AsyncSession, host_id: uuid.UUID) -> None:
    host = await db.get(User, host_id)
    if (
        host is None
        or host.deleted_at is not None
        or host.status != AccountStatus.active
        or host.email_verified_at is None
    ):
        raise field_error("host_user_id", "The host must be an active, verified user.")


def _check_window(starts_at: datetime, ends_at: datetime) -> None:
    if ends_at <= starts_at:
        raise field_error("ends_at", "The AMA must end after it starts.")
    if ends_at - starts_at > timedelta(hours=AMA_MAX_HOURS):
        raise field_error("ends_at", f"An AMA can last at most {AMA_MAX_HOURS} hours.")


def _audit(
    db: AsyncSession,
    admin: User,
    event_type: ActivityEventType,
    ama: CommunityAma,
    summary: str,
    data: dict[str, Any] | None = None,
) -> None:
    activity_service.record(
        db,
        event_type=event_type,
        summary=summary,
        actor_id=admin.id,
        entity_type="community_ama",
        entity_id=ama.id,
        data=data,
    )


async def _reads(
    db: AsyncSession, viewer: User, amas: Sequence[CommunityAma]
) -> list[CommunityAmaRead]:
    """Batch-build reads: one query for hosts, one for the viewer's RSVPs."""
    if not amas:
        return []
    hosts = await load_authors(db, {a.host_user_id for a in amas if a.host_user_id is not None})
    mine = set(
        (
            await db.execute(
                select(CommunityRsvp.ama_id).where(
                    CommunityRsvp.user_id == viewer.id,
                    CommunityRsvp.ama_id.in_([a.id for a in amas]),
                )
            )
        ).scalars()
    )
    now = datetime.now(UTC)
    out = []
    for a in amas:
        cancelled = a.cancelled_at is not None
        ended = _ended(a, now)
        out.append(
            CommunityAmaRead(
                id=a.id,
                title=a.title,
                topic=a.topic,
                host=hosts.get(a.host_user_id) if a.host_user_id is not None else None,
                host_title=a.host_title,
                # Always with an offset (SQLite returns naive UTC values).
                starts_at=aware(a.starts_at),
                ends_at=aware(a.ends_at),
                attendee_count=a.attendee_count,
                is_cancelled=cancelled,
                is_live=not cancelled and not ended and aware(a.starts_at) <= now,
                has_ended=ended,
                viewer_rsvped=a.id in mine,
                can_rsvp=not cancelled and not ended,
                created_at=a.created_at,
                updated_at=a.updated_at,
            )
        )
    return out


async def _read_one(db: AsyncSession, viewer: User, ama: CommunityAma) -> CommunityAmaRead:
    (read,) = await _reads(db, viewer, [ama])
    return read


# ------------------------------------------------------------------ reads


async def list_amas(
    db: AsyncSession, user: User, *, when: AmaWhen, cursor: str | None, limit: int
) -> CommunityAmaPage:
    A = CommunityAma
    now = datetime.now(UTC)
    kind = f"{_CURSOR}:{when}"
    stmt: Select[Any] = select(A)
    if when == AmaWhen.past:
        stmt = stmt.where(A.ends_at <= now, A.cancelled_at.is_(None))
        order = (A.starts_at.desc(), A.id.desc())
    else:
        stmt = stmt.where(A.ends_at > now)
        if when == AmaWhen.mine:
            stmt = stmt.join(
                CommunityRsvp,
                (CommunityRsvp.ama_id == A.id) & (CommunityRsvp.user_id == user.id),
            )
        else:
            stmt = stmt.where(A.cancelled_at.is_(None))
        order = (A.starts_at.asc(), A.id.asc())
    if cursor is not None:
        after = decode_cursor(cursor, kind, ("datetime", "uuid"))
        key = tuple_(A.starts_at, A.id)
        stmt = stmt.where(key < tuple(after) if when == AmaWhen.past else key > tuple(after))
    rows = list((await db.execute(stmt.order_by(*order).limit(limit + 1))).scalars())
    more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = encode_cursor(kind, [rows[-1].starts_at, rows[-1].id]) if more else None
    return CommunityAmaPage(items=await _reads(db, user, rows), next_cursor=next_cursor)


async def get_ama(db: AsyncSession, user: User, ama_id: uuid.UUID) -> CommunityAmaRead:
    """Cancelled AMAs stay readable (``is_cancelled``)."""
    return await _read_one(db, user, await _get(db, ama_id))


# ------------------------------------------------------------------ admin


async def create_ama(
    db: AsyncSession, admin: User, payload: CommunityAmaCreate
) -> CommunityAmaRead:
    starts_at, ends_at = _utc(payload.starts_at), _utc(payload.ends_at)
    if starts_at <= datetime.now(UTC):
        raise field_error("starts_at", "The AMA must start in the future.")
    _check_window(starts_at, ends_at)
    await _check_host(db, payload.host_user_id)
    ama = CommunityAma(
        title=payload.title,
        host_user_id=payload.host_user_id,
        host_title=payload.host_title,
        topic=payload.topic,
        starts_at=starts_at,
        ends_at=ends_at,
    )
    db.add(ama)
    await db.flush()
    _audit(
        db,
        admin,
        ActivityEventType.community_ama_created,
        ama,
        f"Scheduled the AMA {ama.title}",
        {"host_user_id": str(payload.host_user_id), "starts_at": starts_at.isoformat()},
    )
    await db.commit()
    await db.refresh(ama)
    return await _read_one(db, admin, ama)


async def update_ama(
    db: AsyncSession, admin: User, ama_id: uuid.UUID, payload: CommunityAmaUpdate
) -> CommunityAmaRead:
    ama = await _get(db, ama_id)
    changes = payload.model_dump(exclude_unset=True)
    for field in _NOT_NULL_FIELDS:
        if field in changes and changes[field] is None:
            raise field_error(field, "This field cannot be null.")
    if not changes:
        return await _read_one(db, admin, ama)
    if ama.cancelled_at is not None:
        raise conflict("This AMA was cancelled.", code="AMA_CANCELLED")
    for field in ("starts_at", "ends_at"):
        if field in changes:
            changes[field] = _utc(changes[field])
    starts_at = changes.get("starts_at", aware(ama.starts_at))
    ends_at = changes.get("ends_at", aware(ama.ends_at))
    if "starts_at" in changes and starts_at != aware(ama.starts_at):
        if starts_at <= datetime.now(UTC):
            raise field_error("starts_at", "A new start time must be in the future.")
    if "starts_at" in changes or "ends_at" in changes:
        _check_window(starts_at, ends_at)
    if "host_user_id" in changes:
        await _check_host(db, changes["host_user_id"])
    for field, value in changes.items():
        setattr(ama, field, value)
    _audit(
        db,
        admin,
        ActivityEventType.community_ama_updated,
        ama,
        f"Updated the AMA {ama.title}",
        {"fields": sorted(changes)},
    )
    await db.commit()
    await db.refresh(ama)
    return await _read_one(db, admin, ama)


async def cancel_ama(db: AsyncSession, admin: User, ama_id: uuid.UUID) -> None:
    """Idempotent. An AMA that already ended cannot be cancelled."""
    ama = await _get(db, ama_id)
    if ama.cancelled_at is not None:
        return
    if _ended(ama, datetime.now(UTC)):
        raise conflict("This AMA has already ended.", code="AMA_ENDED")
    ama.cancelled_at = datetime.now(UTC)
    _audit(
        db,
        admin,
        ActivityEventType.community_ama_cancelled,
        ama,
        f"Cancelled the AMA {ama.title}",
        {"attendee_count": ama.attendee_count},
    )
    await db.commit()


# ------------------------------------------------------------------ RSVPs


async def _bump(db: AsyncSession, ama_id: uuid.UUID, delta: int) -> None:
    stmt = update(CommunityAma).where(CommunityAma.id == ama_id)
    if delta < 0:
        stmt = stmt.where(CommunityAma.attendee_count > 0)
    await db.execute(stmt.values(attendee_count=CommunityAma.attendee_count + delta))


async def rsvp(db: AsyncSession, user: User, ama_id: uuid.UUID, on: bool) -> CommunityAmaRead:
    """RSVP (``on``) or cancel an RSVP. Idempotent both ways. Nothing changes
    once the AMA has ended; a cancelled AMA takes no new RSVPs."""
    settings = get_settings()
    await rate_limit(
        user,
        "community_rsvp",
        settings.COMMUNITY_RSVP_LIMIT,
        settings.COMMUNITY_RSVP_WINDOW_SECONDS,
        "Too many RSVP changes. Please slow down.",
    )
    ama = await _get(db, ama_id)
    if _ended(ama, datetime.now(UTC)):
        raise conflict("This AMA has already ended.", code="AMA_ENDED")
    if on:
        if ama.cancelled_at is not None:
            raise conflict("This AMA was cancelled.", code="AMA_CANCELLED")
        if user.status != AccountStatus.active or user.email_verified_at is None:
            raise forbidden("RSVPs need an active account with a verified email.")
        exists = await db.get(CommunityRsvp, (ama.id, user.id))
        if exists is None:
            db.add(CommunityRsvp(ama_id=ama.id, user_id=user.id))
            try:
                await db.flush()
            except IntegrityError:
                # A concurrent RSVP by the same user won and bumped the count.
                await db.rollback()
                await db.refresh(user)
            else:
                await _bump(db, ama.id, +1)
                await db.commit()
    else:
        result = await db.execute(
            delete(CommunityRsvp).where(
                CommunityRsvp.ama_id == ama.id, CommunityRsvp.user_id == user.id
            )
        )
        if cast(Any, result).rowcount == 1:
            await _bump(db, ama.id, -1)
        await db.commit()
    ama = await _get(db, ama_id)
    await db.refresh(ama)
    return await _read_one(db, user, ama)
