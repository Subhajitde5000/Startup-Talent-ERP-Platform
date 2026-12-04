"""Admin dashboard (Step 15q): one read over the earlier steps.

Every figure is a count or a time, never a list of users: an analyst sees
the same totals as a super admin (plan D5). What depends on the level:
- ``next_up`` (items you can work on): support and above, else null;
- ``alerts``: the dashboard strip of the notifications the caller may see
  (see ``admin_attention_service``);
- ``activity``: the latest platform audit events for managers and above
  (the same people who may open /admin/audit), otherwise only the caller's
  own actions.

No figure is invented: cards without a data source yet (platform money
volume, payouts) are listed in ``unavailable`` for the page to show "—".
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, has_level
from app.models.admin import AdminPermissionLevel
from app.models.audit import (
    AuditActorRole,
    AuditCategory,
    AuditEvent,
    AuditOutcome,
)
from app.models.job import Job
from app.models.organization import Organization
from app.models.system_status import SystemService
from app.models.user import AccountStatus, User, UserRole, UserRoleRow
from app.schemas.admin_insights import (
    AdminActivityFeed,
    AdminActivityItem,
    AdminDashboard,
    AdminDashboardKpis,
    AdminRoleShare,
)
from app.schemas.system_status import ServiceRead
from app.services import admin_attention_service as attention
from app.services import moderation_service as ms
from app.services import system_status_service
from app.services.audit_service import _names

UNAVAILABLE = ["platform_volume", "payouts"]
MAX_ACTIVITY = 8
MAX_SERVICES = 6
NEW_USER_DAYS = 7
# Display order of the role chart (admins are staff, not members).
MEMBER_ROLES = [
    UserRole.jobseeker,
    UserRole.startup,
    UserRole.investor,
    UserRole.mentor,
    UserRole.employer,
]


def _counted() -> ColumnElement[bool]:
    return User.status != AccountStatus.deleted


async def _kpis(
    db: AsyncSession, now: datetime, open_tasks: int, near_sla: int
) -> AdminDashboardKpis:
    cutoff = now - timedelta(days=NEW_USER_DAYS)
    users = (
        await db.execute(
            select(func.count(), func.count().filter(User.created_at >= cutoff)).where(_counted())
        )
    ).one()
    open_job = (Job.status == "open", Job.deleted_at.is_(None))
    open_jobs = await db.scalar(select(func.count()).select_from(Job).where(*open_job))
    hiring = await db.scalar(
        select(func.count(func.distinct(Job.org_id)))
        .join(Organization, Organization.id == Job.org_id)
        .where(
            *open_job,
            Organization.verified_at.is_not(None),
            Organization.deleted_at.is_(None),
        )
    )
    return AdminDashboardKpis(
        platform_users=int(users[0] or 0),
        new_users_7d=int(users[1] or 0),
        open_jobs=int(open_jobs or 0),
        verified_employers_hiring=int(hiring or 0),
        open_tasks=open_tasks,
        open_tasks_near_sla=near_sla,
    )


async def _roles(db: AsyncSession) -> list[AdminRoleShare]:
    rows = (
        await db.execute(
            select(UserRoleRow.role, func.count(func.distinct(UserRoleRow.user_id)))
            .join(User, User.id == UserRoleRow.user_id)
            .where(
                UserRoleRow.revoked_at.is_(None),
                UserRoleRow.role.in_(MEMBER_ROLES),
                _counted(),
            )
            .group_by(UserRoleRow.role)
        )
    ).all()
    counts = {str(getattr(r, "value", r)): int(n) for r, n in rows}
    total = sum(counts.values())
    return [
        AdminRoleShare(
            role=r.value,
            count=counts.get(r.value, 0),
            pct=round(100 * counts.get(r.value, 0) / total, 1) if total else 0.0,
        )
        for r in MEMBER_ROLES
    ]


async def _services(db: AsyncSession) -> tuple[list[ServiceRead], int]:
    """The first services by tier then name, as on the 15m status page."""
    rows = list(
        (
            await db.execute(
                select(SystemService)
                .order_by(SystemService.tier, SystemService.name)
                .limit(MAX_SERVICES)
            )
        ).scalars()
    )
    total = await db.scalar(select(func.count()).select_from(SystemService))
    items = await system_status_service._service_items(db, rows)
    return [ServiceRead(**i) for i in items], int(total or 0)


async def _activity(db: AsyncSession, ctx: AdminContext) -> AdminActivityFeed:
    platform = has_level(ctx.member, AdminPermissionLevel.manager)
    query = select(AuditEvent).order_by(AuditEvent.id.desc()).limit(MAX_ACTIVITY)
    if not platform:
        query = query.where(AuditEvent.actor_id == ctx.user.id)
    events = list((await db.execute(query)).scalars())
    names = await _names(db, {e.actor_id for e in events if e.actor_id})
    return AdminActivityFeed(
        scope="platform" if platform else "own",
        items=[
            AdminActivityItem(
                id=e.id,
                created_at=ms._aware(e.created_at),
                actor_name=names.get(e.actor_id) if e.actor_id else None,
                actor_role=AuditActorRole(e.actor_role),
                category=AuditCategory(e.category),
                action=e.action,
                target_type=e.target_type,
                target_id=e.target_id,
                outcome=AuditOutcome(e.outcome),
            )
            for e in events
        ],
    )


async def dashboard(db: AsyncSession, ctx: AdminContext) -> AdminDashboard:
    v = attention.viewer(ctx, datetime.now(UTC))
    queues = await attention.queue_cards(db, v)
    notifications, _ = await attention.collect(db, v)
    services, services_total = await _services(db)
    return AdminDashboard(
        kpis=await _kpis(
            db,
            v.now,
            open_tasks=sum(q.count for q in queues),
            near_sla=sum(q.at_risk + q.breached for q in queues),
        ),
        queues=queues,
        next_up=await attention.next_up(db, v),
        alerts=attention.top_alerts(notifications),
        role_distribution=await _roles(db),
        services=services,
        services_total=services_total,
        activity=await _activity(db, ctx),
        unavailable=UNAVAILABLE,
        generated_at=v.now,
    )
