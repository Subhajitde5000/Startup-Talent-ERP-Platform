"""Step 10g: reporting community posts and comments, and the 15e/15f flow
for them.

Covers: reporting a post and a comment (receipt only, one 15e case per
target, ``unsolicited_fundraising`` severity), what cannot be reported (my
own post or comment, also when anonymous: 409; a lounge I cannot enter, a
hidden or deleted post, an unknown id: 404), duplicates, reports never
hiding content by themselves (D17), mass assignment, suspended reporters,
``GET /reports/mine`` (401, only mine, status and dates only, filters,
cursor pages), and a staff ``removed`` decision on a post and a comment
(status, unpin, comment count) undone by an overturned appeal from the
author (D19).
"""

import uuid
from datetime import UTC, datetime

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityComment, CommunityPost
from app.models.moderation import ModerationCase
from app.models.user import AccountStatus, UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    admin_with_session,
    clock,
)
from app.tests.appeal_helpers import APPEALS, DECISIONS, REASON, STATEMENT, resolve_via_api
from app.tests.community_helpers import (
    POSTS,
    make_comment,
    make_post,
    member,
    spaces,
)
from app.tests.moderation_helpers import REPORTS
from app.tests.verification_helpers import fresh

MINE = f"{REPORTS}/mine"


def report(target_type: str, target_id: str, **extra: object) -> dict:
    return {
        "target_type": target_type,
        "target_id": target_id,
        "category": "spam",
        "description": "Posts the same promotional link in every space.",
        **extra,
    }


async def _cases(db: AsyncSession) -> list[ModerationCase]:
    rows = await db.execute(
        select(ModerationCase)
        .order_by(ModerationCase.created_at)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars())


async def test_report_post_and_comment(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, reporter = await member(db_session, client, "ravi@example.com", roles=(UserRole.jobseeker,))
    _, second = await member(db_session, client, "neha@example.com")
    post = await make_post(client, author, sp["ask-community"])
    comment = await make_comment(client, author, post["id"])

    resp = await client.post(
        REPORTS,
        json=report("post", post["id"], category="unsolicited_fundraising"),
        headers=reporter,
    )
    assert resp.status_code == 201, resp.text
    receipt = resp.json()
    assert set(receipt) == {"id", "target_type", "target_id", "category", "status", "created_at"}
    assert receipt["status"] == "open" and receipt["category"] == "unsolicited_fundraising"
    resp = await client.post(REPORTS, json=report("comment", comment["id"]), headers=reporter)
    assert resp.status_code == 201, resp.text

    cases = await _cases(db_session)
    assert [(c.subject_type, str(c.subject_id)) for c in cases] == [
        ("post", post["id"]),
        ("comment", comment["id"]),
    ]
    assert cases[0].severity == "high" and cases[0].case_type == "user_report"
    assert cases[0].subject_label == post["title"]

    # A second reporter joins the same case; the same reporter again is a 409.
    assert (
        await client.post(REPORTS, json=report("post", post["id"]), headers=second)
    ).status_code == 201
    dup = await client.post(REPORTS, json=report("post", post["id"]), headers=reporter)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "DUPLICATE_REPORT"
    cases = await _cases(db_session)
    assert len(cases) == 2 and cases[0].report_count == 2

    # Reports alone never hide anything (D17).
    row = await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))
    assert row.status == "published"
    assert (await client.get(f"{POSTS}/{post['id']}", headers=second)).status_code == 200


