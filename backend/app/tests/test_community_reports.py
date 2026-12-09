"""Step 10g: reporting community posts and comments + GET /reports/mine.

Covers: happy paths for both targets (receipt + case), lounge
invisibility (404, IDOR), own content (409 SELF_REPORT — anonymous
included), duplicate open reports (409), hidden targets (404), the
receipts list (own rows only, keyset pagination, 401) and
mass-assignment of server-owned report fields.
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.moderation import ModerationCase, UserReport
from app.models.user import UserRole
from app.tests.community_helpers import make_comment, make_post, make_space
from app.tests.verification_helpers import make_user, user_headers

pytestmark = pytest.mark.asyncio

REPORTS = "/api/v1/reports"
MINE = "/api/v1/reports/mine"


def _payload(target_type: str, target_id, category: str = "scam") -> dict:
    return {
        "target_type": target_type,
        "target_id": str(target_id),
        "category": category,
        "description": "This looks like an investment solicitation scam.",
    }


async def test_report_post_happy_path(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "reporter@test.in")

    resp = await client.post(REPORTS, json=_payload("post", post.id), headers=headers)
    assert resp.status_code == 201, resp.text
    receipt = resp.json()
    assert receipt["target_type"] == "post"
    assert receipt["target_id"] == str(post.id)
    assert receipt["status"] == "open"
    assert "case_id" not in receipt  # receipts never leak the case

    case = (await db_session.execute(select(ModerationCase))).scalar_one()
    assert case.subject_type == "post"
    assert case.subject_id == post.id
    assert case.subject_label == post.title
    assert case.report_count == 1


async def test_report_comment_happy_path(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    comment = await make_comment(db_session, post, author)
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "reporter@test.in")

    resp = await client.post(
        REPORTS, json=_payload("comment", comment.id, "harassment"), headers=headers
    )
    assert resp.status_code == 201, resp.text
    case = (await db_session.execute(select(ModerationCase))).scalar_one()
    assert case.subject_type == "comment"


async def test_report_lounge_post_invisible(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    lounge = await make_space(db_session, "founders-lounge", allowed_roles=(UserRole.startup,))
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, lounge, author)
    await make_user(db_session, "outsider@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "outsider@test.in")

    resp = await client.post(REPORTS, json=_payload("post", post.id), headers=headers)
    assert resp.status_code == 404
    assert (await db_session.execute(select(UserReport))).scalars().all() == []


async def test_report_hidden_post_404(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    hidden = await make_post(db_session, space, author, title="Hidden", status="hidden")
    removed = await make_post(db_session, space, author, title="Removed", status="removed")
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "reporter@test.in")

    for post in (hidden, removed):
        resp = await client.post(REPORTS, json=_payload("post", post.id), headers=headers)
        assert resp.status_code == 404, post.title


async def test_report_own_content_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space", anonymous_allowed=True)
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    # Anonymity does not fool the server: the author is stored.
    anon = await make_post(db_session, space, author, title="Anon one", is_anonymous=True)
    headers = await user_headers(client, "author@test.in")

    for target in (post, anon):
        resp = await client.post(REPORTS, json=_payload("post", target.id), headers=headers)
        assert resp.status_code == 409, target.title
        assert resp.json()["error"]["code"] == "SELF_REPORT"


async def test_duplicate_open_report(client: AsyncClient, db_session: AsyncSession) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "reporter@test.in")

    assert (
        await client.post(REPORTS, json=_payload("post", post.id), headers=headers)
    ).status_code == 201
    resp = await client.post(REPORTS, json=_payload("post", post.id), headers=headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "DUPLICATE_REPORT"

    # A second reporter joins the same case instead of opening another.
    await make_user(db_session, "second@test.in", roles=(UserRole.mentor,))
    second = await user_headers(client, "second@test.in")
    assert (
        await client.post(REPORTS, json=_payload("post", post.id), headers=second)
    ).status_code == 201
    case = (await db_session.execute(select(ModerationCase))).scalar_one()
    assert case.report_count == 2


async def test_report_unknown_post_404(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_user(db_session, "reporter@test.in")
    headers = await user_headers(client, "reporter@test.in")
    resp = await client.post(REPORTS, json=_payload("post", uuid.uuid4()), headers=headers)
    assert resp.status_code == 404


async def test_report_mass_assignment_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "reporter@test.in")

    payload = _payload("post", post.id)
    payload["severity"] = "critical"  # server-owned
    resp = await client.post(REPORTS, json=payload, headers=headers)
    assert resp.status_code == 422


# ---------------------------------------------------------------- /mine


async def test_reports_mine_pagination_and_privacy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    posts = [
        await make_post(db_session, space, author, title=f"Reportable {i}") for i in range(3)
    ]
    await make_user(db_session, "reporter@test.in", roles=(UserRole.jobseeker,))
    await make_user(db_session, "other@test.in", roles=(UserRole.mentor,))
    reporter = await user_headers(client, "reporter@test.in")
    other = await user_headers(client, "other@test.in")

    for post in posts:
        assert (
            await client.post(REPORTS, json=_payload("post", post.id), headers=reporter)
        ).status_code == 201
    # Another user's report must never show up in the caller's list.
    assert (
        await client.post(REPORTS, json=_payload("post", posts[0].id), headers=other)
    ).status_code == 201

    resp = await client.get(f"{MINE}?limit=2", headers=reporter)
    assert resp.status_code == 200
    page = resp.json()
    assert len(page["items"]) == 2
    assert page["has_more"] is True
    resp = await client.get(f"{MINE}?limit=2&cursor={page['next_cursor']}", headers=reporter)
    page2 = resp.json()
    assert len(page2["items"]) == 1
    assert page2["has_more"] is False

    seen = {i["id"] for i in page["items"]} | {i["id"] for i in page2["items"]}
    assert len(seen) == 3

    other_list = (await client.get(MINE, headers=other)).json()
    assert len(other_list["items"]) == 1

    assert (await client.get(MINE)).status_code == 401
    resp = await client.get(f"{MINE}?cursor=garbage", headers=reporter)
    assert resp.status_code == 422
