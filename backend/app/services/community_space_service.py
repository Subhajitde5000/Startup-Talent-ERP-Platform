"""Step 10a: community spaces and membership.

Access rule (D4): a space is visible to a user when ``allowed_roles`` is
empty or shares a role with the user's active platform roles; a platform
admin sees every space. A space the caller cannot see is a 404 everywhere,
by slug or by id, so role lounges do not leak through the API.

Joining a space is FOLLOWING it: it drives the "Following" feed and
``member_count``, and never grants access. ``member_count`` is changed only
by atomic UPDATEs in the same transaction as the membership row, and only
when a row was really inserted or deleted, so repeated or concurrent
joins/leaves cannot drift the counter.

10d: the membership row also carries moderation state (mute / ban), so
following is the ``is_following`` flag. Unfollowing deletes an unrestricted
row but only clears the flag on a restricted one, so a ban survives it; a
banned user cannot follow again. ``member_count`` counts following rows.

Spaces are a small admin-curated table, so the list loads the non-archived
rows and applies the role rule in Python (the role lists are JSON, see the
model). Space admin actions are audited (AGENTS.md section 4).
"""

import uuid
from datetime import UTC, datetime
from typing import Any, cast

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppException, conflict, forbidden, not_found, rate_limited
from app.core.exceptions import validation_error as _validation_error
from app.models.activity import ActivityEventType
from app.models.community import (
    CommunityPostType,
    CommunitySpace,
    CommunitySpaceMember,
    SpaceCategory,
    SpaceRole,
)
from app.models.user import AccountStatus, User, UserRole, UserRoleRow
from app.schemas.community import (
    CommunityModeratorRead,
    CommunitySpaceCreate,
    CommunitySpacePage,
    CommunitySpaceRead,
    CommunitySpaceUpdate,
)
from app.services import activity_service, rate_limiter

_NOT_NULL_FIELDS = (
    "name",
    "category",
    "rules",
    "allowed_roles",
    "allowed_post_types",
    "anonymous_allowed",
    "display_order",
    "is_archived",
)


# ------------------------------------------------------------------ helpers


async def active_roles(db: AsyncSession, user_id: uuid.UUID) -> set[UserRole]:
    """The user's current (unrevoked) platform roles."""
    rows = (
        await db.execute(
            select(UserRoleRow.role).where(
                UserRoleRow.user_id == user_id, UserRoleRow.revoked_at.is_(None)
            )
        )
    ).scalars()
    return {UserRole(r) for r in rows}


def can_access(space: CommunitySpace, roles: set[UserRole]) -> bool:
    """D4: empty ``allowed_roles`` = every role; admins see every space."""
    if UserRole.admin in roles or not space.allowed_roles:
        return True
    return bool(roles & {UserRole(r) for r in space.allowed_roles})


def aware(value: datetime) -> datetime:
    """SQLite returns naive datetimes; every stored value is UTC."""
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def restriction(member: CommunitySpaceMember | None) -> str | None:
    """``banned`` / ``muted`` while a 10d restriction is in force, else None."""
    if member is None:
        return None
    if member.banned_at is not None:
        return "banned"
    if member.muted_until is not None and aware(member.muted_until) > datetime.now(UTC):
        return "muted"
    return None


def can_post(user: User, space: CommunitySpace, member: CommunitySpaceMember | None = None) -> bool:
    """D4: posting needs an active account, a verified email and a live
    space; 10d adds: not muted or banned in the space (pass the caller's
    membership row, or None when they have none)."""
    return (
        user.status == AccountStatus.active
        and user.email_verified_at is not None
        and not space.is_archived
        and restriction(member) is None
    )


