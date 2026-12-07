"""Community, member side (Steps 10a-10g): thin HTTP layer.

Every route needs a signed-in member (``get_current_user``: suspended and
deleted accounts are refused there). Writes also need a verified email.
Spaces, posts and comments the caller cannot reach are 404, never 403, so
a lounge's content is not confirmed to outsiders. Extra request fields are
a 422 (server-owned fields cannot be mass-assigned). Lists of posts and
comments use an opaque ``cursor`` (keyset on ``created_at, id``).

10e: ``GET /posts`` takes a feed ``tab`` and a ``tag``; ``GET
/tags/trending``. 10f: polls are created with ``POST /posts`` and voted on
with ``PUT /posts/{id}/poll/vote``. 10g: every post and comment is scanned
on the server before it is saved; ``POST /scan`` lets the compose box check
first. Reports go to ``POST /reports`` (15e, now also for posts and
comments).

Not here yet: moderation (10h), notifications (Step 12), search (13e).
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.community import PostType, ReactionKind
from app.models.user import User
from app.schemas.community import (
    TAG_PATTERN,
    CommunityAcceptedAnswerSet,
    CommunityCommentCreate,
    CommunityCommentPage,
    CommunityCommentRead,
    CommunityCommentUpdate,
    CommunityFeedPage,
    CommunityFeedTab,
    CommunityMembershipRead,
    CommunityMeRead,
    CommunityPollRead,
    CommunityPollVoteCreate,
    CommunityPostCreate,
    CommunityPostPage,
    CommunityPostRead,
    CommunityPostUpdate,
    CommunityReactionState,
    CommunityReplyPage,
    CommunityScanRequest,
    CommunityScanResult,
    CommunitySpaceDetail,
    CommunitySpaceMemberPage,
    CommunitySpacePage,
    CommunityTrendingTags,
)
from app.services import (
    community_comment_service,
    community_feed_service,
    community_poll_service,
    community_post_service,
    community_reaction_service,
    community_scan_service,
    community_space_service,
)

router = APIRouter(prefix="/community", tags=["community"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]
Slug = Annotated[str, Path(min_length=1, max_length=64)]
Cursor = Annotated[str | None, Query(max_length=200)]
Limit = Annotated[int, Query(ge=1, le=50)]

_AUTH: dict[int | str, dict[str, str]] = {401: {"description": "Not signed in"}}
_WRITE: dict[int | str, dict[str, str]] = {
    **_AUTH,
    403: {"description": "Email not verified, or not allowed (see the error code)"},
    429: {"description": "Rate limited"},
}
_SPACE: dict[int | str, dict[str, str]] = {**_AUTH, 404: {"description": "No such space"}}
_POST: dict[int | str, dict[str, str]] = {**_AUTH, 404: {"description": "No such post"}}
_COMMENT: dict[int | str, dict[str, str]] = {**_AUTH, 404: {"description": "No such comment"}}


# ------------------------------------------------------------------ 10a spaces


@router.get(
    "/spaces",
    response_model=CommunitySpacePage,
    summary="Community spaces",
    description="Live spaces in display order. Role lounges you cannot enter show their name, "
    "audience and size only (`has_access: false`). `joined=true` keeps the spaces you joined.",
    responses=_AUTH,
)
async def list_spaces(
    actor: Actor,
    db: DB,
    joined: bool | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CommunitySpacePage:
    return await community_space_service.list_spaces(
        db, actor, joined=joined, limit=limit, offset=offset
    )


@router.get(
    "/spaces/{slug}",
    response_model=CommunitySpaceDetail,
    summary="One space with its rules and staff",
    responses=_SPACE,
)
async def get_space(slug: Slug, actor: Actor, db: DB) -> CommunitySpaceDetail:
    return await community_space_service.get_space(db, actor, slug)


@router.put(
    "/spaces/{slug}/membership",
    response_model=CommunityMembershipRead,
    summary="Join a space (idempotent)",
    description="Joining is following: you do not need to join to post. 409 SPACE_ARCHIVED.",
    responses={**_WRITE, **_SPACE, 409: {"description": "Space archived"}},
)
async def join_space(slug: Slug, actor: Actor, db: DB) -> CommunityMembershipRead:
    return await community_space_service.join(db, actor, slug)


@router.delete(
    "/spaces/{slug}/membership",
    response_model=CommunityMembershipRead,
    summary="Leave a space (idempotent)",
    description="Space moderators and hosts cannot leave (409 SPACE_STAFF_CANNOT_LEAVE).",
    responses={**_WRITE, **_SPACE, 409: {"description": "Staff cannot leave"}},
)
async def leave_space(slug: Slug, actor: Actor, db: DB) -> CommunityMembershipRead:
    return await community_space_service.leave(db, actor, slug)


@router.get(
    "/spaces/{slug}/members",
    response_model=CommunitySpaceMemberPage,
    summary="Members of a space",
    description="Hosts, then moderators, then newest members. In spaces that allow anonymous "
    "posts only the staff are listed (`total` counts them), so membership stays private.",
    responses=_SPACE,
)
async def list_members(
    slug: Slug,
    actor: Actor,
    db: DB,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CommunitySpaceMemberPage:
    return await community_space_service.list_members(db, actor, slug, limit=limit, offset=offset)


# ------------------------------------------------------------------ 10b posts


@router.get(
    "/me",
    response_model=CommunityMeRead,
    summary="My community card",
    description="Who I post as (my community roles, primary first), whether I can write "
    "(verified email) and two counts for the sidebar.",
    responses=_AUTH,
)
async def my_card(actor: Actor, db: DB) -> CommunityMeRead:
    return await community_post_service.me(db, actor)


_TAG_QUERY = r"^#?" + TAG_PATTERN.pattern.lstrip("^")
SpaceQuery = Annotated[str | None, Query(min_length=1, max_length=64)]


@router.get(
    "/posts",
    response_model=CommunityFeedPage,
    summary="The feed",
    description="Published and flagged posts in the spaces I can enter. `tab`: `for_you` (all "
    "my spaces, newest first), `following` (spaces I joined), `unanswered` (questions with no "
    "accepted answer, not locked), `top` (last 7 days, most helpful first; its cursor only "
    "works on this tab). `space` (a slug) keeps one space (404 for an unknown space or a "
    "lounge I cannot enter); with `space` on `for_you`, the first page also returns the "
    "space's `pinned` posts (left out of `items`). `tag` (exact, case-insensitive, leading "
    "`#` allowed) and `post_type` filter further. Keyset pages; no totals.",
    responses=_SPACE,
)
async def list_posts(
    actor: Actor,
    db: DB,
    tab: CommunityFeedTab = CommunityFeedTab.for_you,
    space: SpaceQuery = None,
    tag: Annotated[str | None, Query(max_length=31, pattern=_TAG_QUERY)] = None,
    post_type: PostType | None = None,
    cursor: Cursor = None,
    limit: Limit = 20,
) -> CommunityFeedPage:
    return await community_feed_service.list_feed(
        db,
        actor,
        tab=tab,
        space_slug=space,
        tag=tag,
        post_type=post_type,
        cursor=cursor,
        limit=limit,
    )


@router.get(
    "/tags/trending",
    response_model=CommunityTrendingTags,
    summary="Trending tags",
    description="Tags of the posts created in the last 7 days that I can see. Score = posts + "
    "helpful votes + comments of those posts. `space` keeps one space.",
    responses=_SPACE,
)
async def trending_tags(
    actor: Actor,
    db: DB,
    space: SpaceQuery = None,
    limit: Annotated[int, Query(ge=1, le=20)] = 10,
) -> CommunityTrendingTags:
    return await community_feed_service.trending_tags(db, actor, space_slug=space, limit=limit)


@router.post(
    "/scan",
    response_model=CommunityScanResult,
    summary="Check a post or comment against the community rules",
    description="The same server-side scan that runs when you post (10g), for the compose "
    "box. Nothing is stored. `block`: posting will be refused; `flag`: it will publish as "
    "flagged for review; `allow`: it will publish. 30 per minute.",
    responses=_WRITE,
)
async def scan_text(payload: CommunityScanRequest, actor: Actor, db: DB) -> CommunityScanResult:
    return await community_scan_service.preview(db, actor, payload)


@router.post(
    "/posts",
    response_model=CommunityPostRead,
    status_code=status.HTTP_201_CREATED,
    summary="Publish a post",
    description="Posts as `author_role` (one you hold that the space accepts; left out, the "
    "server picks). A poll (`post_type: poll`) needs `poll_options` (2-6) and may set "
    "`poll_closes_at` (1 hour to 30 days; default 7 days). The text is scanned first: 422 "
    "CONTENT_BLOCKED (nothing saved), or the post publishes with status `flagged`. Codes: "
    "404 SPACE_NOT_FOUND, 409 SPACE_ARCHIVED / DUPLICATE_POST, 422 POST_TYPE_NOT_ALLOWED / "
    "AMA_NOT_AVAILABLE / ANONYMOUS_NOT_ALLOWED / ROLE_NOT_HELD / TOO_MANY_LINKS / "
    "TOO_MANY_MENTIONS / CONTENT_BLOCKED, 403 ROLE_NOT_ALLOWED.",
    responses={**_WRITE, **_SPACE, 409: {"description": "Archived space or duplicate"}},
)
async def create_post(payload: CommunityPostCreate, actor: Actor, db: DB) -> CommunityPostRead:
    return await community_post_service.create_post(db, actor, payload)


@router.get(
    "/posts/{post_id}", response_model=CommunityPostRead, summary="One post", responses=_POST
)
async def get_post(post_id: uuid.UUID, actor: Actor, db: DB) -> CommunityPostRead:
    return await community_post_service.get_post(db, actor, post_id)


@router.patch(
    "/posts/{post_id}",
    response_model=CommunityPostRead,
    summary="Edit your post",
    description="Title, content and tags only, within the edit window (409 "
    "EDIT_WINDOW_CLOSED). 409 POST_LOCKED / SPACE_ARCHIVED; 409 POLL_HAS_VOTES for a poll "
    "question once it has votes. Changed text is scanned again (422 CONTENT_BLOCKED; a flag "
    "makes the post `flagged`).",
    responses={**_WRITE, **_POST, 409: {"description": "Locked, archived or too late"}},
)
async def update_post(
    post_id: uuid.UUID, payload: CommunityPostUpdate, actor: Actor, db: DB
) -> CommunityPostRead:
    return await community_post_service.update_post(db, actor, post_id, payload)


@router.delete(
    "/posts/{post_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete your post",
    responses={**_WRITE, **_POST},
)
async def delete_post(post_id: uuid.UUID, actor: Actor, db: DB) -> Response:
    await community_post_service.delete_post(db, actor, post_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    "/posts/{post_id}/pin",
    response_model=CommunityPostRead,
    summary="Pin a post (space moderators and hosts)",
    responses={**_WRITE, **_POST, 409: {"description": "PIN_LIMIT or SPACE_ARCHIVED"}},
)
async def pin_post(post_id: uuid.UUID, actor: Actor, db: DB) -> CommunityPostRead:
    return await community_post_service.set_pinned(db, actor, post_id, True)


@router.delete(
    "/posts/{post_id}/pin",
    response_model=CommunityPostRead,
    summary="Unpin a post (space moderators and hosts)",
    responses={**_WRITE, **_POST},
)
async def unpin_post(post_id: uuid.UUID, actor: Actor, db: DB) -> CommunityPostRead:
    return await community_post_service.set_pinned(db, actor, post_id, False)


@router.put(
    "/posts/{post_id}/lock",
    response_model=CommunityPostRead,
    summary="Lock a post (space moderators and hosts)",
    description="A locked post takes no new comments, helpful votes, edits or answer changes.",
    responses={**_WRITE, **_POST},
)
async def lock_post(post_id: uuid.UUID, actor: Actor, db: DB) -> CommunityPostRead:
    return await community_post_service.set_locked(db, actor, post_id, True)


@router.delete(
    "/posts/{post_id}/lock",
    response_model=CommunityPostRead,
    summary="Unlock a post (space moderators and hosts)",
    responses={**_WRITE, **_POST},
)
async def unlock_post(post_id: uuid.UUID, actor: Actor, db: DB) -> CommunityPostRead:
    return await community_post_service.set_locked(db, actor, post_id, False)


@router.get(
    "/me/posts",
    response_model=CommunityPostPage,
    summary="My posts, newest first",
    responses=_AUTH,
)
async def my_posts(
    actor: Actor, db: DB, cursor: Cursor = None, limit: Limit = 20
) -> CommunityPostPage:
    return await community_post_service.my_posts(db, actor, cursor=cursor, limit=limit)


# ------------------------------------------------------------------ 10c comments


@router.get(
    "/posts/{post_id}/comments",
    response_model=CommunityCommentPage,
    summary="Comments on a post, oldest first, with their first replies",
    responses=_POST,
)
async def list_comments(
    post_id: uuid.UUID, actor: Actor, db: DB, cursor: Cursor = None, limit: Limit = 20
) -> CommunityCommentPage:
    return await community_comment_service.list_comments(
        db, actor, post_id, cursor=cursor, limit=limit
    )


@router.post(
    "/posts/{post_id}/comments",
    response_model=CommunityCommentRead,
    status_code=status.HTTP_201_CREATED,
    summary="Comment, or reply to a top-level comment",
    description="422 MAX_DEPTH for a reply to a reply. 409 POST_LOCKED / SPACE_ARCHIVED. The "
    "text is scanned first: 422 CONTENT_BLOCKED (nothing saved), or the comment is saved "
    "with status `flagged`.",
    responses={**_WRITE, **_POST, 409: {"description": "Locked or archived"}},
)
async def create_comment(
    post_id: uuid.UUID, payload: CommunityCommentCreate, actor: Actor, db: DB
) -> CommunityCommentRead:
    return await community_comment_service.create_comment(db, actor, post_id, payload)


@router.patch(
    "/comments/{comment_id}",
    response_model=CommunityCommentRead,
    summary="Edit your comment (within the edit window)",
    description="Changed text is scanned again (422 CONTENT_BLOCKED; a flag makes the comment "
    "`flagged`).",
    responses={**_WRITE, **_COMMENT, 409: {"description": "Locked, archived or too late"}},
)
async def update_comment(
    comment_id: uuid.UUID, payload: CommunityCommentUpdate, actor: Actor, db: DB
) -> CommunityCommentRead:
    return await community_comment_service.update_comment(db, actor, comment_id, payload)


@router.delete(
    "/comments/{comment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete your comment",
    responses={**_WRITE, **_COMMENT},
)
async def delete_comment(comment_id: uuid.UUID, actor: Actor, db: DB) -> Response:
    await community_comment_service.delete_comment(db, actor, comment_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/comments/{comment_id}/replies",
    response_model=CommunityReplyPage,
    summary="Replies to a top-level comment, oldest first",
    responses=_COMMENT,
)
async def list_replies(
    comment_id: uuid.UUID, actor: Actor, db: DB, cursor: Cursor = None, limit: Limit = 20
) -> CommunityReplyPage:
    return await community_comment_service.list_replies(
        db, actor, comment_id, cursor=cursor, limit=limit
    )


@router.put(
    "/posts/{post_id}/accepted-answer",
    response_model=CommunityPostRead,
    summary="Accept an answer (question author or space moderator)",
    description="A top-level comment by someone else; replaces any earlier choice. 409 "
    "NOT_A_QUESTION / OWN_ANSWER / POST_LOCKED, 422 MAX_DEPTH for a reply.",
    responses={**_WRITE, **_POST, 409: {"description": "See the error code"}},
)
async def accept_answer(
    post_id: uuid.UUID, payload: CommunityAcceptedAnswerSet, actor: Actor, db: DB
) -> CommunityPostRead:
    await community_comment_service.set_accepted(db, actor, post_id, payload)
    return await community_post_service.get_post(db, actor, post_id)


@router.delete(
    "/posts/{post_id}/accepted-answer",
    response_model=CommunityPostRead,
    summary="Clear the accepted answer",
    responses={**_WRITE, **_POST},
)
async def clear_answer(post_id: uuid.UUID, actor: Actor, db: DB) -> CommunityPostRead:
    await community_comment_service.clear_accepted(db, actor, post_id)
    return await community_post_service.get_post(db, actor, post_id)


# ------------------------------------------------------------------ 10f polls


@router.put(
    "/posts/{post_id}/poll/vote",
    response_model=CommunityPollRead,
    summary="Vote in a poll",
    description="One vote per member, final. Sending the same option again is a no-op; "
    "another option is 409 ALREADY_VOTED. 409 NOT_A_POLL / POLL_CLOSED / POST_LOCKED / "
    "SPACE_ARCHIVED; 422 for an option of another poll. Results (`vote_count`) show after "
    "you vote or when the poll closes.",
    responses={**_WRITE, **_POST, 409: {"description": "See the error code"}},
)
async def vote_in_poll(
    post_id: uuid.UUID, payload: CommunityPollVoteCreate, actor: Actor, db: DB
) -> CommunityPollRead:
    return await community_poll_service.vote(db, actor, post_id, payload)


# ------------------------------------------------------------------ 10d reactions


@router.put(
    "/posts/{post_id}/reactions/{kind}",
    response_model=CommunityReactionState,
    summary="Mark a post helpful, or bookmark it (idempotent)",
    description="409 OWN_CONTENT for a helpful vote on your own post. Bookmarks are private.",
    responses={**_WRITE, **_POST, 409: {"description": "See the error code"}},
)
async def react_post(
    post_id: uuid.UUID, kind: ReactionKind, actor: Actor, db: DB
) -> CommunityReactionState:
    return await community_reaction_service.react_post(db, actor, post_id, kind, on=True)


@router.delete(
    "/posts/{post_id}/reactions/{kind}",
    response_model=CommunityReactionState,
    summary="Take back a helpful vote or bookmark (idempotent)",
    responses={**_WRITE, **_POST},
)
async def unreact_post(
    post_id: uuid.UUID, kind: ReactionKind, actor: Actor, db: DB
) -> CommunityReactionState:
    return await community_reaction_service.react_post(db, actor, post_id, kind, on=False)


@router.put(
    "/comments/{comment_id}/reactions/helpful",
    response_model=CommunityReactionState,
    summary="Mark a comment helpful (idempotent)",
    responses={**_WRITE, **_COMMENT, 409: {"description": "See the error code"}},
)
async def react_comment(comment_id: uuid.UUID, actor: Actor, db: DB) -> CommunityReactionState:
    return await community_reaction_service.react_comment(db, actor, comment_id, on=True)


@router.delete(
    "/comments/{comment_id}/reactions/helpful",
    response_model=CommunityReactionState,
    summary="Take back a helpful vote on a comment (idempotent)",
    responses={**_WRITE, **_COMMENT},
)
async def unreact_comment(comment_id: uuid.UUID, actor: Actor, db: DB) -> CommunityReactionState:
    return await community_reaction_service.react_comment(db, actor, comment_id, on=False)


@router.get(
    "/me/bookmarks",
    response_model=CommunityPostPage,
    summary="My bookmarked posts, most recently saved first",
    responses=_AUTH,
)
async def my_bookmarks(
    actor: Actor, db: DB, cursor: Cursor = None, limit: Limit = 20
) -> CommunityPostPage:
    return await community_reaction_service.my_bookmarks(db, actor, cursor=cursor, limit=limit)


@router.post(
    "/posts/{post_id}/views",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Count a view (once per viewer, post and day)",
    description="Call when the post is opened. Repeats the same day and the author's own "
    "views are silently not counted.",
    responses={**_POST, 429: {"description": "Rate limited"}},
)
async def record_view(post_id: uuid.UUID, actor: Actor, db: DB) -> Response:
    await community_reaction_service.record_view(db, actor, post_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
