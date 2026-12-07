"""Step 10g: the pre-publication scan of community posts and comments.

Covers: 401 on the preview route, the preview (allow / flag / block, the
built-in personal-data checks incl. the Aadhaar checksum and UPI vs e-mail,
nothing stored, its rate limit, validation and mass assignment), blocked
posts and comments (422 CONTENT_BLOCKED, nothing saved but a text-free scan
row, the attempt counts against the post limit), flagged posts and comments
(status ``flagged``, one 15e ``content`` case that is not a user report,
still listed), poll options being scanned, edits being rescanned without
ever clearing a flag (D15), and staff policy changes taking effect (a
retired policy stops matching; an ``allow`` rule allows).
"""

import json
import uuid

from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityComment, CommunityPost
from app.models.moderation import ModerationCase
from app.models.moderation_scan import ModerationScan
from app.models.policy import PolicyAction, PolicyRule, PolicyStatus, TrustPolicy
from app.services.community_scan_service import seed_scan_rules, verhoeff_valid
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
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

SCAN = f"{C}/scan"
PHONE = "Call me on +91 98765 43210 for details."
PAN = "My PAN is ABCPE1234F, please verify."
PITCH = "We are raising 1 cr - invest in my startup today."
FEE = "There is a small registration fee for interview rounds."


def aadhaar(valid: bool = True) -> str:
    base = "23456789012"
    digits = [base + str(d) for d in range(10) if verhoeff_valid(base + str(d)) == valid]
    n = digits[0]
    return f"{n[:4]} {n[4:8]} {n[8:]}"


async def _setup(client: AsyncClient, db: AsyncSession):
    sp = await spaces(db)
    await seed_scan_rules(db)
    user, headers = await member(db, client, "asha@example.com")
    return sp, user, headers


async def _count(db: AsyncSession, model: type, *where) -> int:
    return int(await db.scalar(select(func.count()).select_from(model).where(*where)) or 0)


async def test_scan_needs_a_user_token(client: AsyncClient, db_session: AsyncSession) -> None:
    body = {"content": "Hello"}
    assert (await client.post(SCAN, json=body)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.post(SCAN, json=body, headers=admin.headers)).status_code == 401


async def test_preview_verdicts(client: AsyncClient, db_session: AsyncSession) -> None:
    _, _, headers = await _setup(client, db_session)

    async def check(content: str, **extra) -> dict:
        resp = await client.post(SCAN, json={"content": content, **extra}, headers=headers)
        assert resp.status_code == 200, resp.text
        return resp.json()

    clean = await check("How do you price a B2B SaaS for Indian SMEs?", title="Pricing help")
    assert clean == {"verdict": "allow", "matches": []}

    pitch = await check(PITCH)
    assert pitch["verdict"] == "block"
    assert pitch["matches"][0]["name"] == "Public investment solicitation"
    assert "invest in my startup" in pitch["matches"][0]["phrases"]
    assert pitch["matches"][0]["guidance"]  # the policy summary
    assert (await check(FEE))["verdict"] == "block"
    assert (await check("Want to buy followers? DM me."))["verdict"] == "flag"

    phone = await check(PHONE)
    assert phone["verdict"] == "flag" and phone["matches"][0]["name"] == "Phone number"
    # The personal data itself is never echoed back.
    assert "98765" not in json.dumps(phone)
    assert (await check(PAN))["verdict"] == "block"
    assert (await check(f"Aadhaar {aadhaar()}"))["verdict"] == "block"
    assert (await check(f"Order id {aadhaar(valid=False)}"))["verdict"] == "allow"
    assert (await check("Pay me at asha.k@okhdfcbank"))["verdict"] == "flag"
    assert (await check("Mail me at asha@example.com"))["verdict"] == "allow"
    # The strictest match wins; the blocking rule comes first.
    both = await check(f"{PHONE} {PITCH}")
    assert both["verdict"] == "block" and both["matches"][0]["verdict"] == "block"
    # Titles, comments and poll options are scanned too.
    assert (await check("Fine body", title="invest in my startup"))["verdict"] == "block"
    assert (await check(PHONE, kind="comment"))["verdict"] == "flag"
    assert (await check("Which one?", poll_options=["A", "selling equity"]))["verdict"] == "block"
    # A preview stores nothing.
    assert await _count(db_session, ModerationScan) == 0
    assert await _count(db_session, ModerationCase) == 0