async def require_writer(db: AsyncSession, user: User, space: CommunitySpace) -> None:
    """Raise unless ``user`` may write in ``space`` (posts, comments, helpful
    votes): 409 archived, 403 inactive/unverified, 403 banned or muted."""
    if space.is_archived:
        raise conflict("This space is archived.", code="SPACE_ARCHIVED")
    if user.status != AccountStatus.active or user.email_verified_at is None:
        raise forbidden("Posting needs an active account with a verified email.")
    member = await membership(db, space.id, user.id)
    state = restriction(member)
    if state == "banned":
        raise AppException("BANNED_FROM_SPACE", "You are banned from this space.", 403)
    if state == "muted" and member is not None and member.muted_until is not None:
        raise AppException(
            "MUTED_IN_SPACE",
            "You are muted in this space.",
            403,
            {"muted_until": aware(member.muted_until).isoformat()},
        )


async def moderates(db: AsyncSession, user: User, space: CommunitySpace) -> bool:
    """D14: a platform admin moderates every space; a moderator their own."""
    if UserRole.admin in await active_roles(db, user.id):
        return True
    member = await membership(db, space.id, user.id)
    return member is not None and member.role_in_space == SpaceRole.moderator


def _field_error(field: str, msg: str, where: str = "body") -> Exception:
    return _validation_error(
        msg, details=[{"loc": [where, field], "msg": msg, "type": "value_error"}]
    )


