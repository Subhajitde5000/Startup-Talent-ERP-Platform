"""Community spaces and membership (Step 10a) + shared access helpers.

The access rules every 10a-10d service goes through live here:

- ``held_roles``: the caller's unrevoked ``user_roles`` rows.
- ``can_view``: empty ``allowed_roles`` = every role; otherwise the caller
  needs one of the listed roles. A space the caller may not see is a 404
  everywhere (a lounge never leaks its existence).
- ``can_moderate``: per-space moderator/host, or any user holding the
  platform ``admin`` role.
- Rate limits: per-minute plus per-UTC-day budgets through the shared
  limiter; day budgets are halved for accounts younger than
  ``COMMUNITY_NEW_ACCOUNT_DAYS`` (BUILD_PLAN item 8).

``member_count`` changes in the same transaction as the membership row and
is never trusted from a client. Join and follow are one state (plan
decision 3): the "Following" feed tab reads the same membership rows.

Admin writes (create/edit/archive a space, set moderator or host) run in
the admin console with manager level and are audited; the starting spaces
come from ``seed_spaces`` via ``scripts/bootstrap_community_spaces.py``
(idempotent by slug, counts start at 0 — the demo numbers were fake).
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.exceptions import (
    SLUG_TAKEN,
    conflict,
    email_not_verified,
    forbidden,
    not_found,
    rate_limited,
)
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import (
    CommunitySpace,
    CommunitySpaceMember,
    PostType,
    SpaceCategory,
    SpaceRole,
)
from app.models.organization import MemberStatus, Organization, OrganizationMember, OrgType
from app.models.talent import MentorProfile
from app.models.user import ReviewState, User, UserRole, UserRoleRow
from app.schemas.community import (
    AdminSpaceListOut,
    AdminSpaceRead,
    AuthorRead,
    SpaceCreate,
    SpaceListOut,
    SpaceMemberRoleSet,
    SpaceModeratorRead,
    SpaceModeratorsOut,
    SpaceRead,
    SpaceUpdate,
)
from app.services import audit_service
from app.services.rate_limiter import rate_limiter

# --------------------------------------------------------- shared helpers


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def held_roles(db: AsyncSession, user: User) -> set[str]:
    """The caller's unrevoked role values."""
    result = await db.execute(
        select(UserRoleRow.role).where(
            UserRoleRow.user_id == user.id, UserRoleRow.revoked_at.is_(None)
        )
    )
    return {role.value for role in result.scalars()}


def can_view(space: CommunitySpace, roles: set[str]) -> bool:
    if space.is_archived:
        return False
    allowed = set(space.allowed_roles or [])
    return not allowed or bool(allowed & roles)


async def visible_space_by_id(
    db: AsyncSession, space_id: uuid.UUID, roles: set[str]
) -> CommunitySpace:
    space = (
        await db.execute(select(CommunitySpace).where(CommunitySpace.id == space_id))
    ).scalar_one_or_none()
    if space is None or not can_view(space, roles):
        raise not_found("Space not found.")
    return space


async def membership_of(
    db: AsyncSession, space_id: uuid.UUID, user_id: uuid.UUID
) -> CommunitySpaceMember | None:
    return (
        await db.execute(
            select(CommunitySpaceMember).where(
                CommunitySpaceMember.space_id == space_id,
                CommunitySpaceMember.user_id == user_id,
            )
        )
    ).scalar_one_or_none()


async def can_moderate(db: AsyncSession, space_id: uuid.UUID, user: User, roles: set[str]) -> bool:
    """Space moderator/host, or a holder of the platform admin role."""
    if UserRole.admin.value in roles:
        return True
    row = await membership_of(db, space_id, user.id)
    return row is not None and row.role_in_space in (SpaceRole.moderator, SpaceRole.host)


