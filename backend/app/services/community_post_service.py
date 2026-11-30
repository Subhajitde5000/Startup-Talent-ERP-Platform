"""Step 10b: community posts, tags, the pre-publication scan and feeds.

Rules (approved Step 10 plan):

- Reading needs a login and access to the post's space (D4); a post in a
  space the caller cannot see, or a deleted / hidden / removed post, is a
  404, so lounges and moderated content do not leak through ids.
- Writing needs an active account with a verified email, a live space
  (``community_space_service.can_post``) and a ``post_type`` the space
  allows. ``poll`` is refused until polls exist (D6); ``announcement`` and
  ``ama`` need a moderator of that space or a platform admin (D5).
- Anonymous posts store the author (D7) but every read masks it, also for
  the author and for admins (the audited admin reveal is 10d).
- Every create and edit runs the rules scan (D8): a critical match is a 422
  ``CONTENT_BLOCKED`` and a ``moderation_scans`` row with no target; a
  warning publishes the post and records a ``flag`` row for moderators.
  Clean content leaves no row.
- Only the author edits (title, content, tags) or deletes (soft delete).
  Moderator hide/remove, pin and lock are 10d.
- Feeds are keyset-paginated (``app.core.cursor``) on
  ``(created_at, id)`` or ``(helpful_votes, created_at, id)``, all
  descending, so a deep page costs the same as the first. Trending and top
  read a 7- and 30-day window (D9); because votes move, a post can shift
  between pages of those two tabs, which is accepted for a ranking.
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import Select, delete, func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import decode_cursor, encode_cursor
from app.core.exceptions import AppException, conflict, forbidden, not_found, rate_limited
from app.core.exceptions import validation_error as _validation_error
from app.models.community import (
    CommunityPost,
    CommunityPostTag,
    CommunityPostType,
    CommunityReaction,
    CommunitySpace,
    CommunitySpaceMember,
    ModerationScan,
    ModerationTarget,
    PostStatus,
    ReactionKind,
    ReportStatus,
    ScanVerdict,
    SpaceRole,
    UserReport,
)
from app.models.user import ReviewState, User, UserRole, UserRoleRow
from app.schemas.community import (
    CommunityAuthor,
    CommunityFeedPage,
    CommunityPostCreate,
    CommunityPostRead,
    CommunityPostUpdate,
    CommunityScanRead,
    CommunityScanRequest,
    CommunitySpaceRef,
    FeedTab,
    ScanIssueRead,
    clean_tags,
)
from app.services import community_scan, rate_limiter
from app.services.community_space_service import (
    active_roles,
    can_access,
    can_post,
    membership,
    memberships_for,
    moderates,
    require_writer,
    visible_by_slug,
)

MODERATOR_ONLY_TYPES = frozenset({CommunityPostType.announcement, CommunityPostType.ama})
WINDOWS = {FeedTab.trending: timedelta(days=7), FeedTab.top: timedelta(days=30)}
_DT_UUID = ("datetime", "uuid")
_INT_DT_UUID = ("int", "datetime", "uuid")


# ------------------------------------------------------------------ helpers


def field_error(field: str, msg: str) -> Exception:
    return _validation_error(
        msg, details=[{"loc": ["body", field], "msg": msg, "type": "value_error"}]
    )


async def rate_limit(user: User, name: str, limit: int, window: int, msg: str) -> None:
    if not await rate_limiter.rate_limiter.check(f"{name}:user:{user.id}", limit, window):
        raise rate_limited(msg)


def issue_read(issue: community_scan.ScanIssue) -> ScanIssueRead:
    return ScanIssueRead(
        rule=issue.rule,
        severity=issue.severity,
        title=issue.title,
        message=issue.message,
        guidance=issue.guidance,
    )


async def scan_or_block(
    db: AsyncSession,
    user: User,
    space: CommunitySpace,
    *texts: str,
    target_type: ModerationTarget = ModerationTarget.post,
) -> community_scan.ScanResult:
    """Run the rules scan over ``texts``. A block is recorded and committed
    on its own (nothing else is pending at this point) before the 422."""
    result = community_scan.scan_text(*texts)
    if result.verdict == ScanVerdict.block:
        db.add(
            ModerationScan(
                target_type=target_type.value,
                target_id=None,
                space_id=space.id,
                actor_id=user.id,
                engine=community_scan.ENGINE,
                verdict=ScanVerdict.block.value,
                matched_rules=result.rules,
            )
        )
        await db.commit()
        field = "content" if target_type == ModerationTarget.post else "body"
        noun = "post" if target_type == ModerationTarget.post else "comment"
        msg = f"This {noun} breaks the community rules and was not published."
        raise AppException(
            "CONTENT_BLOCKED",
            msg,
            422,
            [
                {"loc": ["body", field], "msg": i.title, "type": i.rule}
                for i in result.issues
                if i.severity == "critical"
            ],
        )
    return result


def record_flag(
    db: AsyncSession,
    user: User,
    space_id: uuid.UUID,
    target_type: ModerationTarget,
    target_id: uuid.UUID,
    result: community_scan.ScanResult,
) -> None:
    """Stage a ``flag`` row when the scan raised warnings (caller commits)."""
    if result.verdict == ScanVerdict.flag:
        db.add(
            ModerationScan(
                target_type=target_type.value,
                target_id=target_id,
                space_id=space_id,
                actor_id=user.id,
                engine=community_scan.ENGINE,
                verdict=ScanVerdict.flag.value,
                matched_rules=result.rules,
            )
        )


async def _set_tags(db: AsyncSession, post_id: uuid.UUID, tags: list[str]) -> None:
    await db.execute(delete(CommunityPostTag).where(CommunityPostTag.post_id == post_id))
    for position, tag in enumerate(tags):
        db.add(CommunityPostTag(post_id=post_id, tag=tag, position=position))


async def visible_post(
    db: AsyncSession, user: User, post_id: uuid.UUID, *, include_moderated: bool = False
) -> tuple[CommunityPost, CommunitySpace]:
    """A live post in a space the caller can see; else 404. With
    ``include_moderated``, a hidden or removed post is also returned to the
    space's moderators and admins (10d)."""
    post = await db.get(CommunityPost, post_id)
    if post is None or post.deleted_at is not None:
        raise not_found("Post not found.", code="POST_NOT_FOUND")
    space = await db.get(CommunitySpace, post.space_id)
    if space is None or not can_access(space, await active_roles(db, user.id)):
        raise not_found("Post not found.", code="POST_NOT_FOUND")
    if post.status != PostStatus.published and not (
        include_moderated and await moderates(db, user, space)
    ):
        raise not_found("Post not found.", code="POST_NOT_FOUND")
    return post, space


