"""Community spaces and membership (Step 10a).

Spaces are reference data: ``DEFAULT_SPACES`` is created by
``scripts/bootstrap_community.py`` (idempotent; existing slugs are never
touched, so admin edits survive a re-run) and managed afterwards in the
admin console. Members can list the spaces, read the ones they can enter,
join and leave. Space moderators and hosts are set only by an admin.

``member_count`` is never written by a client: a join that inserts a row
adds one and a leave that deletes one takes one away, with an atomic
``UPDATE`` in the same transaction. The membership row's primary key makes
a double join a no-op, so concurrent joins cannot double-count.

Privacy: in spaces that allow anonymous posts (the hiring and job-seeker
spaces) the member list shows only staff, so it cannot reveal who joined
a job-seeker lounge.
"""

import uuid
from typing import Any

from sqlalchemy import case, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import KEY_TAKEN, SPACE_STAFF_CANNOT_LEAVE, conflict, not_found
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import (
    CommunitySpace,
    CommunitySpaceMember,
    PostType,
    SpaceRole,
)
from app.models.user import User
from app.schemas.community import (
    AdminSpaceCreate,
    AdminSpaceMemberRead,
    AdminSpacePage,
    AdminSpaceRead,
    AdminSpaceRoleSet,
    AdminSpaceUpdate,
    MembershipRead,
    SpaceDetail,
    SpaceMemberPage,
    SpaceMemberRead,
    SpacePage,
    SpaceSummary,
)
from app.services import audit_service
from app.services import community_access as access
from app.services.admin_staff_service import write_guard
from app.services.auth_service import require_verified

PERM_READ = "community.spaces.read"
PERM_MANAGE = "community.spaces.manage"
STAFF_PREVIEW = 20

_GENERAL = [
    PostType.question,
    PostType.discussion,
    PostType.showcase,
    PostType.resource,
    PostType.looking_for,
    PostType.announcement,
    PostType.poll,  # 10f; existing installs: bootstrap_community.py --enable-post-type poll
]
_COMMON_RULES = [
    "Be respectful. No harassment, hate speech or personal attacks.",
    "No spam, cold sales pitches or repeated self-promotion.",
    "Never share passwords, OTPs, Aadhaar or PAN numbers, or other people's private data.",
]

# Display order leaves gaps so admins can slot new spaces in between.
DEFAULT_SPACES: list[dict[str, Any]] = [
    {
        "slug": "ask-community",
        "name": "Ask the Community",
        "description": "Any question about building a startup in India. Search first, then ask.",
        "audience": "Everyone",
        "icon": "HelpCircle",
        "allowed_roles": [],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 10,
    },
    {
        "slug": "product-tech",
        "name": "Product & Tech",
        "description": "Product decisions, engineering, design and AI tooling.",
        "audience": "Everyone",
        "icon": "Cpu",
        "allowed_roles": [],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 20,
    },
    {
        "slug": "fundraising-basics",
        "name": "Fundraising Basics",
        "description": "Pre-seed to Series A: decks, SAFEs, term sheets, compliance. No pitching "
        "investors here.",
        "audience": "Everyone",
        "icon": "TrendingUp",
        "allowed_roles": [],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 30,
    },
    {
        "slug": "hiring-careers",
        "name": "Hiring & Careers",
        "description": "Hiring, compensation, ESOPs and career moves. Anonymous posts allowed.",
        "audience": "Everyone",
        "icon": "Briefcase",
        "allowed_roles": [],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": True,
        "display_order": 40,
    },
    {
        "slug": "wins-milestones",
        "name": "Wins & Milestones",
        "description": "Launches, first customers, funding news. Celebrate each other.",
        "audience": "Everyone",
        "icon": "Trophy",
        "allowed_roles": [],
        "allowed_post_types": [PostType.showcase, PostType.discussion, PostType.announcement],
        "anonymous_allowed": False,
        "display_order": 50,
    },
    {
        "slug": "tools-stack",
        "name": "Tools & Stack",
        "description": "Software, services and vendors: what works, what it costs.",
        "audience": "Everyone",
        "icon": "Wrench",
        "allowed_roles": [],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 60,
    },
    {
        "slug": "founders-lounge",
        "name": "Founders' Lounge",
        "description": "Founders only. The hard parts of running a company.",
        "audience": "Founders",
        "icon": "Rocket",
        "allowed_roles": ["startup"],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 110,
    },
    {
        "slug": "mentors-circle",
        "name": "Mentors' Circle",
        "description": "Mentors compare notes on sessions, programs and helping founders well.",
        "audience": "Mentors",
        "icon": "GraduationCap",
        "allowed_roles": ["mentor"],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 120,
    },
    {
        "slug": "investors-forum",
        "name": "Investors' Forum",
        "description": "Investors only: thesis, diligence practice and the market. No deal "
        "terms or confidential company data.",
        "audience": "Investors",
        "icon": "Landmark",
        "allowed_roles": ["investor"],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 130,
    },
    {
        "slug": "talent-lounge",
        "name": "Talent Lounge",
        "description": "Job seekers only. Interviews, offers and switching jobs. Anonymous "
        "posts allowed.",
        "audience": "Job seekers",
        "icon": "Users",
        "allowed_roles": ["jobseeker"],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": True,
        "display_order": 140,
    },
    {
        "slug": "employers-guild",
        "name": "Employers' Guild",
        "description": "Hiring teams compare notes on sourcing, interviews and offers.",
        "audience": "Employers",
        "icon": "Building2",
        "allowed_roles": ["employer"],
        "allowed_post_types": _GENERAL,
        "anonymous_allowed": False,
        "display_order": 150,
    },
]