async def test_preview_validation_and_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    _, _, headers = await _setup(client, db_session)
    for body in (
        {},
        {"content": ""},
        {"content": "x", "kind": "message"},
        {"content": "x", "verdict": "allow"},
        {"content": "x", "author_id": str(uuid.uuid4())},
        {"content": "x" * 20001},
    ):
        assert (await client.post(SCAN, json=body, headers=headers)).status_code == 422, body
    monkeypatch.setattr(settings, "COMMUNITY_SCAN_LIMIT", 2)
    for _ in range(2):
        assert (await client.post(SCAN, json={"content": "hi"}, headers=headers)).status_code == 200
    resp = await client.post(SCAN, json={"content": "hi"}, headers=headers)
    assert resp.status_code == 429 and resp.json()["error"]["code"] == "RATE_LIMITED"


async def test_blocked_post_saves_nothing_but_the_scan(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    sp, user, headers = await _setup(client, db_session)
    number = aadhaar()
    resp = await client.post(
        POSTS,
        json=post_body(sp["ask-community"], content=f"My Aadhaar is {number}"),
        headers=headers,
    )
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "CONTENT_BLOCKED" and "Aadhaar number" in err["message"]
    assert err["details"][0]["type"] == "content_blocked"
    assert await _count(db_session, CommunityPost) == 0
    scan = (await db_session.execute(select(ModerationScan))).scalar_one()
    assert scan.verdict == "block" and scan.target_type == "post"
    assert scan.target_id is None and scan.author_id == user.id
    stored = json.dumps(scan.matched_rules)
    assert number.replace(" ", "")[:8] not in stored.replace(" ", "")
    assert scan.matched_rules[0]["key"] == "pii.aadhaar"

    # A blocked try counts against the post limit, so rules cannot be probed for free.
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 2)
    resp = await client.post(
        POSTS, json=post_body(sp["ask-community"], content=PITCH), headers=headers
    )
    assert resp.status_code == 422
    resp = await client.post(POSTS, json=post_body(sp["ask-community"]), headers=headers)
    assert resp.status_code == 429

    # Poll options are scanned with the post.
    _, other = await member(db_session, client, "ravi@example.com")
    poll = post_body(
        sp["ask-community"], post_type="poll", poll_options=["Bootstrapping", "selling equity"]
    )
    resp = await client.post(POSTS, json=poll, headers=other)
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "CONTENT_BLOCKED"
    assert await _count(db_session, CommunityPost) == 0