def require_unlocked(post: CommunityPost) -> None:
    if post.locked_at is not None:
        raise conflict("This post is locked.", code="POST_LOCKED")


async def load_authors(
    db: AsyncSession, user_ids: set[uuid.UUID]
) -> dict[uuid.UUID, CommunityAuthor]:
    """Public author cards for the given users (deleted accounts omitted).
    Callers pass only NON-anonymous authors."""
    if not user_ids:
        return {}
    users = list(
        (
            await db.execute(select(User).where(User.id.in_(user_ids), User.deleted_at.is_(None)))
        ).scalars()
    )
    roles = {
        uid: UserRole(role)
        for uid, role in (
            await db.execute(
                select(UserRoleRow.user_id, UserRoleRow.role).where(
                    UserRoleRow.user_id.in_(user_ids),
                    UserRoleRow.is_primary.is_(True),
                    UserRoleRow.revoked_at.is_(None),
                )
            )
        ).all()
    }
    return {
        u.id: CommunityAuthor(
            id=u.id,
            display_name=u.display_name,
            handle=u.handle,
            avatar_url=u.avatar_url,
            avatar_initials=u.avatar_initials,
            primary_role=roles.get(u.id),
            verified=u.verification == ReviewState.verified,
        )
        for u in users
    }


async def _viewer_post_reactions(
    db: AsyncSession, viewer: User, post_ids: list[uuid.UUID]
) -> tuple[set[uuid.UUID], set[uuid.UUID]]:
    """(posts the viewer marked helpful, posts the viewer bookmarked)."""
    helpful: set[uuid.UUID] = set()
    bookmarked: set[uuid.UUID] = set()
    for post_id, kind in (
        await db.execute(
            select(CommunityReaction.post_id, CommunityReaction.kind).where(
                CommunityReaction.user_id == viewer.id,
                CommunityReaction.post_id.in_(post_ids),
            )
        )
    ).all():
        if post_id is not None:  # always set here: the query filters on post_id
            (helpful if kind == ReactionKind.helpful else bookmarked).add(post_id)
    return helpful, bookmarked


