"""Step 10g: community content scan and reports on posts and comments.

Covers: the built-in rules (Aadhaar with checksum, PAN, Indian mobile, UPI
handle, e-mail addresses not mistaken for UPI), POST /community/scan (401,
verdicts, nothing stored, matched text never echoed, rate limit, mass
assignment), blocked posts / comments / poll options / edits (422
CONTENT_BLOCKED, nothing saved, a scan row without text), flagged content
(still visible, a 15e content case, edits never un-flag, dismissing the
case restores published), the default policy (idempotent, audited, only on
the community surface, rule actions -> verdicts), rate limits before the
scan, reports on posts and comments (404 when not readable, SELF_REPORT,
duplicates, nothing hidden), GET /reports with outcomes, and the database
CHECKs.
"""

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import (
    CommunityComment,
    CommunityPost,
    ModerationScan,
    PostStatus,
)
from app.models.moderation import CaseSource, CaseType, ModerationCase, UserReport
from app.models.policy import PolicyRule, RuleState, RuleType, TrustPolicy
from app.models.user import UserRole
from app.services import community_scan_service as scanner
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    admin_with_session,
    clock,
)
from app.tests.community_helpers import (
    POSTS,
    C,
    make_comment,
    make_post,
    member,
    post_body,
    spaces,
)
from app.tests.moderation_helpers import REPORTS, events

SCAN = f"{C}/scan"
AADHAAR = "2341 2341 2346"  # passes the Verhoeff check
BAD_AADHAAR = "2341 2341 2345"  # fails it
PAN = "ABCPE1234F"
PHONE = "+91 98765 43210"
UPI = "rahul.k@okaxis"
REASON = {"reason": "Checked against the community rules"}


def _no_text(payload: Any, *needles: str) -> None:
    dumped = json.dumps(payload)
    for needle in needles:
        assert needle not in dumped