async def test_flagged_post_publishes_with_a_case(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp, user, headers = await _setup(client, db_session)
    _, reader = await member(db_session, client, "ravi@example.com")
    post = await make_post(client, headers, sp["ask-community"], content=PHONE)
    assert post["status"] == "flagged"
    scan = (await db_session.execute(select(ModerationScan))).scalar_one()
    assert scan.verdict == "flag" and str(scan.target_id) == post["id"]
    case = (await db_session.execute(select(ModerationCase))).scalar_one()
    assert (case.case_type, case.source) == ("content", "automated_flag")
    assert (case.subject_type, str(case.subject_id)) == ("post", post["id"])
    assert case.report_count == 0 and case.severity == "medium"
    # Flagged posts stay readable and listed (D13).
    assert (await client.get(f"{POSTS}/{post['id']}", headers=reader)).status_code == 200
    feed = (await client.get(POSTS, headers=reader)).json()
    assert post["id"] in {i["id"] for i in feed["items"]}

    clean = await make_post(client, headers, sp["ask-community"])
    assert clean["status"] == "published"
    assert await _count(db_session, ModerationScan, ModerationScan.verdict == "allow") == 1
    assert await _count(db_session, ModerationCase) == 1


async def test_edits_are_rescanned(client: AsyncClient, db_session: AsyncSession) -> None:
    sp, _, headers = await _setup(client, db_session)
    post = await make_post(client, headers, sp["ask-community"])
    url = f"{POSTS}/{post['id']}"
    scans_before = await _count(db_session, ModerationScan)

    # Tags only: no rescan.
    assert (await client.patch(url, json={"tags": ["pricing"]}, headers=headers)).status_code == 200
    assert await _count(db_session, ModerationScan) == scans_before

    blocked = await client.patch(url, json={"content": PITCH}, headers=headers)
    assert blocked.status_code == 422 and blocked.json()["error"]["code"] == "CONTENT_BLOCKED"
    row = await db_session.get(CommunityPost, uuid.UUID(post["id"]), populate_existing=True)
    assert row is not None and PITCH not in row.content and row.status == "published"
    last = (
        await db_session.execute(
            select(ModerationScan).order_by(ModerationScan.created_at.desc()).limit(1)
        )
    ).scalar_one()
    assert last.verdict == "block" and str(last.target_id) == post["id"]

    flagged = await client.patch(url, json={"content": PHONE}, headers=headers)
    assert flagged.status_code == 200 and flagged.json()["status"] == "flagged"
    assert await _count(db_session, ModerationCase) == 1
    # Cleaning the text does not clear the flag; a moderator decides (D15).
    clean = await client.patch(url, json={"content": "No contact details here."}, headers=headers)
    assert clean.status_code == 200 and clean.json()["status"] == "flagged"
    # A second flag joins the same open case.
    await client.patch(url, json={"content": "UPI asha@ybl"}, headers=headers)
    assert await _count(db_session, ModerationCase) == 1


async def test_comments_are_scanned(client: AsyncClient, db_session: AsyncSession) -> None:
    sp, _, author = await _setup(client, db_session)
    _, commenter = await member(db_session, client, "ravi@example.com")
    post = await make_post(client, author, sp["ask-community"])

    blocked = await client.post(
        f"{POSTS}/{post['id']}/comments", json={"body": FEE}, headers=commenter
    )
    assert blocked.status_code == 422 and blocked.json()["error"]["code"] == "CONTENT_BLOCKED"
    assert await _count(db_session, CommunityComment) == 0
    detail = (await client.get(f"{POSTS}/{post['id']}", headers=author)).json()
    assert detail["comment_count"] == 0
    scan = (
        await db_session.execute(select(ModerationScan).where(ModerationScan.verdict == "block"))
    ).scalar_one()
    assert scan.target_type == "comment" and scan.target_id is None

    async def status_of(comment_id: str) -> str:
        row = await db_session.get(CommunityComment, uuid.UUID(comment_id), populate_existing=True)
        assert row is not None
        return row.status

    flagged = await make_comment(client, commenter, post["id"], body=PHONE)
    assert await status_of(flagged["id"]) == "flagged"  # comments do not return a status
    case = (await db_session.execute(select(ModerationCase))).scalar_one()
    assert (case.subject_type, str(case.subject_id)) == ("comment", flagged["id"])

    ok = await make_comment(client, commenter, post["id"])
    edit = await client.patch(
        f"{C}/comments/{ok['id']}", json={"body": "invest in my startup"}, headers=commenter
    )
    assert edit.status_code == 422 and edit.json()["error"]["code"] == "CONTENT_BLOCKED"
    assert await status_of(ok["id"]) == "published"
    edit = await client.patch(f"{C}/comments/{ok['id']}", json={"body": PHONE}, headers=commenter)
    assert edit.status_code == 200 and await status_of(ok["id"]) == "flagged"


async def test_staff_policy_changes_apply(client: AsyncClient, db_session: AsyncSession) -> None:
    _, _, headers = await _setup(client, db_session)

    async def verdict(text: str) -> str:
        resp = await client.post(SCAN, json={"content": text}, headers=headers)
        return resp.json()["verdict"]

    assert await verdict(FEE) == "block"
    await db_session.execute(
        update(TrustPolicy)
        .where(TrustPolicy.title == "Community: upfront recruitment fees")
        .values(status=PolicyStatus.retired)
    )
    await db_session.commit()
    assert await verdict(FEE) == "allow"

    spam = await db_session.scalar(
        select(TrustPolicy.id).where(TrustPolicy.title == "Community: commercial spam")
    )
    await db_session.execute(
        update(PolicyRule).where(PolicyRule.policy_id == spam).values(action=PolicyAction.allow)
    )
    await db_session.commit()
    assert await verdict("buy followers") == "allow"
    # The bootstrap never overwrites staff edits.
    assert await seed_scan_rules(db_session) == 0
    assert await verdict(FEE) == "allow"
