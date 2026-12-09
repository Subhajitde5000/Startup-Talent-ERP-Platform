"""Step 10d: reactions, bookmarks and views.

Covers: idempotent PUT/DELETE with the helpful counter moving exactly
once per user (posts and comments), the race-loser branch on the unique
index, counter floors, viewer state on the post read, bookmarks with
the paginated list and the per-row access re-check (lounge lost), view
dedup inside the window, 401s, lounge 404s (IDOR) and the reaction kind
whitelist (bookmark is not a vote kind).
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import (
    CommunityComment,
    CommunityPost,
    CommunityPostView,
    CommunityReaction,
)
from app.models.user import UserRole
from app.tests.community_helpers import (
    COMMUNITY,
    POSTS,
    make_comment,
    make_post,
    make_space,
)
from app.tests.verification_helpers import fresh, make_user, user_headers

pytestmark = pytest.mark.asyncio


async def test_post_reactions_idempotent_and_counted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)
    await make_user(db_session, "fan@test.in", roles=(UserRole.mentor,))
    headers = await user_headers(client, "fan@test.in")

    url = f"{POSTS}/{post.id}/reactions/helpful"
    assert (await client.put(url, headers=headers)).status_code == 204
    # Repeating the PUT does not double-count.
    assert (await client.put(url, headers=headers)).status_code == 204
    row = await fresh(db_session, CommunityPost, post.id)
    assert row.helpful_votes == 1

    # Another kind does not move the helpful counter.
    assert (
        await client.put(f"{POSTS}/{post.id}/reactions/insightful", headers=headers)
    ).status_code == 204
    row = await fresh(db_session, CommunityPost, post.id)
    assert row.helpful_votes == 1

    # The post read shows the viewer's reactions.
    resp = await client.get(f"{POSTS}/{post.id}", headers=headers)
    assert sorted(resp.json()["my_reactions"]) == ["helpful", "insightful"]

    # Remove: once is enough, twice stays at zero.
    assert (await client.delete(url, headers=headers)).status_code == 204
    assert (await client.delete(url, headers=headers)).status_code == 204
    row = await fresh(db_session, CommunityPost, post.id)
    assert row.helpful_votes == 0


async def test_comment_reactions(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)
    comment = await make_comment(db_session, post, founder)
    await make_user(db_session, "fan@test.in", roles=(UserRole.mentor,))
    headers = await user_headers(client, "fan@test.in")

    url = f"{COMMUNITY}/comments/{comment.id}/reactions/helpful"
    assert (await client.put(url, headers=headers)).status_code == 204
    assert (await client.put(url, headers=headers)).status_code == 204
    row = await fresh(db_session, CommunityComment, comment.id)
    assert row.helpful_votes == 1
    assert (await client.delete(url, headers=headers)).status_code == 204
    row = await fresh(db_session, CommunityComment, comment.id)
    assert row.helpful_votes == 0


async def test_reaction_kind_whitelist(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)
    headers = await user_headers(client, "founder@test.in")
    # bookmark goes through its own endpoints; made-up kinds are refused.
    for kind in ("bookmark", "love", "downvote"):
        resp = await client.put(f"{POSTS}/{post.id}/reactions/{kind}", headers=headers)
        assert resp.status_code == 422, kind


async def test_reactions_respect_lounge_visibility(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    lounge = await make_space(db_session, "mentors-circle", allowed_roles=[UserRole.mentor])
    mentor = await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    post = await make_post(db_session, lounge, mentor, author_role=UserRole.mentor)
    comment = await make_comment(db_session, post, mentor, author_role=UserRole.mentor)
    await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))
    outsider = await user_headers(client, "seeker@test.in")

    for call in (
        client.put(f"{POSTS}/{post.id}/reactions/helpful", headers=outsider),
        client.put(f"{COMMUNITY}/comments/{comment.id}/reactions/helpful", headers=outsider),
        client.put(f"{POSTS}/{post.id}/bookmark", headers=outsider),
        client.post(f"{POSTS}/{post.id}/view", headers=outsider),
    ):
        resp = await call
        assert resp.status_code == 404


async def test_reactions_require_auth(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for call in (
        client.put(f"{POSTS}/{some}/reactions/helpful"),
        client.put(f"{POSTS}/{some}/bookmark"),
        client.get(f"{COMMUNITY}/bookmarks"),
        client.post(f"{POSTS}/{some}/view"),
    ):
        resp = await call
        assert resp.status_code == 401


async def test_race_loser_does_not_double_count(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """The losing side of a racing double-PUT hits the unique index and
    must not move the counter.

    (True parallel requests cannot be exercised here: the in-memory
    SQLite test engine shares one connection, so interleaved transactions
    are a harness artifact. This drives the same IntegrityError branch
    deterministically: the row appears in the DB after the handler's
    visibility check but before its insert.)
    """
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)

    # The "winning" request already landed its row, but its counter bump
    # is what the winner alone accounts for.
    db_session.add(CommunityReaction(user_id=founder.id, post_id=post.id, kind="helpful"))
    post_row = await fresh(db_session, CommunityPost, post.id)
    post_row.helpful_votes = 1
    await db_session.commit()

    # The "losing" request still answers 204 and changes nothing.
    headers = await user_headers(client, "founder@test.in")
    resp = await client.put(f"{POSTS}/{post.id}/reactions/helpful", headers=headers)
    assert resp.status_code == 204

    rows = (
        (
            await db_session.execute(
                select(CommunityReaction).where(CommunityReaction.post_id == post.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
    row = await fresh(db_session, CommunityPost, post.id)
    assert row.helpful_votes == 1


async def test_bookmarks_flow(client: AsyncClient, db_session: AsyncSession) -> None:
    open_space = await make_space(db_session, "open-space")
    lounge = await make_space(db_session, "mentors-circle", allowed_roles=[UserRole.mentor])
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    mentor = await make_user(
        db_session, "reader@test.in", roles=(UserRole.mentor, UserRole.jobseeker)
    )
    open_post = await make_post(db_session, open_space, founder, title="An open-space post")
    lounge_post = await make_post(
        db_session, lounge, mentor, author_role=UserRole.mentor, title="A lounge-only post"
    )
    headers = await user_headers(client, "reader@test.in")

    assert (
        await client.put(f"{POSTS}/{open_post.id}/bookmark", headers=headers)
    ).status_code == 204
    assert (
        await client.put(f"{POSTS}/{lounge_post.id}/bookmark", headers=headers)
    ).status_code == 204
    # Idempotent.
    assert (
        await client.put(f"{POSTS}/{open_post.id}/bookmark", headers=headers)
    ).status_code == 204

    resp = await client.get(f"{COMMUNITY}/bookmarks", headers=headers)
    assert resp.status_code == 200
    titles = [b["title"] for b in resp.json()["items"]]
    assert titles == ["A lounge-only post", "An open-space post"]  # newest bookmark first
    assert resp.json()["items"][0]["bookmarked_at"]

    # The post read shows the bookmark flag.
    resp = await client.get(f"{POSTS}/{open_post.id}", headers=headers)
    assert resp.json()["is_bookmarked"] is True

    # Bookmarks do not move the helpful counter.
    row = await fresh(db_session, CommunityPost, open_post.id)
    assert row.helpful_votes == 0

    # If the reader loses the mentor role, the lounge bookmark disappears
    # from the list (per-row access re-check).
    from app.models.user import UserRoleRow

    role_row = (
        await db_session.execute(
            select(UserRoleRow).where(
                UserRoleRow.user_id == mentor.id, UserRoleRow.role == UserRole.mentor
            )
        )
    ).scalar_one()
    from datetime import UTC, datetime

    role_row.revoked_at = datetime.now(UTC)
    await db_session.commit()
    resp = await client.get(f"{COMMUNITY}/bookmarks", headers=headers)
    assert [b["title"] for b in resp.json()["items"]] == ["An open-space post"]

    # Remove the bookmark.
    assert (
        await client.delete(f"{POSTS}/{open_post.id}/bookmark", headers=headers)
    ).status_code == 204
    resp = await client.get(f"{COMMUNITY}/bookmarks", headers=headers)
    assert resp.json()["items"] == []


async def test_bookmark_pagination(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "founder@test.in")
    for i in range(5):
        post = await make_post(db_session, space, founder, title=f"Bookmark target {i}")
        assert (await client.put(f"{POSTS}/{post.id}/bookmark", headers=headers)).status_code == 204

    resp = await client.get(f"{COMMUNITY}/bookmarks", params={"limit": 2}, headers=headers)
    page1 = resp.json()
    assert len(page1["items"]) == 2 and page1["has_more"] is True
    resp = await client.get(
        f"{COMMUNITY}/bookmarks",
        params={"limit": 2, "cursor": page1["next_cursor"]},
        headers=headers,
    )
    page2 = resp.json()
    assert len(page2["items"]) == 2
    titles = [b["title"] for b in page1["items"] + page2["items"]]
    assert titles == [
        "Bookmark target 4",
        "Bookmark target 3",
        "Bookmark target 2",
        "Bookmark target 1",
    ]


async def test_anonymous_post_stays_anonymous_in_bookmarks(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "anon-ok", anonymous_allowed=True)
    shy = await make_user(db_session, "shy@test.in", roles=(UserRole.jobseeker,))
    post = await make_post(
        db_session, space, shy, author_role=UserRole.jobseeker, is_anonymous=True
    )
    await make_user(db_session, "reader@test.in", roles=(UserRole.mentor,))
    headers = await user_headers(client, "reader@test.in")
    assert (await client.put(f"{POSTS}/{post.id}/bookmark", headers=headers)).status_code == 204
    resp = await client.get(f"{COMMUNITY}/bookmarks", headers=headers)
    item = resp.json()["items"][0]
    assert item["author"] is None and item["author_role"] is None
    assert str(shy.id) not in str(resp.json())


async def test_view_dedup(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)
    reader_user = await make_user(db_session, "reader@test.in", roles=(UserRole.mentor,))
    reader = await user_headers(client, "reader@test.in")
    author = await user_headers(client, "founder@test.in")

    # Three quick views by the same reader = one row.
    for _ in range(3):
        assert (await client.post(f"{POSTS}/{post.id}/view", headers=reader)).status_code == 204
    # A different viewer = a second row.
    assert (await client.post(f"{POSTS}/{post.id}/view", headers=author)).status_code == 204

    rows = (
        (
            await db_session.execute(
                select(CommunityPostView).where(CommunityPostView.post_id == post.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 2
    assert {r.viewer_id for r in rows} == {founder.id, reader_user.id}
