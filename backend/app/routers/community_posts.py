"""Community posts router (Step 10b): thin HTTP layer.

The caller posts as a role they hold; the space must allow that role,
the post type and (for anonymous posts) anonymity. Status, counters,
pin/lock and the accepted answer are server-owned. A post the caller may
not see (deleted, hidden, removed, or in a foreign lounge) is a 404.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import (
    ParticipantPage,
    PollRead,
    PollVoteIn,
    PostCreate,
    PostRead,
    PostUpdate,
)
from app.services import community_poll_service, community_post_service

router = APIRouter(prefix="/community/posts", tags=["community posts"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.post(
    "",
    response_model=PostRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a community post",
    description=(
        "`author_role` must be a role the caller holds and the space allows. Poll posts "
        "carry a `poll` body with 2-6 options (10f); `ama` is not available yet (422). "
        "Anonymous only where the space allows it; the author is stored server-side and "
        "never returned. 409 `DUPLICATE_POST` for a repeated title inside the duplicate "
        "window."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified, role not held or not allowed"},
        404: {"description": "Space not visible to the caller"},
        409: {"description": "DUPLICATE_POST"},
        422: {"description": "POST_TYPE_*, ANONYMOUS_NOT_ALLOWED, STAGE_BADGE_NOT_ALLOWED"},
        429: {"description": "Posting limits reached"},
    },
)
async def create_post(payload: PostCreate, db: DB, user: Actor) -> PostRead:
    return await community_post_service.create_post(db, user, payload)


@router.get(
    "/{post_id}",
    response_model=PostRead,
    summary="Read a post",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Post not visible to the caller"},
    },
)
async def get_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.get_post(db, user, post_id)


@router.patch(
    "/{post_id}",
    response_model=PostRead,
    summary="Edit own post (inside the edit window)",
    description=(
        "Author only; title, content, tags and stage badge. 403 `EDIT_WINDOW_EXPIRED` "
        "after the window, 409 `POST_LOCKED` while locked."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the author, or EDIT_WINDOW_EXPIRED"},
        404: {"description": "Post not visible to the caller"},
        409: {"description": "POST_LOCKED or INVALID_STATE"},
    },
)
async def update_post(post_id: uuid.UUID, payload: PostUpdate, db: DB, user: Actor) -> PostRead:
    return await community_post_service.update_post(db, user, post_id, payload)


@router.post(
    "/{post_id}/publish",
    response_model=PostRead,
    summary="Publish a draft post",
    description="Author-only. Runs duplicate-title and safety checks, then publishes the draft.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified or not the author"},
        404: {"description": "Draft not found"},
        409: {"description": "DUPLICATE_POST or INVALID_STATE"},
        422: {"description": "CONTENT_BLOCKED or POST_TYPE_NOT_ALLOWED"},
        429: {"description": "Posting limits reached"},
    },
)
async def publish_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.publish_draft(db, user, post_id)


@router.put(
    "/{post_id}/join",
    response_model=PostRead,
    summary="Join a discussion topic post",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified"},
        404: {"description": "Post not found"},
        422: {"description": "Not a discussion post"},
    },
)
async def join_discussion(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.join_discussion(db, user, post_id)


@router.delete(
    "/{post_id}/join",
    response_model=PostRead,
    summary="Leave a discussion topic post",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified"},
        404: {"description": "Post not found"},
    },
)
async def leave_discussion(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.leave_discussion(db, user, post_id)


@router.get(
    "/{post_id}/participants",
    response_model=ParticipantPage,
    summary="List participants who joined a discussion post",
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Post not found"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_participants(
    post_id: uuid.UUID,
    db: DB,
    user: Actor,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> ParticipantPage:
    return await community_post_service.list_participants(
        db, user, post_id, limit=limit, cursor=cursor
    )


@router.delete(
    "/{post_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete own post (soft)",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the author"},
        404: {"description": "Post not visible to the caller"},
    },
)
async def delete_post(post_id: uuid.UUID, db: DB, user: Actor) -> None:
    await community_post_service.delete_post(db, user, post_id)


@router.post(
    "/{post_id}/pin",
    response_model=PostRead,
    summary="Pin a post (space moderators)",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not a moderator of this space"},
        404: {"description": "Post not visible to the caller"},
    },
)
async def pin_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.set_pinned(db, user, post_id, True)


@router.delete(
    "/{post_id}/pin",
    response_model=PostRead,
    summary="Unpin a post (space moderators)",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not a moderator of this space"},
        404: {"description": "Post not visible to the caller"},
    },
)
async def unpin_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.set_pinned(db, user, post_id, False)


@router.post(
    "/{post_id}/lock",
    response_model=PostRead,
    summary="Lock a post (space moderators)",
    description="A locked post refuses new comments and author edits; reactions stay open.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not a moderator of this space"},
        404: {"description": "Post not visible to the caller"},
    },
)
async def lock_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.set_locked(db, user, post_id, True)


@router.delete(
    "/{post_id}/lock",
    response_model=PostRead,
    summary="Unlock a post (space moderators)",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not a moderator of this space"},
        404: {"description": "Post not visible to the caller"},
    },
)
async def unlock_post(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_post_service.set_locked(db, user, post_id, False)


# ------------------------------------------------------------- 10f polls


@router.get(
    "/{post_id}/poll",
    response_model=PollRead,
    summary="Poll of a post",
    description=(
        "Counts stay null until you voted, the poll closed, or you are the author or a "
        "moderator of the space (plan D1)."
    ),
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Post not visible, or not a poll"},
    },
)
async def get_poll(post_id: uuid.UUID, db: DB, user: Actor) -> PollRead:
    return await community_poll_service.get_poll(db, user, post_id)


@router.put(
    "/{post_id}/poll/vote",
    response_model=PollRead,
    summary="Vote in a poll (single, final)",
    description=(
        "One vote per user per poll, decided by the database. Returns the poll with "
        "the results now visible. 409 `ALREADY_VOTED` on a second vote, 409 "
        "`POLL_CLOSED` after the close time."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified"},
        404: {"description": "Post or option not visible to the caller"},
        409: {"description": "ALREADY_VOTED or POLL_CLOSED"},
        429: {"description": "Too many community actions"},
    },
)
async def vote_in_poll(post_id: uuid.UUID, payload: PollVoteIn, db: DB, user: Actor) -> PollRead:
    return await community_poll_service.vote(db, user, post_id, payload.option_id)
