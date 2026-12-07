"""Community posts (Step 10b).

A member posts into a space as their active role (D6). Plain text only;
the frontend renders it as text, never HTML.

Step 10g: the text (title, content, poll options) is scanned before it is
saved (``community_scan_service``): ``block`` is a 422 and nothing is
saved, ``flag`` publishes as ``flagged`` and opens a 15e content case,
``allow`` publishes. Edits that change the text are scanned again.

Post types (D4): the compose box's "Milestone" is ``showcase``.
``announcement`` is for space moderators and hosts. ``poll`` (10f) carries
2-6 options (``community_poll_service``). ``ama`` (10i) is refused with a
stable code until that step ships.

Server-controlled (never from the client): author, status, stage badge
(D8), counters, pin, lock, accepted answer, removal reason, edit time.

Pin and lock are for space moderators and hosts. At most
``COMMUNITY_PIN_LIMIT`` posts are pinned per space; the space row is locked
while counting so two moderators cannot both take the last slot. Locking
stops new comments, helpful votes, edits and accepted-answer changes.

Delete is the author's soft delete. Moderator removal (with a reason and a
notice to the author) is Step 10h.
"""

import uuid
from collections.abc import Sequence
from datetime import timedelta
from typing import cast

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.cursor import decode_cursor, keyset_filter, keyset_order, page_of
from app.core.exceptions import (
    AMA_NOT_AVAILABLE,
    DUPLICATE_POST,
    EDIT_WINDOW_CLOSED,
    PIN_LIMIT,
    POLL_HAS_VOTES,
    POST_TYPE_NOT_ALLOWED,
    conflict,
    forbidden,
)
from app.models.community import (
    SPACE_STAFF,
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityPost,
    CommunitySpace,
    CommunitySpaceMember,
    PostStatus,
    PostType,
    ReactionKind,
)
from app.models.moderation import ModerationTarget
from app.models.moderation_scan import ScanVerdict
from app.models.organization import MemberStatus, Organization, OrganizationMember, OrgRole, OrgType
from app.models.startup import StartupProfile
from app.models.user import AccountStatus, User, UserRole
from app.schemas.community import (
    CommunityAuthorRef,
    CommunityMeRead,
    CommunityPostCreate,
    CommunityPostPage,
    CommunityPostRead,
    CommunityPostUpdate,
    CommunitySpaceRef,
)
from app.services import community_access as access
from app.services import community_poll_service as polls
from app.services import community_scan_service as scans
from app.services.auth_service import require_verified
from app.services.community_comment_service import build_comments

DUPLICATE_WINDOW = timedelta(hours=24)


async def build_posts(
    db: AsyncSession,
    who: access.Viewer,
    posts: Sequence[CommunityPost],
    *,
    detail: bool = False,
) -> list[CommunityPostRead]:
    """Read models for one page, with a fixed number of queries."""
    if not posts:
        return []
    space_ids = {p.space_id for p in posts}
    spaces = {
        s.id: s
        for s in (
            await db.execute(select(CommunitySpace).where(CommunitySpace.id.in_(space_ids)))
        ).scalars()
    }
    staff_in = await _staff_spaces(db, who.id, space_ids)
    users = await access.users_by_id(db, (p.author_id for p in posts))
    mine = await access.my_reactions(db, who.id, post_ids=(p.id for p in posts))
    poll_of = await polls.poll_reads(db, who.id, posts)

    accepted: dict[uuid.UUID, object] = {}
    if detail:
        for p in posts:
            if p.accepted_comment_id is None:
                continue
            c = await db.get(CommunityComment, p.accepted_comment_id)
            if c is None or c.deleted_at is not None or c.status not in VISIBLE_STATUSES:
                continue
            space = spaces[p.space_id]
            accepted[p.id] = (
                await build_comments(
                    db,
                    who,
                    [c],
                    accepted_id=c.id,
                    writable=p.locked_at is None and not space.is_archived,
                )
            )[0]

    out: list[CommunityPostRead] = []
    for p in posts:
        space = spaces[p.space_id]
        is_mine = p.author_id == who.id
        out.append(
            CommunityPostRead(
                id=p.id,
                space=CommunitySpaceRef(id=space.id, slug=space.slug, name=space.name),
                post_type=p.post_type,  # type: ignore[arg-type]
                title=p.title,
                content=p.content,
                tags=list(p.tags or []),
                stage_badge=None if p.is_anonymous else p.stage_badge,
                status=p.status,  # type: ignore[arg-type]
                is_anonymous=p.is_anonymous,
                author=access.public_author(users, p.author_id, p.author_role, p.is_anonymous),
                is_mine=is_mine,
                helpful_votes=p.helpful_votes,
                comment_count=p.comment_count,
                view_count=p.view_count,
                pinned_at=p.pinned_at,
                locked_at=p.locked_at,
                accepted_comment_id=p.accepted_comment_id,
                accepted_answer=accepted.get(p.id),  # type: ignore[arg-type]
                poll=poll_of.get(p.id),
                is_helpful_by_me=(ReactionKind.helpful, p.id) in mine,
                is_bookmarked_by_me=(ReactionKind.bookmark, p.id) in mine,
                can_edit=is_mine
                and p.status in VISIBLE_STATUSES
                and p.locked_at is None
                and not space.is_archived
                and access.within_edit_window(p.created_at),
                can_moderate=space.id in staff_in,
                created_at=p.created_at,
                edited_at=p.edited_at,
            )
        )
    return out


