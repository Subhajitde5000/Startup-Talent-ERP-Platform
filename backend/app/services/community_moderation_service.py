"""Step 10d: reports and moderation (D7, D13, D14).

Who may act (D14): a platform admin everywhere, a space moderator in their
own space. A caller who cannot see the target gets the usual 404; one who
can see it but does not moderate the space gets a 403.

- Posts: pin (at most ``COMMUNITY_PIN_MAX`` live pins per space), lock (no
  new comments or edits; helpful votes and bookmarks still work), and
  hide / remove / restore with a reason. ``hidden`` and ``removed`` both
  take the content out of every list for non-moderators; only a platform
  admin can bring back ``removed`` content.
- Comments: hide / remove / restore. ``comment_count`` counts live published
  comments, so it moves by one with a conditional UPDATE on the old status;
  hiding the accepted answer clears the acceptance (as a delete does).
- Members: mute until a time, or ban, with a reason. Both live on the
  member row (deviation 18). A ban also unfollows. Moderators and admins
  cannot be restricted; a moderator must lose the role first.
- Reports (D13): one per reporter and target, never on your own content;
  severity comes from the category. Resolving a report closes every open
  report on the same target, and can hide or remove the target in the same
  transaction.
- D7: a platform admin can reveal an anonymous author, with a reason.

Every moderator / admin action writes an ``activity_events`` row in the same
transaction (AGENTS.md section 4); ``audit_events`` arrives with 15b.
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import func, or_, select, tuple_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import decode_cursor, encode_cursor
from app.core.exceptions import AppException, conflict, forbidden, not_found
from app.models.activity import ActivityEventType
from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunitySpace,
    CommunitySpaceMember,
    ModerationTarget,
    PostStatus,
    ReportCategory,
    ReportSeverity,
    ReportStatus,
    SpaceRole,
    UserReport,
)
from app.models.user import User, UserRole
from app.schemas.community import (
    CommunityAuthor,
    CommunityCommentRead,
    CommunityModerationUpdate,
    CommunityPostRead,
    CommunityReportCreate,
    CommunityReportPage,
    CommunityReportRead,
    CommunityReportResolve,
    CommunityReportTarget,
    CommunityRestrictionPage,
    CommunityRestrictionRead,
    CommunityRestrictionUpdate,
    CommunityRevealRequest,
    CommunitySpaceRef,
    RestrictionKind,
    TargetAction,
)
from app.services import activity_service
from app.services.community_comment_service import bump_comments, comment_read, visible_comment
from app.services.community_post_service import (
    field_error,
    get_post,
    load_authors,
    rate_limit,
    visible_post,
)
from app.services.community_space_service import (
    active_roles,
    aware,
    bump_members,
    membership,
    moderates,
    restriction,
    visible_by_slug,
)

# D13: severity is decided by the server, never by the reporter.
SEVERITY: dict[str, ReportSeverity] = {
    str(ReportCategory.upfront_fee_scam): ReportSeverity.critical,
    str(ReportCategory.pii_harvesting): ReportSeverity.high,
    str(ReportCategory.harassment_abuse): ReportSeverity.high,
    str(ReportCategory.unsolicited_fundraising): ReportSeverity.medium,
    str(ReportCategory.spam_commercial): ReportSeverity.low,
}
EXCERPT_MAX = 280
MUTE_MAX_DAYS = 365
_QUEUE = "community_reports"


# ------------------------------------------------------------------ helpers


async def _require_moderator(db: AsyncSession, user: User, space: CommunitySpace) -> None:
    if not await moderates(db, user, space):
        raise forbidden("Only this space's moderators or a platform admin can do this.")


async def _is_admin(db: AsyncSession, user: User) -> bool:
    return UserRole.admin in await active_roles(db, user.id)


def _audit(
    db: AsyncSession,
    actor: User,
    event_type: ActivityEventType,
    entity_type: str,
    entity_id: uuid.UUID,
    summary: str,
    data: dict[str, Any],
) -> None:
    activity_service.record(
        db,
        event_type=event_type,
        summary=summary,
        actor_id=actor.id,
        entity_type=entity_type,
        entity_id=entity_id,
        data=data,
    )


def _status_reason(status: PostStatus, reason: str | None) -> None:
    if status != PostStatus.published and reason is None:
        raise field_error("reason", "Give a reason to hide or remove content.")


def _check_restore(old: PostStatus, new: PostStatus, is_admin: bool) -> None:
    if old == PostStatus.removed and new != PostStatus.removed and not is_admin:
        raise forbidden("Only a platform admin can bring back removed content.")


async def _moderated_post(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[CommunityPost, CommunitySpace]:
    post, space = await visible_post(db, user, post_id, include_moderated=True)
    await _require_moderator(db, user, space)
    return post, space


# ------------------------------------------------------------------ posts


async def _post_flag(
    db: AsyncSession, user: User, post_id: uuid.UUID, field: str, on: bool
) -> CommunityPostRead:
    """Pin / unpin (``pinned_at``) or lock / unlock (``locked_at``)."""
    post, space = await _moderated_post(db, user, post_id)
    current = getattr(post, field)
    if on == (current is not None):
        return await get_post(db, user, post.id)  # idempotent
    if on and field == "pinned_at":
        if post.status != PostStatus.published:
            raise conflict("Only a published post can be pinned.", code="POST_NOT_PUBLISHED")
        # Lock the space row so two concurrent pins cannot both pass the cap.
        await db.execute(
            select(CommunitySpace.id).where(CommunitySpace.id == space.id).with_for_update()
        )
        pins = (
            await db.execute(
                select(func.count()).where(
                    CommunityPost.space_id == space.id,
                    CommunityPost.pinned_at.is_not(None),
                    CommunityPost.status == PostStatus.published.value,
                    CommunityPost.deleted_at.is_(None),
                )
            )
        ).scalar_one()
        limit = get_settings().COMMUNITY_PIN_MAX
        if pins >= limit:
            raise conflict(
                f"A space can have at most {limit} pinned posts. Unpin one first.",
                code="PIN_LIMIT_REACHED",
            )
    setattr(post, field, datetime.now(UTC) if on else None)
    action = {"pinned_at": ("pin", "unpin"), "locked_at": ("lock", "unlock")}[field][0 if on else 1]
    done = {"pin": "Pinned", "unpin": "Unpinned", "lock": "Locked", "unlock": "Unlocked"}
    _audit(
        db,
        user,
        ActivityEventType.community_post_moderated,
        "community_post",
        post.id,
        f"{done[action]} a post in {space.name}",
        {"action": action, "space_id": str(space.id)},
    )
    await db.commit()
    return await get_post(db, user, post.id)


async def pin(db: AsyncSession, user: User, post_id: uuid.UUID, on: bool) -> CommunityPostRead:
    return await _post_flag(db, user, post_id, "pinned_at", on)


async def lock(db: AsyncSession, user: User, post_id: uuid.UUID, on: bool) -> CommunityPostRead:
    return await _post_flag(db, user, post_id, "locked_at", on)


async def _apply_post_status(
    db: AsyncSession,
    actor: User,
    post: CommunityPost,
    space: CommunitySpace,
    new: PostStatus,
    reason: str | None,
    *,
    via_report: uuid.UUID | None = None,
) -> bool:
    """Stage a status change (caller commits). False when nothing changed."""
    old = PostStatus(post.status)
    if old == new and (new == PostStatus.published or post.removed_reason == reason):
        return False
    _check_restore(old, new, await _is_admin(db, actor))
    post.status = new
    post.removed_reason = None if new == PostStatus.published else reason
    action = {"published": "restore", "hidden": "hide", "removed": "remove"}[str(new)]
    data: dict[str, Any] = {
        "action": action,
        "from": str(old),
        "to": str(new),
        "reason": reason,
        "space_id": str(space.id),
    }
    if via_report is not None:
        data["report_id"] = str(via_report)
    _audit(
        db,
        actor,
        ActivityEventType.community_post_moderated,
        "community_post",
        post.id,
        f"Set a post in {space.name} to {new}",
        data,
    )
    return True


async def set_post_status(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityModerationUpdate
) -> CommunityPostRead:
    _status_reason(payload.status, payload.reason)
    post, space = await _moderated_post(db, user, post_id)
    if await _apply_post_status(db, user, post, space, payload.status, payload.reason):
        await db.commit()
    return await get_post(db, user, post.id)


# ------------------------------------------------------------------ comments


async def _apply_comment_status(
    db: AsyncSession,
    actor: User,
    comment: CommunityComment,
    space: CommunitySpace,
    new: PostStatus,
    reason: str | None,
    *,
    via_report: uuid.UUID | None = None,
) -> bool:
    """Stage a status change and keep ``comment_count`` / the accepted
    answer right (caller commits). False when nothing changed."""
    old = PostStatus(comment.status)
    if old == new and (new == PostStatus.published or comment.removed_reason == reason):
        return False
    _check_restore(old, new, await _is_admin(db, actor))
    result = await db.execute(
        update(CommunityComment)
        .where(CommunityComment.id == comment.id, CommunityComment.status == old.value)
        .values(status=new.value, removed_reason=None if new == PostStatus.published else reason)
    )
    if cast(Any, result).rowcount != 1:
        raise conflict(
            "This comment was changed by someone else. Reload it.", code="CONCURRENT_UPDATE"
        )
    live = comment.deleted_at is None
    if live and old == PostStatus.published and new != PostStatus.published:
        await bump_comments(db, comment.post_id, -1)
        await db.execute(
            update(CommunityPost)
            .where(
                CommunityPost.id == comment.post_id,
                CommunityPost.accepted_comment_id == comment.id,
            )
            .values(accepted_comment_id=None)
        )
    elif live and old != PostStatus.published and new == PostStatus.published:
        await bump_comments(db, comment.post_id, +1)
    action = {"published": "restore", "hidden": "hide", "removed": "remove"}[str(new)]
    data: dict[str, Any] = {
        "action": action,
        "from": str(old),
        "to": str(new),
        "reason": reason,
        "space_id": str(space.id),
        "post_id": str(comment.post_id),
    }
    if via_report is not None:
        data["report_id"] = str(via_report)
    _audit(
        db,
        actor,
        ActivityEventType.community_comment_moderated,
        "community_comment",
        comment.id,
        f"Set a comment in {space.name} to {new}",
        data,
    )
    return True


async def set_comment_status(
    db: AsyncSession, user: User, comment_id: uuid.UUID, payload: CommunityModerationUpdate
) -> CommunityCommentRead:
    _status_reason(payload.status, payload.reason)
    comment, post, space = await visible_comment(db, user, comment_id, include_moderated=True)
    await _require_moderator(db, user, space)
    if await _apply_comment_status(db, user, comment, space, payload.status, payload.reason):
        await db.commit()
    await db.refresh(comment)
    await db.refresh(post)
    return await comment_read(db, user, comment, post, space)


# ------------------------------------------------------------------ members


async def _moderated_space(db: AsyncSession, user: User, slug: str) -> CommunitySpace:
    space = await visible_by_slug(db, slug, await active_roles(db, user.id))
    await _require_moderator(db, user, space)
    return space


async def _restriction_read(
    db: AsyncSession, space: CommunitySpace, target: User, member: CommunitySpaceMember | None
) -> CommunityRestrictionRead:
    author = (await load_authors(db, {target.id}))[target.id]
    return CommunityRestrictionRead(
        space_id=space.id,
        user=author,
        restriction=restriction(member),
        muted_until=member.muted_until if member is not None else None,
        banned_at=member.banned_at if member is not None else None,
        reason=member.restriction_reason if member is not None else None,
        is_following=member is not None and member.is_following,
    )


async def _target_user(db: AsyncSession, user: User, user_id: uuid.UUID) -> User:
    target = await db.get(User, user_id)
    if target is None or target.deleted_at is not None:
        raise not_found("User not found.", code="USER_NOT_FOUND")
    if target.id == user.id:
        raise field_error("user_id", "You cannot restrict yourself.")
    return target


async def restrict(
    db: AsyncSession,
    user: User,
    slug: str,
    user_id: uuid.UUID,
    payload: CommunityRestrictionUpdate,
) -> CommunityRestrictionRead:
    """Mute or ban one user in one space. Re-sending replaces the
    restriction (a mute after a ban turns the ban into a mute)."""
    space = await _moderated_space(db, user, slug)
    target = await _target_user(db, user, user_id)
    if UserRole.admin in await active_roles(db, target.id):
        raise forbidden("A platform admin cannot be muted or banned.")
    now = datetime.now(UTC)
    muted_until: datetime | None = None
    if payload.kind == RestrictionKind.mute:
        if payload.muted_until is None:
            raise field_error("muted_until", "A mute needs an end time.")
        muted_until = aware(payload.muted_until)
        if muted_until <= now:
            raise field_error("muted_until", "The end time must be in the future.")
        if muted_until > now + timedelta(days=MUTE_MAX_DAYS):
            raise field_error(
                "muted_until", f"A mute can last at most {MUTE_MAX_DAYS} days; ban instead."
            )
    elif payload.muted_until is not None:
        raise field_error("muted_until", "Only a mute has an end time.")

    member = await membership(db, space.id, target.id)
    if member is not None and member.role_in_space == SpaceRole.moderator:
        raise conflict(
            "Moderators cannot be muted or banned. A platform admin must remove the "
            "moderator role first.",
            code="TARGET_IS_MODERATOR",
        )
    if member is None:
        member = CommunitySpaceMember(
            space_id=space.id,
            user_id=target.id,
            role_in_space=SpaceRole.member.value,
            is_following=False,
        )
        db.add(member)
        try:
            await db.flush()
        except IntegrityError:
            await db.rollback()
            raise conflict(
                "This membership changed at the same time. Try again.", code="CONCURRENT_UPDATE"
            ) from None
    elif payload.kind == RestrictionKind.ban:
        # A ban also unfollows; the conditional UPDATE keeps member_count exact
        # against a concurrent unfollow.
        result = await db.execute(
            update(CommunitySpaceMember)
            .where(
                CommunitySpaceMember.space_id == space.id,
                CommunitySpaceMember.user_id == target.id,
                CommunitySpaceMember.role_in_space == SpaceRole.member.value,
                CommunitySpaceMember.is_following.is_(True),
            )
            .values(is_following=False)
        )
        if cast(Any, result).rowcount == 1:
            await bump_members(db, space.id, -1)
        await db.refresh(member)
    if payload.kind == RestrictionKind.ban:
        member.banned_at = member.banned_at or now
        member.muted_until = None
    else:
        member.banned_at = None
        member.muted_until = muted_until
    member.restriction_reason = payload.reason
    _audit(
        db,
        user,
        ActivityEventType.community_member_restricted,
        "community_space",
        space.id,
        f"{'Banned' if payload.kind == RestrictionKind.ban else 'Muted'} "
        f"{target.display_name} in {space.name}",
        {
            "user_id": str(target.id),
            "kind": str(payload.kind),
            "muted_until": muted_until.isoformat() if muted_until else None,
            "reason": payload.reason,
        },
    )
    await db.commit()
    await db.refresh(member)
    return await _restriction_read(db, space, target, member)


async def unrestrict(db: AsyncSession, user: User, slug: str, user_id: uuid.UUID) -> None:
    """Lift a mute or ban. Idempotent. The user does not re-follow."""
    space = await _moderated_space(db, user, slug)
    member = await membership(db, space.id, user_id)
    if member is None or (member.banned_at is None and member.muted_until is None):
        return
    if member.is_following:
        member.banned_at = None
        member.muted_until = None
        member.restriction_reason = None
    else:
        await db.delete(member)
    _audit(
        db,
        user,
        ActivityEventType.community_member_unrestricted,
        "community_space",
        space.id,
        f"Lifted a restriction in {space.name}",
        {"user_id": str(user_id)},
    )
    await db.commit()


async def list_restrictions(
    db: AsyncSession, user: User, slug: str, *, limit: int, offset: int
) -> CommunityRestrictionPage:
    """Users currently muted or banned in the space, by name."""
    space = await _moderated_space(db, user, slug)
    M = CommunitySpaceMember
    where = (
        M.space_id == space.id,
        User.deleted_at.is_(None),
        or_(M.banned_at.is_not(None), M.muted_until > datetime.now(UTC)),
    )
    total = (
        await db.execute(
            select(func.count()).select_from(M).join(User, User.id == M.user_id).where(*where)
        )
    ).scalar_one()
    rows = (
        await db.execute(
            select(M, User)
            .join(User, User.id == M.user_id)
            .where(*where)
            .order_by(User.display_name, User.id)
            .limit(limit)
            .offset(offset)
        )
    ).all()
    authors = await load_authors(db, {u.id for _m, u in rows})
    items = [
        CommunityRestrictionRead(
            space_id=space.id,
            user=authors[u.id],
            restriction=restriction(m),
            muted_until=m.muted_until,
            banned_at=m.banned_at,
            reason=m.restriction_reason,
            is_following=m.is_following,
        )
        for m, u in rows
    ]
    return CommunityRestrictionPage(items=items, total=total, limit=limit, offset=offset)


# ------------------------------------------------------------------ reports


async def _report_reads(
    db: AsyncSession, reports: Sequence[UserReport], *, show_reporter: bool
) -> list[CommunityReportRead]:
    """Batch-build reads: spaces, targets, parent posts and authors."""
    if not reports:
        return []
    space_ids = {r.space_id for r in reports if r.space_id is not None}
    spaces = {
        s.id: s
        for s in (
            await db.execute(select(CommunitySpace).where(CommunitySpace.id.in_(space_ids)))
        ).scalars()
    }
    comment_ids = [r.target_id for r in reports if r.target_type == ModerationTarget.comment]
    comments = {
        c.id: c
        for c in (
            await db.execute(select(CommunityComment).where(CommunityComment.id.in_(comment_ids)))
        ).scalars()
    }
    post_ids = {r.target_id for r in reports if r.target_type == ModerationTarget.post}
    post_ids |= {c.post_id for c in comments.values()}
    posts = {
        p.id: p
        for p in (
            await db.execute(select(CommunityPost).where(CommunityPost.id.in_(post_ids)))
        ).scalars()
    }
    targets: dict[uuid.UUID, CommunityPost | CommunityComment] = {**posts, **comments}
    user_ids = {
        t.author_id for t in targets.values() if t.author_id is not None and not t.is_anonymous
    }
    if show_reporter:
        user_ids |= {r.reporter_id for r in reports if r.reporter_id is not None}
    authors = await load_authors(db, user_ids)

    out = []
    for r in reports:
        target = targets.get(r.target_id)
        space = spaces.get(r.space_id) if r.space_id is not None else None
        if target is None or space is None:
            continue  # cannot happen while FKs cascade; never break the queue
        if isinstance(target, CommunityComment):
            post_id, body, title = target.post_id, target.body, None
            parent = posts.get(target.post_id)
            title = parent.title if parent is not None else None
        else:
            post_id, body, title = target.id, target.content, target.title
        deleted = target.deleted_at is not None
        shown = target.author_id is not None and not target.is_anonymous
        out.append(
            CommunityReportRead(
                id=r.id,
                space=CommunitySpaceRef(id=space.id, slug=space.slug, name=space.name),
                category=ReportCategory(r.category),
                severity=ReportSeverity(r.severity),
                status=ReportStatus(r.status),
                description=r.description,
                created_at=r.created_at,
                resolved_at=r.resolved_at,
                target=CommunityReportTarget(
                    type=ModerationTarget(r.target_type),
                    id=r.target_id,
                    post_id=post_id,
                    title=title,
                    excerpt=None if deleted else body[:EXCERPT_MAX],
                    author=authors.get(target.author_id)
                    if shown and target.author_id is not None
                    else None,
                    is_anonymous=target.is_anonymous,
                    status=PostStatus(target.status),
                    is_deleted=deleted,
                ),
                reporter=authors.get(r.reporter_id)
                if show_reporter and r.reporter_id is not None
                else None,
            )
        )
    return out


async def create_report(
    db: AsyncSession, user: User, payload: CommunityReportCreate
) -> CommunityReportRead:
    settings = get_settings()
    await rate_limit(
        user,
        "community_report",
        settings.COMMUNITY_REPORT_LIMIT,
        settings.COMMUNITY_REPORT_WINDOW_SECONDS,
        "You are sending too many reports. Please wait a little.",
    )
    # Only content the reporter can currently see can be reported.
    target: CommunityPost | CommunityComment
    if payload.target_type == ModerationTarget.post:
        target, space = await visible_post(db, user, payload.target_id)
    else:
        target, _post, space = await visible_comment(db, user, payload.target_id)
    if target.author_id == user.id:
        raise field_error("target_id", "You cannot report your own content.")
    exists = (
        await db.execute(
            select(UserReport.id).where(
                UserReport.reporter_id == user.id,
                UserReport.target_type == payload.target_type.value,
                UserReport.target_id == target.id,
            )
        )
    ).scalar_one_or_none()
    already = conflict("You have already reported this.", code="ALREADY_REPORTED")
    if exists is not None:
        raise already
    report = UserReport(
        reporter_id=user.id,
        target_type=payload.target_type.value,
        target_id=target.id,
        space_id=space.id,
        category=payload.category.value,
        severity=SEVERITY[str(payload.category)].value,
        status=ReportStatus.open.value,
        description=payload.description,
    )
    db.add(report)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise already from None
    await db.commit()
    await db.refresh(report)
    (read,) = await _report_reads(db, [report], show_reporter=False)
    return read


async def queue(
    db: AsyncSession,
    user: User,
    *,
    space_slug: str | None,
    status: ReportStatus,
    cursor: str | None,
    limit: int,
) -> CommunityReportPage:
    """Reports in the spaces the caller moderates (admins: every space),
    newest first, keyset-paginated on (created_at, id)."""
    roles = await active_roles(db, user.id)
    space_ids: list[uuid.UUID] | None
    if space_slug is not None:
        space = await visible_by_slug(db, space_slug, roles)
        await _require_moderator(db, user, space)
        space_ids = [space.id]
    elif UserRole.admin in roles:
        space_ids = None
    else:
        space_ids = list(
            (
                await db.execute(
                    select(CommunitySpaceMember.space_id).where(
                        CommunitySpaceMember.user_id == user.id,
                        CommunitySpaceMember.role_in_space == SpaceRole.moderator.value,
                    )
                )
            ).scalars()
        )
        if not space_ids:
            raise forbidden("Only moderators and platform admins can see reports.")
    R = UserReport
    stmt = select(R).where(R.status == status.value)
    if space_ids is not None:
        stmt = stmt.where(R.space_id.in_(space_ids))
    kind = f"{_QUEUE}:{status}"
    if cursor is not None:
        after = decode_cursor(cursor, kind, ("datetime", "uuid"))
        stmt = stmt.where(tuple_(R.created_at, R.id) < tuple(after))
    rows = list(
        (
            await db.execute(stmt.order_by(R.created_at.desc(), R.id.desc()).limit(limit + 1))
        ).scalars()
    )
    more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = encode_cursor(kind, [rows[-1].created_at, rows[-1].id]) if more else None
    return CommunityReportPage(
        items=await _report_reads(db, rows, show_reporter=True), next_cursor=next_cursor
    )


async def resolve(
    db: AsyncSession, user: User, report_id: uuid.UUID, payload: CommunityReportResolve
) -> CommunityReportRead:
    report = await db.get(UserReport, report_id)
    space = await db.get(CommunitySpace, report.space_id) if report and report.space_id else None
    if report is None or space is None or not await moderates(db, user, space):
        raise not_found("Report not found.", code="REPORT_NOT_FOUND")
    if report.status != ReportStatus.open:
        raise conflict("This report is already closed.", code="REPORT_ALREADY_RESOLVED")
    if payload.target_action is not None:
        if payload.status != ReportStatus.actioned:
            raise field_error(
                "target_action", "Only an actioned report can hide or remove its target."
            )
        if payload.reason is None:
            raise field_error("reason", "Give a reason to hide or remove content.")

    acted = False
    if payload.target_action is not None:
        new = (
            PostStatus.hidden if payload.target_action == TargetAction.hide else PostStatus.removed
        )
        target: CommunityPost | CommunityComment | None
        if report.target_type == ModerationTarget.post:
            target = await db.get(CommunityPost, report.target_id)
        else:
            target = await db.get(CommunityComment, report.target_id)
        # Deleted content is already gone; hiding it again changes nothing.
        # Hiding never downgrades removed content.
        if (
            target is not None
            and target.deleted_at is None
            and not (target.status == PostStatus.removed and new == PostStatus.hidden)
        ):
            if isinstance(target, CommunityPost):
                acted = await _apply_post_status(
                    db, user, target, space, new, payload.reason, via_report=report.id
                )
            else:
                acted = await _apply_comment_status(
                    db, user, target, space, new, payload.reason, via_report=report.id
                )

    now = datetime.now(UTC)
    result = await db.execute(
        update(UserReport)
        .where(
            UserReport.target_type == report.target_type,
            UserReport.target_id == report.target_id,
            UserReport.status == ReportStatus.open.value,
        )
        .values(status=payload.status.value, resolved_at=now, resolved_by=user.id)
    )
    closed = cast(Any, result).rowcount
    _audit(
        db,
        user,
        ActivityEventType.community_report_resolved,
        "user_report",
        report.id,
        f"Closed {closed} report(s) in {space.name} as {payload.status}",
        {
            "status": str(payload.status),
            "target_type": str(report.target_type),
            "target_id": str(report.target_id),
            "target_action": str(payload.target_action) if payload.target_action else None,
            "target_changed": acted,
            "closed": closed,
            "reason": payload.reason,
        },
    )
    await db.commit()
    await db.refresh(report)
    (read,) = await _report_reads(db, [report], show_reporter=True)
    return read


# ------------------------------------------------------------------ D7


async def reveal_author(
    db: AsyncSession,
    admin: User,
    target_type: ModerationTarget,
    target_id: uuid.UUID,
    payload: CommunityRevealRequest,
) -> CommunityAuthor:
    """Platform admin only (router). Works on any status, deleted included,
    because investigations often start after the author deleted the content."""
    target: CommunityPost | CommunityComment | None
    if target_type == ModerationTarget.post:
        target = await db.get(CommunityPost, target_id)
        missing = not_found("Post not found.", code="POST_NOT_FOUND")
    else:
        target = await db.get(CommunityComment, target_id)
        missing = not_found("Comment not found.", code="COMMENT_NOT_FOUND")
    if target is None:
        raise missing
    if not target.is_anonymous:
        raise conflict("This content is not anonymous.", code="NOT_ANONYMOUS")
    author = (
        (await load_authors(db, {target.author_id})).get(target.author_id)
        if target.author_id is not None
        else None
    )
    if author is None:
        raise AppException("AUTHOR_UNAVAILABLE", "The author's account no longer exists.", 404)
    _audit(
        db,
        admin,
        ActivityEventType.community_author_revealed,
        f"community_{target_type}",
        target.id,
        f"Revealed the author of an anonymous {target_type}",
        {"author_id": str(author.id), "reason": payload.reason},
    )
    await db.commit()
    return author