async def moderated_space_ids(db: AsyncSession, user: User) -> set[uuid.UUID]:
    """Space ids the caller moderates (moderator or host memberships).
    Holders of the platform admin role moderate every space."""
    roles = await held_roles(db, user)
    if UserRole.admin.value in roles:
        rows = await db.execute(select(CommunitySpace.id))
        return set(rows.scalars())
    rows = await db.execute(
        select(CommunitySpaceMember.space_id).where(
            CommunitySpaceMember.user_id == user.id,
            CommunitySpaceMember.role_in_space.in_(
                [SpaceRole.moderator.value, SpaceRole.host.value]
            ),
        )
    )
    return set(rows.scalars())


def require_verified_email(user: User) -> None:
    if user.email_verified_at is None:
        raise email_not_verified()


def _account_age_days(user: User) -> int:
    created = getattr(user, "created_at", None)
    if created is None:
        return 0
    return max(0, (_now() - _aware(created)).days)


async def enforce_write_limits(user: User, scope: str, minute_limit: int) -> None:
    """Per-minute fixed window for one write scope."""
    settings = get_settings()
    ok = await rate_limiter.check(
        f"community:{scope}:{user.id}", minute_limit, settings.COMMUNITY_WRITE_WINDOW_SECONDS
    )
    if not ok:
        raise rate_limited("Too many community actions. Please slow down.")