async def _staff_spaces(
    db: AsyncSession, user_id: uuid.UUID, space_ids: set[uuid.UUID]
) -> set[uuid.UUID]:
    rows = await db.execute(
        select(CommunitySpaceMember.space_id).where(
            CommunitySpaceMember.user_id == user_id,
            CommunitySpaceMember.space_id.in_(space_ids),
            CommunitySpaceMember.role_in_space.in_(list(SPACE_STAFF)),
        )
    )
    return set(rows.scalars())


async def _stage_badge(db: AsyncSession, user_id: uuid.UUID) -> str | None:
    """D8: the stage of the author's startup (owner first, else the oldest
    active membership)."""
    stage = await db.scalar(
        select(StartupProfile.stage)
        .join(Organization, Organization.id == StartupProfile.org_id)
        .join(OrganizationMember, OrganizationMember.org_id == Organization.id)
        .where(
            OrganizationMember.user_id == user_id,
            OrganizationMember.status == MemberStatus.active,
            OrganizationMember.deleted_at.is_(None),
            Organization.type == OrgType.startup,
            Organization.deleted_at.is_(None),
        )
        .order_by(
            case((OrganizationMember.role == OrgRole.owner, 0), else_=1),
            OrganizationMember.created_at,
        )
        .limit(1)
    )
    return str(stage) if stage is not None else None


async def get_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> CommunityPostRead:
    who = await access.viewer(db, user)
    post, _ = await access.load_visible_post(db, post_id, who)
    return (await build_posts(db, who, [post], detail=True))[0]


async def create_post(
    db: AsyncSession, user: User, payload: CommunityPostCreate
) -> CommunityPostRead:
    await require_verified(user)
    who = await access.viewer(db, user)
    space = access.require_access(await db.get(CommunitySpace, payload.space_id), who)
    access.require_open(space)
    if payload.post_type == PostType.ama:
        raise access.field_error(["post_type"], "AMAs are not available yet.", AMA_NOT_AVAILABLE)
    if payload.post_type not in (space.allowed_post_types or []):
        raise access.field_error(
            ["post_type"], "This space does not accept this type of post.", POST_TYPE_NOT_ALLOWED
        )
    if payload.post_type == PostType.announcement:
        if not access.is_space_staff(await access.space_role(db, space.id, user.id)):
            raise forbidden("Only space moderators and hosts can post announcements.")
        if payload.is_anonymous:
            raise access.field_error(
                ["is_anonymous"], "Announcements cannot be anonymous.", "ANONYMOUS_NOT_ALLOWED"
            )
    access.require_anonymous_ok(space, payload.is_anonymous)
    role = access.resolve_author_role(space, who, payload.author_role)
    access.check_links({"content": payload.content, "title": payload.title}, access.MAX_LINKS_POST)

    stamp = access.now()
    duplicate = await db.scalar(
        select(CommunityPost.id).where(
            CommunityPost.author_id == user.id,
            CommunityPost.deleted_at.is_(None),
            CommunityPost.created_at >= stamp - DUPLICATE_WINDOW,
            func.lower(CommunityPost.title) == payload.title.lower(),
            CommunityPost.content == payload.content,
        )
    )
    if duplicate is not None:
        raise conflict("You already posted this in the last 24 hours.", DUPLICATE_POST)
    closes_at = (
        polls.close_time(payload.poll_closes_at, stamp)
        if payload.post_type == PostType.poll
        else None
    )
    await access.limit_posts(user)
    outcome = await scans.scan(
        db, ModerationTarget.post, [payload.title, payload.content, *(payload.poll_options or [])]
    )
    if outcome.verdict == ScanVerdict.block:
        raise await scans.refuse(db, outcome, ModerationTarget.post, None, user.id)

    badge = (
        await _stage_badge(db, user.id)
        if role == UserRole.startup and not payload.is_anonymous
        else None
    )
    post = CommunityPost(
        id=uuid.uuid4(),
        space_id=space.id,
        author_id=user.id,
        author_role=role,
        is_anonymous=payload.is_anonymous,
        post_type=payload.post_type,
        title=payload.title,
        content=payload.content,
        tags=payload.tags,
        stage_badge=badge,
        status=PostStatus.flagged if outcome.verdict == ScanVerdict.flag else PostStatus.published,
        poll_closes_at=closes_at,
        created_at=stamp,
        updated_at=stamp,
    )
    db.add(post)
    await db.flush()
    if payload.poll_options:
        polls.add_options(db, post, payload.poll_options)
    scans.record(db, outcome, ModerationTarget.post, post.id, user.id, stamp)
    if outcome.verdict == ScanVerdict.flag:
        await scans.open_flag_case(db, ModerationTarget.post, post.id, outcome)
    await db.commit()
    return (await build_posts(db, who, [post], detail=True))[0]


