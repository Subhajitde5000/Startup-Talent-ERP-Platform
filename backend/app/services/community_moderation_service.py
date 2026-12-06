"""Community moderation (Step 10h).

Space moderators and hosts (member app):
- hide and restore posts and comments in their own spaces, with a reason
  (3-500 characters) the author sees. Not their own content (409
  ``SELF_ACTION``), not content admin staff hid (409 ``ADMIN_HIDDEN``) and
  not content removed by a 15e decision (409 ``INVALID_STATE``; that goes
  through appeals). Allowed in archived spaces (clean-up). Each change is
  audited as the member (actor role ``member``, source ``app``).
- read the Reported tab of their space: posts and comments with an active
  15e case (user reports or the content scan), with report counts per
  category, the scan rule names and the highest severity. Never who
  reported, report texts or staff notes.

Admin staff (console):
- support and above: the reported list across spaces; hide / restore /
  pin / unpin / lock / unlock posts and hide / restore comments (their hide
  also takes over a space moderator's); mute and unmute members.
- analyst and above: read mutes.
- manager and above: reveal who wrote a post or comment (20 per hour,
  audited as ``community.author.revealed``, category sensitive access).

Removal with an appealable decision is the 15e resolve (``removed``); this
module only hides. Hiding unpins a post; a hidden comment is taken off the
post's ``comment_count`` and put back when restored. Restoring returns to
``flagged`` while a scan case is still open, else ``published``.

Mutes: one active mute per member (1 hour to 30 days), platform-wide in the
community. A muted member cannot post, comment, edit, vote, join spaces or
moderate (403 ``COMMUNITY_MUTED``); a ban is the 15c account suspension.
"""

import uuid
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.cursor import decode_cursor, encode_cursor, keyset_filter
from app.core.exceptions import (
    ADMIN_HIDDEN,
    ALREADY_MUTED,
    INVALID_STATE,
    SELF_ACTION,
    AppException,
    conflict,
    forbidden,
    not_found,
    rate_limited,
    validation_error,
)
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import (
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityMute,
    CommunityPost,
    CommunitySpace,
    ModeratedVia,
    ModerationScan,
    PostStatus,
    ScanVerdict,
)
from app.models.moderation import (
    ACTIVE_STATUSES,
    SEVERITY_RANK,
    CaseStatus,
    ModerationCase,
    ModerationTarget,
    ReportCategory,
    SeverityLevel,
    UserReport,
)
from app.models.user import AccountStatus, User
from app.schemas.community import (
    AdminCommentModeration,
    AdminModerationState,
    AdminPostModeration,
    AdminReportedItem,
    AdminReportedPage,
    AuthorLookupCreate,
    AuthorLookupResult,
    CategoryCount,
    CommentRead,
    ModerationReason,
    MuteCreate,
    MutePage,
    MutePerson,
    MuteRead,
    PostRead,
    ReportedItem,
    ReportedPage,
    SpaceRef,
)
from app.services import audit_service
from app.services import community_access as access
from app.services.admin_staff_service import write_guard
from app.services.auth_service import require_verified
from app.services.community_comment_service import build_comments
from app.services.community_post_service import (
    PERM_SPACE_STAFF,
    build_posts,
    check_pin_slot,
)
from app.services.rate_limiter import rate_limiter

PERM_MODERATE = "community.moderate"
PERM_MUTES_READ = "community.mutes.read"
PERM_REVEAL = "community.authors.reveal"

PREVIEW = 280
MUTE_MIN = timedelta(hours=1)
MUTE_MAX = timedelta(days=30)
# Clock skew allowance for "1 hour from now" / "30 days from now".
MUTE_SLACK = timedelta(minutes=5)

_ACTIVE = [s.value for s in ACTIVE_STATUSES]
_TARGET_AUDIT = {
    "post": AuditTargetType.community_post,
    "comment": AuditTargetType.community_comment,
}

Row = CommunityPost | CommunityComment
Kind = Literal["post", "comment"]


def _clip(text: str | None) -> str | None:
    if not text:
        return None
    text = text.strip()
    return text if len(text) <= PREVIEW else text[: PREVIEW - 1] + "…"


