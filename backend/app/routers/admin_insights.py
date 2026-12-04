"""Admin dashboard, analytics and notifications router (Step 15q): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15p.

Permission levels (plan 15q, approved): all four endpoints are analyst and
above; what each level sees inside a response is decided in the services
(``next_up`` support and above, the platform audit feed manager and above,
notification tabs by level). Read-only, except ``POST
/admin/notifications/read-all``, which only sets the caller's own read time
(server clock, no body fields) and is audited.
"""

from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.schemas.admin_insights import (
    AdminAnalytics,
    AdminAnalyticsRange,
    AdminDashboard,
    AdminNotificationPage,
    AdminNotificationsReadAll,
    AdminNotificationTab,
)
from app.services import admin_analytics_service, admin_attention_service, admin_dashboard_service

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
}
_LIMITED: dict[int | str, dict[str, str]] = {**_ERRORS, 429: {"description": "Rate limited"}}

TAG: list[str | Enum] = ["admin-insights"]


@router.get(
    "/dashboard",
    response_model=AdminDashboard,
    tags=TAG,
    summary="Admin dashboard (analyst and above)",
    description="Platform totals, queue cards, alerts, role split and service health for every "
    "level; the next tasks for support and above (null for analysts); the latest platform "
    "audit events for managers and above (your own actions otherwise).",
    responses=_ERRORS,
)
async def get_dashboard(ctx: Analyst, db: DB) -> AdminDashboard:
    return await admin_dashboard_service.dashboard(db, ctx)


@router.get(
    "/analytics",
    response_model=AdminAnalytics,
    tags=TAG,
    summary="Platform analytics for a date range (analyst and above)",
    description="Anonymous totals: accounts, verification, activity, activation, retention, "
    "the per-role funnel, insights compared with the previous period and per-area figures. "
    "Quarters and years follow the Indian financial year (April-March, India time).",
    responses=_LIMITED,
)
async def get_analytics(
    ctx: Analyst,
    db: DB,
    range: Annotated[AdminAnalyticsRange, Query()] = AdminAnalyticsRange.last_30_days,  # noqa: A002
) -> AdminAnalytics:
    return await admin_analytics_service.analytics(db, ctx, range)


@router.get(
    "/notifications",
    response_model=AdminNotificationPage,
    tags=TAG,
    summary="Your admin notifications (analyst and above)",
    description="Worked out on request from the admin queues, security, compliance, approvals "
    "and system status, limited to what your level may act on and to the tabs you have not "
    "switched off in your notification settings. One item per source and state, with a count; "
    "``counts`` covers every tab whatever ``category`` filters.",
    responses=_ERRORS,
)
async def list_notifications(
    ctx: Analyst,
    db: DB,
    category: Annotated[AdminNotificationTab | None, Query()] = None,
) -> AdminNotificationPage:
    return await admin_attention_service.list_notifications(db, ctx, category)


@router.post(
    "/notifications/read-all",
    response_model=AdminNotificationPage,
    tags=TAG,
    summary="Mark all your notifications read (analyst and above)",
    description="Sets your own read time to the server's current time; items that change "
    "afterwards show as unread again. No body is needed; any field sent is rejected. Audited.",
    responses={**_ERRORS, 422: {"description": "Validation error (no fields allowed)"}},
)
async def mark_all_read(
    ctx: Analyst,
    db: DB,
    body: Annotated[AdminNotificationsReadAll | None, Body()] = None,
) -> AdminNotificationPage:
    return await admin_attention_service.mark_all_read(db, ctx)
