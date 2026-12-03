"""Platform configuration (Step 15l): feature flags and platform limits.

- Read: analyst and above (``config.read``). Flags: manager and above
  (``flags.manage``). Limits: super admin (``limits.manage``). No deletes.
- Every write takes a reason and records one ``audit_events`` row
  (category ``configuration``) in the same transaction (shared
  ``compliance_service._write``); a write that changes nothing is 409
  ``INVALID_STATE``.
- Keys are unique (409 ``KEY_TAKEN``) and fixed after creation.
- Flags: the value must match the flag type (422 at ``value``). Archived is
  final (409 ``INVALID_STATE``); archiving is its own audit action.
- Limits: exactly one of ``value_num`` / ``value_text`` after the change
  (422).
- A registry only (plans L1 / L2): nothing in the application reads these
  rows yet; the limits the API enforces stay in ``app/core/config.py``.
"""

import uuid
from typing import Any

from sqlalchemy import ColumnElement, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, KEY_TAKEN, conflict
from app.models.audit import AuditAction, AuditTargetType
from app.models.platform_config import (
    FeatureFlag,
    FlagEnvironment,
    FlagKind,
    FlagStatus,
    LimitScope,
    PlatformLimit,
    PlatformTeam,
    environments_list,
    environments_value,
)
from app.schemas.platform_config import (
    FeatureFlagCreate,
    FeatureFlagDetail,
    FeatureFlagPage,
    FeatureFlagRead,
    FeatureFlagUpdate,
    FlagCounts,
    PlatformLimitCreate,
    PlatformLimitDetail,
    PlatformLimitPage,
    PlatformLimitRead,
    PlatformLimitUpdate,
    check_flag_value,
)
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services.admin_staff_service import write_guard

PERM_FLAGS = "flags.manage"
PERM_LIMITS = "limits.manage"


_TAKEN = "This key is already used."


async def _key_free(
    db: AsyncSession, column: Any, key: str, *, message: str = _TAKEN, except_id: Any = None
) -> None:
    """409 ``KEY_TAKEN`` when another row already uses ``key`` (also used by
    Step 15m for provider / service keys and webhook paths)."""
    query = select(column).where(column == key)
    if except_id is not None:
        query = query.where(column.class_.id != except_id)
    if await db.scalar(query) is not None:
        raise conflict(message, KEY_TAKEN)


async def _insert(db: AsyncSession, row: Any, *, message: str = _TAKEN) -> None:
    """Flush a new row; a key taken by a concurrent request is still 409."""
    try:
        async with db.begin_nested():
            db.add(row)
            await db.flush()
    except IntegrityError:
        raise conflict(message, KEY_TAKEN) from None


# ------------------------------------------------------------------ flags


_FLAG_FIELDS = (
    "name",
    "description",
    "flag_type",
    "value",
    "status",
    "environments",
    "rollout_pct",
    "owner_team",
)


def _flag_state(row: FeatureFlag) -> dict[str, Any]:
    state = cs._state(row, _FLAG_FIELDS)
    state["environments"] = [e.value for e in environments_list(row.environments)]
    return state


