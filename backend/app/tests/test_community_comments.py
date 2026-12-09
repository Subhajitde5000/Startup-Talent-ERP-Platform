"""Step 10c: community comments.

Covers: create with role/lounge rules and comment_count in the same
transaction, replies with the depth limit, locked posts, the server-set
expert label (verified mentor/investor only — and never from the
client), anonymous comments hiding the author, cursor pagination, edit
window, author-only edit/delete, acceptance rules (question only, author
or moderator, one per post, replaced and cleared), and 401/403/404 for
wrong roles and foreign lounges.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityComment, CommunityPost, SpaceRole
from app.models.user import ReviewState, User, UserRole
from app.tests.community_helpers import (
    COMMUNITY,
    POSTS,
    add_member,
    make_comment,
    make_post,
    make_space,
)
from app.tests.verification_helpers import fresh, make_user, user_headers

pytestmark = pytest.mark.asyncio


def _comments_url(post_id) -> str:
    return f"{POSTS}/{post_id}/comments"


async def test_comment_happy_path_and_counter(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    headers = await user_headers(client, "mentor@test.in")

    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "mentor", "body": "Use a separate invoice series."},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["author_role"] == "mentor"
    assert body["is_accepted"] is False
    assert body["can_edit"] is True

    row = await fresh(db_session, CommunityPost, post.id)
    assert row.comment_count == 1

    # Reply (depth 2).
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "mentor", "body": "Adding a correction.", "parent_id": body["id"]},
        headers=headers,
    )
    assert resp.status_code == 201
    row = await fresh(db_session, CommunityPost, post.id)
    assert row.comment_count == 2


async def test_comment_requires_auth(client: AsyncClient) -> None:
    resp = await client.post(_comments_url(uuid.uuid4()), json={})
    assert resp.status_code == 401
    resp = await client.get(_comments_url(uuid.uuid4()))
    assert resp.status_code == 401


async def test_comment_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    lounge = await make_space(db_session, "mentors-circle", allowed_roles=[UserRole.mentor])
    mentor = await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    post = await make_post(db_session, lounge, mentor, author_role=UserRole.mentor)

    # Foreign role: the lounge post is a 404.
    await make_user(db_session, "seeker@test.in", roles=(UserRole.jobseeker,))
    outsider = await user_headers(client, "seeker@test.in")
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "jobseeker", "body": "I should not see this."},
        headers=outsider,
    )
    assert resp.status_code == 404

    # Role not held.
    insider = await user_headers(client, "mentor@test.in")
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "investor", "body": "Wearing a role I lack."},
        headers=insider,
    )
    assert resp.status_code == 403

    # Locked post refuses comments.
    locked = await make_post(db_session, lounge, mentor, author_role=UserRole.mentor, locked=True)
    resp = await client.post(
        _comments_url(locked.id),
        json={"author_role": "mentor", "body": "Commenting on a locked post."},
        headers=insider,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "POST_LOCKED"

    # Anonymous only where the space allows it.
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "mentor", "body": "Anonymously...", "is_anonymous": True},
        headers=insider,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "ANONYMOUS_NOT_ALLOWED"


async def test_parent_and_depth_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    other_post = await make_post(db_session, space, author, title="A second post entirely")
    foreign_parent = await make_comment(db_session, other_post, author)
    headers = await user_headers(client, "founder@test.in")

    # Parent from another post.
    resp = await client.post(
        _comments_url(post.id),
        json={
            "author_role": "startup",
            "body": "Replying across posts.",
            "parent_id": str(foreign_parent.id),
        },
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "PARENT_COMMENT_INVALID"

    # Depth limit: 1 -> 2 -> 3 is fine, 4 is not.
    c1 = await make_comment(db_session, post, author)
    c2 = await make_comment(db_session, post, author, parent_id=c1.id)
    c3 = await make_comment(db_session, post, author, parent_id=c2.id)
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "startup", "body": "Too deep.", "parent_id": str(c3.id)},
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "COMMENT_DEPTH_EXCEEDED"


async def test_expert_label_is_server_set(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)

    verified_mentor = await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    verified_mentor.verification = ReviewState.verified
    await make_user(db_session, "newmentor@test.in", roles=(UserRole.mentor,))
    verified_founder = await fresh(db_session, User, founder.id)
    verified_founder.verification = ReviewState.verified
    await db_session.commit()

    # Verified mentor gets the label.
    headers = await user_headers(client, "mentor@test.in")
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "mentor", "body": "Expert advice here."},
        headers=headers,
    )
    assert resp.json()["is_expert"] is True
    assert resp.json()["expert_label"] == "Verified Mentor"

    # Unverified mentor does not.
    headers = await user_headers(client, "newmentor@test.in")
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "mentor", "body": "Not verified yet."},
        headers=headers,
    )
    assert resp.json()["is_expert"] is False
    assert resp.json()["expert_label"] is None

    # A verified startup founder is not an "expert" role.
    headers = await user_headers(client, "founder@test.in")
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "startup", "body": "Verified but not an expert role."},
        headers=headers,
    )
    assert resp.json()["is_expert"] is False

    # ... and the client cannot send the label itself (mass assignment).
    resp = await client.post(
        _comments_url(post.id),
        json={
            "author_role": "startup",
            "body": "Trying to self-award a badge.",
            "expert_label": "Verified Mentor",
        },
        headers=headers,
    )
    assert resp.status_code == 422
    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "startup", "body": "Self-accepting.", "is_accepted": True},
        headers=headers,
    )
    assert resp.status_code == 422


async def test_anonymous_comment_hides_author(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "anon-ok", anonymous_allowed=True)
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)
    anon = await make_user(db_session, "shy@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "shy@test.in")

    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "jobseeker", "body": "Anonymous take.", "is_anonymous": True},
        headers=headers,
    )
    assert resp.status_code == 201
    assert resp.json()["author"] is None
    assert resp.json()["author_role"] is None

    # In the list, for another reader, still nothing.
    reader = await user_headers(client, "founder@test.in")
    resp = await client.get(_comments_url(post.id), headers=reader)
    listed = [c for c in resp.json()["items"] if c["is_anonymous"]]
    assert listed and listed[0]["author"] is None
    assert str(anon.id) not in str(resp.json())

    row = (
        await db_session.execute(
            select(CommunityComment).where(CommunityComment.post_id == post.id)
        )
    ).scalar_one()
    assert row.author_id == anon.id  # stored for accountability


async def test_comment_cursor_pagination(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, founder)
    for i in range(7):
        await make_comment(db_session, post, founder, body=f"Comment number {i}")
    await make_comment(db_session, post, founder, deleted=True, body="A deleted one")
    headers = await user_headers(client, "founder@test.in")

    resp = await client.get(_comments_url(post.id), params={"limit": 3}, headers=headers)
    page1 = resp.json()
    assert [c["body"] for c in page1["items"]] == [
        "Comment number 0",
        "Comment number 1",
        "Comment number 2",
    ]
    assert page1["has_more"] is True

    resp = await client.get(
        _comments_url(post.id),
        params={"limit": 3, "cursor": page1["next_cursor"]},
        headers=headers,
    )
    page2 = resp.json()
    assert [c["body"] for c in page2["items"]] == [
        "Comment number 3",
        "Comment number 4",
        "Comment number 5",
    ]
    resp = await client.get(
        _comments_url(post.id),
        params={"limit": 3, "cursor": page2["next_cursor"]},
        headers=headers,
    )
    page3 = resp.json()
    assert [c["body"] for c in page3["items"]] == ["Comment number 6"]
    assert page3["has_more"] is False and page3["next_cursor"] is None

    # Garbage cursor is a 422, not a 500.
    resp = await client.get(
        _comments_url(post.id), params={"cursor": "not-a-cursor"}, headers=headers
    )
    assert resp.status_code == 422


async def test_edit_and_delete_own_comment(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    await make_user(db_session, "other@test.in", roles=(UserRole.mentor,))
    post = await make_post(db_session, space, founder)
    author_headers = await user_headers(client, "founder@test.in")
    other_headers = await user_headers(client, "other@test.in")

    resp = await client.post(
        _comments_url(post.id),
        json={"author_role": "startup", "body": "First draft."},
        headers=author_headers,
    )
    comment_id = resp.json()["id"]

    # Not the author.
    resp = await client.patch(
        f"{COMMUNITY}/comments/{comment_id}",
        json={"body": "Hijacked."},
        headers=other_headers,
    )
    assert resp.status_code == 403

    resp = await client.patch(
        f"{COMMUNITY}/comments/{comment_id}",
        json={"body": "Second draft."},
        headers=author_headers,
    )
    assert resp.status_code == 200
    assert resp.json()["body"] == "Second draft."

    # Expired window.
    row = await fresh(db_session, CommunityComment, uuid.UUID(comment_id))
    row.created_at = datetime.now(UTC) - timedelta(minutes=45)
    await db_session.commit()
    resp = await client.patch(
        f"{COMMUNITY}/comments/{comment_id}",
        json={"body": "Too late."},
        headers=author_headers,
    )
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "EDIT_WINDOW_EXPIRED"

    # Delete: author only, soft, moves the counter back.
    resp = await client.delete(f"{COMMUNITY}/comments/{comment_id}", headers=other_headers)
    assert resp.status_code == 403
    resp = await client.delete(f"{COMMUNITY}/comments/{comment_id}", headers=author_headers)
    assert resp.status_code == 204
    row = await fresh(db_session, CommunityComment, uuid.UUID(comment_id))
    assert row.deleted_at is not None
    post_row = await fresh(db_session, CommunityPost, post.id)
    assert post_row.comment_count == 0


async def test_accepted_answer_flow(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    founder = await make_user(db_session, "founder@test.in", roles=(UserRole.startup,))
    mentor = await make_user(db_session, "mentor@test.in", roles=(UserRole.mentor,))
    moderator = await make_user(db_session, "mod@test.in", roles=(UserRole.employer,))
    await add_member(db_session, space, moderator, SpaceRole.moderator)

    question = await make_post(db_session, space, founder, post_type="question")
    discussion = await make_post(
        db_session, space, founder, post_type="discussion", title="Just a discussion thread"
    )
    answer1 = await make_comment(db_session, question, mentor, author_role=UserRole.mentor)
    answer2 = await make_comment(db_session, question, mentor, author_role=UserRole.mentor)

    founder_headers = await user_headers(client, "founder@test.in")
    mentor_headers = await user_headers(client, "mentor@test.in")
    mod_headers = await user_headers(client, "mod@test.in")

    url = f"{POSTS}/{question.id}/accepted-answer"

    # The commenter themself may not accept.
    resp = await client.put(url, json={"comment_id": str(answer1.id)}, headers=mentor_headers)
    assert resp.status_code == 403

    # Only questions can accept.
    resp = await client.put(
        f"{POSTS}/{discussion.id}/accepted-answer",
        json={"comment_id": str(answer1.id)},
        headers=founder_headers,
    )
    assert resp.status_code == 409

    # The post author accepts; accepting another answer replaces it.
    resp = await client.put(url, json={"comment_id": str(answer1.id)}, headers=founder_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["accepted_comment_id"] == str(answer1.id)
    resp = await client.put(url, json={"comment_id": str(answer2.id)}, headers=founder_headers)
    assert resp.json()["accepted_comment_id"] == str(answer2.id)
    first = await fresh(db_session, CommunityComment, answer1.id)
    second = await fresh(db_session, CommunityComment, answer2.id)
    assert first.is_accepted is False and second.is_accepted is True

    # A comment from another post cannot be accepted.
    stray = await make_comment(db_session, discussion, mentor, author_role=UserRole.mentor)
    resp = await client.put(url, json={"comment_id": str(stray.id)}, headers=founder_headers)
    assert resp.status_code == 422

    # A space moderator can clear it.
    resp = await client.delete(url, headers=mod_headers)
    assert resp.status_code == 200
    assert resp.json()["accepted_comment_id"] is None
    second = await fresh(db_session, CommunityComment, answer2.id)
    assert second.is_accepted is False

    # Deleting an accepted answer clears the acceptance too.
    resp = await client.put(url, json={"comment_id": str(answer2.id)}, headers=founder_headers)
    assert resp.status_code == 200
    resp = await client.delete(f"{COMMUNITY}/comments/{answer2.id}", headers=mentor_headers)
    assert resp.status_code == 204
    question_row = await fresh(db_session, CommunityPost, question.id)
    assert question_row.accepted_comment_id is None