async def seed_spaces(db: AsyncSession) -> int:
    """Create missing default spaces; returns how many were inserted."""
    existing = set((await db.execute(select(CommunitySpace.slug))).scalars())
    stamp = access.now()
    added = 0
    for spec in DEFAULT_SPACES:
        if spec["slug"] in existing:
            continue
        db.add(
            CommunitySpace(
                id=uuid.uuid4(),
                rules=list(_COMMON_RULES),
                **{**spec, "allowed_post_types": [str(t) for t in spec["allowed_post_types"]]},
                created_at=stamp,
                updated_at=stamp,
            )
        )
        added += 1
    await db.commit()
    return added


async def enable_post_type(db: AsyncSession, post_type: PostType) -> list[str]:
    """Add ``post_type`` to the default spaces whose default list includes
    it but whose stored list does not (spaces created before the type
    shipped; plan F7). Spaces created by admins are left alone. Audited per
    space as the CLI. Returns the slugs changed."""
    wanted = {spec["slug"] for spec in DEFAULT_SPACES if post_type in spec["allowed_post_types"]}
    rows = (
        await db.execute(
            select(CommunitySpace)
            .where(CommunitySpace.slug.in_(wanted))
            .order_by(CommunitySpace.display_order, CommunitySpace.slug)
            .with_for_update()
        )
    ).scalars()
    changed: list[str] = []
    for space in rows:
        before = list(space.allowed_post_types or [])
        if str(post_type) in before:
            continue
        space.allowed_post_types = [*before, str(post_type)]
        space.updated_at = access.now()
        await audit_service.record(
            db,
            audit_service.SYSTEM_CLI,
            AuditAction.community_space_updated,
            target_type=AuditTargetType.community_space,
            target_id=space.id,
            reason=f"bootstrap_community.py --enable-post-type {post_type}",
            before={"allowed_post_types": before},
            after={"allowed_post_types": space.allowed_post_types},
        )
        changed.append(space.slug)
    await db.commit()
    return changed


# ------------------------------------------------------------------ member side


def _summary(space: CommunitySpace, who: access.Viewer, role_in_space: str | None) -> SpaceSummary:
    entered = access.can_enter(space, who.roles)
    base: dict[str, Any] = {
        "id": space.id,
        "slug": space.slug,
        "name": space.name,
        "kind": access.space_kind(space),
        "audience": space.audience,
        "icon": space.icon,
        "display_order": space.display_order,
        "member_count": space.member_count,
        "has_access": entered,
        "is_archived": space.is_archived,
    }
    if entered:
        base.update(
            description=space.description,
            allowed_post_types=space.allowed_post_types,
            anonymous_allowed=space.anonymous_allowed,
            is_member=role_in_space is not None,
            role_in_space=role_in_space,
            can_post=not space.is_archived and who.user.email_verified_at is not None,
        )
    return SpaceSummary(**base)


async def _my_roles(
    db: AsyncSession, user_id: uuid.UUID, space_ids: list[uuid.UUID]
) -> dict[uuid.UUID, str]:
    if not space_ids:
        return {}
    rows = await db.execute(
        select(CommunitySpaceMember.space_id, CommunitySpaceMember.role_in_space).where(
            CommunitySpaceMember.user_id == user_id,
            CommunitySpaceMember.space_id.in_(space_ids),
        )
    )
    return {sid: str(role) for sid, role in rows}