async def post_reads(
    db: AsyncSession,
    viewer: User,
    posts: Sequence[CommunityPost],
    spaces: dict[uuid.UUID, CommunitySpace],
) -> list[CommunityPostRead]:
    """Batch-build reads: one query each for tags, authors, roles, the
    viewer's reactions and memberships, and (moderators) open reports."""
    if not posts:
        return []
    ids = [p.id for p in posts]
    tags: dict[uuid.UUID, list[str]] = {i: [] for i in ids}
    for post_id, tag in (
        await db.execute(
            select(CommunityPostTag.post_id, CommunityPostTag.tag)
            .where(CommunityPostTag.post_id.in_(ids))
            .order_by(CommunityPostTag.position)
        )
    ).all():
        tags[post_id].append(tag)

    # Anonymous authors are never loaded, so they cannot leak by mistake.
    authors = await load_authors(
        db, {p.author_id for p in posts if p.author_id and not p.is_anonymous}
    )
    helpful, bookmarked = await _viewer_post_reactions(db, viewer, ids)
    members = await memberships_for(db, viewer.id, list({p.space_id for p in posts}))
    is_admin = UserRole.admin in await active_roles(db, viewer.id)
    moderated = {
        p.id
        for p in posts
        if is_admin
        or ((m := members.get(p.space_id)) is not None and m.role_in_space == SpaceRole.moderator)
    }
    reports: dict[uuid.UUID, int] = {}
    if moderated:
        for target_id, count in (
            await db.execute(
                select(UserReport.target_id, func.count())
                .where(
                    UserReport.target_type == ModerationTarget.post.value,
                    UserReport.target_id.in_(moderated),
                    UserReport.status == ReportStatus.open.value,
                )
                .group_by(UserReport.target_id)
            )
        ).all():
            reports[target_id] = count

    out = []
    for p in posts:
        space = spaces[p.space_id]
        author = authors.get(p.author_id) if p.author_id and not p.is_anonymous else None
        mine = p.author_id == viewer.id
        moderator = p.id in moderated
        out.append(
            CommunityPostRead(
                id=p.id,
                space=CommunitySpaceRef(id=space.id, slug=space.slug, name=space.name),
                post_type=CommunityPostType(p.post_type),
                title=p.title,
                content=p.content,
                tags=tags[p.id],
                is_anonymous=p.is_anonymous,
                author=author,
                status=PostStatus(p.status),
                helpful_votes=p.helpful_votes,
                comment_count=p.comment_count,
                has_accepted_answer=p.accepted_comment_id is not None,
                created_at=p.created_at,
                edited_at=p.edited_at,
                is_mine=mine,
                can_edit=mine
                and p.locked_at is None
                and can_post(viewer, space, members.get(space.id)),
                viewer_helpful=p.id in helpful,
                viewer_bookmarked=p.id in bookmarked,
                is_pinned=p.pinned_at is not None,
                is_locked=p.locked_at is not None,
                viewer_can_moderate=moderator,
                removed_reason=p.removed_reason if moderator else None,
                open_reports=reports.get(p.id, 0) if moderator else None,
            )
        )
    return out


async def _read_one(
    db: AsyncSession,
    viewer: User,
    post: CommunityPost,
    space: CommunitySpace,
    result: community_scan.ScanResult | None = None,
) -> CommunityPostRead:
    (read,) = await post_reads(db, viewer, [post], {space.id: space})
    if result is not None:
        read.moderation_warnings = [issue_read(i) for i in result.issues]
    return read


# ------------------------------------------------------------------ writes