async def test_what_cannot_be_reported(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, seeker = await member(db_session, client, "ravi@example.com", roles=(UserRole.jobseeker,))

    # My own post, comment and anonymous post: 409, without revealing anything.
    post = await make_post(client, author, sp["ask-community"])
    comment = await make_comment(client, author, post["id"])
    anon_space = next(s for s in sp.values() if s.anonymous_allowed and not s.allowed_roles)
    anon = await make_post(client, author, anon_space, is_anonymous=True, post_type="question")
    for ttype, tid in (("post", post["id"]), ("comment", comment["id"]), ("post", anon["id"])):
        resp = await client.post(REPORTS, json=report(ttype, tid), headers=author)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_REPORT", tid
    # Someone else may report the anonymous post.
    assert (
        await client.post(REPORTS, json=report("post", anon["id"]), headers=seeker)
    ).status_code == 201

    # A lounge I cannot enter: 404, like an unknown id.
    lounge = await make_post(client, author, sp["founders-lounge"], post_type="discussion")
    lounge_comment = await make_comment(client, author, lounge["id"])
    for ttype, tid in (
        ("post", lounge["id"]),
        ("comment", lounge_comment["id"]),
        ("post", str(uuid.uuid4())),
        ("comment", str(uuid.uuid4())),
    ):
        resp = await client.post(REPORTS, json=report(ttype, tid), headers=seeker)
        assert resp.status_code == 404, (ttype, tid)

    # Hidden and deleted content cannot be reported either.
    hidden = await make_post(client, author, sp["ask-community"])
    gone = await make_post(client, author, sp["ask-community"])
    row = await fresh(db_session, CommunityPost, uuid.UUID(hidden["id"]))
    row.status = "hidden"
    gone_row = await fresh(db_session, CommunityPost, uuid.UUID(gone["id"]))
    gone_row.deleted_at = datetime.now(UTC)
    await db_session.commit()
    for tid in (hidden["id"], gone["id"]):
        resp = await client.post(REPORTS, json=report("post", tid), headers=seeker)
        assert resp.status_code == 404
    assert len(await _cases(db_session)) == 1  # only the anonymous post's


async def test_mass_assignment_and_suspended(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    sus, reporter = await member(db_session, client, "ravi@example.com")
    post = await make_post(client, author, sp["ask-community"])
    for extra in (
        {"status": "resolved"},
        {"severity": "critical"},
        {"case_id": str(uuid.uuid4())},
        {"reporter_id": str(uuid.uuid4())},
        {"hide": True},
    ):
        resp = await client.post(
            REPORTS, json=report("post", post["id"], **extra), headers=reporter
        )
        assert resp.status_code == 422, extra
    assert await _cases(db_session) == []

    sus.status = AccountStatus.suspended
    await db_session.commit()
    resp = await client.post(REPORTS, json=report("post", post["id"]), headers=reporter)
    assert resp.status_code in (401, 403)
    assert await _cases(db_session) == []


async def test_my_reports(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, author = await member(db_session, client, "asha@example.com")
    _, reporter = await member(db_session, client, "ravi@example.com")
    _, other = await member(db_session, client, "neha@example.com")
    assert (await client.get(MINE)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.get(MINE, headers=admin.headers)).status_code == 401

    posts = [await make_post(client, author, sp["ask-community"]) for _ in range(3)]
    for p in posts:
        resp = await client.post(REPORTS, json=report("post", p["id"]), headers=reporter)
        assert resp.status_code == 201
    await client.post(REPORTS, json=report("post", posts[0]["id"]), headers=other)

    resp = await client.get(MINE, headers=reporter)
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert [i["target_id"] for i in items] == [p["id"] for p in reversed(posts)]
    assert set(items[0]) == {
        "id",
        "target_type",
        "target_id",
        "category",
        "status",
        "created_at",
        "resolved_at",
    }
    assert items[0]["status"] == "open" and items[0]["resolved_at"] is None

    # My report about one item (the report dialog's "already reported").
    resp = await client.get(
        MINE, params={"target_type": "post", "target_id": posts[1]["id"]}, headers=reporter
    )
    assert [i["target_id"] for i in resp.json()["items"]] == [posts[1]["id"]]
    resp = await client.get(MINE, params={"target_type": "comment"}, headers=reporter)
    assert resp.json()["items"] == []
    # Others see only their own.
    assert len((await client.get(MINE, headers=other)).json()["items"]) == 1

    seen: list[str] = []
    cursor = None
    while True:
        params: dict = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        page = (await client.get(MINE, params=params, headers=reporter)).json()
        seen += [i["id"] for i in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == [i["id"] for i in items]
    for bad in ({"limit": 0}, {"limit": 51}, {"cursor": "nope"}, {"target_type": "bogus"}):
        assert (await client.get(MINE, params=bad, headers=reporter)).status_code == 422, bad


async def test_removed_post_and_comment_and_appeal(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    author_user, author = await member(db_session, client, "asha@example.com")
    _, reporter = await member(db_session, client, "ravi@example.com")
    resolver = await admin_with_session(client, db_session, "manager1@example.com", "manager")
    decider = await admin_with_session(client, db_session, "manager2@example.com", "manager")
    space = sp["ask-community"]
    post = await make_post(client, author, space)
    row = await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))
    row.pinned_at = datetime.now(UTC)
    await db_session.commit()
    keep = await make_comment(client, reporter, post["id"])
    comment = await make_comment(client, author, post["id"])

    await client.post(REPORTS, json=report("post", post["id"]), headers=reporter)
    await client.post(REPORTS, json=report("comment", comment["id"]), headers=reporter)
    post_case, comment_case = await _cases(db_session)

    # The admin case shows the content, never the author.
    detail = (
        await client.get(f"{ADMIN}/moderation/cases/{post_case.id}", headers=resolver.headers)
    ).json()
    subject = detail["subject_detail"]
    assert subject["type"] == "post" and subject["exists"] is True
    assert subject["status"] == "published" and subject["preview"] == post["content"]
    assert str(author_user.id) not in str(subject)

    await resolve_via_api(client, post_case, "removed", resolver.headers)
    row = await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))
    assert row.status == "removed" and row.pinned_at is None and row.removed_reason
    assert (await client.get(f"{POSTS}/{post['id']}", headers=reporter)).status_code == 404
    assert post["id"] not in {
        i["id"] for i in (await client.get(POSTS, headers=reporter)).json()["items"]
    }
    mine = (await client.get(MINE, headers=reporter)).json()["items"]
    resolved = next(i for i in mine if i["target_id"] == post["id"])
    assert resolved["status"] == "resolved" and resolved["resolved_at"]
    assert "resolution_action" not in resolved

    await resolve_via_api(client, comment_case, "removed", resolver.headers)
    c_row = await fresh(db_session, CommunityComment, uuid.UUID(comment["id"]))
    assert c_row.status == "removed"
    assert (await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))).comment_count == 1
    assert keep["id"]

    # The author sees both decisions and appeals; an overturn restores them.
    decisions = (await client.get(DECISIONS, headers=author)).json()
    assert {i["case_id"] for i in decisions["items"]} == {str(post_case.id), str(comment_case.id)}
    # Nobody else can appeal them (404, like an unknown case).
    resp = await client.post(
        APPEALS, json={"case_id": str(post_case.id), "reason": STATEMENT}, headers=reporter
    )
    assert resp.status_code == 404
    for case, expected in (
        (post_case, {"post_restored": True, "post_status_after": "published"}),
        (comment_case, {"comment_restored": True, "comment_status_after": "published"}),
    ):
        resp = await client.post(
            APPEALS, json={"case_id": str(case.id), "reason": STATEMENT}, headers=author
        )
        assert resp.status_code == 201, resp.text
        resp = await client.post(
            f"{ADMIN}/appeals/{resp.json()['id']}/decide",
            json={**REASON, "outcome": "overturned"},
            headers=decider.headers,
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["reversal"] == expected
    row = await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))
    assert row.status == "published" and row.removed_reason is None
    assert row.comment_count == 2
    c_row = await fresh(db_session, CommunityComment, uuid.UUID(comment["id"]))
    assert c_row.status == "published"
    assert (await client.get(f"{POSTS}/{post['id']}", headers=reporter)).status_code == 200
