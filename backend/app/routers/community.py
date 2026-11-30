"""Step 10a-10e router: spaces, membership, posts, feeds, comments, reactions,
reports, moderation, AMAs and RSVPs.

- ``/community/spaces``                      list and read (any signed-in user);
- ``/community/spaces/{slug}/membership``    follow / unfollow;
- ``/community/spaces`` POST, ``/community/spaces/{space_id}`` PATCH and
  ``.../moderators/{user_id}``               platform admin only;
- ``/community/spaces/{slug}/posts`` POST     start a post (10b);
- ``/community/posts/{post_id}``             read / author edit / delete;
- ``/community/feed``                        cursor-paginated feeds;
- ``/community/scan``                        composer dry-run rules scan;
- ``/community/posts/{post_id}/comments``    thread (cursor) / comment (10c);
- ``/community/comments/{comment_id}``       author edit / delete;
- ``/community/posts/{post_id}/accepted-comment``  question author only;
- ``.../reactions/{kind}``                   helpful / bookmark toggles;
- ``/community/bookmarks``                   the caller's bookmarks (cursor);
- ``/community/posts/{post_id}/pin|lock``     moderators / admins (10d);
- ``.../moderation``                         hide / remove / restore a post or comment;
- ``/community/spaces/{slug}/restrictions``  mute / ban members of a space;
- ``/community/reports``                     report (any user), queue + resolve
                                             (moderators / admins);
- ``.../author-reveal``                      platform admin: unmask an anonymous author;
- ``/community/amas``                        list / read (any user), schedule /
                                             edit / cancel (platform admin) (10e);
- ``/community/amas/{ama_id}/rsvp``           RSVP / cancel an RSVP.

Members address a space by its public slug; admin writes use the stable id,
so renaming never breaks an admin tool. Thin layer (AGENTS.md section 3):
access rules and 404-for-hidden-spaces live in ``community_space_service``.
"""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user, require_role
from app.db.session import get_db
from app.models.community import (
    TAG_MAX,
    ModerationTarget,
    ReactionKind,
    ReportStatus,
    SpaceCategory,
)
from app.models.user import User, UserRole
from app.schemas.community import (
    AmaWhen,
    CommunityAcceptRequest,
    CommunityAmaCreate,
    CommunityAmaPage,
    CommunityAmaRead,
    CommunityAmaUpdate,
    CommunityAuthor,
    CommunityCommentCreate,
    CommunityCommentPage,
    CommunityCommentRead,
    CommunityCommentUpdate,
    CommunityFeedPage,
    CommunityModerationUpdate,
    CommunityModeratorRead,
    CommunityPostCreate,
    CommunityPostRead,
    CommunityPostUpdate,
    CommunityReactionRead,
    CommunityReportCreate,
    CommunityReportPage,
    CommunityReportRead,
    CommunityReportResolve,
    CommunityRestrictionPage,
    CommunityRestrictionRead,
    CommunityRestrictionUpdate,
    CommunityRevealRequest,
    CommunityScanRead,
    CommunityScanRequest,
    CommunitySpaceCreate,
    CommunitySpacePage,
    CommunitySpaceRead,
    CommunitySpaceUpdate,
    FeedTab,
)
from app.services import (
    community_ama_service,
    community_comment_service,
    community_moderation_service,
    community_post_service,
    community_reaction_service,
    community_space_service,
)

router = APIRouter(prefix="/community", tags=["community"])

DB = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
Admin = Annotated[User, Depends(require_role(UserRole.admin))]

_HIDDEN: dict[int | str, dict[str, Any]] = {
    404: {"description": "No such space, or the caller's roles cannot see it (SPACE_NOT_FOUND)."}
}
_ADMIN: dict[int | str, dict[str, Any]] = {403: {"description": "Platform admin only."}}
_RATE: dict[int | str, dict[str, Any]] = {429: {"description": "Too many join/leave requests."}}


