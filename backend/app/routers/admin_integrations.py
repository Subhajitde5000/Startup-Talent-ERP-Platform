"""Admin integrations router (Step 15m): thin HTTP layer.

Under ``/api/v1/admin/integrations`` with the same host enforcement as
15a-15l.

Permission levels (plan 15m, approved): every GET analyst and above
(``integrations.read``); every POST / PATCH manager and above
(``integrations.manage``). No deletes: disable instead. Every write needs a
reason and is audited (category ``configuration``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.integrations import (
    IntegrationCategory,
    ProviderStatus,
    SignatureScheme,
    WebhookStatus,
)
from app.schemas.integrations import (
    ProviderCreate,
    ProviderDetail,
    ProviderPage,
    ProviderUpdate,
    RotationState,
    WebhookCreate,
    WebhookDetail,
    WebhookPage,
    WebhookUpdate,
)
from app.services import integrations_service as svc

router = APIRouter(prefix="/admin/integrations", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
RowId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Not found"}}
_CREATE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    409: {"description": "KEY_TAKEN (the key or path is already used)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "INVALID_STATE (nothing changed) or KEY_TAKEN (path already used)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-integrations"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


# ------------------------------------------------------------ providers


@router.get(
    "/providers",
    response_model=ProviderPage,
    tags=TAG,
    summary="Integration providers (analyst and above)",
    description=(
        "By name. `q` matches key, name, fallback strategy or an exact id. `rotation_state` "
        f"due_soon = secret rotation within {svc.ROTATION_WARNING_DAYS} days. `counts` are over "
        "all providers."
    ),
    responses=_ERRORS,
)
async def list_providers(
    ctx: Analyst,
    db: DB,
    status: ProviderStatus | None = None,
    category: IntegrationCategory | None = None,
    rotation_state: RotationState | None = None,
    fallback_enabled: bool | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> ProviderPage:
    return await svc.list_providers(
        db,
        status=status,
        category=category,
        rotation_state=rotation_state,
        fallback_enabled=fallback_enabled,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/providers",
    response_model=ProviderDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add an integration provider (manager and above)",
    responses=_CREATE,
)
async def create_provider(payload: ProviderCreate, ctx: Manager, db: DB) -> ProviderDetail:
    return await svc.create_provider(db, ctx, payload)


@router.get(
    "/providers/{provider_id}",
    response_model=ProviderDetail,
    tags=TAG,
    summary="One provider with history (analyst and above)",
    responses=_ONE,
)
async def get_provider(provider_id: RowId, ctx: Analyst, db: DB) -> ProviderDetail:
    return await svc.get_provider(db, provider_id)


@router.patch(
    "/providers/{provider_id}",
    response_model=ProviderDetail,
    tags=TAG,
    summary="Change a provider (manager and above)",
    description="The key cannot change. To take a provider out of use, set status `disabled`.",
    responses=_WRITE,
)
async def update_provider(
    provider_id: RowId, payload: ProviderUpdate, ctx: Manager, db: DB
) -> ProviderDetail:
    return await svc.update_provider(db, ctx, provider_id, payload)


# ------------------------------------------------------------ webhooks


@router.get(
    "/webhooks",
    response_model=WebhookPage,
    tags=TAG,
    summary="Webhook endpoints (analyst and above)",
    description="By path. `q` matches the path or an exact id. The signing-secret reference is "
    "never returned (`secret_ref_set`).",
    responses=_ERRORS,
)
async def list_webhooks(
    ctx: Analyst,
    db: DB,
    provider_id: uuid.UUID | None = None,
    status: WebhookStatus | None = None,
    signature_scheme: SignatureScheme | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> WebhookPage:
    return await svc.list_webhooks(
        db,
        provider_id=provider_id,
        status=status,
        signature_scheme=signature_scheme,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/webhooks",
    response_model=WebhookDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a webhook endpoint (manager and above)",
    responses=_CREATE,
)
async def create_webhook(payload: WebhookCreate, ctx: Manager, db: DB) -> WebhookDetail:
    return await svc.create_webhook(db, ctx, payload)


@router.get(
    "/webhooks/{webhook_id}",
    response_model=WebhookDetail,
    tags=TAG,
    summary="One webhook endpoint with history (analyst and above)",
    responses=_ONE,
)
async def get_webhook(webhook_id: RowId, ctx: Analyst, db: DB) -> WebhookDetail:
    return await svc.get_webhook(db, webhook_id)


@router.patch(
    "/webhooks/{webhook_id}",
    response_model=WebhookDetail,
    tags=TAG,
    summary="Change a webhook endpoint (manager and above)",
    description="The provider cannot change. `secret_ref` null clears the reference.",
    responses=_WRITE,
)
async def update_webhook(
    webhook_id: RowId, payload: WebhookUpdate, ctx: Manager, db: DB
) -> WebhookDetail:
    return await svc.update_webhook(db, ctx, webhook_id, payload)