async def enforce_daily_limit(user: User, scope: str, day_limit: int) -> None:
    """Per-UTC-day budget, halved for new accounts (BUILD_PLAN item 8)."""
    settings = get_settings()
    if _account_age_days(user) < settings.COMMUNITY_NEW_ACCOUNT_DAYS:
        day_limit = max(1, day_limit // 2)
    today = _now().strftime("%Y%m%d")
    ok = await rate_limiter.check(f"community:{scope}:day:{user.id}:{today}", day_limit, 86_400)
    if not ok:
        raise rate_limited("Daily community limit reached. Please try again tomorrow.")


def author_card(user: User | None) -> AuthorRead | None:
    """The public author card. Callers must pass ``None`` (and get ``None``)
    for anonymous content; this function never sees the anonymity flag."""
    if user is None or user.deleted_at is not None:
        return None
    return AuthorRead(
        id=user.id,
        display_name=user.display_name,
        handle=user.handle,
        avatar_url=user.avatar_url,
        avatar_initials=user.avatar_initials,
        verified=user.verification == ReviewState.verified,
        headline=user.headline,
    )


async def enrich_author_cards(db: AsyncSession, cards: Sequence[AuthorRead | None]) -> None:
    """Batch-populate startup_org_id, investor_org_id, and mentor_handle on
    public AuthorRead cards in two lightweight queries (no N+1)."""
    by_user: dict[uuid.UUID, list[AuthorRead]] = {}
    for card in cards:
        if card is not None:
            by_user.setdefault(card.id, []).append(card)
    if not by_user:
        return

    user_ids = list(by_user)
    org_rows = (
        await db.execute(
            select(OrganizationMember.user_id, Organization.id, Organization.type)
            .join(Organization, Organization.id == OrganizationMember.org_id)
            .where(
                OrganizationMember.user_id.in_(user_ids),
                OrganizationMember.status == MemberStatus.active,
                Organization.deleted_at.is_(None),
                Organization.type.in_([OrgType.startup, OrgType.investor_firm]),
            )
            .order_by(Organization.created_at.asc())
        )
    ).all()
    for uid, org_id, org_type in org_rows:
        for card in by_user.get(uid, ()):
            if org_type == OrgType.startup and card.startup_org_id is None:
                card.startup_org_id = org_id
            elif org_type == OrgType.investor_firm and card.investor_org_id is None:
                card.investor_org_id = org_id

    mentor_rows = (
        await db.execute(
            select(User.id, User.handle)
            .join(MentorProfile, MentorProfile.user_id == User.id)
            .where(
                User.id.in_(user_ids),
                User.deleted_at.is_(None),
                User.profile_public.is_(True),
            )
        )
    ).all()
    for uid, handle in mentor_rows:
        public_key = handle or str(uid)
        for card in by_user.get(uid, ()):
            card.mentor_handle = public_key


def _space_read(space: CommunitySpace, member: CommunitySpaceMember | None) -> SpaceRead:
    return SpaceRead(
        id=space.id,
        slug=space.slug,
        name=space.name,
        category=SpaceCategory(space.category),
        description=space.description,
        rules=list(space.rules or []),
        audience=space.audience,
        allowed_roles=[UserRole(r) for r in space.allowed_roles or []],
        allowed_post_types=[PostType(t) for t in space.allowed_post_types or []],
        anonymous_allowed=space.anonymous_allowed,
        icon=space.icon,
        member_count=space.member_count,
        display_order=space.display_order,
        is_lounge=bool(space.allowed_roles),
        is_joined=member is not None,
        my_role_in_space=SpaceRole(member.role_in_space) if member else None,
        created_at=space.created_at,
    )


async def _visible_space_by_slug(
    db: AsyncSession, user: User, slug: str
) -> tuple[CommunitySpace, set[str]]:
    roles = await held_roles(db, user)
    space = (
        await db.execute(select(CommunitySpace).where(CommunitySpace.slug == slug.lower()))
    ).scalar_one_or_none()
    if space is None or not can_view(space, roles):
        raise not_found("Space not found.")
    return space, roles


# -------------------------------------------------------------- member side


async def list_spaces(db: AsyncSession, user: User) -> SpaceListOut:
    """Spaces the caller's roles may see, in display order. Lounges the
    caller may not enter are left out entirely."""
    roles = await held_roles(db, user)
    spaces = (
        (
            await db.execute(
                select(CommunitySpace)
                .where(CommunitySpace.is_archived.is_(False))
                .order_by(CommunitySpace.display_order, CommunitySpace.slug)
            )
        )
        .scalars()
        .all()
    )
    memberships = {
        row.space_id: row
        for row in (
            await db.execute(
                select(CommunitySpaceMember).where(CommunitySpaceMember.user_id == user.id)
            )
        ).scalars()
    }
    return SpaceListOut(
        items=[
            _space_read(space, memberships.get(space.id))
            for space in spaces
            if can_view(space, roles)
        ]
    )


async def get_space(db: AsyncSession, user: User, slug: str) -> SpaceRead:
    space, _ = await _visible_space_by_slug(db, user, slug)
    return _space_read(space, await membership_of(db, space.id, user.id))


async def join_space(db: AsyncSession, user: User, slug: str) -> SpaceRead:
    """Idempotent join; the member count moves in the same transaction."""
    require_verified_email(user)
    await enforce_write_limits(user, "space", get_settings().COMMUNITY_SPACE_WRITE_LIMIT)
    space, _ = await _visible_space_by_slug(db, user, slug)
    member = await membership_of(db, space.id, user.id)
    if member is None:
        member = CommunitySpaceMember(space_id=space.id, user_id=user.id)
        db.add(member)
        await db.execute(
            update(CommunitySpace)
            .where(CommunitySpace.id == space.id)
            .values(member_count=CommunitySpace.member_count + 1)
        )
        await db.commit()
        await db.refresh(space)
    return _space_read(space, member)


async def leave_space(db: AsyncSession, user: User, slug: str) -> SpaceRead:
    require_verified_email(user)
    await enforce_write_limits(user, "space", get_settings().COMMUNITY_SPACE_WRITE_LIMIT)
    space, _ = await _visible_space_by_slug(db, user, slug)
    member = await membership_of(db, space.id, user.id)
    if member is not None:
        await db.delete(member)
        await db.execute(
            update(CommunitySpace)
            .where(CommunitySpace.id == space.id, CommunitySpace.member_count > 0)
            .values(member_count=CommunitySpace.member_count - 1)
        )
        await db.commit()
        await db.refresh(space)
    return _space_read(space, None)


async def list_moderators(db: AsyncSession, user: User, slug: str) -> SpaceModeratorsOut:
    space, _ = await _visible_space_by_slug(db, user, slug)
    rows = (
        await db.execute(
            select(CommunitySpaceMember, User)
            .join(User, User.id == CommunitySpaceMember.user_id)
            .where(
                CommunitySpaceMember.space_id == space.id,
                CommunitySpaceMember.role_in_space.in_(
                    [SpaceRole.moderator.value, SpaceRole.host.value]
                ),
                User.deleted_at.is_(None),
            )
            .order_by(CommunitySpaceMember.created_at)
        )
    ).all()
    items = []
    for member, member_user in rows:
        card = author_card(member_user)
        if card is not None:
            items.append(
                SpaceModeratorRead(user=card, role_in_space=SpaceRole(member.role_in_space))
            )
    return SpaceModeratorsOut(items=items)


# --------------------------------------------------------------- admin side


def _admin_read(space: CommunitySpace) -> AdminSpaceRead:
    return AdminSpaceRead(
        id=space.id,
        slug=space.slug,
        name=space.name,
        category=SpaceCategory(space.category),
        description=space.description,
        rules=list(space.rules or []),
        audience=space.audience,
        allowed_roles=[UserRole(r) for r in space.allowed_roles or []],
        allowed_post_types=[PostType(t) for t in space.allowed_post_types or []],
        anonymous_allowed=space.anonymous_allowed,
        icon=space.icon,
        member_count=space.member_count,
        display_order=space.display_order,
        is_archived=space.is_archived,
        created_at=space.created_at,
        updated_at=space.updated_at,
    )


async def admin_list_spaces(db: AsyncSession) -> AdminSpaceListOut:
    spaces = (
        (
            await db.execute(
                select(CommunitySpace).order_by(CommunitySpace.display_order, CommunitySpace.slug)
            )
        )
        .scalars()
        .all()
    )
    return AdminSpaceListOut(items=[_admin_read(space) for space in spaces])


def _space_snapshot(space: CommunitySpace) -> dict[str, Any]:
    return {
        "slug": space.slug,
        "name": space.name,
        "category": space.category,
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


async def admin_create_space(
    db: AsyncSession, ctx: AdminContext, payload: SpaceCreate
) -> AdminSpaceRead:
    taken = (
        await db.execute(select(CommunitySpace.id).where(CommunitySpace.slug == payload.slug))
    ).scalar_one_or_none()
    if taken is not None:
        raise conflict("A space with this slug already exists.", SLUG_TAKEN)
    space = CommunitySpace(
        slug=payload.slug,
        name=payload.name,
        category=payload.category.value,
        description=payload.description,
        rules=payload.rules,
        audience=payload.audience,
        allowed_roles=[r.value for r in payload.allowed_roles],
        allowed_post_types=[t.value for t in payload.allowed_post_types],
        anonymous_allowed=payload.anonymous_allowed,
        icon=payload.icon,
        display_order=payload.display_order,
    )
    db.add(space)
    await db.flush()
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.community_space_created,
        target_type=AuditTargetType.community_space,
        target_id=space.id,
        after=audit_service.snapshot(_space_snapshot(space)),
    )
    await db.commit()
    await db.refresh(space)
    return _admin_read(space)


async def admin_update_space(
    db: AsyncSession, ctx: AdminContext, space_id: uuid.UUID, payload: SpaceUpdate
) -> AdminSpaceRead:
    space = (
        await db.execute(select(CommunitySpace).where(CommunitySpace.id == space_id))
    ).scalar_one_or_none()
    if space is None:
        raise not_found("Space not found.")
    before = _space_snapshot(space)
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        if field in ("allowed_roles", "allowed_post_types"):
            value = [v.value for v in value]
        elif field == "category":
            value = value.value
        setattr(space, field, value)
    after = _space_snapshot(space)
    changed = sorted(key for key in after if after[key] != before.get(key))
    if not changed:
        raise conflict("Nothing would change.", "INVALID_STATE")
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.community_space_updated,
        target_type=AuditTargetType.community_space,
        target_id=space.id,
        target_field=",".join(changed),
        before=audit_service.snapshot({k: before[k] for k in changed}),
        after=audit_service.snapshot({k: after[k] for k in changed}),
    )
    await db.commit()
    await db.refresh(space)
    return _admin_read(space)