async def update_post(
    db: AsyncSession, user: User, post_id: uuid.UUID, payload: CommunityPostUpdate
) -> CommunityPostRead:
    who = await access.viewer(db, user)
    post, space = await access.load_visible_post(db, post_id, who, lock=True)
    if post.author_id != user.id:
        raise forbidden("Only the author can edit this post.")
    access.require_open(space)
    access.require_unlocked(post)
    if post.status not in VISIBLE_STATUSES:
        raise conflict("This post cannot be edited now.", "INVALID_STATE")
    if not access.within_edit_window(post.created_at):
        raise conflict("The edit window for this post has closed.", EDIT_WINDOW_CLOSED)
    changes = {
        k: v for k, v in payload.model_dump(exclude_unset=True).items() if getattr(post, k) != v
    }
    title = changes.get("title", post.title)
    content = changes.get("content", post.content)
    access.check_links({"content": content, "title": title}, access.MAX_LINKS_POST)
    if (
        "title" in changes
        and post.post_type == PostType.poll
        and await polls.has_votes(db, post.id)
    ):
        raise conflict("The question cannot change once the poll has votes.", POLL_HAS_VOTES)
    outcome = None
    if "title" in changes or "content" in changes:
        options = await polls.option_labels(db, post.id) if post.post_type == PostType.poll else []
        outcome = await scans.scan(db, ModerationTarget.post, [title, content, *options])
        if outcome.verdict == ScanVerdict.block:
            raise await scans.refuse(db, outcome, ModerationTarget.post, post.id, user.id)
    if changes:
        stamp = access.now()
        for key, value in changes.items():
            setattr(post, key, value)
        post.edited_at = stamp
        post.updated_at = stamp
        if outcome is not None:
            scans.record(db, outcome, ModerationTarget.post, post.id, user.id, stamp)
            if outcome.verdict == ScanVerdict.flag:
                # D15: an edit can flag a published post; it never clears a flag.
                post.status = PostStatus.flagged
                await db.flush()
                await scans.open_flag_case(db, ModerationTarget.post, post.id, outcome)
    await db.commit()
    return (await build_posts(db, who, [post], detail=True))[0]


async def delete_post(db: AsyncSession, user: User, post_id: uuid.UUID) -> None:
    """The author's soft delete (allowed when locked or archived)."""
    who = await access.viewer(db, user)
    post, _ = await access.load_visible_post(db, post_id, who, lock=True)
    if post.author_id != user.id:
        raise forbidden("Only the author can delete this post.")
    stamp = access.now()
    post.deleted_at = stamp
    post.pinned_at = None
    post.updated_at = stamp
    await db.commit()