async def list_spaces(
    db: AsyncSession, user: User, *, joined: bool | None, limit: int, offset: int
) -> SpacePage:
    """Every live space in display order. Lounges the caller cannot enter
    are listed by name only (``has_access: false``)."""
    who = await access.viewer(db, user)
    stmt = select(CommunitySpace).where(CommunitySpace.is_archived.is_(False))
    if joined is not None:
        mine = select(CommunitySpaceMember.space_id).where(CommunitySpaceMember.user_id == user.id)
        stmt = stmt.where(CommunitySpace.id.in_(mine) if joined else CommunitySpace.id.not_in(mine))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (
        (
            await db.execute(
                stmt.order_by(CommunitySpace.display_order, CommunitySpace.name)
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    roles = await _my_roles(db, user.id, [s.id for s in rows])
    return SpacePage(
        items=[_summary(s, who, roles.get(s.id)) for s in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


async def _space_by_slug(db: AsyncSession, slug: str) -> CommunitySpace | None:
    return await db.scalar(select(CommunitySpace).where(CommunitySpace.slug == slug.lower()))


def _member_read(user: User, m: CommunitySpaceMember) -> SpaceMemberRead:
    ref = access.author_ref(user, None)
    assert ref is not None
    return SpaceMemberRead(user=ref, role_in_space=m.role_in_space, joined_at=m.created_at)  # type: ignore[arg-type]


_ROLE_ORDER = case(
    (CommunitySpaceMember.role_in_space == SpaceRole.host, 0),
    (CommunitySpaceMember.role_in_space == SpaceRole.moderator, 1),
    else_=2,
)


async def _members(
    db: AsyncSession, space_id: uuid.UUID, *, staff_only: bool, limit: int, offset: int
) -> tuple[list[SpaceMemberRead], int]:
    stmt = (
        select(CommunitySpaceMember, User)
        .join(User, User.id == CommunitySpaceMember.user_id)
        .where(CommunitySpaceMember.space_id == space_id, User.deleted_at.is_(None))
    )
    if staff_only:
        stmt = stmt.where(
            CommunitySpaceMember.role_in_space.in_([SpaceRole.host, SpaceRole.moderator])
        )
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = await db.execute(
        stmt.order_by(_ROLE_ORDER, CommunitySpaceMember.created_at.desc(), User.id)
        .limit(limit)
        .offset(offset)
    )
    return [_member_read(u, m) for m, u in rows], total


async def get_space(db: AsyncSession, user: User, slug: str) -> SpaceDetail:
    who = await access.viewer(db, user)
    space = access.require_access(await _space_by_slug(db, slug), who)
    role = await access.space_role(db, space.id, user.id)
    staff, _ = await _members(db, space.id, staff_only=True, limit=STAFF_PREVIEW, offset=0)
    return SpaceDetail(
        **_summary(space, who, role).model_dump(), rules=space.rules or [], staff=staff
    )


async def list_members(
    db: AsyncSession, user: User, slug: str, *, limit: int, offset: int
) -> SpaceMemberPage:
    who = await access.viewer(db, user)
    space = access.require_access(await _space_by_slug(db, slug), who)
    items, total = await _members(
        db, space.id, staff_only=space.anonymous_allowed, limit=limit, offset=offset
    )
    return SpaceMemberPage(items=items, total=total, limit=limit, offset=offset)


async def _bump_members(db: AsyncSession, space_id: uuid.UUID, delta: int) -> int:
    stmt = (
        update(CommunitySpace)
        .where(CommunitySpace.id == space_id)
        .values(member_count=CommunitySpace.member_count + delta)
        .returning(CommunitySpace.member_count)
    )
    if delta < 0:
        stmt = stmt.where(CommunitySpace.member_count > 0)
    new = (await db.execute(stmt)).scalar_one_or_none()
    if new is None:  # already 0: keep the CHECK happy and report the truth
        new = await db.scalar(
            select(CommunitySpace.member_count).where(CommunitySpace.id == space_id)
        )
    return int(new or 0)


async def _add_member(db: AsyncSession, space_id: uuid.UUID, user_id: uuid.UUID, role: str) -> bool:
    stamp = access.now()
    inserted = (
        await db.execute(
            access.insert_ignore(db, CommunitySpaceMember)
            .values(
                space_id=space_id,
                user_id=user_id,
                role_in_space=role,
                created_at=stamp,
                updated_at=stamp,
            )
            .on_conflict_do_nothing()
            .returning(CommunitySpaceMember.user_id)
        )
    ).scalar_one_or_none()
    return inserted is not None


async def join(db: AsyncSession, user: User, slug: str) -> MembershipRead:
    """Idempotent: joining twice is a 200 with the same state."""
    await require_verified(user)
    await access.require_not_muted(db, user)
    who = await access.viewer(db, user)
    space = access.require_access(await _space_by_slug(db, slug), who)
    access.require_open(space)
    await access.limit_joins(user)
    if await _add_member(db, space.id, user.id, SpaceRole.member):
        count = await _bump_members(db, space.id, +1)
    else:
        count = space.member_count
    await db.commit()
    role = await access.space_role(db, space.id, user.id)
    return MembershipRead(
        space_id=space.id,
        is_member=True,
        role_in_space=SpaceRole(role) if role else None,
        member_count=count,
    )


async def leave(db: AsyncSession, user: User, slug: str) -> MembershipRead:
    """Idempotent. Moderators and hosts cannot leave (an admin removes the
    role first). Leaving an archived space is allowed."""
    who = await access.viewer(db, user)
    space = access.require_access(await _space_by_slug(db, slug), who)
    await access.limit_joins(user)
    role = await access.space_role(db, space.id, user.id)
    if access.is_space_staff(role):
        raise conflict(
            "Space moderators and hosts cannot leave; ask an admin to change your role.",
            SPACE_STAFF_CANNOT_LEAVE,
        )
    count = space.member_count
    if role is not None:
        gone = (
            await db.execute(
                delete(CommunitySpaceMember)
                .where(
                    CommunitySpaceMember.space_id == space.id,
                    CommunitySpaceMember.user_id == user.id,
                    CommunitySpaceMember.role_in_space == SpaceRole.member,
                )
                .returning(CommunitySpaceMember.user_id)
            )
        ).scalar_one_or_none()
        if gone is not None:
            count = await _bump_members(db, space.id, -1)
    await db.commit()
    return MembershipRead(
        space_id=space.id, is_member=False, role_in_space=None, member_count=count
    )


# ------------------------------------------------------------------ admin side


async def _staff_counts(db: AsyncSession, ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not ids:
        return {}
    rows = await db.execute(
        select(CommunitySpaceMember.space_id, func.count())
        .where(
            CommunitySpaceMember.space_id.in_(ids),
            CommunitySpaceMember.role_in_space.in_([SpaceRole.host, SpaceRole.moderator]),
        )
        .group_by(CommunitySpaceMember.space_id)
    )
    return {sid: int(n) for sid, n in rows}


def _admin_read(space: CommunitySpace, staff: int) -> AdminSpaceRead:
    return AdminSpaceRead(
        id=space.id,
        slug=space.slug,
        name=space.name,
        kind=access.space_kind(space),  # type: ignore[arg-type]
        description=space.description,
        rules=space.rules or [],
        audience=space.audience,
        allowed_roles=space.allowed_roles or [],  # type: ignore[arg-type]
        allowed_post_types=space.allowed_post_types or [],  # type: ignore[arg-type]
        anonymous_allowed=space.anonymous_allowed,
        icon=space.icon,
        display_order=space.display_order,
        member_count=space.member_count,
        staff_count=staff,
        is_archived=space.is_archived,
        created_at=space.created_at,
        updated_at=space.updated_at,
    )


def _audit_view(space: CommunitySpace) -> dict[str, Any]:
    return {
        "slug": space.slug,
        "name": space.name,
        "description": space.description,
        "rules": list(space.rules or []),
        "audience": space.audience,
        "allowed_roles": list(space.allowed_roles or []),
        "allowed_post_types": list(space.allowed_post_types or []),
        "anonymous_allowed": space.anonymous_allowed,
        "icon": space.icon,
        "display_order": space.display_order,
        "is_archived": space.is_archived,
    }


async def list_admin(
    db: AsyncSession, *, archived: bool | None, q: str | None, limit: int, offset: int
) -> AdminSpacePage:
    stmt = select(CommunitySpace)
    if archived is not None:
        stmt = stmt.where(CommunitySpace.is_archived.is_(archived))
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(
            func.lower(CommunitySpace.name).like(like) | CommunitySpace.slug.like(like)
        )
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (
        (
            await db.execute(
                stmt.order_by(CommunitySpace.display_order, CommunitySpace.name)
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    staff = await _staff_counts(db, [s.id for s in rows])
    return AdminSpacePage(
        items=[_admin_read(s, staff.get(s.id, 0)) for s in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


async def _slug_free(db: AsyncSession, slug: str, *, except_id: uuid.UUID | None = None) -> None:
    stmt = select(CommunitySpace.id).where(CommunitySpace.slug == slug)
    if except_id is not None:
        stmt = stmt.where(CommunitySpace.id != except_id)
    if await db.scalar(stmt) is not None:
        raise conflict("Another space already uses this slug.", KEY_TAKEN)


async def _space_or_404(
    db: AsyncSession, space_id: uuid.UUID, *, lock: bool = False
) -> CommunitySpace:
    stmt = select(CommunitySpace).where(CommunitySpace.id == space_id)
    if lock:
        stmt = stmt.with_for_update()
    space = (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one_or_none()
    if space is None:
        raise access.space_not_found()
    return space


async def create_space(
    db: AsyncSession, ctx: AdminContext, payload: AdminSpaceCreate
) -> AdminSpaceRead:
    await write_guard(ctx)
    await _slug_free(db, payload.slug)
    stamp = access.now()
    space = CommunitySpace(
        id=uuid.uuid4(),
        **payload.model_dump(exclude={"reason"}, mode="json"),
        member_count=0,
        is_archived=False,
        created_at=stamp,
        updated_at=stamp,
    )
    db.add(space)
    await db.flush()
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.community_space_created,
        permission=PERM_MANAGE,
        target_type=AuditTargetType.community_space,
        target_id=space.id,
        reason=payload.reason,
        after=audit_service.snapshot(_audit_view(space)),
    )
    await db.commit()
    return _admin_read(space, 0)


async def update_space(
    db: AsyncSession, ctx: AdminContext, space_id: uuid.UUID, payload: AdminSpaceUpdate
) -> AdminSpaceRead:
    await write_guard(ctx)
    space = await _space_or_404(db, space_id, lock=True)
    changes = payload.model_dump(exclude={"reason"}, exclude_unset=True, mode="json")
    if "slug" in changes:
        await _slug_free(db, changes["slug"], except_id=space.id)
    before = _audit_view(space)
    for key, value in changes.items():
        setattr(space, key, value)
    after = _audit_view(space)
    if after != before:
        space.updated_at = access.now()
        await audit_service.record_admin(
            db,
            ctx,
            AuditAction.community_space_updated,
            permission=PERM_MANAGE,
            target_type=AuditTargetType.community_space,
            target_id=space.id,
            reason=payload.reason,
            before=audit_service.snapshot({k: before[k] for k in changes}),
            after=audit_service.snapshot({k: after[k] for k in changes}),
        )
    await db.commit()
    staff = await _staff_counts(db, [space.id])
    return _admin_read(space, staff.get(space.id, 0))


async def set_member_role(
    db: AsyncSession,
    ctx: AdminContext,
    space_id: uuid.UUID,
    user_id: uuid.UUID,
    payload: AdminSpaceRoleSet,
) -> AdminSpaceMemberRead:
    """Make someone a space moderator or host (joining them if needed), or
    take the staff role away (``member``; they must already be a member)."""
    await write_guard(ctx)
    space = await _space_or_404(db, space_id)
    target = await db.get(User, user_id)
    if target is None or target.deleted_at is not None:
        raise not_found("User not found.", "USER_NOT_FOUND")
    access.check_space_role_target(space, await access.active_roles(db, user_id))
    member = await db.scalar(
        select(CommunitySpaceMember)
        .where(
            CommunitySpaceMember.space_id == space.id,
            CommunitySpaceMember.user_id == user_id,
        )
        .with_for_update()
    )
    new_role = str(payload.role_in_space)
    before: str | None = str(member.role_in_space) if member else None
    if member is None:
        if new_role == SpaceRole.member:
            raise not_found("This user is not a member of the space.", "MEMBER_NOT_FOUND")
        if await _add_member(db, space.id, user_id, new_role):
            await _bump_members(db, space.id, +1)
    elif before != new_role:
        member.role_in_space = new_role
        member.updated_at = access.now()
    if before != new_role:
        await audit_service.record_admin(
            db,
            ctx,
            AuditAction.community_space_role_set,
            permission=PERM_MANAGE,
            target_type=AuditTargetType.community_space,
            target_id=space.id,
            target_field="role_in_space",
            reason=payload.reason,
            before=audit_service.snapshot({"user_id": str(user_id), "role_in_space": before}),
            after=audit_service.snapshot({"user_id": str(user_id), "role_in_space": new_role}),
        )
    await db.commit()
    row = await db.scalar(
        select(CommunitySpaceMember)
        .where(
            CommunitySpaceMember.space_id == space.id,
            CommunitySpaceMember.user_id == user_id,
        )
        .execution_options(populate_existing=True)
    )
    count = await db.scalar(
        select(CommunitySpace.member_count).where(CommunitySpace.id == space.id)
    )
    assert row is not None
    return AdminSpaceMemberRead(
        space_id=space.id,
        user_id=user_id,
        display_name=target.display_name,
        role_in_space=row.role_in_space,  # type: ignore[arg-type]
        member_count=int(count or 0),
        updated_at=row.updated_at,
    )
