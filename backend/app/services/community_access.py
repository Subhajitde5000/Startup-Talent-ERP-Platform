"""Shared rules for the community services (Steps 10a-10d).

One place for: who can enter a space, which role a member acts as, the
author block shown on posts and comments, the expert label, rate limits and
the link / mention caps. The space, post, comment and reaction services all
go through these helpers so a rule is never checked two different ways.

Access (plan section 5):
- a space with no ``allowed_roles`` is open to every community role;
  otherwise the member must hold one of them (``user_roles``, not revoked);
- a space the caller cannot enter, and anything inside it, is a 404 (its
  existence is not confirmed);
- an archived space is readable but every write is a 409 SPACE_ARCHIVED.

Anonymity (D3): the author is always stored and never returned. The author
block is null, there is no role, no expert label and no stage badge; only
``is_mine`` tells the author which items are theirs.
"""

import re
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import (
    ANONYMOUS_NOT_ALLOWED,
    COMMUNITY_MUTED,
    NO_SPACE_ACCESS,
    POST_LOCKED,
    ROLE_NOT_ALLOWED,
    ROLE_NOT_HELD,
    SPACE_ARCHIVED,
    TOO_MANY_LINKS,
    TOO_MANY_MENTIONS,
    AppException,
    conflict,
    not_found,
    rate_limited,
    validation_error,
)
from app.models.community import (
    COMMUNITY_ROLES,
    SPACE_STAFF,
    VISIBLE_STATUSES,
    CommunityComment,
    CommunityMute,
    CommunityPost,
    CommunityReaction,
    CommunitySpace,
    CommunitySpaceMember,
    PostStatus,
)
from app.models.moderation import ACTIVE_STATUSES, CaseType, ModerationCase
from app.models.user import ReviewState, User, UserRoleRow
from app.models.verification import Verification, VerificationStatus, VerificationType
from app.schemas.community import AuthorRef
from app.services.rate_limiter import rate_limiter

MAX_LINKS_POST = 5
MAX_LINKS_COMMENT = 3
MAX_MENTIONS = 10

_LINK = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_MENTION = re.compile(r"(?<![\w@])@[A-Za-z0-9_][A-Za-z0-9_.\-]{1,63}")

# Verification type -> (community role it backs, label shown on comments).
EXPERT_LABELS: dict[str, tuple[str, str]] = {
    VerificationType.mentor: ("mentor", "Verified Mentor"),
    VerificationType.investor: ("investor", "Verified Investor"),
    VerificationType.founder: ("startup", "Verified Founder"),
}

_COMMUNITY_ROLE_VALUES = tuple(r.value for r in COMMUNITY_ROLES)


def now() -> datetime:
    return datetime.now(UTC)


def aware(value: datetime) -> datetime:
    """SQLite returns naive datetimes; every stored time is UTC."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


def field_error(loc: list[str], message: str, code: str | None = None) -> AppException:
    exc = validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )
    if code:
        exc.code = code
    return exc


def insert_ignore(db: AsyncSession, model: type) -> "postgresql.Insert | sqlite.Insert":
    """``INSERT ... ON CONFLICT DO NOTHING`` for the session's dialect.

    Both dialects support it; with ``RETURNING`` a conflicting row returns
    nothing, which is how callers know whether to bump a counter.
    """
    if db.get_bind().dialect.name == "postgresql":
        return postgresql.insert(model)
    return sqlite.insert(model)


# ------------------------------------------------------------------ roles and spaces


async def active_roles(db: AsyncSession, user_id: uuid.UUID) -> list[str]:
    """The community roles a user holds now, primary first."""
    rows = await db.execute(
        select(UserRoleRow.role)
        .where(
            UserRoleRow.user_id == user_id,
            UserRoleRow.revoked_at.is_(None),
            UserRoleRow.role.in_(_COMMUNITY_ROLE_VALUES),
        )
        .order_by(UserRoleRow.is_primary.desc(), UserRoleRow.role)
    )
    return [str(r) for r in rows.scalars()]


def allowed_roles_for(space: CommunitySpace, roles: Iterable[str]) -> list[str]:
    """The caller's roles that this space accepts (order kept)."""
    allowed = set(space.allowed_roles or [])
    return [r for r in roles if not allowed or r in allowed]


def can_enter(space: CommunitySpace, roles: Iterable[str]) -> bool:
    return bool(allowed_roles_for(space, roles))


def space_kind(space: CommunitySpace) -> str:
    return "lounge" if space.allowed_roles else "open"


@dataclass
class Viewer:
    """The signed-in member and the community roles they hold."""

    user: User
    roles: list[str]

    @property
    def id(self) -> uuid.UUID:
        return self.user.id