async def create_post(
    db: AsyncSession, user: User, slug: str, payload: CommunityPostCreate
) -> CommunityPostRead:
    settings = get_settings()
    await rate_limit(
        user,
        "community_post",
        settings.COMMUNITY_POST_LIMIT,
        settings.COMMUNITY_POST_WINDOW_SECONDS,
        "You are posting too often. Please wait before starting another post.",
    )
    roles = await active_roles(db, user.id)
    space = await visible_by_slug(db, slug, roles)
    await require_writer(db, user, space)

    post_type = payload.post_type
    if post_type == CommunityPostType.poll:
        raise field_error("post_type", "Polls are not available yet.")
    if post_type.value not in space.allowed_post_types:
        raise field_error("post_type", "This space does not allow this type of post.")
    if post_type in MODERATOR_ONLY_TYPES and UserRole.admin not in roles:
        member = await membership(db, space.id, user.id)
        if member is None or member.role_in_space != SpaceRole.moderator:
            raise forbidden("Only a moderator of this space can post announcements and AMAs.")
    if payload.is_anonymous and not space.anonymous_allowed:
        raise field_error("is_anonymous", "This space does not allow anonymous posts.")

    result = await scan_or_block(db, user, space, payload.title, payload.content)
    post = CommunityPost(
        space_id=space.id,
        author_id=user.id,
        is_anonymous=payload.is_anonymous,
        post_type=post_type.value,
        title=payload.title,
        content=payload.content,
        status=PostStatus.published.value,
    )
    db.add(post)
    await db.flush()
    await _set_tags(db, post.id, payload.tags)
    record_flag(db, user, post.space_id, ModerationTarget.post, post.id, result)
    await db.commit()
    await db.refresh(post)
    return await _read_one(db, user, post, space, result)


async def update_post(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityPostUpdate
) -> CommunityPostRead:
    settings = get_settings()
    await rate_limit(
        user,
        "community_post_edit",
        settings.COMMUNITY_EDIT_LIMIT,
        settings.COMMUNITY_EDIT_WINDOW_SECONDS,
        "Too many edits. Please wait a little.",
    )
    post, space = await visible_post(db, user, post_id)
    if post.author_id != user.id:
        raise forbidden("Only the author can edit this post.")
    await require_writer(db, user, space)
    require_unlocked(post)
    changes = payload.model_dump(exclude_unset=True)
    for field in ("title", "content", "tags"):
        if field in changes and changes[field] is None:
            raise field_error(field, "This field cannot be null.")
    if not changes:
        return await _read_one(db, user, post, space)

    title = changes.get("title", post.title)
    content = changes.get("content", post.content)
    result = await scan_or_block(db, user, space, title, content)
    post.title = title
    post.content = content
    if "tags" in changes:
        await _set_tags(db, post.id, changes["tags"])
    post.edited_at = datetime.now(UTC)
    record_flag(db, user, post.space_id, ModerationTarget.post, post.id, result)
    await db.commit()
    await db.refresh(post)
    return await _read_one(db, user, post, space, result)


async def delete_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    """Author soft delete; the row stays for moderation history."""
    post, _space = await visible_post(db, user, post_id)
    if post.author_id != user.id:
        raise forbidden("Only the author can delete this post.")
    post.deleted_at = datetime.now(UTC)
    await db.commit()


# ------------------------------------------------------------------ reads


async def get_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> CommunityPostRead:
    """Moderators and admins can also read hidden / removed posts."""
    post, space = await visible_post(db, user, post_id, include_moderated=True)
    return await _read_one(db, user, post, space)


async def scan(db: AsyncSession, user: User, payload: CommunityScanRequest) -> CommunityScanRead:
    """Composer dry run: same rules, nothing stored."""
    settings = get_settings()
    await rate_limit(
        user,
        "community_scan",
        settings.COMMUNITY_SCAN_LIMIT,
        settings.COMMUNITY_SCAN_WINDOW_SECONDS,
        "Too many checks. Please slow down.",
    )
    result = community_scan.scan_text(payload.title, payload.content)
    return CommunityScanRead(verdict=result.verdict, issues=[issue_read(i) for i in result.issues])