async def _flag_items(db: AsyncSession, rows: list[FeatureFlag]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.changed_by for r in rows})
    return [
        {
            "id": r.id,
            "key": r.key,
            "name": r.name,
            "description": r.description,
            "flag_type": r.flag_type,
            "value": r.value,
            "status": r.status,
            "environments": environments_list(r.environments),
            "rollout_pct": r.rollout_pct,
            "owner_team": r.owner_team,
            "changed_by": people.get(r.changed_by) if r.changed_by else None,
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def list_flags(
    db: AsyncSession,
    *,
    status: FlagStatus | None,
    owner_team: PlatformTeam | None,
    flag_type: FlagKind | None,
    environment: FlagEnvironment | None,
    q: str | None,
    limit: int,
    offset: int,
) -> FeatureFlagPage:
    m = FeatureFlag
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if owner_team is not None:
        conds.append(m.owner_team == owner_team)
    if flag_type is not None:
        conds.append(m.flag_type == flag_type)
    if environment is not None:
        # Environment names never contain one another, so a substring
        # match on the stored list is exact.
        conds.append(m.environments.contains(environment.value))
    match = cs._search(q, m.key, m.name, m.description)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.key], limit, offset)
    by_status = await cs._status_counts(db, m)
    return FeatureFlagPage(
        items=[FeatureFlagRead(**i) for i in await _flag_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=FlagCounts(**{s.value: by_status.get(s.value, 0) for s in FlagStatus}),
    )


async def get_flag(db: AsyncSession, flag_id: uuid.UUID) -> FeatureFlagDetail:
    row = await cs._get(db, FeatureFlag, flag_id, "Feature flag")
    item = (await _flag_items(db, [row]))[0]
    return FeatureFlagDetail(
        **item, history=await ms.target_history(db, AuditTargetType.feature_flag, row.id)
    )


async def create_flag(
    db: AsyncSession, ctx: AdminContext, payload: FeatureFlagCreate
) -> FeatureFlagDetail:
    await write_guard(ctx)
    await _key_free(db, FeatureFlag.key, payload.key)
    now = cs._now()
    row = FeatureFlag(
        id=uuid.uuid4(),
        key=payload.key,
        name=payload.name,
        description=payload.description,
        flag_type=payload.flag_type,
        value=payload.value,
        status=payload.status,
        environments=environments_value(payload.environments),
        rollout_pct=payload.rollout_pct,
        owner_team=payload.owner_team,
        changed_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    await _insert(db, row)
    await cs._write(
        db,
        ctx,
        AuditAction.feature_flag_created,
        AuditTargetType.feature_flag,
        row,
        reason=payload.reason,
        before=None,
        after={**_flag_state(row), "key": row.key},
        permission=PERM_FLAGS,
    )
    return await get_flag(db, row.id)


async def update_flag(
    db: AsyncSession, ctx: AdminContext, flag_id: uuid.UUID, payload: FeatureFlagUpdate
) -> FeatureFlagDetail:
    await write_guard(ctx)
    row = await cs._locked(db, FeatureFlag, flag_id, "Feature flag")
    if row.status == FlagStatus.archived:
        raise conflict("An archived flag cannot be changed.", INVALID_STATE)
    given = payload.model_fields_set - {"reason"}
    # NOT_NULL: a given flag_type is never None.
    kind = payload.flag_type if payload.flag_type is not None else FlagKind(row.flag_type)
    value = payload.value if "value" in given else row.value
    try:
        check_flag_value(kind, value)
    except ValueError as exc:
        raise cs._field_error(["value"], str(exc)) from None

    before = _flag_state(row)
    for name in given - {"environments"}:
        setattr(row, name, getattr(payload, name))
    if "environments" in given and payload.environments is not None:
        row.environments = environments_value(payload.environments)
    row.changed_by = ctx.user.id
    archiving = row.status == FlagStatus.archived
    await cs._write(
        db,
        ctx,
        AuditAction.feature_flag_archived if archiving else AuditAction.feature_flag_updated,
        AuditTargetType.feature_flag,
        row,
        reason=payload.reason,
        before=before,
        after=_flag_state(row),
        permission=PERM_FLAGS,
    )
    return await get_flag(db, row.id)


# ------------------------------------------------------------------ limits


_LIMIT_FIELDS = ("label", "value_num", "value_text", "unit", "scope", "owner_team")


async def _limit_items(db: AsyncSession, rows: list[PlatformLimit]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.updated_by for r in rows})
    return [
        {
            **{f: getattr(r, f) for f in _LIMIT_FIELDS},
            "id": r.id,
            "limit_key": r.limit_key,
            "updated_by": people.get(r.updated_by) if r.updated_by else None,
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def list_limits(
    db: AsyncSession,
    *,
    scope: LimitScope | None,
    owner_team: PlatformTeam | None,
    q: str | None,
    limit: int,
    offset: int,
) -> PlatformLimitPage:
    m = PlatformLimit
    conds: list[ColumnElement[bool]] = []
    if scope is not None:
        conds.append(m.scope == scope)
    if owner_team is not None:
        conds.append(m.owner_team == owner_team)
    match = cs._search(q, m.limit_key, m.label, m.unit)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.limit_key], limit, offset)
    return PlatformLimitPage(
        items=[PlatformLimitRead(**i) for i in await _limit_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
    )


async def get_limit(db: AsyncSession, limit_id: uuid.UUID) -> PlatformLimitDetail:
    row = await cs._get(db, PlatformLimit, limit_id, "Platform limit")
    item = (await _limit_items(db, [row]))[0]
    return PlatformLimitDetail(
        **item, history=await ms.target_history(db, AuditTargetType.platform_limit, row.id)
    )


async def create_limit(
    db: AsyncSession, ctx: AdminContext, payload: PlatformLimitCreate
) -> PlatformLimitDetail:
    await write_guard(ctx)
    await _key_free(db, PlatformLimit.limit_key, payload.limit_key)
    now = cs._now()
    row = PlatformLimit(
        id=uuid.uuid4(),
        limit_key=payload.limit_key,
        **payload.model_dump(include=set(_LIMIT_FIELDS)),
        updated_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    await _insert(db, row)
    await cs._write(
        db,
        ctx,
        AuditAction.platform_limit_created,
        AuditTargetType.platform_limit,
        row,
        reason=payload.reason,
        before=None,
        after={**cs._state(row, _LIMIT_FIELDS), "limit_key": row.limit_key},
        permission=PERM_LIMITS,
    )
    return await get_limit(db, row.id)


async def update_limit(
    db: AsyncSession, ctx: AdminContext, limit_id: uuid.UUID, payload: PlatformLimitUpdate
) -> PlatformLimitDetail:
    await write_guard(ctx)
    row = await cs._locked(db, PlatformLimit, limit_id, "Platform limit")
    given = payload.model_fields_set - {"reason"}
    value_num = payload.value_num if "value_num" in given else row.value_num
    value_text = payload.value_text if "value_text" in given else row.value_text
    if (value_num is None) == (value_text is None):
        loc = "value_text" if "value_text" in given else "value_num"
        raise cs._field_error(
            [loc],
            "A limit has exactly one of value_num or value_text: send the new one and "
            "null the other.",
        )
    before = cs._state(row, _LIMIT_FIELDS)
    for name in given:
        setattr(row, name, getattr(payload, name))
    row.updated_by = ctx.user.id
    await cs._write(
        db,
        ctx,
        AuditAction.platform_limit_updated,
        AuditTargetType.platform_limit,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _LIMIT_FIELDS),
        permission=PERM_LIMITS,
    )
    return await get_limit(db, row.id)