async def _case(db: AsyncSession, subject_id: str, case_type: CaseType) -> ModerationCase | None:
    return (
        await db.execute(
            select(ModerationCase)
            .where(
                ModerationCase.subject_id == uuid.UUID(subject_id),
                ModerationCase.case_type == case_type,
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _scans(db: AsyncSession) -> list[ModerationScan]:
    return list(
        (
            await db.execute(
                select(ModerationScan)
                .order_by(ModerationScan.created_at)
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )


# ------------------------------------------------------------------ rules


@pytest.mark.parametrize(
    ("text", "code"),
    [
        (f"my aadhaar is {AADHAAR}", "aadhaar"),
        ("aadhaar 234123412346 here", "aadhaar"),
        (f"PAN {PAN}", "pan"),
        ("pan abcpe1234f", "pan"),
        (f"call me {PHONE}", "mobile"),
        ("whatsapp 9876543210", "mobile"),
        ("09876543210", "mobile"),
        (f"pay {UPI}", "upi"),
    ],
)
def test_builtin_rules_match(text: str, code: str) -> None:
    rule = next(r for r in scanner.BUILTIN_RULES if r.code == code)
    assert rule.found(text)


@pytest.mark.parametrize(
    "text",
    [
        f"invoice {BAD_AADHAAR}",  # checksum fails
        "write to rahul@gmail.com",  # an e-mail is not a UPI handle
        "revenue grew 1234567890123 percent",  # 13 digits
        "order ABCDE12345",  # not a PAN shape
        "price 5432109876 is not a phone",  # starts with 5
        "thanks @rahul for the intro",  # a mention
    ],
)
def test_builtin_rules_do_not_match(text: str) -> None:
    assert not any(r.found(text) for r in scanner.BUILTIN_RULES), text


# ------------------------------------------------------------------ POST /community/scan


async def test_scan_endpoint(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    assert (await client.post(SCAN, json={"content": "hi"})).status_code == 401
    _, h = await member(db_session, client, "asha@example.com")
    resp = await client.post(
        SCAN, json={"title": "GST question", "content": "LUT or IGST?"}, headers=h
    )
    assert resp.status_code == 200 and resp.json() == {"verdict": "allow", "issues": []}

    resp = await client.post(SCAN, json={"content": f"Call {PHONE}"}, headers=h)
    body = resp.json()
    assert body["verdict"] == "flag"
    assert body["issues"] == [
        {"code": "mobile", "name": "Phone number", "verdict": "flag", "fields": ["content"]}
    ]

    resp = await client.post(
        SCAN, json={"title": f"PAN {PAN}", "content": f"Aadhaar {AADHAAR}, call {PHONE}"}, headers=h
    )
    body = resp.json()
    assert body["verdict"] == "block"
    assert {i["code"] for i in body["issues"]} == {"aadhaar", "pan", "mobile"}
    assert {"code": "pan", "name": "PAN number", "verdict": "block", "fields": ["title"]} in body[
        "issues"
    ]
    _no_text(body, AADHAAR, PAN, PHONE)
    assert await _scans(db_session) == []  # the check stores nothing

    for bad in (
        {},
        {"content": ""},
        {"content": "x", "verdict": "allow"},
        {"content": "x" * 20001},
    ):
        assert (await client.post(SCAN, json=bad, headers=h)).status_code == 422, bad

    monkeypatch.setattr(settings, "COMMUNITY_SCAN_LIMIT", 1)
    _, h2 = await member(db_session, client, "ravi@example.com")
    assert (await client.post(SCAN, json={"content": "a"}, headers=h2)).status_code == 200
    assert (await client.post(SCAN, json={"content": "a"}, headers=h2)).status_code == 429


# ------------------------------------------------------------------ block


async def test_blocked_post_and_comment_are_refused_and_logged(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    user, h = await member(db_session, client, "asha@example.com")
    resp = await client.post(
        POSTS, json=post_body(s["ask-community"], content=f"My Aadhaar is {AADHAAR}"), headers=h
    )
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "CONTENT_BLOCKED"
    assert err["details"] == [
        {
            "loc": ["body", "content"],
            "msg": "Aadhaar number",
            "type": "content_blocked",
            "rule": "aadhaar",
        }
    ]
    _no_text(err, AADHAAR)
    assert await db_session.scalar(select(func.count()).select_from(CommunityPost)) == 0

    post = await make_post(client, h, s["ask-community"])
    resp = await client.post(
        f"{POSTS}/{post['id']}/comments", json={"body": f"my PAN {PAN}"}, headers=h
    )
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "CONTENT_BLOCKED"
    assert await db_session.scalar(select(func.count()).select_from(CommunityComment)) == 0

    closes = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    resp = await client.post(
        POSTS,
        json=post_body(
            s["ask-community"],
            post_type="poll",
            poll={"options": ["Yes", f"Aadhaar {AADHAAR}"], "closes_at": closes},
        ),
        headers=h,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["details"][0]["loc"] == ["body", "poll"]

    rows = await _scans(db_session)
    assert [(r.target_type, r.target_id, r.verdict, r.trigger) for r in rows] == [
        ("post", None, "block", "create"),
        ("comment", None, "block", "create"),
        ("post", None, "block", "create"),
    ]
    assert all(r.actor_id == user.id and r.engine == "rules" for r in rows)
    _no_text([r.matched_rules for r in rows], AADHAAR, PAN)
    assert rows[0].matched_rules[0]["code"] == "aadhaar"


async def test_blocked_edit_leaves_the_post_unchanged(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    _, h = await member(db_session, client, "asha@example.com")
    post = await make_post(client, h, s["ask-community"])
    resp = await client.patch(f"{POSTS}/{post['id']}", json={"content": f"PAN is {PAN}"}, headers=h)
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "CONTENT_BLOCKED"
    row = await db_session.get(CommunityPost, uuid.UUID(post["id"]), populate_existing=True)
    assert row is not None and row.content == post["content"] and row.edited_at is None
    rows = await _scans(db_session)
    assert [(r.target_id, r.trigger) for r in rows] == [(row.id, "edit")]

    comment = await make_comment(client, h, post["id"])
    resp = await client.patch(
        f"{C}/comments/{comment['id']}", json={"body": f"Aadhaar {AADHAAR}"}, headers=h
    )
    assert resp.status_code == 422
    assert (await client.get(f"{POSTS}/{post['id']}/comments", headers=h)).json()["items"][0][
        "body"
    ] == comment["body"]


# ------------------------------------------------------------------ flag


async def test_flagged_content_is_published_and_queued(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    author, h = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    post = await make_post(client, h, s["ask-community"], content=f"WhatsApp me on {PHONE}")
    assert post["status"] == "flagged"
    assert (await client.get(f"{POSTS}/{post['id']}", headers=other)).status_code == 200

    case = await _case(db_session, post["id"], CaseType.content)
    assert case is not None
    assert case.source == CaseSource.automated_flag and case.report_count == 0
    assert case.subject_type == "post" and case.subject_label == post["title"]
    assert case.severity == "medium"

    comment = await make_comment(client, other, post["id"], body=f"Pay to {UPI}")
    c_case = await _case(db_session, comment["id"], CaseType.content)
    assert c_case is not None and (c_case.subject_label or "").startswith("Comment on")
    assert "ravi" not in (c_case.subject_label or "").lower()
    assert comment["status"] == "flagged"

    rows = await _scans(db_session)
    assert [(r.target_type, str(r.target_id), r.verdict) for r in rows] == [
        ("post", post["id"], "flag"),
        ("comment", comment["id"], "flag"),
    ]
    assert rows[0].actor_id == author.id
    _no_text([r.matched_rules for r in rows], PHONE, UPI)


async def test_edits_never_unflag_and_can_flag(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    _, h = await member(db_session, client, "asha@example.com")
    post = await make_post(client, h, s["ask-community"])
    assert post["status"] == "published"
    resp = await client.patch(f"{POSTS}/{post['id']}", json={"content": f"Call {PHONE}"}, headers=h)
    assert resp.status_code == 200 and resp.json()["status"] == "flagged"
    assert await _case(db_session, post["id"], CaseType.content) is not None
    resp = await client.patch(f"{POSTS}/{post['id']}", json={"content": "Clean again"}, headers=h)
    assert resp.status_code == 200 and resp.json()["status"] == "flagged"
    # A second flag joins the same case.
    await client.patch(f"{POSTS}/{post['id']}", json={"content": f"Pay {UPI}"}, headers=h)
    count = await db_session.scalar(
        select(func.count())
        .select_from(ModerationCase)
        .where(ModerationCase.subject_id == uuid.UUID(post["id"]))
    )
    assert count == 1
    # Changing only the tags does not rescan.
    before = len(await _scans(db_session))
    await client.patch(f"{POSTS}/{post['id']}", json={"tags": ["gst"]}, headers=h)
    assert len(await _scans(db_session)) == before


async def test_resolving_the_scan_case_without_removal_restores_published(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    s = await spaces(db_session)
    _, h = await member(db_session, client, "asha@example.com")
    post = await make_post(client, h, s["ask-community"], content=f"Call {PHONE}")
    case = await _case(db_session, post["id"], CaseType.content)
    assert case is not None
    support = await admin_with_session(client, db_session, "support@example.com", "support")
    resp = await client.post(
        f"{ADMIN}/moderation/cases/{case.id}/resolve",
        json={**REASON, "action": "dismissed"},
        headers=support.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["enforcement"] == {"status_before": "flagged", "status_after": "published"}
    assert (await client.get(f"{POSTS}/{post['id']}", headers=h)).json()["status"] == "published"
    # The case subject preview and label come from the post (admin case detail).
    detail = (
        await client.get(f"{ADMIN}/moderation/cases/{case.id}", headers=support.headers)
    ).json()
    assert detail["subject"]["label"] == post["title"]


# ------------------------------------------------------------------ policy rules


async def test_default_policy_blocks_solicitation_and_fees(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    assert await scanner.seed_policy(db_session) is True
    assert await scanner.seed_policy(db_session) is False  # idempotent
    assert len(await events(db_session, "policy.created")) == 1
    assert len(await events(db_session, "policy.rule.created")) == 2
    assert (await events(db_session, "policy.created"))[0].actor_role == "system"

    s = await spaces(db_session)
    _, h = await member(db_session, client, "asha@example.com")
    resp = await client.post(
        POSTS,
        json=post_body(s["ask-community"], content="Invest in my   startup, guaranteed returns!"),
        headers=h,
    )
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "CONTENT_BLOCKED"
    assert err["details"][0]["msg"] == scanner.SOLICITATION_RULE
    assert err["details"][0]["rule"] == "policy_rule"

    post = await make_post(client, h, s["ask-community"])
    resp = await client.post(
        f"{POSTS}/{post['id']}/comments",
        json={"body": "There is an upfront interview fee of Rs 2000"},
        headers=h,
    )
    assert resp.status_code == 422 and resp.json()["error"]["details"][0]["msg"] == scanner.FEE_RULE
    scan = (await _scans(db_session))[-1]
    assert scan.matched_rules[0]["kind"] == "policy" and scan.matched_rules[0]["rule_id"]

    # A retired policy no longer applies.
    await db_session.execute(update(TrustPolicy).values(status="retired"))
    await db_session.commit()
    resp = await client.post(SCAN, json={"content": "invest in my startup"}, headers=h)
    assert resp.json()["verdict"] == "allow"


async def test_policy_surface_and_action_mapping(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    policy = TrustPolicy(
        id=uuid.uuid4(), title="Mixed", category="test", status="active", surfaces=[]
    )
    db_session.add(policy)
    await db_session.flush()
    for name, surface, action, phrase in (
        ("Jobs only", "job_posting", "hide", "unpaid internship"),
        ("Flag me", "community", "flag", "crypto airdrop"),
        ("Allow me", "community", "allow", "hello world"),
        ("Escalate me", None, "escalate", "pump and dump"),
    ):
        db_session.add(
            PolicyRule(
                policy_id=policy.id,
                name=name,
                rule_type=RuleType.keyword,
                surface=surface,
                severity="high",
                action=action,
                state=RuleState.active,
                pattern=phrase,
            )
        )
    await db_session.commit()
    _, h = await member(db_session, client, "asha@example.com")

    async def verdict(text: str) -> str:
        return (await client.post(SCAN, json={"content": text}, headers=h)).json()["verdict"]

    assert await verdict("an unpaid internship") == "allow"  # other surface
    assert await verdict("free crypto airdrop") == "flag"
    assert await verdict("hello world") == "allow"
    assert await verdict("classic pump and dump") == "flag"  # policy with no surfaces: everywhere


async def test_rate_limit_runs_before_the_scan(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 1)
    s = await spaces(db_session)
    _, h = await member(db_session, client, "asha@example.com")
    await make_post(client, h, s["ask-community"])
    resp = await client.post(
        POSTS, json=post_body(s["ask-community"], content=f"Aadhaar {AADHAAR}"), headers=h
    )
    assert resp.status_code == 429
    assert await _scans(db_session) == []


# ------------------------------------------------------------------ reports


def _report(ttype: str, tid: str, category: str = "solicitation") -> dict[str, Any]:
    return {
        "target_type": ttype,
        "target_id": tid,
        "category": category,
        "description": "Asking strangers to invest in the open feed.",
    }


async def test_reports_on_posts_and_comments(client: AsyncClient, db_session: AsyncSession) -> None:
    s = await spaces(db_session)
    author, h = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    _, investor = await member(db_session, client, "ishaan@example.com", roles=(UserRole.investor,))
    post = await make_post(client, h, s["ask-community"])
    comment = await make_comment(client, h, post["id"])

    resp = await client.post(REPORTS, json=_report("post", post["id"]), headers=other)
    assert resp.status_code == 201, resp.text
    assert resp.json()["category"] == "solicitation"
    resp = await client.post(
        REPORTS, json=_report("comment", comment["id"], "privacy"), headers=other
    )
    assert resp.status_code == 201
    resp = await client.post(REPORTS, json=_report("post", post["id"]), headers=other)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "DUPLICATE_REPORT"
    resp = await client.post(REPORTS, json=_report("post", post["id"]), headers=h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_REPORT"
    resp = await client.post(REPORTS, json=_report("comment", comment["id"]), headers=h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_REPORT"

    case = await _case(db_session, post["id"], CaseType.user_report)
    assert case is not None and case.severity == "medium" and case.report_count == 1
    # Reports never hide anything by themselves.
    assert (await client.get(f"{POSTS}/{post['id']}", headers=other)).json()[
        "status"
    ] == "published"

    # A lounge post: an outsider gets the same 404 as an unknown id.
    lounge_post = await make_post(client, h, s["founders-lounge"])
    resp = await client.post(REPORTS, json=_report("post", lounge_post["id"]), headers=investor)
    assert resp.status_code == 404
    resp = await client.post(REPORTS, json=_report("post", str(uuid.uuid4())), headers=other)
    assert resp.status_code == 404
    # Hidden or deleted content cannot be reported.
    await db_session.execute(
        update(CommunityPost)
        .where(CommunityPost.id == uuid.UUID(lounge_post["id"]))
        .values(status=PostStatus.hidden)
    )
    await db_session.commit()
    _, founder2 = await member(db_session, client, "neha@example.com")
    resp = await client.post(REPORTS, json=_report("post", lounge_post["id"]), headers=founder2)
    assert resp.status_code == 404
    await client.delete(f"{C}/comments/{comment['id']}", headers=h)
    resp = await client.post(REPORTS, json=_report("comment", comment["id"]), headers=founder2)
    assert resp.status_code == 404
    assert author.id is not None


async def test_my_reports_and_outcomes(client: AsyncClient, db_session: AsyncSession) -> None:
    assert (await client.get(REPORTS)).status_code == 401
    s = await spaces(db_session)
    _, h = await member(db_session, client, "asha@example.com")
    _, rep = await member(db_session, client, "ravi@example.com")
    _, someone = await member(db_session, client, "neha@example.com")
    posts = [await make_post(client, h, s["ask-community"]) for _ in range(3)]
    for p in posts:
        assert (
            await client.post(REPORTS, json=_report("post", p["id"]), headers=rep)
        ).status_code == 201
    await client.post(REPORTS, json=_report("post", posts[0]["id"], "spam"), headers=someone)

    page = (await client.get(REPORTS, headers=rep)).json()
    assert page["total"] == 3 and len(page["items"]) == 3
    assert all(i["outcome"] is None and i["status"] == "open" for i in page["items"])
    assert {i["label"] for i in page["items"]} == {p["title"] for p in posts}
    _no_text(page, "neha", "reporter")

    manager = await admin_with_session(client, db_session, "mgr@example.com", "manager")
    c0 = await _case(db_session, posts[0]["id"], CaseType.user_report)
    c1 = await _case(db_session, posts[1]["id"], CaseType.user_report)
    assert c0 is not None and c1 is not None
    await client.post(
        f"{ADMIN}/moderation/cases/{c0.id}/resolve",
        json={**REASON, "action": "removed", "note": "Fundraising in the open feed."},
        headers=manager.headers,
    )
    await client.post(
        f"{ADMIN}/moderation/cases/{c1.id}/resolve",
        json={**REASON, "action": "dismissed"},
        headers=manager.headers,
    )
    mine = await db_session.scalar(
        select(UserReport.id).where(UserReport.target_id == uuid.UUID(posts[2]["id"]))
    )
    resp = await client.post(
        f"{ADMIN}/reports/{mine}/dismiss", json=REASON, headers=manager.headers
    )
    assert resp.status_code == 200, resp.text

    items = {i["target_id"]: i for i in (await client.get(REPORTS, headers=rep)).json()["items"]}
    assert items[posts[0]["id"]]["outcome"] == "action_taken"
    assert items[posts[1]["id"]]["outcome"] == "no_action"
    assert items[posts[2]["id"]]["outcome"] == "no_action"
    assert items[posts[0]["id"]]["resolved_at"] is not None
    page = (await client.get(f"{REPORTS}?limit=1&offset=1", headers=rep)).json()
    assert page["total"] == 3 and len(page["items"]) == 1
    assert (await client.get(f"{REPORTS}?limit=101", headers=rep)).status_code == 422


# ------------------------------------------------------------------ database


async def test_database_checks(db_session: AsyncSession) -> None:
    db_session.add(
        ModerationScan(target_type="post", trigger="create", verdict="allow", matched_rules=[])
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()
    await db_session.rollback()
    db_session.add(
        ModerationScan(target_type="message", trigger="create", verdict="flag", matched_rules=[])
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()
    await db_session.rollback()
    policy = TrustPolicy(id=uuid.uuid4(), title="Surface", category="t", surfaces=["community"])
    db_session.add(policy)
    await db_session.flush()
    db_session.add(
        PolicyRule(policy_id=policy.id, name="ok", rule_type="keyword", surface="community")
    )
    await db_session.commit()