async def _moderated(
    db: AsyncSession, user: User, post_id: uuid.UUID
) -> tuple[access.Viewer, CommunityPost, CommunitySpace]:
    who = await access.viewer(db, user)
    post, space = await access.load_visible_post(db, post_id, who)
    if not access.is_space_staff(await access.space_role(db, space.id, user.id)):
        raise forbidden("Only space moderators and hosts can do this.")
    access.require_open(space)
    return who, post, space


async def set_pinned(
    db: AsyncSession, user: User, post_id: uuid.UUID, pinned: bool
) -> CommunityPostRead:
    who, post, space = await _moderated(db, user, post_id)
    if pinned and post.pinned_at is None:
        # Serialise pins per space so the limit holds under concurrency.
        await db.execute(
            select(CommunitySpace.id).where(CommunitySpace.id == space.id).with_for_update()
        )
        count = await db.scalar(
            select(func.count()).where(
                CommunityPost.space_id == space.id,
                CommunityPost.pinned_at.is_not(None),
                CommunityPost.deleted_at.is_(None),
            )
        )
        limit = get_settings().COMMUNITY_PIN_LIMIT
        if (count or 0) >= limit:
            raise conflict(f"A space can have at most {limit} pinned posts.", PIN_LIMIT)
        post.pinned_at = access.now()
        await db.commit()
    elif not pinned and post.pinned_at is not None:
        post.pinned_at = None
        await db.commit()
    return (await build_posts(db, who, [post], detail=True))[0]


async def set_locked(
    db: AsyncSession, user: User, post_id: uuid.UUID, locked: bool
) -> CommunityPostRead:
    who, post, _ = await _moderated(db, user, post_id)
    if locked and post.locked_at is None:
        post.locked_at = access.now()
        await db.commit()
    elif not locked and post.locked_at is not None:
        post.locked_at = None
        await db.commit()
    return (await build_posts(db, who, [post], detail=True))[0]


async def my_posts(
    db: AsyncSession, user: User, *, cursor: str | None, limit: int
) -> CommunityPostPage:
    """Every post I wrote and have not deleted, newest first, including
    anonymous ones (``is_mine``) and hidden or removed ones (their status
    says so)."""
    who = await access.viewer(db, user)
    after = decode_cursor(cursor)
    rows = (
        (
            await db.execute(
                select(CommunityPost)
                .where(
                    CommunityPost.author_id == user.id,
                    CommunityPost.deleted_at.is_(None),
                    keyset_filter(
                        CommunityPost.created_at, CommunityPost.id, after, descending=True
                    ),
                )
                .order_by(
                    *keyset_order(CommunityPost.created_at, CommunityPost.id, descending=True)
                )
                .limit(limit + 1)
            )
        )
        .scalars()
        .all()
    )
    page, next_cursor = page_of(rows, limit, lambda p: (p.created_at, p.id))
    return CommunityPostPage(items=await build_posts(db, who, page), next_cursor=next_cursor)


async def me(db: AsyncSession, user: User) -> CommunityMeRead:
    """My community card: who I post as and two counts for the sidebar.
    Both counts cover live (not deleted) content, anonymous included, since
    only I see them."""
    roles = await access.active_roles(db, user.id)
    post_votes = await db.scalar(
        select(func.coalesce(func.sum(CommunityPost.helpful_votes), 0)).where(
            CommunityPost.author_id == user.id, CommunityPost.deleted_at.is_(None)
        )
    )
    comment_votes = await db.scalar(
        select(func.coalesce(func.sum(CommunityComment.helpful_votes), 0)).where(
            CommunityComment.author_id == user.id, CommunityComment.deleted_at.is_(None)
        )
    )
    accepted = await db.scalar(
        select(func.count())
        .select_from(CommunityPost)
        .join(CommunityComment, CommunityComment.id == CommunityPost.accepted_comment_id)
        .where(
            CommunityComment.author_id == user.id,
            CommunityComment.deleted_at.is_(None),
            CommunityPost.deleted_at.is_(None),
        )
    )
    # author_ref only returns None for a missing user.
    card = cast(CommunityAuthorRef, access.author_ref(user, roles[0] if roles else None))
    return CommunityMeRead(
        user=card,
        roles=roles,  # type: ignore[arg-type]
        # The same rule as require_verified, so the UI matches the 403.
        email_verified=user.email_verified_at is not None and user.status != AccountStatus.pending,
        helpful_votes_received=int(post_votes or 0) + int(comment_votes or 0),
        accepted_answers=int(accepted or 0),
    )
