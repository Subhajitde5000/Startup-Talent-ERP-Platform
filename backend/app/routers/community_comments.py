"""Community comments router (Step 10c): thin HTTP layer.

Nested comments (service-enforced depth limit), author-only edit and soft
delete, and the accepted answer of a question. The expert label and the
accepted flag are server-owned. Lists use keyset cursors, never offset.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.community import (
    AcceptAnswer,
    CommentCreate,
    CommentPage,
    CommentRead,
    CommentUpdate,
    PostRead,
)
from app.services import community_comment_service

router = APIRouter(prefix="/community", tags=["community comments"])

DB = Annotated[AsyncSession, Depends(get_db)]
Actor = Annotated[User, Depends(get_current_user)]


@router.post(
    "/posts/{post_id}/comments",
    response_model=CommentRead,
    status_code=status.HTTP_201_CREATED,
    summary="Comment on a post",
    description=(
        "`author_role` must be held and allowed in the space. Replies pass `parent_id` "
        "(max depth 3). 409 `POST_LOCKED` on a locked post. The expert label is derived "
        "server-side from the author's verified role."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Email not verified, role not held or not allowed"},
        404: {"description": "Post not visible to the caller"},
        409: {"description": "POST_LOCKED"},
        422: {"description": "PARENT_COMMENT_INVALID, COMMENT_DEPTH_EXCEEDED, ..."},
        429: {"description": "Commenting limits reached"},
    },
)
async def create_comment(
    post_id: uuid.UUID, payload: CommentCreate, db: DB, user: Actor
) -> CommentRead:
    return await community_comment_service.create_comment(db, user, post_id, payload)


@router.get(
    "/posts/{post_id}/comments",
    response_model=CommentPage,
    summary="List the comments of a post",
    description=(
        "Flat page, oldest first; the client nests by `parent_id`. Keyset cursor "
        "pagination: pass the returned `next_cursor` to continue."
    ),
    responses={
        401: {"description": "Not signed in"},
        404: {"description": "Post not visible to the caller"},
        422: {"description": "Invalid cursor"},
    },
)
async def list_comments(
    post_id: uuid.UUID,
    db: DB,
    user: Actor,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> CommentPage:
    return await community_comment_service.list_comments(
        db, user, post_id, limit=limit, cursor=cursor
    )


@router.patch(
    "/comments/{comment_id}",
    response_model=CommentRead,
    summary="Edit own comment (inside the edit window)",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the author, or EDIT_WINDOW_EXPIRED"},
        404: {"description": "Comment not visible to the caller"},
        409: {"description": "POST_LOCKED"},
    },
)
async def update_comment(
    comment_id: uuid.UUID, payload: CommentUpdate, db: DB, user: Actor
) -> CommentRead:
    return await community_comment_service.update_comment(db, user, comment_id, payload)


@router.delete(
    "/comments/{comment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete own comment (soft)",
    description="An accepted answer loses its acceptance when deleted.",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Not the author"},
        404: {"description": "Comment not visible to the caller"},
    },
)
async def delete_comment(comment_id: uuid.UUID, db: DB, user: Actor) -> None:
    await community_comment_service.delete_comment(db, user, comment_id)


@router.put(
    "/posts/{post_id}/accepted-answer",
    response_model=PostRead,
    summary="Accept a comment as the answer",
    description=(
        "Post author or a space moderator; `question` posts only; one accepted answer "
        "per post (replacing the previous one)."
    ),
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Neither the post author nor a moderator"},
        404: {"description": "Post or comment not visible to the caller"},
        409: {"description": "INVALID_STATE (not a question)"},
        422: {"description": "The comment belongs to another post"},
    },
)
async def accept_answer(post_id: uuid.UUID, payload: AcceptAnswer, db: DB, user: Actor) -> PostRead:
    return await community_comment_service.accept_answer(db, user, post_id, payload)


@router.delete(
    "/posts/{post_id}/accepted-answer",
    response_model=PostRead,
    summary="Remove the accepted answer",
    responses={
        401: {"description": "Not signed in"},
        403: {"description": "Neither the post author nor a moderator"},
        404: {"description": "Post not visible to the caller"},
        409: {"description": "INVALID_STATE (not a question)"},
    },
)
async def unaccept_answer(post_id: uuid.UUID, db: DB, user: Actor) -> PostRead:
    return await community_comment_service.unaccept_answer(db, user, post_id)