async def _rate_limit_join(user: User) -> None:
    settings = get_settings()
    if not await rate_limiter.rate_limiter.check(
        f"community_join:user:{user.id}",
        settings.COMMUNITY_JOIN_LIMIT,
        settings.COMMUNITY_JOIN_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many join or leave requests. Please slow down.")


async def _by_slug(db: AsyncSession, slug: str) -> CommunitySpace | None:
    return (
        await db.execute(
            select(CommunitySpace).where(func.lower(CommunitySpace.slug) == slug.lower())
        )
    ).scalar_one_or_none()


async def visible_by_slug(db: AsyncSession, slug: str, roles: set[UserRole]) -> CommunitySpace:
    """The space if ``roles`` can see it; 404 otherwise (also used by 10b)."""
    space = await _by_slug(db, slug)
    if space is None or not can_access(space, roles):
        raise not_found("Space not found.", code="SPACE_NOT_FOUND")
    return space


async def _by_id(db: AsyncSession, space_id: uuid.UUID) -> CommunitySpace:
    space = await db.get(CommunitySpace, space_id)
    if space is None:
        raise not_found("Space not found.", code="SPACE_NOT_FOUND")
    return space


async def membership(
    db: AsyncSession, space_id: uuid.UUID, user_id: uuid.UUID
) -> CommunitySpaceMember | None:
    """The caller's follow/moderator row in a space, if any (also used by 10b)."""
    return await db.get(CommunitySpaceMember, (space_id, user_id))


async def _memberships(
    db: AsyncSession, user_id: uuid.UUID, space_ids: list[uuid.UUID]
) -> dict[uuid.UUID, CommunitySpaceMember]:
    if not space_ids:
        return {}
    rows = (
        await db.execute(
            select(CommunitySpaceMember).where(
                CommunitySpaceMember.user_id == user_id,
                CommunitySpaceMember.space_id.in_(space_ids),
            )
        )
    ).scalars()
    return {m.space_id: m for m in rows}


async def memberships_for(
    db: AsyncSession, user_id: uuid.UUID, space_ids: list[uuid.UUID]
) -> dict[uuid.UUID, CommunitySpaceMember]:
    """The user's membership rows in the given spaces (also used by 10b-10d)."""
    return await _memberships(db, user_id, space_ids)


def _following(member: CommunitySpaceMember | None) -> bool:
    return member is not None and member.is_following


def _read(
    space: CommunitySpace, user: User, member: CommunitySpaceMember | None
) -> CommunitySpaceRead:
    role = SpaceRole(member.role_in_space) if member is not None and member.is_following else None
    return CommunitySpaceRead(
        id=space.id,
        slug=space.slug,
        name=space.name,
        category=SpaceCategory(space.category),
        description=space.description,
        rules=list(space.rules),
        audience=space.audience,
        allowed_roles=[UserRole(r) for r in space.allowed_roles],
        allowed_post_types=[CommunityPostType(t) for t in space.allowed_post_types],
        anonymous_allowed=space.anonymous_allowed,
        icon=space.icon,
        member_count=space.member_count,
        is_archived=space.is_archived,
        display_order=space.display_order,
        created_at=space.created_at,
        updated_at=space.updated_at,
        is_joined=role is not None,
        my_role=role,
        can_post=can_post(user, space, member),
        restriction=restriction(member),
    )


def _locked(space: CommunitySpace) -> CommunitySpaceRead:
    """A space the caller cannot enter, as the UI's locked lounge row: name,
    audience and roles only. Everything else is withheld."""
    return CommunitySpaceRead(
        id=space.id,
        slug=space.slug,
        name=space.name,
        category=SpaceCategory(space.category),
        description=None,
        rules=[],
        audience=space.audience,
        allowed_roles=[UserRole(r) for r in space.allowed_roles],
        allowed_post_types=[],
        anonymous_allowed=False,
        icon=space.icon,
        member_count=None,
        is_archived=space.is_archived,
        display_order=space.display_order,
        created_at=space.created_at,
        updated_at=space.updated_at,
        can_access=False,
        is_joined=False,
        my_role=None,
        can_post=False,
        restriction=None,
    )


async def bump_members(db: AsyncSession, space_id: uuid.UUID, delta: int) -> None:
    stmt = update(CommunitySpace).where(CommunitySpace.id == space_id)
    if delta < 0:
        stmt = stmt.where(CommunitySpace.member_count > 0)
    await db.execute(stmt.values(member_count=CommunitySpace.member_count + delta))


def _audit(
    db: AsyncSession,
    actor: User,
    event_type: ActivityEventType,
    space: CommunitySpace,
    summary: str,
    data: dict | None = None,
) -> None:
    activity_service.record(
        db,
        event_type=event_type,
        summary=summary,
        actor_id=actor.id,
        entity_type="community_space",
        entity_id=space.id,
        data=data,
    )


# ------------------------------------------------------------------ reads


async def list_spaces(
    db: AsyncSession,
    user: User,
    *,
    category: SpaceCategory | None,
    joined: bool | None,
    include_archived: bool,
    limit: int,
    offset: int,
    include_locked: bool = False,
) -> CommunitySpacePage:
    roles = await active_roles(db, user.id)
    if include_archived and UserRole.admin not in roles:
        raise forbidden("Only a platform admin can list archived spaces.")
    stmt = select(CommunitySpace).order_by(CommunitySpace.display_order, CommunitySpace.name)
    if not include_archived:
        stmt = stmt.where(CommunitySpace.is_archived.is_(False))
    if category is not None:
        stmt = stmt.where(CommunitySpace.category == category.value)
    rows = list((await db.execute(stmt)).scalars())
    # include_locked keeps spaces outside the caller's roles in their usual
    # order, as locked entries (never followed, so joined=true drops them).
    visible = [s for s in rows if include_locked or can_access(s, roles)]
    mine = await _memberships(db, user.id, [s.id for s in visible if can_access(s, roles)])
    if joined is not None:
        visible = [s for s in visible if _following(mine.get(s.id)) is joined]
    page = visible[offset : offset + limit]
    return CommunitySpacePage(
        items=[
            _read(s, user, mine.get(s.id)) if can_access(s, roles) else _locked(s) for s in page
        ],
        total=len(visible),
        limit=limit,
        offset=offset,
    )


async def get_space(db: AsyncSession, user: User, slug: str) -> CommunitySpaceRead:
    space = await visible_by_slug(db, slug, await active_roles(db, user.id))
    member = await membership(db, space.id, user.id)
    return _read(space, user, member)


# ------------------------------------------------------------------ follow


async def join(db: AsyncSession, user: User, slug: str) -> CommunitySpaceRead:
    """Follow a space. Idempotent: joining twice keeps one row and one count."""
    await _rate_limit_join(user)
    space = await visible_by_slug(db, slug, await active_roles(db, user.id))
    # D4 / PROGRESS 10a: following needs an active account with a verified
    # email (unfollowing does not). Found missing while wiring the frontend.
    if user.status != AccountStatus.active or user.email_verified_at is None:
        raise forbidden("Following a space needs an active account with a verified email.")
    member = await membership(db, space.id, user.id)
    if member is not None and member.banned_at is not None:
        raise AppException("BANNED_FROM_SPACE", "You are banned from this space.", 403)
    if not _following(member) and space.is_archived:
        raise conflict("This space is archived.", code="SPACE_ARCHIVED")
    if member is None:
        db.add(CommunitySpaceMember(space_id=space.id, user_id=user.id))
        try:
            await db.flush()
        except IntegrityError:
            # A concurrent join by the same user won the insert; it also
            # bumped the counter, so this request changes nothing.
            await db.rollback()
            await db.refresh(user)
        else:
            await bump_members(db, space.id, +1)
            await db.commit()
    elif not member.is_following:
        # A restricted (muted) row that stopped following: follow again.
        result = await db.execute(
            update(CommunitySpaceMember)
            .where(
                CommunitySpaceMember.space_id == space.id,
                CommunitySpaceMember.user_id == user.id,
                CommunitySpaceMember.is_following.is_(False),
            )
            .values(is_following=True)
        )
        if cast(Any, result).rowcount == 1:
            await bump_members(db, space.id, +1)
        await db.commit()
    await db.refresh(space)
    member = await membership(db, space.id, user.id)
    if member is not None:
        await db.refresh(member)
    return _read(space, user, member)


async def leave(db: AsyncSession, user: User, slug: str) -> None:
    """Unfollow. Idempotent; works even after the user lost access, so a
    stale follow can always be removed. Moderators must be revoked first."""
    await _rate_limit_join(user)
    space = await _by_slug(db, slug)
    if space is None:
        raise not_found("Space not found.", code="SPACE_NOT_FOUND")
    member = await membership(db, space.id, user.id)
    if member is None or not member.is_following:
        if not can_access(space, await active_roles(db, user.id)):
            raise not_found("Space not found.", code="SPACE_NOT_FOUND")
        return
    if member.role_in_space == SpaceRole.moderator:
        raise conflict(
            "Moderators cannot leave a space. Ask a platform admin to remove the moderator role.",
            code="MODERATOR_CANNOT_LEAVE",
        )
    # An unrestricted row is deleted; a restricted one only stops following,
    # so the mute/ban survives. Each branch is one conditional statement.
    now = datetime.now(UTC)
    where = (
        CommunitySpaceMember.space_id == space.id,
        CommunitySpaceMember.user_id == user.id,
        CommunitySpaceMember.role_in_space == SpaceRole.member.value,
        CommunitySpaceMember.is_following.is_(True),
    )
    # "fetch": the database decides the mute comparison (SQLite hands back
    # naive datetimes, which Python cannot compare with ``now``).
    result = await db.execute(
        delete(CommunitySpaceMember)
        .where(
            *where,
            CommunitySpaceMember.banned_at.is_(None),
            or_(
                CommunitySpaceMember.muted_until.is_(None),
                CommunitySpaceMember.muted_until <= now,
            ),
        )
        .execution_options(synchronize_session="fetch")
    )
    changed = cast(Any, result).rowcount == 1
    if not changed:
        result = await db.execute(
            update(CommunitySpaceMember).where(*where).values(is_following=False)
        )
        changed = cast(Any, result).rowcount == 1
    if changed:
        await bump_members(db, space.id, -1)
    await db.commit()


# ------------------------------------------------------------------ admin


async def create_space(
    db: AsyncSession, admin: User, payload: CommunitySpaceCreate
) -> CommunitySpaceRead:
    if await _by_slug(db, payload.slug) is not None:
        raise conflict("A space with this slug already exists.", code="SLUG_TAKEN")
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
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise conflict("A space with this slug already exists.", code="SLUG_TAKEN") from None
    _audit(
        db,
        admin,
        ActivityEventType.community_space_created,
        space,
        f"Created community space {space.name}",
        {"slug": space.slug},
    )
    await db.commit()
    await db.refresh(space)
    return _read(space, admin, None)


async def update_space(
    db: AsyncSession, admin: User, space_id: uuid.UUID, payload: CommunitySpaceUpdate
) -> CommunitySpaceRead:
    space = await _by_id(db, space_id)
    changes = payload.model_dump(exclude_unset=True)
    for field in _NOT_NULL_FIELDS:
        if field in changes and changes[field] is None:
            raise _field_error(field, "This field cannot be null.")
    for field, value in changes.items():
        if field in ("allowed_roles", "allowed_post_types"):
            value = [v.value for v in value]
        elif field == "category":
            value = value.value
        setattr(space, field, value)
    if changes:
        _audit(
            db,
            admin,
            ActivityEventType.community_space_updated,
            space,
            f"Updated community space {space.name}",
            {"fields": sorted(changes)},
        )
        await db.commit()
        await db.refresh(space)
    member = await membership(db, space.id, admin.id)
    return _read(space, admin, member)


async def grant_moderator(
    db: AsyncSession, admin: User, space_id: uuid.UUID, user_id: uuid.UUID
) -> CommunityModeratorRead:
    """Make a user a moderator of one space. The target must be an active,
    verified user who can see the space; they also start following it."""
    space = await _by_id(db, space_id)
    target = await db.get(User, user_id)
    if target is None or target.deleted_at is not None:
        raise not_found("User not found.", code="USER_NOT_FOUND")
    if target.status != AccountStatus.active or target.email_verified_at is None:
        raise _field_error("user_id", "Only an active, verified user can moderate.", "path")
    if not can_access(space, await active_roles(db, target.id)):
        raise _field_error("user_id", "This user cannot access the space.", "path")
    member = await membership(db, space.id, target.id)
    if restriction(member) is not None:
        raise _field_error("user_id", "A muted or banned user cannot moderate.", "path")
    if member is None or member.role_in_space != SpaceRole.moderator:
        if member is not None and not member.is_following:
            member.is_following = True
            await bump_members(db, space.id, +1)
        if member is None:
            member = CommunitySpaceMember(
                space_id=space.id, user_id=target.id, role_in_space=SpaceRole.moderator.value
            )
            db.add(member)
            await db.flush()
            await bump_members(db, space.id, +1)
        else:
            member.role_in_space = SpaceRole.moderator
        _audit(
            db,
            admin,
            ActivityEventType.community_moderator_granted,
            space,
            f"Made {target.display_name} a moderator of {space.name}",
            {"user_id": str(target.id)},
        )
        await db.commit()
        await db.refresh(member)
    return CommunityModeratorRead(
        space_id=space.id,
        user_id=target.id,
        display_name=target.display_name,
        role_in_space=SpaceRole(member.role_in_space),
        joined_at=member.joined_at,
    )


async def revoke_moderator(
    db: AsyncSession, admin: User, space_id: uuid.UUID, user_id: uuid.UUID
) -> None:
    """Back to a plain follower; the follow itself is kept."""
    space = await _by_id(db, space_id)
    member = await membership(db, space.id, user_id)
    if member is None or member.role_in_space != SpaceRole.moderator:
        raise not_found("This user is not a moderator of the space.", code="NOT_A_MODERATOR")
    member.role_in_space = SpaceRole.member
    _audit(
        db,
        admin,
        ActivityEventType.community_moderator_revoked,
        space,
        f"Removed a moderator from {space.name}",
        {"user_id": str(user_id)},
    )
    await db.commit()
