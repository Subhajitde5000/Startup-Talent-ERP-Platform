"""Step 10g: the pre-publication compliance scan (plan D3).

Covers: the compose preview (allow/flag/block, risk scoring, nothing
stored, 401, strict body), publishing blocked content (422
CONTENT_BLOCKED, no post/comment row, evidence scan row without the
text), flagged PII content (published with status=flagged) and the
allow path (scan row per publish).
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityComment, CommunityPost
from app.models.moderation import ModerationScan
from app.models.user import UserRole
from app.tests.community_helpers import COMMUNITY, POSTS, make_post, make_space
from app.tests.verification_helpers import make_user, user_headers

pytestmark = pytest.mark.asyncio

SCAN = f"{COMMUNITY}/compose/scan"

BLOCKED_TEXT = "Hey everyone, invest in my startup for guaranteed returns!"
FEE_TEXT = "Great role, small registration fee for interview applies."
PII_TEXT = "Ping me directly on 9876543210 and we can take it offline."
CLEAN_TEXT = "What is the best way to structure an ESOP pool before Series A?"


async def _scan(client: AsyncClient, headers: dict[str, str], content: str) -> dict:
    resp = await client.post(SCAN, json={"content": content}, headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


# ----------------------------------------------------------------- preview


async def test_preview_verdicts(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_user(db_session, "writer@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "writer@test.in")

    allow = await _scan(client, headers, CLEAN_TEXT)
    assert allow == {"verdict": "allow", "risk_score": 0, "issues": []}

    flag = await _scan(client, headers, PII_TEXT)
    assert flag["verdict"] == "flag"
    assert flag["risk_score"] == 15
    assert [i["rule_id"] for i in flag["issues"]] == ["pii_contact"]
    assert flag["issues"][0]["severity"] == "warning"

    block = await _scan(client, headers, BLOCKED_TEXT)
    assert block["verdict"] == "block"
    assert block["risk_score"] == 40
    assert [i["rule_id"] for i in block["issues"]] == ["securities_solicitation"]

    fee = await _scan(client, headers, FEE_TEXT)
    assert [i["rule_id"] for i in fee["issues"]] == ["upfront_fee"]

    # Critical + warning stack: 40 + 15.
    both = await _scan(client, headers, f"{BLOCKED_TEXT} Call 9876543210.")
    assert both["verdict"] == "block"
    assert both["risk_score"] == 55

    # The preview never stores anything.
    stored = (await db_session.execute(select(ModerationScan))).scalars().all()
    assert stored == []


async def test_preview_title_counts_too(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_user(db_session, "writer@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "writer@test.in")
    resp = await client.post(
        SCAN, json={"title": "DM for pitch deck", "content": "Body is clean."}, headers=headers
    )
    assert resp.json()["verdict"] == "block"


async def test_preview_requires_auth_and_strict_body(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    assert (await client.post(SCAN, json={"content": "x"})).status_code == 401
    await make_user(db_session, "writer@test.in")
    headers = await user_headers(client, "writer@test.in")
    resp = await client.post(
        SCAN, json={"content": "x", "store": True}, headers=headers
    )
    assert resp.status_code == 422


# ----------------------------------------------------------------- publish


async def test_blocked_post_never_created(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "writer@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "writer@test.in")

    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "discussion",
            "title": "An exciting opportunity",
            "content": BLOCKED_TEXT,
        },
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "CONTENT_BLOCKED"

    posts_rows = (await db_session.execute(select(CommunityPost))).scalars().all()
    assert posts_rows == []

    # The evidence row exists — rule ids and risk only, never the text.
    scan = (await db_session.execute(select(ModerationScan))).scalar_one()
    assert scan.target_type == "post"
    assert scan.verdict == "block"
    assert scan.risk_score == 40
    assert scan.matched_rules == ["securities_solicitation"]


async def test_pii_post_published_flagged(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "writer@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "writer@test.in")

    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "discussion",
            "title": "Reach out about the meetup",
            "content": PII_TEXT,
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["status"] == "flagged"

    scan = (await db_session.execute(select(ModerationScan))).scalar_one()
    assert scan.target_id == uuid.UUID(body["id"])
    assert scan.verdict == "flag"
    assert scan.matched_rules == ["pii_contact"]

    # Flagged posts stay visible pending review.
    resp = await client.get(f"{POSTS}/{body['id']}", headers=headers)
    assert resp.status_code == 200


async def test_clean_post_gets_allow_scan_row(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "writer@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "writer@test.in")

    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "question",
            "title": "ESOP pool sizing question",
            "content": CLEAN_TEXT,
        },
        headers=headers,
    )
    assert resp.status_code == 201
    assert resp.json()["status"] == "published"
    scan = (await db_session.execute(select(ModerationScan))).scalar_one()
    assert scan.verdict == "allow"
    assert scan.risk_score == 0
    assert scan.matched_rules == []


async def test_blocked_comment_never_created(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "writer@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "writer@test.in")

    resp = await client.post(
        f"{POSTS}/{post.id}/comments",
        json={"author_role": "jobseeker", "body": FEE_TEXT},
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "CONTENT_BLOCKED"
    assert (await db_session.execute(select(CommunityComment))).scalars().all() == []
    scan = (await db_session.execute(select(ModerationScan))).scalar_one()
    assert scan.target_type == "comment"
    assert scan.verdict == "block"

    # The blocked comment never moved the post's counter.
    await db_session.refresh(post)
    assert post.comment_count == 0


async def test_edit_is_scanned_too(client: AsyncClient, db_session: AsyncSession) -> None:
    """The 30-minute edit window must not be a scan bypass."""
    space = await make_space(db_session, "open-space")
    await make_user(db_session, "writer@test.in", roles=(UserRole.startup,))
    headers = await user_headers(client, "writer@test.in")

    resp = await client.post(
        POSTS,
        json={
            "space_id": str(space.id),
            "author_role": "startup",
            "post_type": "discussion",
            "title": "A perfectly clean post",
            "content": CLEAN_TEXT,
        },
        headers=headers,
    )
    assert resp.status_code == 201
    post_id = resp.json()["id"]

    # Editing scam text in is refused and the post keeps its old content.
    resp = await client.patch(
        f"{POSTS}/{post_id}", json={"content": BLOCKED_TEXT}, headers=headers
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "CONTENT_BLOCKED"
    post = (
        await db_session.execute(
            select(CommunityPost).where(CommunityPost.id == uuid.UUID(post_id))
        )
    ).scalar_one()
    assert post.content == CLEAN_TEXT
    assert post.status == "published"

    # Editing PII in publishes but flags the post for review.
    resp = await client.patch(
        f"{POSTS}/{post_id}", json={"content": PII_TEXT}, headers=headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "flagged"


async def test_pii_comment_published_flagged(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    space = await make_space(db_session, "open-space")
    author = await make_user(db_session, "author@test.in", roles=(UserRole.startup,))
    post = await make_post(db_session, space, author)
    await make_user(db_session, "writer@test.in", roles=(UserRole.jobseeker,))
    headers = await user_headers(client, "writer@test.in")

    resp = await client.post(
        f"{POSTS}/{post.id}/comments",
        json={"author_role": "jobseeker", "body": PII_TEXT},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["status"] == "flagged"