async def viewer(db: AsyncSession, user: User) -> Viewer:
    return Viewer(user=user, roles=await active_roles(db, user.id))


async def space_role(db: AsyncSession, space_id: uuid.UUID, user_id: uuid.UUID) -> str | None:
    value = await db.scalar(
        select(CommunitySpaceMember.role_in_space).where(
            CommunitySpaceMember.space_id == space_id,
            CommunitySpaceMember.user_id == user_id,
        )
    )
    return str(value) if value is not None else None


def is_space_staff(role_in_space: str | None) -> bool:
    return role_in_space in SPACE_STAFF


def space_not_found() -> AppException:
    return not_found("Space not found.", "SPACE_NOT_FOUND")


def post_not_found() -> AppException:
    return not_found("Post not found.", "POST_NOT_FOUND")


def comment_not_found() -> AppException:
    return not_found("Comment not found.", "COMMENT_NOT_FOUND")


def require_access(space: CommunitySpace | None, who: Viewer) -> CommunitySpace:
    if space is None or not can_enter(space, who.roles):
        raise space_not_found()
    return space


def require_open(space: CommunitySpace) -> None:
    if space.is_archived:
        raise conflict("This space is archived and read-only.", SPACE_ARCHIVED)


def require_unlocked(post: CommunityPost) -> None:
    if post.locked_at is not None:
        raise conflict("This post is locked.", POST_LOCKED)


def require_anonymous_ok(space: CommunitySpace, is_anonymous: bool) -> None:
    if is_anonymous and not space.anonymous_allowed:
        raise field_error(
            ["is_anonymous"], "This space does not allow anonymous posts.", ANONYMOUS_NOT_ALLOWED
        )


def resolve_author_role(space: CommunitySpace, who: Viewer, requested: str | None) -> str:
    """D6: the role a member posts or comments as.

    A requested role must be one they hold (422 ROLE_NOT_HELD) and one the
    space accepts (403 ROLE_NOT_ALLOWED). Left out: their primary role when
    the space accepts it, else the first held role it accepts.
    """
    usable = allowed_roles_for(space, who.roles)
    if requested is not None:
        if requested not in who.roles:
            raise field_error(["author_role"], "You do not hold this role.", ROLE_NOT_HELD)
        if requested not in usable:
            raise AppException(
                ROLE_NOT_ALLOWED, "This space does not accept posts from this role.", 403
            )
        return requested
    if not usable:
        raise AppException(ROLE_NOT_ALLOWED, "None of your roles can take part in this space.", 403)
    return usable[0]


def check_space_role_target(space: CommunitySpace, roles: list[str]) -> None:
    """Admin: a space moderator or host must be able to enter the space."""
    if not can_enter(space, roles):
        raise field_error(
            ["role_in_space"],
            "This user holds no role that can enter the space.",
            NO_SPACE_ACCESS,
        )