@router.get(
    "/spaces",
    response_model=CommunitySpacePage,
    summary="List the community spaces the caller can see",
    responses={403: {"description": "include_archived without the admin role."}},
)
async def list_spaces(
    db: DB,
    user: CurrentUser,
    category: SpaceCategory | None = None,
    joined: Annotated[
        bool | None, Query(description="Only spaces the caller follows (or not).")
    ] = None,
    include_archived: Annotated[bool, Query(description="Platform admin only.")] = False,
    include_locked: Annotated[
        bool,
        Query(
            description="Also list spaces outside the caller's roles as locked entries "
            "(``can_access`` false; name, audience and roles only)."
        ),
    ] = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CommunitySpacePage:
    """Ordered by ``display_order`` then name. Role lounges appear only to
    users holding one of the space's ``allowed_roles``, unless
    ``include_locked`` asks for them as locked entries."""
    return await community_space_service.list_spaces(
        db,
        user,
        category=category,
        joined=joined,
        include_archived=include_archived,
        limit=limit,
        offset=offset,
        include_locked=include_locked,
    )


@router.get(
    "/spaces/{slug}",
    response_model=CommunitySpaceRead,
    summary="Read one space",
    responses=_HIDDEN,
)
async def get_space(slug: str, db: DB, user: CurrentUser) -> CommunitySpaceRead:
    return await community_space_service.get_space(db, user, slug)


@router.put(
    "/spaces/{slug}/membership",
    response_model=CommunitySpaceRead,
    summary="Follow a space",
    responses={**_HIDDEN, **_RATE, 409: {"description": "The space is archived (SPACE_ARCHIVED)."}},
)
async def join_space(slug: str, db: DB, user: CurrentUser) -> CommunitySpaceRead:
    """Idempotent. Following never changes access; it feeds the
    "Following" tab and the member count."""
    return await community_space_service.join(db, user, slug)


@router.delete(
    "/spaces/{slug}/membership",
    status_code=204,
    summary="Unfollow a space",
    responses={
        **_HIDDEN,
        **_RATE,
        409: {"description": "Moderators must be revoked first (MODERATOR_CANNOT_LEAVE)."},
    },
)
async def leave_space(slug: str, db: DB, user: CurrentUser) -> Response:
    await community_space_service.leave(db, user, slug)
    return Response(status_code=204)


@router.post(
    "/spaces",
    response_model=CommunitySpaceRead,
    status_code=201,
    summary="Create a space (platform admin)",
    responses={**_ADMIN, 409: {"description": "Slug already used (SLUG_TAKEN)."}},
)
async def create_space(payload: CommunitySpaceCreate, db: DB, admin: Admin) -> CommunitySpaceRead:
    return await community_space_service.create_space(db, admin, payload)


@router.patch(
    "/spaces/{space_id}",
    response_model=CommunitySpaceRead,
    summary="Update or archive a space (platform admin)",
    responses={**_ADMIN, 404: {"description": "No such space."}},
)
async def update_space(
    space_id: uuid.UUID, payload: CommunitySpaceUpdate, db: DB, admin: Admin
) -> CommunitySpaceRead:
    return await community_space_service.update_space(db, admin, space_id, payload)


@router.put(
    "/spaces/{space_id}/moderators/{user_id}",
    response_model=CommunityModeratorRead,
    summary="Make a user a moderator of a space (platform admin)",
    responses={
        **_ADMIN,
        404: {"description": "No such space or user."},
        422: {"description": "The user is inactive, unverified, or cannot access the space."},
    },
)
async def grant_moderator(
    space_id: uuid.UUID, user_id: uuid.UUID, db: DB, admin: Admin
) -> CommunityModeratorRead:
    return await community_space_service.grant_moderator(db, admin, space_id, user_id)


@router.delete(
    "/spaces/{space_id}/moderators/{user_id}",
    status_code=204,
    summary="Remove a moderator (platform admin)",
    responses={**_ADMIN, 404: {"description": "No such space, or not a moderator."}},
)
async def revoke_moderator(
    space_id: uuid.UUID, user_id: uuid.UUID, db: DB, admin: Admin
) -> Response:
    """The user keeps following the space as a plain member."""
    await community_space_service.revoke_moderator(db, admin, space_id, user_id)
    return Response(status_code=204)


# ------------------------------------------------------------------ 10b posts

_POST_HIDDEN: dict[int | str, dict[str, Any]] = {
    404: {
        "description": "No such post, it was deleted or moderated, or its space is hidden "
        "from the caller (POST_NOT_FOUND)."
    }
}
_WRITE: dict[int | str, dict[str, Any]] = {
    403: {"description": "Needs an active account with a verified email (or: not the author)."},
    409: {"description": "The space is archived (SPACE_ARCHIVED)."},
    422: {
        "description": "Invalid input, a post type the space does not allow, or content "
        "the rules scan blocked (CONTENT_BLOCKED)."
    },
    429: {"description": "Too many posts or edits."},
}


@router.post(
    "/spaces/{slug}/posts",
    response_model=CommunityPostRead,
    status_code=201,
    summary="Start a post in a space",
    responses={**_HIDDEN, **_WRITE},
)
async def create_post(
    slug: str, payload: CommunityPostCreate, db: DB, user: CurrentUser
) -> CommunityPostRead:
    """Scanned before publishing: blocked content is a 422; content with
    warnings is published and ``moderation_warnings`` lists them."""
    return await community_post_service.create_post(db, user, slug, payload)


@router.get(
    "/posts/{post_id}",
    response_model=CommunityPostRead,
    summary="Read one post",
    responses=_POST_HIDDEN,
)
async def get_post(post_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityPostRead:
    return await community_post_service.get_post(db, user, post_id)


@router.patch(
    "/posts/{post_id}",
    response_model=CommunityPostRead,
    summary="Edit your post (title, content, tags)",
    responses={**_POST_HIDDEN, **_WRITE},
)
async def update_post(
    post_id: uuid.UUID, payload: CommunityPostUpdate, db: DB, user: CurrentUser
) -> CommunityPostRead:
    return await community_post_service.update_post(db, user, post_id, payload)


@router.delete(
    "/posts/{post_id}",
    status_code=204,
    summary="Delete your post",
    responses={**_POST_HIDDEN, 403: {"description": "Not the author."}},
)
async def delete_post(post_id: uuid.UUID, db: DB, user: CurrentUser) -> Response:
    await community_post_service.delete_post(db, user, post_id)
    return Response(status_code=204)


@router.get(
    "/feed",
    response_model=CommunityFeedPage,
    summary="Community feed (cursor pagination)",
    responses={
        404: {"description": "The named space is hidden from the caller (SPACE_NOT_FOUND)."},
        422: {"description": "Bad tag, or a cursor from another tab (INVALID_CURSOR)."},
    },
)
async def feed(
    db: DB,
    user: CurrentUser,
    tab: FeedTab = FeedTab.for_you,
    space: Annotated[str | None, Query(max_length=80, description="Space slug.")] = None,
    tag: Annotated[str | None, Query(max_length=TAG_MAX + 1)] = None,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> CommunityFeedPage:
    """Newest first (``for_you``, ``following``, ``unanswered``) or most
    helpful within 7 / 30 days (``trending`` / ``top``). Pass
    ``next_cursor`` back as ``cursor`` with the same tab and filters."""
    return await community_post_service.feed(
        db, user, tab=tab, space_slug=space, tag=tag, cursor=cursor, limit=limit
    )


@router.post(
    "/scan",
    response_model=CommunityScanRead,
    summary="Check a draft against the community rules (nothing is stored)",
    responses={429: {"description": "Too many checks."}},
)
async def scan(payload: CommunityScanRequest, db: DB, user: CurrentUser) -> CommunityScanRead:
    return await community_post_service.scan(db, user, payload)


# ------------------------------------------------------------------ 10c comments

_COMMENT_HIDDEN: dict[int | str, dict[str, Any]] = {
    404: {
        "description": "No such comment, it was deleted or moderated, or its post / space is "
        "hidden from the caller (COMMENT_NOT_FOUND)."
    }
}


@router.get(
    "/posts/{post_id}/comments",
    response_model=CommunityCommentPage,
    summary="A post's comment thread (cursor pagination)",
    responses={**_POST_HIDDEN, 422: {"description": "Bad cursor (INVALID_CURSOR)."}},
)
async def list_comments(
    post_id: uuid.UUID,
    db: DB,
    user: CurrentUser,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> CommunityCommentPage:
    """Top-level comments oldest first, each with all of its replies.
    Deleted comments stay as placeholders (``is_deleted``)."""
    return await community_comment_service.list_comments(
        db, user, post_id, cursor=cursor, limit=limit
    )


@router.post(
    "/posts/{post_id}/comments",
    response_model=CommunityCommentRead,
    status_code=201,
    summary="Comment on a post, or reply to a top-level comment",
    responses={**_POST_HIDDEN, **_WRITE},
)
async def create_comment(
    post_id: uuid.UUID, payload: CommunityCommentCreate, db: DB, user: CurrentUser
) -> CommunityCommentRead:
    return await community_comment_service.create_comment(db, user, post_id, payload)


@router.patch(
    "/comments/{comment_id}",
    response_model=CommunityCommentRead,
    summary="Edit your comment",
    responses={**_COMMENT_HIDDEN, **_WRITE},
)
async def update_comment(
    comment_id: uuid.UUID, payload: CommunityCommentUpdate, db: DB, user: CurrentUser
) -> CommunityCommentRead:
    return await community_comment_service.update_comment(db, user, comment_id, payload)


@router.delete(
    "/comments/{comment_id}",
    status_code=204,
    summary="Delete your comment (it stays as a placeholder)",
    responses={**_COMMENT_HIDDEN, 403: {"description": "Not the author."}},
)
async def delete_comment(comment_id: uuid.UUID, db: DB, user: CurrentUser) -> Response:
    await community_comment_service.delete_comment(db, user, comment_id)
    return Response(status_code=204)


@router.put(
    "/posts/{post_id}/accepted-comment",
    response_model=CommunityPostRead,
    summary="Accept an answer (question author)",
    responses={
        **_POST_HIDDEN,
        403: {"description": "Not the question's author, or cannot post."},
        409: {"description": "Not a question (NOT_A_QUESTION) or archived space."},
        422: {"description": "The comment is not a live top-level comment of this post."},
    },
)
async def accept_comment(
    post_id: uuid.UUID, payload: CommunityAcceptRequest, db: DB, user: CurrentUser
) -> CommunityPostRead:
    return await community_comment_service.accept(db, user, post_id, payload)


@router.delete(
    "/posts/{post_id}/accepted-comment",
    status_code=204,
    summary="Clear the accepted answer (question author)",
    responses={**_POST_HIDDEN, 403: {"description": "Not the question's author."}},
)
async def unaccept_comment(post_id: uuid.UUID, db: DB, user: CurrentUser) -> Response:
    await community_comment_service.unaccept(db, user, post_id)
    return Response(status_code=204)


# ------------------------------------------------------------------ 10c reactions

_REACT: dict[int | str, dict[str, Any]] = {
    403: {"description": "Own content, or (helpful) cannot post."},
    409: {"description": "Helpful votes in an archived space (SPACE_ARCHIVED)."},
    429: {"description": "Too many reactions."},
}


@router.put(
    "/posts/{post_id}/reactions/{kind}",
    response_model=CommunityReactionRead,
    summary="Mark a post helpful, or bookmark it",
    responses={**_POST_HIDDEN, **_REACT},
)
async def react_post(
    post_id: uuid.UUID, kind: ReactionKind, db: DB, user: CurrentUser
) -> CommunityReactionRead:
    """Idempotent. Bookmarks are private and need only access to the post."""
    return await community_reaction_service.react_post(db, user, post_id, kind, True)


@router.delete(
    "/posts/{post_id}/reactions/{kind}",
    response_model=CommunityReactionRead,
    summary="Remove your helpful vote or bookmark",
    responses={**_POST_HIDDEN, **_REACT},
)
async def unreact_post(
    post_id: uuid.UUID, kind: ReactionKind, db: DB, user: CurrentUser
) -> CommunityReactionRead:
    return await community_reaction_service.react_post(db, user, post_id, kind, False)


@router.put(
    "/comments/{comment_id}/reactions/helpful",
    response_model=CommunityReactionRead,
    summary="Mark a comment helpful",
    responses={**_COMMENT_HIDDEN, **_REACT},
)
async def react_comment(comment_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityReactionRead:
    return await community_reaction_service.react_comment(db, user, comment_id, True)


@router.delete(
    "/comments/{comment_id}/reactions/helpful",
    response_model=CommunityReactionRead,
    summary="Remove your helpful vote from a comment",
    responses={**_COMMENT_HIDDEN, **_REACT},
)
async def unreact_comment(
    comment_id: uuid.UUID, db: DB, user: CurrentUser
) -> CommunityReactionRead:
    return await community_reaction_service.react_comment(db, user, comment_id, False)


@router.get(
    "/bookmarks",
    response_model=CommunityFeedPage,
    summary="Your bookmarked posts, newest bookmark first (cursor pagination)",
    responses={422: {"description": "Bad cursor (INVALID_CURSOR)."}},
)
async def bookmarks(
    db: DB,
    user: CurrentUser,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> CommunityFeedPage:
    return await community_reaction_service.bookmarks(db, user, cursor=cursor, limit=limit)


# ------------------------------------------------------------------ 10d moderation

_MOD: dict[int | str, dict[str, Any]] = {
    403: {"description": "Not a moderator of this space nor a platform admin."}
}
_STATUS: dict[int | str, dict[str, Any]] = {
    403: {
        "description": "Not a moderator of this space nor a platform admin, or a moderator "
        "trying to bring back removed content (admins only)."
    },
    422: {"description": "A reason is required to hide or remove."},
}


@router.put(
    "/posts/{post_id}/pin",
    response_model=CommunityPostRead,
    summary="Pin a post to the top of its space",
    responses={
        **_POST_HIDDEN,
        **_MOD,
        409: {"description": "Not published (POST_NOT_PUBLISHED) or PIN_LIMIT_REACHED."},
    },
)
async def pin_post(post_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityPostRead:
    """Idempotent. Pinned posts come back in the ``pinned`` list of the
    first feed page for that space."""
    return await community_moderation_service.pin(db, user, post_id, True)


@router.delete(
    "/posts/{post_id}/pin",
    response_model=CommunityPostRead,
    summary="Unpin a post",
    responses={**_POST_HIDDEN, **_MOD},
)
async def unpin_post(post_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityPostRead:
    return await community_moderation_service.pin(db, user, post_id, False)


@router.put(
    "/posts/{post_id}/lock",
    response_model=CommunityPostRead,
    summary="Lock a post: no new comments or edits",
    responses={**_POST_HIDDEN, **_MOD},
)
async def lock_post(post_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityPostRead:
    """Idempotent. Helpful votes and bookmarks keep working."""
    return await community_moderation_service.lock(db, user, post_id, True)


@router.delete(
    "/posts/{post_id}/lock",
    response_model=CommunityPostRead,
    summary="Unlock a post",
    responses={**_POST_HIDDEN, **_MOD},
)
async def unlock_post(post_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityPostRead:
    return await community_moderation_service.lock(db, user, post_id, False)


@router.put(
    "/posts/{post_id}/moderation",
    response_model=CommunityPostRead,
    summary="Hide, remove or restore a post",
    responses={**_POST_HIDDEN, **_STATUS},
)
async def moderate_post(
    post_id: uuid.UUID, payload: CommunityModerationUpdate, db: DB, user: CurrentUser
) -> CommunityPostRead:
    """``hidden`` / ``removed`` take the post out of every feed for
    non-moderators; ``published`` restores it."""
    return await community_moderation_service.set_post_status(db, user, post_id, payload)


@router.put(
    "/comments/{comment_id}/moderation",
    response_model=CommunityCommentRead,
    summary="Hide, remove or restore a comment",
    responses={**_COMMENT_HIDDEN, **_STATUS},
)
async def moderate_comment(
    comment_id: uuid.UUID, payload: CommunityModerationUpdate, db: DB, user: CurrentUser
) -> CommunityCommentRead:
    """A hidden / removed comment stays in the thread as a placeholder for
    non-moderators; the post's ``comment_count`` follows."""
    return await community_moderation_service.set_comment_status(db, user, comment_id, payload)


@router.get(
    "/spaces/{slug}/restrictions",
    response_model=CommunityRestrictionPage,
    summary="Users muted or banned in a space",
    responses={**_HIDDEN, **_MOD},
)
async def list_restrictions(
    slug: str,
    db: DB,
    user: CurrentUser,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CommunityRestrictionPage:
    return await community_moderation_service.list_restrictions(
        db, user, slug, limit=limit, offset=offset
    )


@router.put(
    "/spaces/{slug}/restrictions/{user_id}",
    response_model=CommunityRestrictionRead,
    summary="Mute or ban a user in a space",
    responses={
        **_HIDDEN,
        403: {"description": "Not a moderator here, or the target is a platform admin."},
        404: {"description": "Hidden space (SPACE_NOT_FOUND) or USER_NOT_FOUND."},
        409: {"description": "The target moderates this space (TARGET_IS_MODERATOR)."},
        422: {"description": "Bad muted_until, missing reason, or yourself."},
    },
)
async def restrict_member(
    slug: str,
    user_id: uuid.UUID,
    payload: CommunityRestrictionUpdate,
    db: DB,
    user: CurrentUser,
) -> CommunityRestrictionRead:
    """A ban also unfollows the space. Re-sending replaces the restriction."""
    return await community_moderation_service.restrict(db, user, slug, user_id, payload)


@router.delete(
    "/spaces/{slug}/restrictions/{user_id}",
    status_code=204,
    summary="Lift a mute or ban",
    responses={**_HIDDEN, **_MOD},
)
async def unrestrict_member(slug: str, user_id: uuid.UUID, db: DB, user: CurrentUser) -> Response:
    """Idempotent. The user does not start following again."""
    await community_moderation_service.unrestrict(db, user, slug, user_id)
    return Response(status_code=204)


@router.post(
    "/reports",
    response_model=CommunityReportRead,
    status_code=201,
    summary="Report a post or comment",
    responses={
        404: {"description": "The target does not exist or is hidden from the caller."},
        409: {"description": "You already reported it (ALREADY_REPORTED)."},
        422: {"description": "Invalid input, or your own content."},
        429: {"description": "Too many reports."},
    },
)
async def create_report(
    payload: CommunityReportCreate, db: DB, user: CurrentUser
) -> CommunityReportRead:
    """Severity is set by the server from the category."""
    return await community_moderation_service.create_report(db, user, payload)


@router.get(
    "/reports",
    response_model=CommunityReportPage,
    summary="Moderation queue: reports in the spaces you moderate (cursor pagination)",
    responses={
        403: {"description": "Not a moderator (of the named space) nor a platform admin."},
        404: {"description": "The named space is hidden from the caller (SPACE_NOT_FOUND)."},
        422: {"description": "Bad cursor (INVALID_CURSOR)."},
    },
)
async def report_queue(
    db: DB,
    user: CurrentUser,
    space: Annotated[str | None, Query(max_length=80, description="Space slug.")] = None,
    status: ReportStatus = ReportStatus.open,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> CommunityReportPage:
    """Newest first. Platform admins see every space."""
    return await community_moderation_service.queue(
        db, user, space_slug=space, status=status, cursor=cursor, limit=limit
    )


@router.put(
    "/reports/{report_id}/resolution",
    response_model=CommunityReportRead,
    summary="Close a report as actioned or dismissed",
    responses={
        403: {"description": "A moderator trying to bring back removed content."},
        404: {"description": "No such report in a space you moderate (REPORT_NOT_FOUND)."},
        409: {"description": "Already closed (REPORT_ALREADY_RESOLVED)."},
        422: {"description": "target_action without actioned, or without a reason."},
    },
)
async def resolve_report(
    report_id: uuid.UUID, payload: CommunityReportResolve, db: DB, user: CurrentUser
) -> CommunityReportRead:
    """Closes every open report on the same target. ``target_action`` hides
    or removes the target in the same step."""
    return await community_moderation_service.resolve(db, user, report_id, payload)


_REVEAL: dict[int | str, dict[str, Any]] = {
    **_ADMIN,
    404: {"description": "No such content, or the author's account is gone."},
    409: {"description": "The content is not anonymous (NOT_ANONYMOUS)."},
}


@router.post(
    "/posts/{post_id}/author-reveal",
    response_model=CommunityAuthor,
    summary="Reveal the author of an anonymous post (audited)",
    responses=_REVEAL,
)
async def reveal_post_author(
    post_id: uuid.UUID, payload: CommunityRevealRequest, db: DB, admin: Admin
) -> CommunityAuthor:
    return await community_moderation_service.reveal_author(
        db, admin, ModerationTarget.post, post_id, payload
    )


@router.post(
    "/comments/{comment_id}/author-reveal",
    response_model=CommunityAuthor,
    summary="Reveal the author of an anonymous comment (audited)",
    responses=_REVEAL,
)
async def reveal_comment_author(
    comment_id: uuid.UUID, payload: CommunityRevealRequest, db: DB, admin: Admin
) -> CommunityAuthor:
    return await community_moderation_service.reveal_author(
        db, admin, ModerationTarget.comment, comment_id, payload
    )


# ------------------------------------------------------------------ 10e AMAs

_AMA_HIDDEN: dict[int | str, dict[str, Any]] = {
    404: {"description": "No such AMA (AMA_NOT_FOUND)."}
}


@router.get(
    "/amas",
    response_model=CommunityAmaPage,
    summary="Scheduled AMAs (cursor pagination)",
    responses={422: {"description": "Bad cursor (INVALID_CURSOR)."}},
)
async def list_amas(
    db: DB,
    user: CurrentUser,
    when: AmaWhen = AmaWhen.upcoming,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> CommunityAmaPage:
    """``upcoming``: not ended (live ones included), soonest first;
    ``past``: most recent first; ``mine``: your RSVPs that have not ended,
    cancelled ones included so you can see the cancellation."""
    return await community_ama_service.list_amas(db, user, when=when, cursor=cursor, limit=limit)


@router.get(
    "/amas/{ama_id}",
    response_model=CommunityAmaRead,
    summary="Read one AMA",
    responses=_AMA_HIDDEN,
)
async def get_ama(ama_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityAmaRead:
    return await community_ama_service.get_ama(db, user, ama_id)


@router.post(
    "/amas",
    response_model=CommunityAmaRead,
    status_code=201,
    summary="Schedule an AMA",
    responses={**_ADMIN, 422: {"description": "Past start, bad window or inactive host."}},
)
async def create_ama(payload: CommunityAmaCreate, db: DB, admin: Admin) -> CommunityAmaRead:
    return await community_ama_service.create_ama(db, admin, payload)


@router.patch(
    "/amas/{ama_id}",
    response_model=CommunityAmaRead,
    summary="Edit an AMA",
    responses={
        **_ADMIN,
        **_AMA_HIDDEN,
        409: {"description": "The AMA was cancelled (AMA_CANCELLED)."},
        422: {"description": "Invalid input, a past new start, or a bad window."},
    },
)
async def update_ama(
    ama_id: uuid.UUID, payload: CommunityAmaUpdate, db: DB, admin: Admin
) -> CommunityAmaRead:
    return await community_ama_service.update_ama(db, admin, ama_id, payload)


@router.delete(
    "/amas/{ama_id}",
    status_code=204,
    summary="Cancel an AMA",
    responses={**_ADMIN, **_AMA_HIDDEN, 409: {"description": "Already ended (AMA_ENDED)."}},
)
async def cancel_ama(ama_id: uuid.UUID, db: DB, admin: Admin) -> Response:
    """Idempotent. The AMA stays readable, marked cancelled."""
    await community_ama_service.cancel_ama(db, admin, ama_id)
    return Response(status_code=204)


_RSVP: dict[int | str, dict[str, Any]] = {
    **_AMA_HIDDEN,
    403: {"description": "Needs an active account with a verified email."},
    409: {"description": "The AMA ended (AMA_ENDED) or was cancelled (AMA_CANCELLED)."},
    429: {"description": "Too many RSVP changes."},
}


@router.put(
    "/amas/{ama_id}/rsvp",
    response_model=CommunityAmaRead,
    summary="RSVP to an AMA",
    responses=_RSVP,
)
async def rsvp(ama_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityAmaRead:
    """Idempotent; ``attendee_count`` is kept by the server."""
    return await community_ama_service.rsvp(db, user, ama_id, True)


@router.delete(
    "/amas/{ama_id}/rsvp",
    response_model=CommunityAmaRead,
    summary="Cancel your RSVP",
    responses=_RSVP,
)
async def cancel_rsvp(ama_id: uuid.UUID, db: DB, user: CurrentUser) -> CommunityAmaRead:
    return await community_ama_service.rsvp(db, user, ama_id, False)
