"""Your own admin console preferences (Step 15l, /admin/settings).

- Any active admin, for their own row only (``admin.profile.manage_own``):
  there is no admin id in the route, so nobody can read or change someone
  else's preferences.
- Until the first change there is no row and the defaults apply
  (``updated_at`` is null). The first change creates the row.
- Like ``PATCH /admin/me``: no reason is asked, a change is audited
  (``admin.preferences.updated``, category ``admin_action``) with only the
  changed keys, and a request that changes nothing writes nothing.
- Security and escalation notifications are always on, on every channel
  (422 when asked to turn them off).
"""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.models.audit import AuditAction, AuditTargetType
from app.models.platform_config import (
    CHANNEL_DEFAULTS,
    LOCKED_CATEGORIES,
    OPTIONAL_CATEGORIES,
    AdminPreferences,
    Density,
    FontScale,
    NotificationCategory,
    NotificationChannel,
    Theme,
    channel_column,
)
from app.schemas.platform_config import (
    AdminPreferencesRead,
    AdminPreferencesUpdate,
    NotificationPreference,
)
from app.services import audit_service
from app.services import moderation_service as ms
from app.services.admin_staff_service import _OWN, write_guard

_DISPLAY_FIELDS = ("theme", "density", "font_scale", "high_contrast", "reduce_motion")
_DISPLAY_DEFAULTS: dict[str, Any] = {
    "theme": Theme.system,
    "density": Density.comfortable,
    "font_scale": FontScale.default,
    "high_contrast": False,
    "reduce_motion": False,
}
_CHANNEL_COLUMNS = tuple(
    channel_column(category, channel)
    for category in OPTIONAL_CATEGORIES
    for channel in NotificationChannel
)


def _defaults() -> dict[str, Any]:
    state: dict[str, Any] = dict(_DISPLAY_DEFAULTS)
    for category in OPTIONAL_CATEGORIES:
        for channel in NotificationChannel:
            state[channel_column(category, channel)] = CHANNEL_DEFAULTS[category][channel]
    return state


def _state(row: AdminPreferences | None) -> dict[str, Any]:
    if row is None:
        return _defaults()
    return {name: getattr(row, name) for name in (*_DISPLAY_FIELDS, *_CHANNEL_COLUMNS)}


def _read(row: AdminPreferences | None) -> AdminPreferencesRead:
    state = _state(row)
    notifications = []
    for category in NotificationCategory:
        locked = category in LOCKED_CATEGORIES
        notifications.append(
            NotificationPreference(
                category=category,
                locked=locked,
                **{
                    channel.value: True if locked else state[channel_column(category, channel)]
                    for channel in NotificationChannel
                },
            )
        )
    return AdminPreferencesRead(
        notifications=notifications,
        **{name: state[name] for name in _DISPLAY_FIELDS},
        updated_at=ms._opt_aware(row.updated_at) if row is not None else None,
    )


async def _row(db: AsyncSession, admin_id: Any, *, lock: bool) -> AdminPreferences | None:
    query = select(AdminPreferences).where(AdminPreferences.admin_id == admin_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return (await db.execute(query)).scalar_one_or_none()


async def get_preferences(db: AsyncSession, ctx: AdminContext) -> AdminPreferencesRead:
    return _read(await _row(db, ctx.user.id, lock=False))


def _wanted(payload: AdminPreferencesUpdate) -> dict[str, Any]:
    """Column -> requested value. Locked categories have no columns (they
    only accept ``true``, which is already the case)."""
    wanted: dict[str, Any] = {
        name: getattr(payload, name) for name in _DISPLAY_FIELDS if name in payload.model_fields_set
    }
    notifications = payload.notifications
    if notifications is not None:
        for category in OPTIONAL_CATEGORIES:
            channels = getattr(notifications, category.value)
            if channels is None:
                continue
            for name in channels.model_fields_set:
                wanted[channel_column(category, NotificationChannel(name))] = getattr(
                    channels, name
                )
    return wanted


async def update_preferences(
    db: AsyncSession, ctx: AdminContext, payload: AdminPreferencesUpdate
) -> AdminPreferencesRead:
    await write_guard(ctx)
    admin_id = ctx.user.id
    row = await _row(db, admin_id, lock=True)
    before = _state(row)
    wanted = _wanted(payload)
    changed = sorted(k for k, v in wanted.items() if before[k] != v)
    if not changed:
        return _read(row)

    now = datetime.now(UTC)
    if row is None:
        candidate = AdminPreferences(admin_id=admin_id, **before, created_at=now, updated_at=now)
        try:
            async with db.begin_nested():
                db.add(candidate)
                await db.flush()
            row = candidate
        except IntegrityError:
            # Created by a concurrent request of the same admin: use it.
            row = await _row(db, admin_id, lock=True)
            if row is None:
                raise
            before = _state(row)
            changed = sorted(k for k, v in wanted.items() if before[k] != v)
            if not changed:
                return _read(row)
    for name in changed:
        setattr(row, name, wanted[name])
    row.updated_at = now
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.admin_preferences_updated,
        permission=_OWN,
        target_type=AuditTargetType.admin_member,
        target_id=admin_id,
        target_field=",".join(changed),
        before=audit_service.snapshot({k: before[k] for k in changed}),
        after=audit_service.snapshot({k: wanted[k] for k in changed}),
    )
    await db.commit()
    return _read(await _row(db, admin_id, lock=False))
