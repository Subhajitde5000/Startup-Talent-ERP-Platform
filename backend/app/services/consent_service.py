"""Consent notices and user consent decisions (Step 15i).

Admin (``consent.read`` analyst+, ``consent.manage`` manager+):
- A notice version starts as a draft (key, title, version, language,
  body). Publishing it (``status: active``) needs a body and retires the
  active version with the same key and language (both changes audited).
- An active notice's text never changes (409 ``INVALID_STATE``: publish a
  new version). ``mark_audited`` stamps ``last_audited_at`` with the
  server time (active only). Retired is final. Version clashes are 409
  ``VERSION_EXISTS``.
- Opt-in figures are computed from each user's latest decision on that
  version (plan I7); nothing is stored.

User side (plan I8):
- ``GET /consents``: active notices with my latest decision on each.
- ``POST /consents/{id}``: accept or withdraw. Append-only: a new row
  every time the decision changes (repeating the current decision adds
  nothing). IP and user agent come from the request. Rate limited. Only an
  active notice can be decided (404 otherwise). Not audited: the row is
  the record.
"""

import uuid
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from fastapi import Request
from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.exceptions import INVALID_STATE, conflict, not_found, rate_limited, validation_error
from app.core.request_ip import client_ip
from app.models.audit import AuditAction, AuditTargetType
from app.models.consent import ConsentRecord, ConsentStatus, UserConsent
from app.models.user import User
from app.schemas.consent import (
    AdminConsentRecordDetail,
    AdminConsentRecordItem,
    AdminConsentRecordPage,
    ConsentDecision,
    ConsentRecordCreate,
    ConsentRecordUpdate,
    ConsentStats,
    MyConsentDecision,
    MyConsentItem,
    MyConsentList,
)
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard
from app.services.rate_limiter import rate_limiter

ms = moderation_service

PERM_MANAGE = "consent.manage"
VERSION_EXISTS = "VERSION_EXISTS"
USER_AGENT_MAX = 255


def _now() -> datetime:
    return datetime.now(UTC)


def _field_error(loc: list[str | int], message: str) -> Exception:
    return validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )


def _latest_decisions(consent_ids: list[uuid.UUID]) -> Any:
    """Each user's latest decision per notice (row_number over accepted_at)."""
    ranked = (
        select(
            UserConsent.consent_id,
            UserConsent.accepted,
            func.row_number()
            .over(
                partition_by=(UserConsent.consent_id, UserConsent.user_id),
                order_by=(UserConsent.accepted_at.desc(), UserConsent.created_at.desc()),
            )
            .label("rn"),
        )
        .where(UserConsent.consent_id.in_(consent_ids))
        .subquery()
    )
    return ranked


async def _stats(db: AsyncSession, ids: list[uuid.UUID]) -> dict[uuid.UUID, ConsentStats]:
    out = {i: ConsentStats(accepted=0, withdrawn=0, decided=0, opt_in_rate=None) for i in ids}
    if not ids:
        return out
    ranked = _latest_decisions(ids)
    rows = await db.execute(
        select(ranked.c.consent_id, ranked.c.accepted, func.count())
        .where(ranked.c.rn == 1)
        .group_by(ranked.c.consent_id, ranked.c.accepted)
    )
    counts: dict[uuid.UUID, dict[bool, int]] = {i: {True: 0, False: 0} for i in ids}
    for consent_id, accepted, n in rows.all():
        counts[consent_id][bool(accepted)] = int(n)
    for i, c in counts.items():
        decided = c[True] + c[False]
        rate = (
            (Decimal(c[True]) * 100 / Decimal(decided)).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            if decided
            else None
        )
        out[i] = ConsentStats(
            accepted=c[True], withdrawn=c[False], decided=decided, opt_in_rate=rate
        )
    return out


def _item(r: ConsentRecord, stats: ConsentStats) -> dict[str, Any]:
    return {
        "id": r.id,
        "key": r.key,
        "title": r.title,
        "version": r.version,
        "language": r.language,
        "status": ConsentStatus(r.status),
        "published_at": ms._opt_aware(r.published_at),
        "last_audited_at": ms._opt_aware(r.last_audited_at),
        "stats": stats,
        "created_at": ms._aware(r.created_at),
        "updated_at": ms._aware(r.updated_at),
    }


# ------------------------------------------------------------------ admin reads