async def _feed_spaces(
    db: AsyncSession, user: User, tab: FeedTab, space_slug: str | None
) -> dict[uuid.UUID, CommunitySpace]:
    """Spaces the feed may read. A named space must be visible (else 404)
    and may be archived (read-only history); otherwise every live space the
    caller can see, narrowed to followed spaces on the Following tab."""
    roles = await active_roles(db, user.id)
    if space_slug is not None:
        space = await visible_by_slug(db, space_slug, roles)
        spaces = {space.id: space}
    else:
        rows = (
            await db.execute(select(CommunitySpace).where(CommunitySpace.is_archived.is_(False)))
        ).scalars()
        spaces = {s.id: s for s in rows if can_access(s, roles)}
    if tab == FeedTab.following and spaces:
        followed = set(
            (
                await db.execute(
                    select(CommunitySpaceMember.space_id).where(
                        CommunitySpaceMember.user_id == user.id,
                        CommunitySpaceMember.space_id.in_(list(spaces)),
                        CommunitySpaceMember.is_following.is_(True),
                    )
                )
            ).scalars()
        )
        spaces = {sid: s for sid, s in spaces.items() if sid in followed}
    if tab == FeedTab.reported:
        # D10/D14: the moderation queue; admins see every space.
        if UserRole.admin not in roles:
            members = await memberships_for(db, user.id, list(spaces))
            spaces = {
                sid: s
                for sid, s in spaces.items()
                if sid in members and members[sid].role_in_space == SpaceRole.moderator
            }
            if not spaces:
                raise forbidden("Only moderators and admins can see reported posts.")
    return spaces


async def feed(
    db: AsyncSession,
    user: User,
    *,
    tab: FeedTab,
    space_slug: str | None,
    tag: str | None,
    cursor: str | None,
    limit: int,
) -> CommunityFeedPage:
    tag_key: str | None = None
    if tag is not None:
        try:
            (tag_key,) = clean_tags([tag])
        except ValueError as exc:
            raise _validation_error(
                str(exc),
                details=[{"loc": ["query", "tag"], "msg": str(exc), "type": "value_error"}],
            ) from None

    spaces = await _feed_spaces(db, user, tab, space_slug)
    if not spaces:
        return CommunityFeedPage(items=[], next_cursor=None)

    P = CommunityPost
    stmt: Select[Any] = select(P).where(P.space_id.in_(list(spaces)), P.deleted_at.is_(None))
    if tab == FeedTab.reported:
        # Posts with open reports; a hidden post stays in the queue until a
        # moderator restores or removes it.
        stmt = stmt.where(
            P.status.in_([PostStatus.published.value, PostStatus.hidden.value]),
            P.id.in_(
                select(UserReport.target_id).where(
                    UserReport.target_type == ModerationTarget.post.value,
                    UserReport.status == ReportStatus.open.value,
                )
            ),
        )
    else:
        stmt = stmt.where(P.status == PostStatus.published.value)
    if tag_key is not None:
        stmt = stmt.where(
            P.id.in_(select(CommunityPostTag.post_id).where(CommunityPostTag.tag == tag_key))
        )
    if tab == FeedTab.unanswered:
        stmt = stmt.where(
            P.post_type == CommunityPostType.question.value, P.accepted_comment_id.is_(None)
        )

    ranked = tab in WINDOWS
    if ranked:
        stmt = stmt.where(P.created_at >= datetime.now(UTC) - WINDOWS[tab])
        keys: tuple[Any, ...] = (P.helpful_votes, P.created_at, P.id)
        types: tuple[Any, ...] = _INT_DT_UUID
    else:
        keys = (P.created_at, P.id)
        types = _DT_UUID
    if cursor is not None:
        after = decode_cursor(cursor, tab.value, types)
        # A plain tuple on the right is bound with the key columns' types.
        stmt = stmt.where(tuple_(*keys) < tuple(after))
    stmt = stmt.order_by(*(k.desc() for k in keys)).limit(limit + 1)

    rows = list((await db.execute(stmt)).scalars())
    more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = None
    if more and rows:
        last = rows[-1]
        values = (
            [last.helpful_votes, last.created_at, last.id] if ranked else [last.created_at, last.id]
        )
        next_cursor = encode_cursor(tab.value, cast(list[Any], values))
    pinned: list[CommunityPost] = []
    if space_slug is not None and cursor is None and tab != FeedTab.reported:
        pinned = list(
            (
                await db.execute(
                    select(P)
                    .where(
                        P.space_id.in_(list(spaces)),
                        P.status == PostStatus.published.value,
                        P.deleted_at.is_(None),
                        P.pinned_at.is_not(None),
                    )
                    .order_by(P.pinned_at.desc())
                )
            ).scalars()
        )
    reads = await post_reads(db, user, rows + pinned, spaces)
    return CommunityFeedPage(
        items=reads[: len(rows)], next_cursor=next_cursor, pinned=reads[len(rows) :]
    )