async def load_visible_post(
    db: AsyncSession, post_id: uuid.UUID, who: Viewer, *, lock: bool = False
) -> tuple[CommunityPost, CommunitySpace]:
    """A post the caller may read: in a space they can enter, not deleted,
    and published or flagged (the author also sees their own hidden or
    removed post). Anything else is a 404."""
    stmt = select(CommunityPost).where(
        CommunityPost.id == post_id, CommunityPost.deleted_at.is_(None)
    )
    if lock:
        stmt = stmt.with_for_update()
    post = (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one_or_none()
    if post is None:
        raise post_not_found()
    space = await db.get(CommunitySpace, post.space_id)
    if space is None or not can_enter(space, who.roles):
        raise post_not_found()
    if (
        post.status not in VISIBLE_STATUSES
        and post.author_id != who.id
        # 10h: space moderators and hosts can read hidden content in their space.
        and not is_space_staff(await space_role(db, space.id, who.id))
    ):
        raise post_not_found()
    return post, space


# ------------------------------------------------------------------ 10h moderation

HIDDEN_NOTE = "Hidden by the moderators for breaking the community guidelines."


def moderation_note(row: CommunityPost | CommunityComment, *, may_see: bool) -> str | None:
    """Why a post or comment is hidden or removed: for its author and the
    space's moderators and hosts only."""
    if not may_see or row.status in VISIBLE_STATUSES:
        return None
    return row.removed_reason or HIDDEN_NOTE


async def active_mute(db: AsyncSession, user_id: uuid.UUID) -> CommunityMute | None:
    return (
        await db.execute(
            select(CommunityMute).where(
                CommunityMute.user_id == user_id,
                CommunityMute.lifted_at.is_(None),
                CommunityMute.muted_until > now(),
            )
        )
    ).scalar_one_or_none()


async def require_not_muted(db: AsyncSession, user: User) -> None:
    """403 COMMUNITY_MUTED for posting, commenting, editing, helpful votes,
    poll votes, joining and moderating. Reading, bookmarks, leaving and
    deleting your own content stay allowed."""
    mute = await active_mute(db, user.id)
    if mute is not None:
        until = aware(mute.muted_until).strftime("%d %b %Y %H:%M UTC")
        raise AppException(COMMUNITY_MUTED, f"You are muted in the community until {until}.", 403)


# ------------------------------------------------------------------ write limits


def _is_new_account(user: User) -> bool:
    days = get_settings().COMMUNITY_NEW_ACCOUNT_DAYS
    return aware(user.created_at) > now() - timedelta(days=days)


async def _hit(key: str, limit: int, window: int) -> None:
    if not await rate_limiter.check(key, limit, window):
        raise rate_limited()


async def limit_posts(user: User) -> None:
    s = get_settings()
    daily = (
        s.COMMUNITY_NEW_ACCOUNT_POST_DAILY_LIMIT
        if _is_new_account(user)
        else s.COMMUNITY_POST_DAILY_LIMIT
    )
    await _hit(f"community_post:{user.id}", s.COMMUNITY_POST_LIMIT, s.COMMUNITY_POST_WINDOW_SECONDS)
    await _hit(f"community_post_day:{user.id}", daily, 86400)


async def limit_comments(user: User) -> None:
    s = get_settings()
    daily = (
        s.COMMUNITY_NEW_ACCOUNT_COMMENT_DAILY_LIMIT
        if _is_new_account(user)
        else s.COMMUNITY_COMMENT_DAILY_LIMIT
    )
    await _hit(
        f"community_comment:{user.id}",
        s.COMMUNITY_COMMENT_LIMIT,
        s.COMMUNITY_COMMENT_WINDOW_SECONDS,
    )
    await _hit(f"community_comment_day:{user.id}", daily, 86400)


async def limit_reactions(user: User) -> None:
    s = get_settings()
    await _hit(
        f"community_reaction:{user.id}",
        s.COMMUNITY_REACTION_LIMIT,
        s.COMMUNITY_REACTION_WINDOW_SECONDS,
    )


async def limit_views(user: User) -> None:
    s = get_settings()
    await _hit(f"community_view:{user.id}", s.COMMUNITY_VIEW_LIMIT, s.COMMUNITY_VIEW_WINDOW_SECONDS)


async def limit_joins(user: User) -> None:
    s = get_settings()
    await _hit(f"community_join:{user.id}", s.COMMUNITY_JOIN_LIMIT, s.COMMUNITY_JOIN_WINDOW_SECONDS)


def check_links(fields: dict[str, str], max_links: int) -> None:
    """Spam caps across the given fields: links and @mentions."""
    links = sum(len(_LINK.findall(v)) for v in fields.values())
    if links > max_links:
        raise field_error(
            [next(iter(fields))], f"At most {max_links} links are allowed.", TOO_MANY_LINKS
        )
    mentions = sum(len(_MENTION.findall(v)) for v in fields.values())
    if mentions > MAX_MENTIONS:
        raise field_error(
            [next(iter(fields))],
            f"At most {MAX_MENTIONS} @mentions are allowed.",
            TOO_MANY_MENTIONS,
        )


def within_edit_window(created_at: datetime) -> bool:
    minutes = get_settings().COMMUNITY_EDIT_WINDOW_MINUTES
    return now() <= aware(created_at) + timedelta(minutes=minutes)


# ------------------------------------------------------------------ author blocks


async def users_by_id(db: AsyncSession, ids: Iterable[uuid.UUID | None]) -> dict[uuid.UUID, User]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = await db.execute(select(User).where(User.id.in_(wanted), User.deleted_at.is_(None)))
    return {u.id: u for u in rows.scalars()}


def author_ref(user: User | None, role: str | None) -> AuthorRef | None:
    if user is None:
        return None
    return AuthorRef(
        id=user.id,
        display_name=user.display_name,
        handle=user.handle,
        avatar_initials=user.avatar_initials,
        avatar_url=user.avatar_url,
        headline=user.headline,
        role=role,  # type: ignore[arg-type]
        verified=user.verification == ReviewState.verified,
    )


def public_author(
    users: dict[uuid.UUID, User], author_id: uuid.UUID | None, role: str, anonymous: bool
) -> AuthorRef | None:
    """The author block, or None for anonymous content (D3)."""
    if anonymous or author_id is None:
        return None
    return author_ref(users.get(author_id), role)


async def expert_labels(
    db: AsyncSession, pairs: Iterable[tuple[uuid.UUID | None, str, bool]]
) -> dict[tuple[uuid.UUID, str], str]:
    """D7: ``(author_id, author_role) -> label`` for one page, one query.

    A label shows only when the author holds a current verification for the
    role they wrote as, and never on anonymous content.
    """
    wanted = {(a, r) for a, r, anon in pairs if a is not None and not anon}
    user_ids = {a for a, _ in wanted}
    if not user_ids:
        return {}
    rows = await db.execute(
        select(
            Verification.subject_user_id, Verification.verification_type, Verification.expires_at
        ).where(
            Verification.subject_user_id.in_(user_ids),
            Verification.verification_type.in_(list(EXPERT_LABELS)),
            Verification.status == VerificationStatus.verified,
        )
    )
    current = now()
    labels: dict[tuple[uuid.UUID, str], str] = {}
    for user_id, vtype, expires_at in rows:
        if expires_at is not None and aware(expires_at) <= current:
            continue
        role, label = EXPERT_LABELS[vtype]
        if user_id is not None and (user_id, role) in wanted:
            labels[(user_id, role)] = label
    return labels


# ------------------------------------------------------------------ batch lookups


async def enterable_space_ids(db: AsyncSession, who: Viewer) -> list[uuid.UUID]:
    """Spaces the caller can enter. Spaces are a small reference table, so
    the role rule runs in Python and list queries filter on ``IN (...)``."""
    rows = (await db.execute(select(CommunitySpace))).scalars().all()
    return [s.id for s in rows if can_enter(s, who.roles)]


async def my_reactions(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    post_ids: Iterable[uuid.UUID] = (),
    comment_ids: Iterable[uuid.UUID] = (),
) -> set[tuple[str, uuid.UUID]]:
    """``{(kind, target_id)}`` the caller has on one page of items."""
    posts, comments = set(post_ids), set(comment_ids)
    found: set[tuple[str, uuid.UUID]] = set()
    if posts:
        rows = await db.execute(
            select(CommunityReaction.kind, CommunityReaction.post_id).where(
                CommunityReaction.user_id == user_id, CommunityReaction.post_id.in_(posts)
            )
        )
        found |= {(str(k), t) for k, t in rows if t is not None}
    if comments:
        rows = await db.execute(
            select(CommunityReaction.kind, CommunityReaction.comment_id).where(
                CommunityReaction.user_id == user_id, CommunityReaction.comment_id.in_(comments)
            )
        )
        found |= {(str(k), t) for k, t in rows if t is not None}
    return found


async def bump_comments(db: AsyncSession, post_id: uuid.UUID, delta: int) -> None:
    """Atomic ``comment_count`` change (never below zero)."""
    stmt = (
        update(CommunityPost)
        .where(CommunityPost.id == post_id)
        .values(comment_count=CommunityPost.comment_count + delta)
    )
    if delta < 0:
        stmt = stmt.where(CommunityPost.comment_count > 0)
    await db.execute(stmt)


async def restored_status(db: AsyncSession, subject_type: str, subject_id: uuid.UUID) -> PostStatus:
    """What a hidden or removed item goes back to: ``flagged`` while a scan
    (content) case about it is still open, else ``published``."""
    open_case = await db.scalar(
        select(ModerationCase.id).where(
            ModerationCase.subject_type == subject_type,
            ModerationCase.subject_id == subject_id,
            ModerationCase.case_type == CaseType.content,
            ModerationCase.status.in_([s.value for s in ACTIVE_STATUSES]),
        )
    )
    return PostStatus.flagged if open_case is not None else PostStatus.published


async def apply_status(
    db: AsyncSession,
    row: CommunityPost | CommunityComment,
    status: str,
    *,
    reason: str | None,
    by: uuid.UUID | None,
    via: str,
) -> str:
    """10h: move a post or comment between visible and hidden / removed.
    Keeps ``comment_count`` in step (visible comments only), unpins hidden
    posts and records who acted. Returns the previous status."""
    before = row.status
    was_visible = before in VISIBLE_STATUSES
    visible = status in VISIBLE_STATUSES
    stamp = now()
    row.status = status
    row.removed_reason = None if visible else reason
    row.moderated_by = by
    row.moderated_at = stamp
    row.moderated_via = via
    row.updated_at = stamp
    if isinstance(row, CommunityPost):
        if not visible:
            row.pinned_at = None
    elif was_visible != visible and row.deleted_at is None:
        await bump_comments(db, row.post_id, +1 if visible else -1)
    return before