async def list_records(
    db: AsyncSession,
    *,
    status: ConsentStatus | None,
    key: str | None,
    language: str | None,
    limit: int,
    offset: int,
) -> AdminConsentRecordPage:
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(ConsentRecord.status == status)
    if key:
        conds.append(ConsentRecord.key == key)
    if language:
        conds.append(ConsentRecord.language == language)
    total = await db.scalar(select(func.count()).select_from(ConsentRecord).where(*conds))
    rows = list(
        (
            await db.execute(
                select(ConsentRecord)
                .where(*conds)
                .order_by(
                    ConsentRecord.key,
                    ConsentRecord.language,
                    ConsentRecord.created_at.desc(),
                    ConsentRecord.id,
                )
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    stats = await _stats(db, [r.id for r in rows])
    return AdminConsentRecordPage(
        items=[AdminConsentRecordItem(**_item(r, stats[r.id])) for r in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def _record_or_404(
    db: AsyncSession, record_id: uuid.UUID, *, lock: bool = False
) -> ConsentRecord:
    query = (
        select(ConsentRecord)
        .where(ConsentRecord.id == record_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Consent notice not found.")
    return found


async def get_record(db: AsyncSession, record_id: uuid.UUID) -> AdminConsentRecordDetail:
    r = await _record_or_404(db, record_id)
    stats = await _stats(db, [r.id])
    return AdminConsentRecordDetail(**_item(r, stats[r.id]), body=r.body)


# ------------------------------------------------------------------ admin writes


def _state(r: ConsentRecord) -> dict[str, Any]:
    return {
        "key": r.key,
        "title": r.title,
        "version": r.version,
        "language": r.language,
        "body_length": len(r.body) if r.body else 0,
        "status": r.status,
        "last_audited_at": r.last_audited_at,
    }


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    r: ConsentRecord,
    *,
    reason: str,
    field: str | None,
    before: dict[str, Any] | None,
    after: dict[str, Any],
) -> None:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=PERM_MANAGE,
        target_type=AuditTargetType.consent_record,
        target_id=r.id,
        target_field=field,
        reason=reason,
        before=audit_service.snapshot(before) if before is not None else None,
        after=audit_service.snapshot(after),
    )


async def _version_free(
    db: AsyncSession, key: str, version: str, language: str, *, except_id: uuid.UUID | None = None
) -> None:
    query = select(ConsentRecord.id).where(
        ConsentRecord.key == key,
        ConsentRecord.version == version,
        ConsentRecord.language == language,
    )
    if except_id is not None:
        query = query.where(ConsentRecord.id != except_id)
    if await db.scalar(query) is not None:
        raise conflict("This notice already has that version in that language.", VERSION_EXISTS)


async def create_record(
    db: AsyncSession, ctx: AdminContext, payload: ConsentRecordCreate
) -> AdminConsentRecordDetail:
    await write_guard(ctx)
    await _version_free(db, payload.key, payload.version, payload.language)
    now = _now()
    r = ConsentRecord(
        id=uuid.uuid4(),
        key=payload.key,
        title=payload.title,
        version=payload.version,
        language=payload.language,
        body=payload.body,
        status=ConsentStatus.draft,
        created_at=now,
        updated_at=now,
    )
    db.add(r)
    await db.flush()
    await _audit(
        db,
        ctx,
        AuditAction.consent_record_created,
        r,
        reason=payload.reason,
        field=None,
        before=None,
        after=_state(r),
    )
    await db.commit()
    return await get_record(db, r.id)


_CONTENT = ("key", "title", "version", "language", "body")


async def update_record(
    db: AsyncSession, ctx: AdminContext, record_id: uuid.UUID, payload: ConsentRecordUpdate
) -> AdminConsentRecordDetail:
    await write_guard(ctx)
    r = await _record_or_404(db, record_id, lock=True)
    given = payload.model_fields_set - {"reason"}
    if r.status == ConsentStatus.retired:
        raise conflict("A retired notice cannot change.", INVALID_STATE)
    content = given & set(_CONTENT)
    if content and r.status != ConsentStatus.draft:
        raise conflict(
            "An active notice cannot be edited. Publish a new version instead.", INVALID_STATE
        )
    if payload.mark_audited and r.status != ConsentStatus.active:
        raise conflict("Only an active notice can be marked audited.", INVALID_STATE)
    before = _state(r)
    old_body = r.body
    now = _now()
    if content & {"key", "version", "language"}:
        # Checked before assigning, so autoflush never hits the unique index.
        await _version_free(
            db,
            payload.key or r.key,
            payload.version or r.version,
            payload.language or r.language,
            except_id=r.id,
        )
    for name in content:
        value = getattr(payload, name)
        if name != "body" and value is None:  # pragma: no cover - schema rejects it
            continue
        setattr(r, name, value)
    superseded: ConsentRecord | None = None
    if "status" in given and payload.status is not None and payload.status != r.status:
        if payload.status == ConsentStatus.active:
            if not r.body:
                raise _field_error(["status"], "A notice needs its text before it is published.")
            superseded = (
                await db.execute(
                    select(ConsentRecord)
                    .where(
                        ConsentRecord.key == r.key,
                        ConsentRecord.language == r.language,
                        ConsentRecord.status == ConsentStatus.active,
                        ConsentRecord.id != r.id,
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if superseded is not None:
                superseded.status = ConsentStatus.retired
                superseded.updated_at = now
                # Free the one-active-per-key slot before this one takes it.
                await db.flush()
            r.published_at = now
        r.status = payload.status
    if payload.mark_audited:
        r.last_audited_at = now
    after = _state(r)
    changed = {k for k in after if after[k] != before[k]}
    if r.body != old_body:
        changed.add("body_length")
    if not changed:
        raise conflict("Nothing would change.", INVALID_STATE)
    r.updated_at = now
    after_audit = {k: after[k] for k in sorted(changed)}
    if superseded is not None:
        after_audit["superseded_id"] = superseded.id
    await _audit(
        db,
        ctx,
        AuditAction.consent_record_updated,
        r,
        reason=payload.reason,
        field=",".join(sorted(changed)),
        before={k: before[k] for k in sorted(changed)},
        after=after_audit,
    )
    if superseded is not None:
        await _audit(
            db,
            ctx,
            AuditAction.consent_record_updated,
            superseded,
            reason=payload.reason,
            field="status",
            before={"status": ConsentStatus.active},
            after={"status": ConsentStatus.retired, "superseded_by": r.id},
        )
    await db.commit()
    return await get_record(db, r.id)


# ------------------------------------------------------------------ user side


async def _my_latest(
    db: AsyncSession, user_id: uuid.UUID, consent_ids: list[uuid.UUID]
) -> dict[uuid.UUID, UserConsent]:
    if not consent_ids:
        return {}
    rows = await db.execute(
        select(UserConsent)
        .where(UserConsent.user_id == user_id, UserConsent.consent_id.in_(consent_ids))
        .order_by(UserConsent.accepted_at.desc(), UserConsent.created_at.desc())
    )
    latest: dict[uuid.UUID, UserConsent] = {}
    for row in rows.scalars():
        latest.setdefault(row.consent_id, row)
    return latest


def _my_item(r: ConsentRecord, decision: UserConsent | None) -> MyConsentItem:
    return MyConsentItem(
        id=r.id,
        key=r.key,
        title=r.title,
        version=r.version,
        language=r.language,
        body=r.body,
        published_at=ms._opt_aware(r.published_at),
        decision=(
            MyConsentDecision(
                accepted=decision.accepted, decided_at=ms._aware(decision.accepted_at)
            )
            if decision is not None
            else None
        ),
    )


async def list_mine(db: AsyncSession, user: User, *, language: str | None) -> MyConsentList:
    conds: list[ColumnElement[bool]] = [ConsentRecord.status == ConsentStatus.active]
    if language:
        conds.append(ConsentRecord.language == language)
    records = list(
        (
            await db.execute(
                select(ConsentRecord)
                .where(*conds)
                .order_by(ConsentRecord.key, ConsentRecord.language)
            )
        ).scalars()
    )
    latest = await _my_latest(db, user.id, [r.id for r in records])
    return MyConsentList(items=[_my_item(r, latest.get(r.id)) for r in records])


async def decide(
    db: AsyncSession,
    user: User,
    consent_id: uuid.UUID,
    payload: ConsentDecision,
    request: Request,
) -> MyConsentItem:
    s = get_settings()
    if not await rate_limiter.check(
        f"consent_change:{user.id}", s.CONSENT_CHANGE_LIMIT, s.CONSENT_CHANGE_WINDOW_SECONDS
    ):
        raise rate_limited("Too many consent changes. Please try again later.")
    record = await db.get(ConsentRecord, consent_id)
    if record is None or record.status != ConsentStatus.active:
        raise not_found("Consent notice not found.")
    current = (await _my_latest(db, user.id, [record.id])).get(record.id)
    if current is None or current.accepted != payload.accepted:
        agent = request.headers.get("user-agent")
        now = _now()
        current = UserConsent(
            id=uuid.uuid4(),
            user_id=user.id,
            consent_id=record.id,
            accepted=payload.accepted,
            ip=client_ip(request),
            user_agent=agent[:USER_AGENT_MAX] if agent else None,
            accepted_at=now,
            created_at=now,
        )
        db.add(current)
        await db.commit()
    return _my_item(record, current)
