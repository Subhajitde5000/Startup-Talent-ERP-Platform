"""Shared helpers for the Step 10a-10d community tests (not a test module)."""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunitySpace,
    CommunitySpaceMember,
    PostType,
    SpaceRole,
)
from app.models.user import User, UserRole

SPACES = "/api/v1/community/spaces"
POSTS = "/api/v1/community/posts"
COMMUNITY = "/api/v1/community"
ADMIN_SPACES = "/api/v1/admin/community/spaces"

ALL_TYPES = [t.value for t in PostType]


async def make_space(
    db: AsyncSession,
    slug: str,
    *,
    name: str | None = None,
    allowed_roles: Sequence[UserRole] = (),
    allowed_post_types: list[str] | None = None,
    anonymous_allowed: bool = False,
    is_archived: bool = False,
) -> CommunitySpace:
    space = CommunitySpace(
        slug=slug,
        name=name or slug.replace("-", " ").title(),
        allowed_roles=[r.value for r in allowed_roles],
        allowed_post_types=allowed_post_types if allowed_post_types is not None else ALL_TYPES,
        anonymous_allowed=anonymous_allowed,
        is_archived=is_archived,
    )
    db.add(space)
    await db.commit()
    return space


async def add_member(
    db: AsyncSession,
    space: CommunitySpace,
    user: User,
    role_in_space: SpaceRole = SpaceRole.member,
) -> CommunitySpaceMember:
    row = CommunitySpaceMember(
        space_id=space.id, user_id=user.id, role_in_space=role_in_space.value
    )
    db.add(row)
    await db.commit()
    return row


async def make_post(
    db: AsyncSession,
    space: CommunitySpace,
    author: User,
    *,
    title: str = "How do we structure GST export invoices?",
    content: str = "We are a SaaS startup looking for compliance advice.",
    post_type: str = "question",
    author_role: UserRole = UserRole.startup,
    is_anonymous: bool = False,
    status: str = "published",
    deleted: bool = False,
    locked: bool = False,
) -> CommunityPost:
    post = CommunityPost(
        space_id=space.id,
        author_id=author.id,
        author_role=author_role.value,
        is_anonymous=is_anonymous,
        post_type=post_type,
        title=title,
        content=content,
        status=status,
        deleted_at=datetime.now(UTC) if deleted else None,
        locked_at=datetime.now(UTC) if locked else None,
    )
    db.add(post)
    await db.commit()
    return post


async def make_comment(
    db: AsyncSession,
    post: CommunityPost,
    author: User,
    *,
    body: str = "Here is what worked for us.",
    author_role: UserRole = UserRole.startup,
    parent_id: uuid.UUID | None = None,
    is_anonymous: bool = False,
    deleted: bool = False,
) -> CommunityComment:
    comment = CommunityComment(
        post_id=post.id,
        parent_id=parent_id,
        author_id=author.id,
        author_role=author_role.value,
        is_anonymous=is_anonymous,
        body=body,
        deleted_at=datetime.now(UTC) if deleted else None,
    )
    db.add(comment)
    await db.commit()
    return comment


async def api_create_post(
    client: AsyncClient,
    headers: dict[str, str],
    space_id,
    *,
    title: str = "A perfectly ordinary question about invoices",
    content: str = "What is the best way to handle this?",
    post_type: str = "question",
    author_role: str = "startup",
    **extra,
) -> dict:
    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space_id),
            "author_role": author_role,
            "post_type": post_type,
            "title": title,
            "content": content,
            **extra,
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()