def _state(row: Row) -> dict[str, Any]:
    out: dict[str, Any] = {
        "status": row.status,
        "removed_reason": row.removed_reason,
        "moderated_via": row.moderated_via,
    }
    if isinstance(row, CommunityPost):
        out["pinned_at"] = row.pinned_at
        out["locked_at"] = row.locked_at
    return out


# ------------------------------------------------------------------ loading


async def _post_row(db: AsyncSession, post_id: uuid.UUID, *, lock: bool = True) -> CommunityPost:
    stmt = select(CommunityPost).where(
        CommunityPost.id == post_id, CommunityPost.deleted_at.is_(None)
    )
    if lock:
        stmt = stmt.with_for_update()
    post = (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one_or_none()
    if post is None:
        raise access.post_not_found()
    return post


async def _comment_row(
    db: AsyncSession, comment_id: uuid.UUID, *, lock: bool = True
) -> tuple[CommunityComment, CommunityPost]:
    stmt = select(CommunityComment).where(
        CommunityComment.id == comment_id, CommunityComment.deleted_at.is_(None)
    )
    if lock:
        stmt = stmt.with_for_update()
    c = (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one_or_none()
    if c is None:
        raise access.comment_not_found()
    post = await db.get(CommunityPost, c.post_id)
    if post is None or post.deleted_at is not None:
        raise access.comment_not_found()
    return c, post


# ------------------------------------------------------------------ space staff


@dataclass
class _StaffTarget:
    who: access.Viewer
    space: CommunitySpace
    post: CommunityPost
    comment: CommunityComment | None

    @property
    def row(self) -> Row:
        return self.comment if self.comment is not None else self.post


async def _staff_target(
    db: AsyncSession, user: User, *, post_id: uuid.UUID | None, comment_id: uuid.UUID | None
) -> _StaffTarget:
    """The post or comment, for a moderator or host of its space. Someone
    who cannot read it gets the same 404 as for an unknown id; a reader who
    is not space staff gets 403."""
    await require_verified(user)
    who = await access.viewer(db, user)
    comment = None
    if comment_id is not None:
        comment, post = await _comment_row(db, comment_id)
    else:
        assert post_id is not None
        post = await _post_row(db, post_id)
    space = await db.get(CommunitySpace, post.space_id)
    if space is None or not access.can_enter(space, who.roles):
        raise access.comment_not_found() if comment is not None else access.post_not_found()
    staff = access.is_space_staff(await access.space_role(db, space.id, user.id))
    if not staff:
        row: Row = comment if comment is not None else post
        readable = row.status in VISIBLE_STATUSES and post.status in VISIBLE_STATUSES
        if not readable and row.author_id != user.id:
            raise access.comment_not_found() if comment is not None else access.post_not_found()
        raise forbidden("Only this space's moderators and hosts can do this.")
    await access.require_not_muted(db, user)
    return _StaffTarget(who, space, post, comment)


def _guard_space_change(row: Row, user_id: uuid.UUID, *, hiding: bool) -> bool:
    """Whether a space moderator's hide / restore changes anything; raises
    for the cases they may not touch."""
    if row.author_id is not None and row.author_id == user_id:
        raise conflict("You cannot moderate your own post or comment.", SELF_ACTION)
    if row.status == PostStatus.removed:
        raise conflict(
            "This was removed by a trust and safety decision and can only change on appeal.",
            INVALID_STATE,
        )
    hidden = row.status == PostStatus.hidden
    if hidden and row.moderated_via != ModeratedVia.space:
        raise conflict("This was hidden by the Forma team; only they can change it.", ADMIN_HIDDEN)
    return hiding != hidden


async def _audit_member(
    db: AsyncSession,
    user: User,
    action: AuditAction,
    kind: Kind,
    row: Row,
    *,
    reason: str | None,
    before: dict[str, Any],
) -> None:
    await audit_service.record(
        db,
        audit_service.actor_for_member_app(user.id),
        action,
        permission=PERM_SPACE_STAFF,
        target_type=_TARGET_AUDIT[kind],
        target_id=row.id,
        target_field="status",
        reason=reason,
        before=before,
        after=_state(row),
    )


async def _space_set_hidden(
    t: _StaffTarget, db: AsyncSession, user: User, reason: str | None, *, hide: bool
) -> None:
    kind: Kind = "comment" if t.comment is not None else "post"
    row = t.row
    if not _guard_space_change(row, user.id, hiding=hide):
        return
    before = _state(row)
    if hide:
        await access.apply_status(
            db, row, PostStatus.hidden, reason=reason, by=user.id, via=ModeratedVia.space
        )
    else:
        status = await access.restored_status(db, kind, row.id)
        await access.apply_status(db, row, status, reason=None, by=user.id, via=ModeratedVia.space)
    action = {
        ("post", True): AuditAction.community_post_hidden,
        ("post", False): AuditAction.community_post_unhidden,
        ("comment", True): AuditAction.community_comment_hidden,
        ("comment", False): AuditAction.community_comment_unhidden,
    }[(kind, hide)]
    await _audit_member(db, user, action, kind, row, reason=reason, before=before)
    await db.commit()


async def _post_read(db: AsyncSession, t: _StaffTarget) -> PostRead:
    return (await build_posts(db, t.who, [t.post], detail=True))[0]


async def _comment_read(db: AsyncSession, t: _StaffTarget) -> CommentRead:
    assert t.comment is not None
    return (
        await build_comments(
            db,
            t.who,
            [t.comment],
            accepted_id=t.post.accepted_comment_id,
            writable=t.post.locked_at is None and not t.space.is_archived,
            staff=True,
        )
    )[0]


async def hide_post(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: ModerationReason
) -> PostRead:
    t = await _staff_target(db, user, post_id=post_id, comment_id=None)
    await _space_set_hidden(t, db, user, payload.reason, hide=True)
    return await _post_read(db, t)


async def unhide_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> PostRead:
    t = await _staff_target(db, user, post_id=post_id, comment_id=None)
    await _space_set_hidden(t, db, user, None, hide=False)
    return await _post_read(db, t)


async def hide_comment(
    db: AsyncSession, user: User, comment_id: uuid.UUID, payload: ModerationReason
) -> CommentRead:
    t = await _staff_target(db, user, post_id=None, comment_id=comment_id)
    await _space_set_hidden(t, db, user, payload.reason, hide=True)
    return await _comment_read(db, t)


async def unhide_comment(db: AsyncSession, user: User, comment_id: uuid.UUID) -> CommentRead:
    t = await _staff_target(db, user, post_id=None, comment_id=comment_id)
    await _space_set_hidden(t, db, user, None, hide=False)
    return await _comment_read(db, t)


# ------------------------------------------------------------------ reported lists


def _in_scope(space_id: uuid.UUID | None, target_type: Kind | None) -> ColumnElement[bool]:
    """Active cases about live posts / comments (of one space)."""
    posts = select(CommunityPost.id).where(CommunityPost.deleted_at.is_(None))
    comments = (
        select(CommunityComment.id)
        .join(CommunityPost, CommunityPost.id == CommunityComment.post_id)
        .where(CommunityComment.deleted_at.is_(None), CommunityPost.deleted_at.is_(None))
    )
    if space_id is not None:
        posts = posts.where(CommunityPost.space_id == space_id)
        comments = comments.where(CommunityPost.space_id == space_id)
    parts: list[ColumnElement[bool]] = []
    if target_type in (None, "post"):
        parts.append(
            and_(
                ModerationCase.subject_type == ModerationTarget.post,
                ModerationCase.subject_id.in_(posts),
            )
        )
    if target_type in (None, "comment"):
        parts.append(
            and_(
                ModerationCase.subject_type == ModerationTarget.comment,
                ModerationCase.subject_id.in_(comments),
            )
        )
    return and_(ModerationCase.status.in_(_ACTIVE), or_(*parts))


_LAST = func.max(ModerationCase.updated_at)


def _grouped(scope: ColumnElement[bool]) -> Any:
    return (
        select(
            ModerationCase.subject_type,
            ModerationCase.subject_id,
            _LAST.label("last_activity"),
            func.min(ModerationCase.created_at).label("first_flagged"),
        )
        .where(scope)
        .group_by(ModerationCase.subject_type, ModerationCase.subject_id)
    )


async def _build_reported(
    db: AsyncSession, groups: Sequence[Any], *, admin: bool
) -> list[dict[str, Any]]:
    if not groups:
        return []
    keys = [(str(g.subject_type), g.subject_id) for g in groups]
    post_ids = {sid for t, sid in keys if t == "post"}
    comment_ids = {sid for t, sid in keys if t == "comment"}
    comments = (
        {
            c.id: c
            for c in (
                await db.execute(
                    select(CommunityComment).where(CommunityComment.id.in_(comment_ids))
                )
            ).scalars()
        }
        if comment_ids
        else {}
    )
    post_ids |= {c.post_id for c in comments.values()}
    posts = {
        p.id: p
        for p in (
            await db.execute(select(CommunityPost).where(CommunityPost.id.in_(post_ids)))
        ).scalars()
    }
    spaces = {
        s.id: s
        for s in (
            await db.execute(
                select(CommunitySpace).where(
                    CommunitySpace.id.in_({p.space_id for p in posts.values()})
                )
            )
        ).scalars()
    }
    subject_ids = [sid for _, sid in keys]
    cases: dict[tuple[str, uuid.UUID], list[ModerationCase]] = defaultdict(list)
    for c in (
        await db.execute(
            select(ModerationCase).where(
                ModerationCase.subject_id.in_(subject_ids), ModerationCase.status.in_(_ACTIVE)
            )
        )
    ).scalars():
        cases[(str(c.subject_type), c.subject_id)].append(c)
    categories: dict[tuple[str, uuid.UUID], Counter[str]] = defaultdict(Counter)
    for ttype, tid, category, n in (
        await db.execute(
            select(UserReport.target_type, UserReport.target_id, UserReport.category, func.count())
            .where(UserReport.target_id.in_(subject_ids), UserReport.status == CaseStatus.open)
            .group_by(UserReport.target_type, UserReport.target_id, UserReport.category)
        )
    ).all():
        categories[(str(ttype), tid)][str(category)] += int(n)
    rules: dict[tuple[str, uuid.UUID], list[str]] = defaultdict(list)
    for scan in (
        await db.execute(
            select(ModerationScan)
            .where(
                ModerationScan.target_id.in_(subject_ids),
                ModerationScan.verdict == ScanVerdict.flag,
            )
            .order_by(ModerationScan.created_at)
        )
    ).scalars():
        if scan.target_id is None:
            continue
        names = rules[(str(scan.target_type), scan.target_id)]
        for rule in scan.matched_rules or []:
            name = rule.get("name") if isinstance(rule, dict) else None
            if name and name not in names:
                names.append(str(name))
    users = await access.users_by_id(
        db,
        [posts[sid].author_id for t, sid in keys if t == "post" and sid in posts]
        + [c.author_id for c in comments.values()],
    )

    out: list[dict[str, Any]] = []
    for g in groups:
        key = (str(g.subject_type), g.subject_id)
        row: Row | None
        if key[0] == "post":
            row = posts.get(g.subject_id)
            post = row
        else:
            row = comments.get(g.subject_id)
            post = posts.get(row.post_id) if row is not None else None
        if row is None or post is None:
            continue
        space = spaces[post.space_id]
        own_cases = cases.get(key, [])
        severity = max(
            (str(c.severity) for c in own_cases),
            key=lambda s: SEVERITY_RANK[s],
            default=SeverityLevel.low.value,
        )
        item: dict[str, Any] = {
            "target_type": key[0],
            "target_id": row.id,
            "post_id": post.id,
            "space": SpaceRef(id=space.id, slug=space.slug, name=space.name),
            "title": post.title,
            "preview": _clip(row.content if isinstance(row, CommunityPost) else row.body),
            "status": PostStatus(row.status),
            "author": access.public_author(users, row.author_id, row.author_role, row.is_anonymous),
            "is_anonymous": row.is_anonymous,
            "report_count": sum(c.report_count for c in own_cases),
            "categories": [
                CategoryCount(category=ReportCategory(cat), count=n)
                for cat, n in sorted(categories[key].items(), key=lambda kv: (-kv[1], kv[0]))
            ],
            "rules": rules.get(key, []),
            "severity": SeverityLevel(severity),
            "first_flagged_at": access.aware(g.first_flagged),
            "last_activity_at": access.aware(g.last_activity),
        }
        if admin:
            item["case_ids"] = [c.id for c in sorted(own_cases, key=lambda c: c.created_at)]
            item["moderated_via"] = row.moderated_via
        out.append(item)
    return out


async def space_reported(
    db: AsyncSession, user: User, slug: str, *, cursor: str | None, limit: int
) -> ReportedPage:
    """The Reported tab of a space, most recent activity first."""
    who = await access.viewer(db, user)
    space = (
        await db.execute(select(CommunitySpace).where(CommunitySpace.slug == slug))
    ).scalar_one_or_none()
    space = access.require_access(space, who)
    if not access.is_space_staff(await access.space_role(db, space.id, user.id)):
        raise forbidden("Only this space's moderators and hosts can see its reports.")
    after = decode_cursor(cursor)
    groups = (
        await db.execute(
            _grouped(_in_scope(space.id, None))
            .having(keyset_filter(_LAST, ModerationCase.subject_id, after, descending=True))
            .order_by(_LAST.desc(), ModerationCase.subject_id.desc())
            .limit(limit + 1)
        )
    ).all()
    page = list(groups[:limit])
    next_cursor = (
        encode_cursor(page[-1].last_activity, page[-1].subject_id)
        if len(groups) > limit and page
        else None
    )
    items = await _build_reported(db, page, admin=False)
    return ReportedPage(items=[ReportedItem(**i) for i in items], next_cursor=next_cursor)


async def admin_reported(
    db: AsyncSession,
    *,
    space_slug: str | None,
    target_type: Kind | None,
    limit: int,
    offset: int,
) -> AdminReportedPage:
    space_id = None
    if space_slug is not None:
        space_id = await db.scalar(
            select(CommunitySpace.id).where(CommunitySpace.slug == space_slug)
        )
        if space_id is None:
            raise access.space_not_found()
    scope = _in_scope(space_id, target_type)
    total = await db.scalar(select(func.count()).select_from(_grouped(scope).subquery()))
    groups = (
        await db.execute(
            _grouped(scope)
            .order_by(_LAST.desc(), ModerationCase.subject_id.desc())
            .limit(limit)
            .offset(offset)
        )
    ).all()
    items = await _build_reported(db, groups, admin=True)
    return AdminReportedPage(
        items=[AdminReportedItem(**i) for i in items],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


# ------------------------------------------------------------------ admin actions


def _admin_self_guard(ctx: AdminContext, row: Row) -> None:
    if row.author_id is not None and row.author_id == ctx.user.id:
        raise conflict("You cannot moderate your own post or comment.", SELF_ACTION)


def _admin_state(kind: Kind, row: Row, changed: bool) -> AdminModerationState:
    return AdminModerationState(
        target_type=kind,
        id=row.id,
        status=PostStatus(row.status),
        pinned_at=row.pinned_at if isinstance(row, CommunityPost) else None,
        locked_at=row.locked_at if isinstance(row, CommunityPost) else None,
        removed_reason=row.removed_reason,
        moderated_via=row.moderated_via,
        moderated_at=row.moderated_at,
        changed=changed,
    )


async def _admin_hide(
    db: AsyncSession, ctx: AdminContext, kind: Kind, row: Row, reason: str, *, hide: bool
) -> bool:
    if row.status == PostStatus.removed:
        raise conflict(
            "This was removed by a moderation decision; it can only change on appeal.",
            INVALID_STATE,
        )
    if hide:
        if row.status == PostStatus.hidden and row.moderated_via == ModeratedVia.admin:
            return False
        await access.apply_status(
            db, row, PostStatus.hidden, reason=reason, by=ctx.user.id, via=ModeratedVia.admin
        )
        return True
    if row.status != PostStatus.hidden:
        return False
    status = await access.restored_status(db, kind, row.id)
    await access.apply_status(db, row, status, reason=None, by=ctx.user.id, via=ModeratedVia.admin)
    return True


async def admin_moderate_post(
    db: AsyncSession, ctx: AdminContext, post_id: uuid.UUID, payload: AdminPostModeration
) -> AdminModerationState:
    await write_guard(ctx)
    post = await _post_row(db, post_id)
    _admin_self_guard(ctx, post)
    before = _state(post)
    action = payload.action
    changed = False
    if action in ("hide", "unhide"):
        changed = await _admin_hide(db, ctx, "post", post, payload.reason, hide=action == "hide")
    elif action == "pin" and post.pinned_at is None:
        await check_pin_slot(db, post)
        post.pinned_at = access.now()
        changed = True
    elif action == "unpin" and post.pinned_at is not None:
        post.pinned_at = None
        changed = True
    elif action == "lock" and post.locked_at is None:
        post.locked_at = access.now()
        changed = True
    elif action == "unlock" and post.locked_at is not None:
        post.locked_at = None
        changed = True
    if changed:
        audit_action = {
            "hide": AuditAction.community_post_hidden,
            "unhide": AuditAction.community_post_unhidden,
            "pin": AuditAction.community_post_pinned,
            "unpin": AuditAction.community_post_unpinned,
            "lock": AuditAction.community_post_locked,
            "unlock": AuditAction.community_post_unlocked,
        }[action]
        await audit_service.record_admin(
            db,
            ctx,
            audit_action,
            permission=PERM_MODERATE,
            target_type=AuditTargetType.community_post,
            target_id=post.id,
            reason=payload.reason,
            before=before,
            after=_state(post),
        )
        await db.commit()
    return _admin_state("post", post, changed)


async def admin_moderate_comment(
    db: AsyncSession, ctx: AdminContext, comment_id: uuid.UUID, payload: AdminCommentModeration
) -> AdminModerationState:
    await write_guard(ctx)
    comment, _ = await _comment_row(db, comment_id)
    _admin_self_guard(ctx, comment)
    before = _state(comment)
    hide = payload.action == "hide"
    changed = await _admin_hide(db, ctx, "comment", comment, payload.reason, hide=hide)
    if changed:
        await audit_service.record_admin(
            db,
            ctx,
            AuditAction.community_comment_hidden
            if hide
            else AuditAction.community_comment_unhidden,
            permission=PERM_MODERATE,
            target_type=AuditTargetType.community_comment,
            target_id=comment.id,
            reason=payload.reason,
            before=before,
            after=_state(comment),
        )
        await db.commit()
    return _admin_state("comment", comment, changed)


async def reveal_author(
    db: AsyncSession, ctx: AdminContext, payload: AuthorLookupCreate
) -> AuthorLookupResult:
    """Who wrote it (deleted content too). Audited; 20 per hour per admin."""
    settings = get_settings()
    if not await rate_limiter.check(
        f"community_author_lookup:{ctx.user.id}",
        settings.COMMUNITY_AUTHOR_LOOKUP_LIMIT,
        settings.COMMUNITY_AUTHOR_LOOKUP_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many author lookups. Please try again later.")
    row: CommunityPost | CommunityComment | None = (
        await db.get(CommunityPost, payload.target_id)
        if payload.target_type == "post"
        else await db.get(CommunityComment, payload.target_id)
    )
    if row is None:
        raise (
            access.post_not_found() if payload.target_type == "post" else access.comment_not_found()
        )
    author = await db.get(User, row.author_id) if row.author_id is not None else None
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.community_author_revealed,
        permission=PERM_REVEAL,
        target_type=_TARGET_AUDIT[payload.target_type],
        target_id=row.id,
        reason=payload.reason,
        after={"author_id": row.author_id, "is_anonymous": row.is_anonymous},
    )
    await db.commit()
    return AuthorLookupResult(
        target_type=payload.target_type,
        target_id=row.id,
        is_anonymous=row.is_anonymous,
        author_id=author.id if author is not None else None,
        display_name=author.display_name if author is not None else None,
        primary_email=author.primary_email if author is not None else None,
        author_role=row.author_role,
    )


# ------------------------------------------------------------------ mutes


def _mute_active(m: CommunityMute, now: datetime) -> bool:
    return m.lifted_at is None and access.aware(m.muted_until) > now


async def _mute_reads(db: AsyncSession, mutes: Sequence[CommunityMute]) -> list[MuteRead]:
    ids: set[uuid.UUID | None] = set()
    for m in mutes:
        ids |= {m.user_id, m.created_by, m.lifted_by}
    users = await access.users_by_id(db, ids)

    def person(uid: uuid.UUID | None) -> MutePerson | None:
        if uid is None:
            return None
        u = users.get(uid)
        return MutePerson(id=uid, display_name=u.display_name if u is not None else None)

    now = access.now()
    out = []
    for m in mutes:
        user = person(m.user_id)
        assert user is not None
        out.append(
            MuteRead(
                id=m.id,
                user=user,
                reason=m.reason,
                muted_until=access.aware(m.muted_until),
                active=_mute_active(m, now),
                created_by=person(m.created_by),
                created_at=access.aware(m.created_at),
                lifted_at=access.aware(m.lifted_at) if m.lifted_at else None,
                lifted_by=person(m.lifted_by),
            )
        )
    return out


async def list_mutes(
    db: AsyncSession,
    *,
    active: bool | None,
    user_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> MutePage:
    now = access.now()
    conds: list[ColumnElement[bool]] = []
    live = and_(CommunityMute.lifted_at.is_(None), CommunityMute.muted_until > now)
    if active is True:
        conds.append(live)
    elif active is False:
        conds.append(~live)
    if user_id is not None:
        conds.append(CommunityMute.user_id == user_id)
    total = await db.scalar(select(func.count()).select_from(CommunityMute).where(*conds))
    rows = (
        (
            await db.execute(
                select(CommunityMute)
                .where(*conds)
                .order_by(CommunityMute.created_at.desc(), CommunityMute.id)
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    return MutePage(
        items=await _mute_reads(db, rows), total=int(total or 0), limit=limit, offset=offset
    )


def _until_error(message: str) -> AppException:
    return validation_error(
        message,
        details=[{"loc": ["body", "muted_until"], "msg": message, "type": "value_error"}],
    )


async def create_mute(db: AsyncSession, ctx: AdminContext, payload: MuteCreate) -> MuteRead:
    await write_guard(ctx)
    if payload.user_id == ctx.user.id:
        raise conflict("You cannot mute yourself.", SELF_ACTION)
    now = access.now()
    until = payload.muted_until
    if until.tzinfo is None:
        raise _until_error("muted_until must include a time zone.")
    if until < now + MUTE_MIN - MUTE_SLACK or until > now + MUTE_MAX + MUTE_SLACK:
        raise _until_error("A mute lasts from 1 hour to 30 days.")
    target = await db.get(User, payload.user_id)
    if target is None or target.deleted_at is not None or target.status == AccountStatus.deleted:
        raise not_found("User not found.")
    current = (
        await db.execute(
            select(CommunityMute)
            .where(CommunityMute.user_id == target.id, CommunityMute.lifted_at.is_(None))
            .with_for_update()
        )
    ).scalar_one_or_none()
    if current is not None:
        if _mute_active(current, now):
            raise conflict("This member is already muted.", ALREADY_MUTED)
        current.lifted_at = now  # expired: close it (lifted_by stays NULL)
    mute = CommunityMute(
        id=uuid.uuid4(),
        user_id=target.id,
        reason=payload.reason,
        muted_until=until,
        created_by=ctx.user.id,
        created_at=now,
    )
    try:
        async with db.begin_nested():
            db.add(mute)
            await db.flush()
    except IntegrityError:
        raise conflict("This member is already muted.", ALREADY_MUTED) from None
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.community_mute_created,
        permission=PERM_MODERATE,
        target_type=AuditTargetType.community_mute,
        target_id=mute.id,
        reason=payload.reason,
        after={"user_id": target.id, "muted_until": until},
    )
    await db.commit()
    return (await _mute_reads(db, [mute]))[0]


async def lift_mute(
    db: AsyncSession, ctx: AdminContext, mute_id: uuid.UUID, reason: str
) -> MuteRead:
    await write_guard(ctx)
    mute = (
        await db.execute(
            select(CommunityMute)
            .where(CommunityMute.id == mute_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if mute is None:
        raise not_found("Mute not found.")
    if mute.user_id == ctx.user.id:
        raise conflict("You cannot lift your own mute.", SELF_ACTION)
    if mute.lifted_at is not None:
        raise conflict("This mute was already lifted.", INVALID_STATE)
    now = access.now()
    mute.lifted_at = now
    mute.lifted_by = ctx.user.id
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.community_mute_lifted,
        permission=PERM_MODERATE,
        target_type=AuditTargetType.community_mute,
        target_id=mute.id,
        target_field="lifted_at",
        reason=reason,
        before={"lifted_at": None},
        after={"lifted_at": now, "user_id": mute.user_id},
    )
    await db.commit()
    return (await _mute_reads(db, [mute]))[0]
