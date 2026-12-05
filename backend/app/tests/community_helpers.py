"""Shared helpers for the Step 10a-10d community tests (not a test module)."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunitySpace,
    CommunitySpaceMember,
)
from app.models.user import User, UserRole
from app.services.community_space_service import seed_spaces
from app.tests.admin_helpers import ADMIN
from app.tests.verification_helpers import make_user, user_headers

C = "/api/v1/community"
SPACES = f"{C}/spaces"
POSTS = f"{C}/posts"
COMMENTS = f"{C}/comments"
A_SPACES = f"{ADMIN}/community/spaces"


async def spaces(db: AsyncSession) -> dict[str, CommunitySpace]:
    """Bootstrap the default spaces; ``{slug: space}``."""
    await seed_spaces(db)
    rows = (await db.execute(select(CommunitySpace))).scalars().all()
    return {s.slug: s for s in rows}


async def member(
    db: AsyncSession,
    client: AsyncClient,
    email: str,
    roles: tuple[UserRole, ...] = (UserRole.startup,),
    **kwargs: Any,
) -> tuple[User, dict[str, str]]:
    user = await make_user(db, email, roles=roles, **kwargs)
    return user, await user_headers(client, email)


async def make_staff(
    db: AsyncSession, space: CommunitySpace, user: User, role: str = "moderator"
) -> None:
    db.add(CommunitySpaceMember(space_id=space.id, user_id=user.id, role_in_space=role))
    await db.execute(
        update(CommunitySpace)
        .where(CommunitySpace.id == space.id)
        .values(member_count=CommunitySpace.member_count + 1)
    )
    await db.commit()


def post_body(space: CommunitySpace, **overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "space_id": str(space.id),
        "post_type": "question",
        "title": f"How do we handle GST on SaaS exports? {uuid.uuid4().hex[:6]}",
        "content": "We bill US customers in USD. Do we need an LUT, and what about IGST?",
        "tags": ["gst", "saas"],
    }
    body.update(overrides)
    return body


async def make_post(
    client: AsyncClient, headers: dict[str, str], space: CommunitySpace, **overrides: Any
) -> dict[str, Any]:
    resp = await client.post(POSTS, json=post_body(space, **overrides), headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def make_comment(
    client: AsyncClient, headers: dict[str, str], post_id: str, **body: Any
) -> dict[str, Any]:
    payload = {"body": "Yes, file an LUT before the first export invoice.", **body}
    resp = await client.post(f"{POSTS}/{post_id}/comments", json=payload, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def age(db: AsyncSession, model: type, row_id: str, minutes: int) -> None:
    """Move a post or comment back in time (edit-window tests)."""
    await db.execute(
        update(model)
        .where(model.id == uuid.UUID(row_id))  # type: ignore[attr-defined]
        .values(created_at=datetime.now(UTC) - timedelta(minutes=minutes))
    )
    await db.commit()


__all__ = [
    "A_SPACES",
    "C",
    "COMMENTS",
    "POSTS",
    "SPACES",
    "CommunityComment",
    "CommunityPost",
    "age",
    "make_comment",
    "make_post",
    "make_staff",
    "member",
    "post_body",
    "spaces",
]
