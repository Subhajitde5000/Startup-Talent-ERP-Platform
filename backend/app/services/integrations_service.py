"""Integrations (Step 15m): providers and webhook endpoints.

- Read: analyst and above (``integrations.read``). Write: manager and above
  (``integrations.manage``). No deletes: disable instead.
- Every write takes a reason and records one ``audit_events`` row
  (category ``configuration``) in the same transaction (shared
  ``compliance_service._write``); a write that changes nothing is 409
  ``INVALID_STATE``.
- ``provider_key`` and webhook ``endpoint_path`` are unique (409
  ``KEY_TAKEN``); the key and a webhook's provider are fixed.
- Providers: ``rotation_state`` is computed from ``secret_rotation_due``
  (``due_soon`` within ``ROTATION_WARNING_DAYS``); enabling the fallback
  needs a ``fallback_strategy`` after the change (422).
- Webhooks: the provider must exist (422 at ``provider_id``).
  ``secret_ref`` is never returned (``secret_ref_set``) and the audit
  helper redacts it in the log.
- Records kept by admins (plan M2): nothing polls providers or measures
  deliveries yet.
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.models.audit import AuditAction, AuditTargetType
from app.models.integrations import (
    IntegrationCategory,
    IntegrationProvider,
    ProviderStatus,
    SignatureScheme,
    WebhookEndpoint,
    WebhookStatus,
)
from app.schemas.integrations import (
    ProviderCounts,
    ProviderCreate,
    ProviderDetail,
    ProviderPage,
    ProviderRead,
    ProviderRef,
    ProviderUpdate,
    RotationState,
    WebhookCounts,
    WebhookCreate,
    WebhookDetail,
    WebhookPage,
    WebhookRead,
    WebhookUpdate,
)
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services import platform_config_service as pcs
from app.services.admin_staff_service import write_guard

PERM = "integrations.manage"
ROTATION_WARNING_DAYS = 30
_PATH_TAKEN = "Another webhook endpoint already uses this path."


# ------------------------------------------------------------------ providers


_PROVIDER_FIELDS = (
    "name",
    "category",
    "status",
    "quota_used_pct",
    "secret_rotation_due",
    "fallback_enabled",
    "fallback_strategy",
)


def _rotation_state(due: date | None, today: date) -> RotationState:
    if due is None:
        return "none"
    if due < today:
        return "overdue"
    if due <= today + timedelta(days=ROTATION_WARNING_DAYS):
        return "due_soon"
    return "current"


def _rotation_conditions(today: date) -> dict[str, ColumnElement[bool]]:
    due = IntegrationProvider.secret_rotation_due
    soon = today + timedelta(days=ROTATION_WARNING_DAYS)
    return {
        "none": due.is_(None),
        "overdue": due < today,
        "due_soon": and_(due >= today, due <= soon),
        "current": due > soon,
    }


async def _webhook_counts(db: AsyncSession, provider_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not provider_ids:
        return {}
    rows = await db.execute(
        select(WebhookEndpoint.provider_id, func.count())
        .where(WebhookEndpoint.provider_id.in_(provider_ids))
        .group_by(WebhookEndpoint.provider_id)
    )
    return {pid: int(n) for pid, n in rows.all()}


async def _provider_items(
    db: AsyncSession, rows: list[IntegrationProvider]
) -> list[dict[str, Any]]:
    today = cs._today()
    hooks = await _webhook_counts(db, [r.id for r in rows])
    return [
        {
            **{f: getattr(r, f) for f in _PROVIDER_FIELDS},
            "id": r.id,
            "provider_key": r.provider_key,
            "rotation_state": _rotation_state(r.secret_rotation_due, today),
            "webhook_count": hooks.get(r.id, 0),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def _count(db: AsyncSession, model: Any, cond: ColumnElement[bool]) -> int:
    return int(await db.scalar(select(func.count()).select_from(model).where(cond)) or 0)


async def list_providers(
    db: AsyncSession,
    *,
    status: ProviderStatus | None,
    category: IntegrationCategory | None,
    rotation_state: RotationState | None,
    fallback_enabled: bool | None,
    q: str | None,
    limit: int,
    offset: int,
) -> ProviderPage:
    m = IntegrationProvider
    rotation = _rotation_conditions(cs._today())
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if category is not None:
        conds.append(m.category == category)
    if rotation_state is not None:
        conds.append(rotation[rotation_state])
    if fallback_enabled is not None:
        conds.append(m.fallback_enabled.is_(fallback_enabled))
    match = cs._search(q, m.provider_key, m.name, m.fallback_strategy)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.name], limit, offset)
    by_status = await cs._status_counts(db, m)
    return ProviderPage(
        items=[ProviderRead(**i) for i in await _provider_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=ProviderCounts(
            **{s.value: by_status.get(s.value, 0) for s in ProviderStatus},
            rotation_due_soon=await _count(db, m, rotation["due_soon"]),
            rotation_overdue=await _count(db, m, rotation["overdue"]),
        ),
    )


async def get_provider(db: AsyncSession, provider_id: uuid.UUID) -> ProviderDetail:
    row = await cs._get(db, IntegrationProvider, provider_id, "Provider")
    item = (await _provider_items(db, [row]))[0]
    return ProviderDetail(
        **item, history=await ms.target_history(db, AuditTargetType.integration_provider, row.id)
    )


async def create_provider(
    db: AsyncSession, ctx: AdminContext, payload: ProviderCreate
) -> ProviderDetail:
    await write_guard(ctx)
    await pcs._key_free(db, IntegrationProvider.provider_key, payload.provider_key)
    now = cs._now()
    row = IntegrationProvider(
        id=uuid.uuid4(),
        provider_key=payload.provider_key,
        **payload.model_dump(include=set(_PROVIDER_FIELDS)),
        created_at=now,
        updated_at=now,
    )
    await pcs._insert(db, row)
    await cs._write(
        db,
        ctx,
        AuditAction.integration_provider_created,
        AuditTargetType.integration_provider,
        row,
        reason=payload.reason,
        before=None,
        after={**cs._state(row, _PROVIDER_FIELDS), "provider_key": row.provider_key},
        permission=PERM,
    )
    return await get_provider(db, row.id)


async def update_provider(
    db: AsyncSession, ctx: AdminContext, provider_id: uuid.UUID, payload: ProviderUpdate
) -> ProviderDetail:
    await write_guard(ctx)
    row = await cs._locked(db, IntegrationProvider, provider_id, "Provider")
    given = payload.model_fields_set - {"reason"}
    enabled = payload.fallback_enabled if "fallback_enabled" in given else row.fallback_enabled
    strategy = payload.fallback_strategy if "fallback_strategy" in given else row.fallback_strategy
    if enabled and strategy is None:
        loc = "fallback_strategy" if "fallback_strategy" in given else "fallback_enabled"
        raise cs._field_error([loc], "An enabled fallback needs a fallback_strategy.")
    before = cs._state(row, _PROVIDER_FIELDS)
    for name in given:
        setattr(row, name, getattr(payload, name))
    await cs._write(
        db,
        ctx,
        AuditAction.integration_provider_updated,
        AuditTargetType.integration_provider,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _PROVIDER_FIELDS),
        permission=PERM,
    )
    return await get_provider(db, row.id)


# ------------------------------------------------------------------ webhooks


_WEBHOOK_FIELDS = (
    "endpoint_path",
    "signature_scheme",
    "secret_ref",
    "delivery_rate_pct",
    "avg_latency_ms",
    "status",
)


async def _webhook_items(db: AsyncSession, rows: list[WebhookEndpoint]) -> list[dict[str, Any]]:
    ids = {r.provider_id for r in rows}
    providers: dict[uuid.UUID, ProviderRef] = {}
    if ids:
        found = await db.execute(
            select(
                IntegrationProvider.id, IntegrationProvider.provider_key, IntegrationProvider.name
            ).where(IntegrationProvider.id.in_(ids))
        )
        providers = {
            pid: ProviderRef(id=pid, provider_key=key, name=name) for pid, key, name in found.all()
        }
    return [
        {
            "id": r.id,
            "provider": providers[r.provider_id],
            "endpoint_path": r.endpoint_path,
            "signature_scheme": r.signature_scheme,
            "secret_ref_set": r.secret_ref is not None,
            "delivery_rate_pct": r.delivery_rate_pct,
            "avg_latency_ms": r.avg_latency_ms,
            "status": r.status,
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def list_webhooks(
    db: AsyncSession,
    *,
    provider_id: uuid.UUID | None,
    status: WebhookStatus | None,
    signature_scheme: SignatureScheme | None,
    q: str | None,
    limit: int,
    offset: int,
) -> WebhookPage:
    m = WebhookEndpoint
    conds: list[ColumnElement[bool]] = []
    if provider_id is not None:
        conds.append(m.provider_id == provider_id)
    if status is not None:
        conds.append(m.status == status)
    if signature_scheme is not None:
        conds.append(m.signature_scheme == signature_scheme)
    match = cs._search(q, m.endpoint_path)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.endpoint_path], limit, offset)
    by_status = await cs._status_counts(db, m)
    average = await db.scalar(
        select(func.avg(m.delivery_rate_pct)).where(
            m.status == WebhookStatus.active, m.delivery_rate_pct.is_not(None)
        )
    )
    return WebhookPage(
        items=[WebhookRead(**i) for i in await _webhook_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=WebhookCounts(
            **{s.value: by_status.get(s.value, 0) for s in WebhookStatus},
            avg_delivery_rate_pct=(
                Decimal(str(average)).quantize(Decimal("0.01")) if average is not None else None
            ),
        ),
    )


async def get_webhook(db: AsyncSession, webhook_id: uuid.UUID) -> WebhookDetail:
    row = await cs._get(db, WebhookEndpoint, webhook_id, "Webhook endpoint")
    item = (await _webhook_items(db, [row]))[0]
    return WebhookDetail(
        **item, history=await ms.target_history(db, AuditTargetType.webhook_endpoint, row.id)
    )


async def create_webhook(
    db: AsyncSession, ctx: AdminContext, payload: WebhookCreate
) -> WebhookDetail:
    await write_guard(ctx)
    if await db.get(IntegrationProvider, payload.provider_id) is None:
        raise cs._field_error(["provider_id"], "No provider with this id.")
    await pcs._key_free(
        db, WebhookEndpoint.endpoint_path, payload.endpoint_path, message=_PATH_TAKEN
    )
    now = cs._now()
    row = WebhookEndpoint(
        id=uuid.uuid4(),
        provider_id=payload.provider_id,
        **payload.model_dump(include=set(_WEBHOOK_FIELDS)),
        created_at=now,
        updated_at=now,
    )
    await pcs._insert(db, row, message=_PATH_TAKEN)
    await cs._write(
        db,
        ctx,
        AuditAction.webhook_endpoint_created,
        AuditTargetType.webhook_endpoint,
        row,
        reason=payload.reason,
        before=None,
        after={**cs._state(row, _WEBHOOK_FIELDS), "provider_id": row.provider_id},
        permission=PERM,
    )
    return await get_webhook(db, row.id)


async def update_webhook(
    db: AsyncSession, ctx: AdminContext, webhook_id: uuid.UUID, payload: WebhookUpdate
) -> WebhookDetail:
    await write_guard(ctx)
    row = await cs._locked(db, WebhookEndpoint, webhook_id, "Webhook endpoint")
    given = payload.model_fields_set - {"reason"}
    if payload.endpoint_path is not None and payload.endpoint_path != row.endpoint_path:
        await pcs._key_free(
            db,
            WebhookEndpoint.endpoint_path,
            payload.endpoint_path,
            message=_PATH_TAKEN,
            except_id=row.id,
        )
    before = cs._state(row, _WEBHOOK_FIELDS)
    for name in given:
        setattr(row, name, getattr(payload, name))
    await cs._write(
        db,
        ctx,
        AuditAction.webhook_endpoint_updated,
        AuditTargetType.webhook_endpoint,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _WEBHOOK_FIELDS),
        permission=PERM,
    )
    return await get_webhook(db, row.id)
