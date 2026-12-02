"""Step 15f: appellant side (GET /moderation/decisions, POST /appeals).

Covers 401, which decisions are listed (mine, reviews I wrote, my
organization's profile and jobs; never dismissed or someone else's), the
organization role rules (404 non-member, 403 member/viewer, owner/admin
allowed, also while the organization is suspended), the appeal rules
(resolved and not dismissed, within the window, once), validation and
mass-assignment attempts, the rate limit and that nothing leaks (no
reporter, no staff notes).
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.appeal import ModerationAppeal
from app.models.audit import AuditEvent
from app.models.moderation import CaseStatus, ReportCategory
from app.models.organization import OrgRole
from app.tests.appeal_helpers import APPEALS, DECISIONS, STATEMENT, decided_case
from app.tests.moderation_helpers import (
    make_case,
    make_job,
    make_org,
    make_report,
    make_review,
    make_user,
)
from app.tests.verification_helpers import user_headers


async def _me(db: AsyncSession, client: AsyncClient, email: str = "me@example.com"):
    user = await make_user(db, email)
    return user, await user_headers(client, email)


async def test_routes_need_sign_in(client: AsyncClient) -> None:
    assert (await client.get(DECISIONS)).status_code == 401
    resp = await client.post(APPEALS, json={"case_id": str(uuid.uuid4()), "reason": STATEMENT})
    assert resp.status_code == 401


async def test_decisions_list_only_mine_and_appealable(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me, headers = await _me(db_session, client)
    other = await make_user(db_session, "other@example.com")
    mentor = await make_user(db_session, "mentor@example.com")
    reporter = await make_user(db_session, "reporter@example.com")
    warned = await decided_case(db_session, subject_type="user", subject_id=me.id)
    await make_report(db_session, warned, reporter, category=ReportCategory.harassment)
    await decided_case(db_session, subject_type="user", subject_id=me.id, action="dismissed")
    await make_case(db_session, subject_type="user", subject_id=me.id)  # still open
    await decided_case(db_session, subject_type="user", subject_id=other.id)
    review = await make_review(db_session, mentor=mentor, reviewer=me)
    removed = await decided_case(
        db_session, subject_type="review", subject_id=review.id, action="removed"
    )
    resp = await client.get(DECISIONS, headers=headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total"] == 2
    assert body["active_disputes"] is None
    ids = {item["case_id"] for item in body["items"]}
    assert ids == {str(warned.id), str(removed.id)}
    item = next(i for i in body["items"] if i["case_id"] == str(warned.id))
    assert item["action"] == "warned"
    assert item["categories"] == ["harassment"]
    assert item["appealable"] is True and item["appeal"] is None
    # Nothing about who reported or staff notes.
    text = resp.text
    assert "reporter@example.com" not in text and "resolution_note" not in text


async def test_org_decisions_need_owner_or_admin(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    owner, owner_h = await _me(db_session, client, "owner@example.com")
    member, member_h = await _me(db_session, client, "member@example.com")
    outsider, outsider_h = await _me(db_session, client, "outsider@example.com")
    org = await make_org(
        db_session, "Acme", members=((owner, OrgRole.owner), (member, OrgRole.member))
    )
    other_org = await make_org(db_session, "Other Co")
    job = await make_job(db_session, org)
    c_job = await decided_case(db_session, subject_type="job", subject_id=job.id, action="removed")
    c_org = await decided_case(db_session, subject_type="organization", subject_id=org.id)
    await decided_case(db_session, subject_type="organization", subject_id=other_org.id)

    resp = await client.get(DECISIONS, params={"organization_id": str(org.id)}, headers=owner_h)
    assert resp.status_code == 200, resp.text
    assert {i["case_id"] for i in resp.json()["items"]} == {str(c_job.id), str(c_org.id)}
    assert resp.json()["active_disputes"] == 0
    resp = await client.get(DECISIONS, params={"organization_id": str(org.id)}, headers=member_h)
    assert resp.status_code == 403
    for org_id in (org.id, uuid.uuid4()):
        resp = await client.get(
            DECISIONS, params={"organization_id": str(org_id)}, headers=outsider_h
        )
        assert resp.status_code == 404
    # The organization's cases are not in the owner's personal list.
    assert (await client.get(DECISIONS, headers=owner_h)).json()["total"] == 0


async def test_appeal_my_decision(client: AsyncClient, db_session: AsyncSession) -> None:
    me, headers = await _me(db_session, client)
    c = await decided_case(db_session, subject_type="user", subject_id=me.id)
    resp = await client.post(
        APPEALS, json={"case_id": str(c.id), "reason": f"  {STATEMENT}  "}, headers=headers
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["status"] == "open" and body["outcome"] is None
    assert body["original_decision"] == "warned"
    assert body["reason"] == STATEMENT
    row = (await db_session.execute(select(ModerationAppeal))).scalar_one()
    assert row.user_id == me.id and row.organization_id is None
    assert row.priority == c.priority and row.recorded_by is None
    # A user's own appeal is not an admin action: no audit row.
    assert (await db_session.execute(select(AuditEvent))).scalars().first() is None
    listed = (await client.get(DECISIONS, headers=headers)).json()["items"][0]
    assert listed["appealable"] is False
    assert listed["appeal"]["id"] == body["id"]
    # Once per decision.
    again = await client.post(
        APPEALS, json={"case_id": str(c.id), "reason": STATEMENT}, headers=headers
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "APPEAL_EXISTS"


async def test_appeal_refusals(client: AsyncClient, db_session: AsyncSession) -> None:
    me, headers = await _me(db_session, client)
    other = await make_user(db_session, "other@example.com")
    dismissed = await decided_case(
        db_session, subject_type="user", subject_id=me.id, action="dismissed"
    )
    open_case = await make_case(db_session, subject_type="user", subject_id=me.id)
    old = await decided_case(
        db_session,
        subject_type="user",
        subject_id=me.id,
        resolved_at=datetime.now(UTC) - timedelta(days=31),
    )
    theirs = await decided_case(db_session, subject_type="user", subject_id=other.id)

    async def post(case_id: uuid.UUID) -> tuple[int, str | None]:
        resp = await client.post(
            APPEALS, json={"case_id": str(case_id), "reason": STATEMENT}, headers=headers
        )
        return resp.status_code, resp.json().get("error", {}).get("code")

    assert await post(dismissed.id) == (409, "NOT_APPEALABLE")
    assert (await post(open_case.id))[0] == 409
    assert await post(old.id) == (409, "APPEAL_WINDOW_CLOSED")
    assert (await post(theirs.id))[0] == 404
    assert (await post(uuid.uuid4()))[0] == 404
    listed = (await client.get(DECISIONS, headers=headers)).json()["items"]
    assert next(i for i in listed if i["case_id"] == str(old.id))["appealable"] is False


async def test_org_appeal_owner_admin_only_even_when_suspended(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    admin, admin_h = await _me(db_session, client, "orgadmin@example.com")
    viewer, viewer_h = await _me(db_session, client, "viewer@example.com")
    outsider, outsider_h = await _me(db_session, client, "outsider@example.com")
    org = await make_org(
        db_session,
        "Acme",
        status="suspended",
        members=((admin, OrgRole.admin), (viewer, OrgRole.viewer)),
    )
    c = await decided_case(
        db_session, subject_type="organization", subject_id=org.id, action="suspended"
    )
    body = {"case_id": str(c.id), "reason": STATEMENT}
    assert (await client.post(APPEALS, json=body, headers=outsider_h)).status_code == 404
    assert (await client.post(APPEALS, json=body, headers=viewer_h)).status_code == 403
    resp = await client.post(APPEALS, json=body, headers=admin_h)
    assert resp.status_code == 201, resp.text
    row = (await db_session.execute(select(ModerationAppeal))).scalar_one()
    assert row.organization_id == org.id and row.user_id == admin.id


async def test_review_author_may_appeal_the_removed_review(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    author, author_h = await _me(db_session, client, "author@example.com")
    mentor, mentor_h = await _me(db_session, client, "mentor@example.com")
    review = await make_review(db_session, mentor=mentor, reviewer=author)
    c = await decided_case(
        db_session, subject_type="review", subject_id=review.id, action="removed"
    )
    body = {"case_id": str(c.id), "reason": STATEMENT}
    # The mentor the review is about is not the appellant.
    assert (await client.post(APPEALS, json=body, headers=mentor_h)).status_code == 404
    assert (await client.post(APPEALS, json=body, headers=author_h)).status_code == 201


@pytest.mark.parametrize(
    "extra",
    [
        {"status": "resolved"},
        {"outcome": "overturned"},
        {"priority": "urgent"},
        {"user_id": str(uuid.uuid4())},
        {"organization_id": str(uuid.uuid4())},
        {"original_decision": "dismissed"},
        {"decided_by": str(uuid.uuid4())},
    ],
)
async def test_server_fields_are_rejected(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    me, headers = await _me(db_session, client)
    c = await decided_case(db_session, subject_type="user", subject_id=me.id)
    resp = await client.post(
        APPEALS, json={"case_id": str(c.id), "reason": STATEMENT, **extra}, headers=headers
    )
    assert resp.status_code == 422
    assert (await db_session.execute(select(ModerationAppeal))).scalars().first() is None


@pytest.mark.parametrize(
    "body",
    [
        {"reason": STATEMENT},
        {"case_id": "not-a-uuid", "reason": STATEMENT},
        {"case_id": "CASE", "reason": "too short"},
        {"case_id": "CASE", "reason": "x" * 4001},
        {"case_id": "CASE", "reason": "   aaaaa" + " " * 30},
        {"case_id": "CASE"},
    ],
)
async def test_appeal_validation(client: AsyncClient, db_session: AsyncSession, body: dict) -> None:
    me, headers = await _me(db_session, client)
    c = await decided_case(db_session, subject_type="user", subject_id=me.id)
    payload = {k: (str(c.id) if v == "CASE" else v) for k, v in body.items()}
    resp = await client.post(APPEALS, json=payload, headers=headers)
    assert resp.status_code == 422


async def test_decisions_paging_limits(client: AsyncClient, db_session: AsyncSession) -> None:
    _, headers = await _me(db_session, client)
    assert (await client.get(DECISIONS, params={"limit": 101}, headers=headers)).status_code == 422
    assert (await client.get(DECISIONS, params={"offset": -1}, headers=headers)).status_code == 422


async def test_appeal_rate_limit(client: AsyncClient, db_session: AsyncSession, settings) -> None:
    me, headers = await _me(db_session, client)
    settings.APPEAL_SUBMIT_LIMIT = 2
    cases = [
        await decided_case(db_session, subject_type="user", subject_id=me.id) for _ in range(3)
    ]
    codes = [
        (
            await client.post(
                APPEALS, json={"case_id": str(c.id), "reason": STATEMENT}, headers=headers
            )
        ).status_code
        for c in cases
    ]
    assert codes == [201, 201, 429]


async def test_open_case_status_is_not_listed(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    me, headers = await _me(db_session, client)
    await make_case(db_session, subject_type="user", subject_id=me.id, status=CaseStatus.in_review)
    assert (await client.get(DECISIONS, headers=headers)).json()["items"] == []