async def admin_set_member_role(
    db: AsyncSession,
    ctx: AdminContext,
    space_id: uuid.UUID,
    user_id: uuid.UUID,
    payload: SpaceMemberRoleSet,
) -> SpaceModeratorRead:
    """Make a user member, moderator or host; creates the membership when
    missing. The target must be an active user whose role may see the
    space (a moderator who cannot enter the lounge makes no sense)."""
    space = (
        await db.execute(select(CommunitySpace).where(CommunitySpace.id == space_id))
    ).scalar_one_or_none()
    if space is None:
        raise not_found("Space not found.")
    target = (
        await db.execute(select(User).where(User.id == user_id, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if target is None:
        raise not_found("User not found.")
    target_roles = await held_roles(db, target)
    allowed = set(space.allowed_roles or [])
    if allowed and not (allowed & target_roles):
        raise forbidden("This user's roles do not allow access to this space.")
    member = await membership_of(db, space_id, user_id)
    before_role = member.role_in_space if member else None
    if member is None:
        member = CommunitySpaceMember(
            space_id=space_id, user_id=user_id, role_in_space=payload.role_in_space.value
        )
        db.add(member)
        await db.execute(
            update(CommunitySpace)
            .where(CommunitySpace.id == space_id)
            .values(member_count=CommunitySpace.member_count + 1)
        )
    else:
        member.role_in_space = payload.role_in_space.value
        member.updated_at = _now()
    await db.flush()
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.community_space_role_set,
        target_type=AuditTargetType.community_space,
        target_id=space_id,
        target_field="role_in_space",
        before=audit_service.snapshot({"user_id": user_id, "role_in_space": before_role}),
        after=audit_service.snapshot(
            {"user_id": user_id, "role_in_space": payload.role_in_space.value}
        ),
    )
    await db.commit()
    card = author_card(target)
    if card is None:  # pragma: no cover - guarded by the User query above
        raise not_found("User not found.")
    return SpaceModeratorRead(user=card, role_in_space=payload.role_in_space)


# ---------------------------------------------------------------- bootstrap

# The starting vocabulary, from the frontend's COMMUNITY_SPACES demo data
# (frontend/app/community/community-data.js). Post-type labels are mapped
# per plan decision 2 (Milestone -> showcase, Looking for -> looking_for).
# Member counts start at 0: the demo numbers were decoration.
DEFAULT_SPACES: tuple[dict[str, Any], ...] = (
    {
        "slug": "ask-community",
        "name": "Ask the Community",
        "category": SpaceCategory.question,
        "description": (
            "Practical questions about running, financing, scaling, and compliance "
            "for Indian startups."
        ),
        "rules": [
            "Include what you have already tried and your business context.",
            "Mark the most accurate response as the Accepted Answer.",
            "No confidential terms, data room credentials, or personal contact info.",
        ],
        "audience": "All verified members",
        "allowed_roles": [],
        "allowed_post_types": [PostType.question, PostType.discussion, PostType.poll],
        "anonymous_allowed": False,
        "icon": "HelpCircle",
        "display_order": 10,
    },
    {
        "slug": "product-tech",
        "name": "Product & Engineering",
        "category": SpaceCategory.discussion,
        "description": (
            "System architecture, Next.js, cloud infra optimization, databases, "
            "and tech benchmarks."
        ),
        "rules": [
            "Include benchmarks, tech stack details, and code snippets where relevant.",
            "Constructive peer architectural reviews only.",
        ],
        "audience": "All verified members",
        "allowed_roles": [],
        "allowed_post_types": [
            PostType.question,
            PostType.discussion,
            PostType.resource,
            PostType.poll,
        ],
        "anonymous_allowed": False,
        "icon": "Layers",
        "display_order": 20,
    },
    {
        "slug": "fundraising-basics",
        "name": "Fundraising & Finance",
        "category": SpaceCategory.discussion,
        "description": (
            "Educational discussions on i-SAFEs, CCDs, cap tables, diligence "
            "readiness, and DPIIT tax exemptions."
        ),
        "rules": [
            'Strictly educational: zero public solicitations or "invest in my startup" pitches.',
            "No sharing of confidential cap tables or unannounced term sheets.",
        ],
        "audience": "All verified members",
        "allowed_roles": [],
        "allowed_post_types": [
            PostType.question,
            PostType.discussion,
            PostType.resource,
            PostType.poll,
        ],
        "anonymous_allowed": False,
        "icon": "TrendingUp",
        "display_order": 30,
    },
    {
        "slug": "hiring-careers",
        "name": "Hiring & Culture",
        "category": SpaceCategory.discussion,
        "description": (
            "Compensation benchmarks in India, ESOP grant mechanics, hiring "
            "pipelines, and workplace questions."
        ),
        "rules": [
            "Hiring posts must reference verified platform listings.",
            "No employer defamation or public salary leaks of identifiable persons.",
        ],
        "audience": "All verified members",
        "allowed_roles": [],
        "allowed_post_types": [
            PostType.question,
            PostType.discussion,
            PostType.resource,
            PostType.looking_for,
            PostType.poll,
        ],
        "anonymous_allowed": True,
        "icon": "Users",
        "display_order": 40,
    },
    {
        "slug": "wins-milestones",
        "name": "Wins & Milestones",
        "category": SpaceCategory.showcase,
        "description": (
            "Celebrate startup launches, first 100 customers, revenue milestones, "
            "and breakthrough hires."
        ),
        "rules": [
            "Celebrate traction and genuine wins with lessons learned for other founders.",
            "No stealth fundraising pitches dressed up as milestones.",
        ],
        "audience": "All verified members",
        "allowed_roles": [],
        "allowed_post_types": [PostType.showcase, PostType.discussion],
        "anonymous_allowed": False,
        "icon": "Sparkles",
        "display_order": 50,
    },
    {
        "slug": "tools-stack",
        "name": "Tools, SaaS & Stack",
        "category": SpaceCategory.discussion,
        "description": (
            "Tool recommendations, cloud infrastructure discounts, Indian "
            "banking/GST software reviews."
        ),
        "rules": [
            "Mandatory relationship disclosure if you are affiliated with the tool provider.",
        ],
        "audience": "All verified members",
        "allowed_roles": [],
        "allowed_post_types": [
            PostType.question,
            PostType.discussion,
            PostType.resource,
            PostType.poll,
        ],
        "anonymous_allowed": False,
        "icon": "Compass",
        "display_order": 60,
    },
    {
        "slug": "founders-lounge",
        "name": "Founders Lounge",
        "category": SpaceCategory.discussion,
        "description": (
            "Private room for verified startup founders. Candid peer discussions on "
            "cash runway, co-founder dynamics, and market conditions."
        ),
        "rules": [
            "Strictly confidential to verified founders. What is discussed in the "
            "lounge stays in the lounge.",
            "No pitching to fellow founders.",
        ],
        "audience": "Verified Startup Founders only",
        "allowed_roles": [UserRole.startup, UserRole.admin],
        "allowed_post_types": [PostType.question, PostType.discussion, PostType.poll],
        "anonymous_allowed": False,
        "icon": "Briefcase",
        "display_order": 110,
    },
    {
        "slug": "mentors-circle",
        "name": "Mentors Circle",
        "category": SpaceCategory.discussion,
        "description": (
            "Private room for verified platform mentors. Exchange advisory best "
            "practices, discuss mentee progress frameworks, and coordinate office hours."
        ),
        "rules": [
            "Peer mentor discussions only.",
            "Maintain confidentiality of mentored startups.",
        ],
        "audience": "Verified Mentors only",
        "allowed_roles": [UserRole.mentor, UserRole.admin],
        "allowed_post_types": [PostType.question, PostType.discussion, PostType.resource],
        "anonymous_allowed": False,
        "icon": "UserCheck",
        "display_order": 120,
    },
    {
        "slug": "investors-forum",
        "name": "Investors Forum",
        "category": SpaceCategory.discussion,
        "description": (
            "Private forum for accredited angels, syndicate leads, and venture "
            "partners. Market trends, syndication mechanics, and macro diligence."
        ),
        "rules": [
            "Accredited investors only.",
            "No sharing of non-public portfolio company data.",
        ],
        "audience": "Verified Investors only",
        "allowed_roles": [UserRole.investor, UserRole.admin],
        "allowed_post_types": [PostType.discussion, PostType.resource, PostType.poll],
        "anonymous_allowed": False,
        "icon": "TrendingUp",
        "display_order": 130,
    },
    {
        "slug": "talent-lounge",
        "name": "Talent & Candidates",
        "category": SpaceCategory.discussion,
        "description": (
            "Safe space for job seekers and developers. Anonymous compensation "
            "checks, interview prep tips, and portfolio critiques."
        ),
        "rules": [
            "No recruiter poaching in this lounge.",
            "Supportive peer advice only.",
        ],
        "audience": "Job Seekers only",
        "allowed_roles": [UserRole.jobseeker, UserRole.admin],
        "allowed_post_types": [PostType.question, PostType.discussion, PostType.poll],
        "anonymous_allowed": True,
        "icon": "Users",
        "display_order": 140,
    },
    {
        "slug": "employers-guild",
        "name": "Employers Guild",
        "category": SpaceCategory.discussion,
        "description": (
            "Hiring managers, founders, and talent leaders benchmarking tech talent "
            "salaries and offer acceptance rates."
        ),
        "rules": [
            "Verified employers only.",
            "No candidate blacklisting or defamation.",
        ],
        "audience": "Verified Employers only",
        "allowed_roles": [UserRole.employer, UserRole.admin],
        "allowed_post_types": [PostType.discussion, PostType.poll, PostType.resource],
        "anonymous_allowed": False,
        "icon": "Briefcase",
        "display_order": 150,
    },
)


async def seed_spaces(db: AsyncSession) -> int:
    """Insert the missing default spaces; existing slugs keep their values
    (admin edits survive a re-run). Returns the number of inserted rows."""
    existing = {
        slug
        for slug in (
            await db.execute(
                select(CommunitySpace.slug).where(
                    CommunitySpace.slug.in_([s["slug"] for s in DEFAULT_SPACES])
                )
            )
        ).scalars()
    }
    added = 0
    for spec in DEFAULT_SPACES:
        if spec["slug"] in existing:
            continue
        db.add(
            CommunitySpace(
                slug=spec["slug"],
                name=spec["name"],
                category=spec["category"].value,
                description=spec["description"],
                rules=spec["rules"],
                audience=spec["audience"],
                allowed_roles=[r.value for r in spec["allowed_roles"]],
                allowed_post_types=[t.value for t in spec["allowed_post_types"]],
                anonymous_allowed=spec["anonymous_allowed"],
                icon=spec["icon"],
                display_order=spec["display_order"],
            )
        )
        added += 1
    await db.commit()
    return added
