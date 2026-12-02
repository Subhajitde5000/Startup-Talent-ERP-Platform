"""Step 15f: admin appeals (/admin/appeals).

Covers 401 / user-token rejection, the permission level of every endpoint
(analyst none; support reads, records and self-assigns; manager assigns
others and decides), overturning each kind of decision through the real
15e enforcement (user and organization restored through the 15c code, job
reopened, review shown again), upholding, the original-resolver and
self-moderation guards, recording for a suspended user, filters and
counts, the moderation summary counts, the case history, mass assignment
and the audit row of every write.
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.appeal import ModerationAppeal
from app.models.job import Job, JobStatus
from app.models.organization import Organization, OrgRole
from app.models.session_review import SessionReview
from app.models.user import AccountStatus, User
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.appeal_helpers import (
    APPEALS,
    DECISIONS,
    REASON,
    STATEMENT,
    A,
    decided_case,
    resolve_via_api,
)
from app.tests.moderation_helpers import (
    events,
    make_case,
    make_job,
    make_org,
    make_review,
    make_user,
    user_by_email,
)
from app.tests.verification_helpers import fresh, user_headers

LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


async def _appeal(
    client: AsyncClient, db: AsyncSession, email: str = "subject@example.com", **kw
) -> tuple[User, dict, dict]:
    """A user with a warned decision and their own appeal of it."""
    user = await make_user(db, email)
    c = await decided_case(db, subject_type="user", subject_id=user.id, **kw)
    headers = await user_headers(client, email)
    resp = await client.post(
        APPEALS, json={"case_id": str(c.id), "reason": STATEMENT}, headers=headers
    )
    assert resp.status_code == 201, resp.text
    return user, resp.json(), headers


# ----------------------------------------------------------------- 401 / user token

_ID = uuid.uuid4()
ROUTES = [
    ("GET", A, None),
    ("POST", A, {**REASON, "case_id": str(_ID), "statement": STATEMENT}),
    ("GET", f"{A}/{_ID}", None),
    ("POST", f"{A}/{_ID}/assign", {"assignee_id": None}),
    ("POST", f"{A}/{_ID}/decide", {**REASON, "outcome": "upheld"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    _, appeal, _ = await _appeal(client, db_session)
    admins = {level: await _admin(client, db_session, level) for level in LEVELS}
    for level, auth in admins.items():
        resp = await client.get(A, headers=auth.headers)
        assert resp.status_code == (403 if level == "analyst" else 200), level
        resp = await client.get(f"{A}/{appeal['id']}", headers=auth.headers)
        assert resp.status_code == (403 if level == "analyst" else 200), level
    analyst, support = admins["analyst"], admins["support"]
    decide = {**REASON, "outcome": "upheld"}
    assert (
        await client.post(f"{A}/{appeal['id']}/decide", json=decide, headers=analyst.headers)
    ).status_code == 403
    resp = await client.post(f"{A}/{appeal['id']}/decide", json=decide, headers=support.headers)
    assert resp.status_code == 403
    # Support may take it, but not hand it to someone else.
    manager_id = (await user_by_email(db_session, admins["manager"].email)).id
    resp = await client.post(
        f"{A}/{appeal['id']}/assign", json={"assignee_id": str(manager_id)}, headers=support.headers
    )
    assert resp.status_code == 403
    support_id = (await user_by_email(db_session, support.email)).id
    resp = await client.post(
        f"{A}/{appeal['id']}/assign", json={"assignee_id": str(support_id)}, headers=support.headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "in_review"
    assert resp.json()["assigned_to"]["id"] == str(support_id)
    # A manager may take over.
    resp = await client.post(
        f"{A}/{appeal['id']}/assign",
        json={"assignee_id": str(manager_id), "reason": "Rebalancing"},
        headers=admins["manager"].headers,
    )
    assert resp.status_code == 200
    rows = await events(db_session, "moderation.appeal.assigned")
    assert [r.permission for r in rows] == ["appeals.manage", "appeals.decide"]


async def test_unknown_appeal_is_404(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    assert (await client.get(f"{A}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404
    resp = await client.post(
        f"{A}/{uuid.uuid4()}/decide", json={**REASON, "outcome": "upheld"}, headers=manager.headers
    )
    assert resp.status_code == 404


async def test_list_filters_counts_and_detail(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, first, _ = await _appeal(client, db_session, "alice@example.com")
    _, second, _ = await _appeal(client, db_session, "bob@example.com")
    manager = await _admin(client, db_session, "manager")
    resp = await client.post(
        f"{A}/{second['id']}/decide",
        json={**REASON, "outcome": "upheld", "decision_note": "The evidence holds."},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    page = (await client.get(A, headers=manager.headers)).json()
    assert page["total"] == 2
    assert page["counts"] == {"total": 2, "pending": 1, "upheld": 1, "overturned": 0}
    pending = (await client.get(A, params={"pending_only": True}, headers=manager.headers)).json()
    assert [i["id"] for i in pending["items"]] == [first["id"]]
    found = (await client.get(A, params={"q": "alice"}, headers=manager.headers)).json()
    assert [i["id"] for i in found["items"]] == [first["id"]]
    by_case = (await client.get(A, params={"q": first["case_id"]}, headers=manager.headers)).json()
    assert [i["id"] for i in by_case["items"]] == [first["id"]]
    upheld = (await client.get(A, params={"outcome": "upheld"}, headers=manager.headers)).json()
    assert [i["id"] for i in upheld["items"]] == [second["id"]]
    for bad in ({"limit": 101}, {"q": "x" * 101}, {"sort": "nope"}, {"status": "nope"}):
        assert (await client.get(A, params=bad, headers=manager.headers)).status_code == 422
    detail = (await client.get(f"{A}/{first['id']}", headers=manager.headers)).json()
    assert detail["appellant"]["email"] == "alice@example.com"
    assert detail["reason"] == STATEMENT
    assert detail["case"]["id"] == first["case_id"]
    assert detail["original_decision"] == "warned"
    summary = (
        await client.get(
            f"{ADMIN}/moderation/summary",
            headers=(await _admin(client, db_session, "analyst")).headers,
        )
    ).json()
    assert summary["pending_appeals"] == 1 and summary["open_disputes"] == 0


async def test_uphold_changes_nothing_and_is_final(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user, appeal, headers = await _appeal(client, db_session)
    manager = await _admin(client, db_session, "manager")
    resp = await client.post(
        f"{A}/{appeal['id']}/decide",
        json={**REASON, "outcome": "upheld", "decision_note": "The evidence holds."},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "resolved" and body["outcome"] == "upheld"
    assert body["reversal"] is None and body["decided_by"] is not None
    assert [h["action"] for h in body["history"]] == ["moderation.appeal.decided"]
    # The appellant sees the outcome and the note, not who decided.
    mine = (await client.get(DECISIONS, headers=headers)).json()["items"][0]["appeal"]
    assert mine["outcome"] == "upheld" and mine["decision_note"] == "The evidence holds."
    assert "decided_by" not in mine
    again = await client.post(
        f"{A}/{appeal['id']}/decide",
        json={**REASON, "outcome": "overturned"},
        headers=manager.headers,
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "INVALID_STATE"
    rows = await events(db_session, "moderation.appeal.decided")
    assert len(rows) == 1 and rows[0].category == "moderation"
    assert rows[0].case_id == uuid.UUID(appeal["case_id"])
    assert rows[0].reason == REASON["reason"]
    assert (await fresh(db_session, User, user.id)).status == AccountStatus.active


async def test_overturn_suspension_restores_the_user(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    resolver = await _admin(client, db_session, "manager", "1")
    other = await _admin(client, db_session, "manager", "2")
    support = await _admin(client, db_session, "support")
    user = await make_user(db_session, "subject@example.com")
    c = await make_case(db_session, subject_type="user", subject_id=user.id)
    await resolve_via_api(client, c, "suspended", resolver.headers)
    assert (await fresh(db_session, User, user.id)).status == AccountStatus.suspended
    # The suspended user cannot sign in, so support records the emailed appeal.
    resp = await client.post(
        A,
        json={**REASON, "case_id": str(c.id), "statement": STATEMENT},
        headers=support.headers,
    )
    assert resp.status_code == 201, resp.text
    appeal = resp.json()
    assert appeal["appellant"]["id"] == str(user.id)
    assert appeal["recorded_by"]["display_name"]
    # The manager who suspended cannot decide the appeal.
    resp = await client.post(
        f"{A}/{appeal['id']}/decide",
        json={**REASON, "outcome": "overturned"},
        headers=resolver.headers,
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
    resp = await client.post(
        f"{A}/{appeal['id']}/decide",
        json={**REASON, "outcome": "overturned"},
        headers=other.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["reversal"] == {"user_restored": True, "user_status_after": "active"}
    assert (await fresh(db_session, User, user.id)).status == AccountStatus.active
    restored = await events(db_session, "user.restored")
    assert len(restored) == 1 and restored[0].permission == "appeals.decide"
    assert len(await events(db_session, "moderation.appeal.recorded")) == 1
    # The case keeps its resolution; its history shows the appeal.
    case = (await client.get(f"{ADMIN}/moderation/cases/{c.id}", headers=other.headers)).json()
    assert case["status"] == "resolved" and case["resolution_action"] == "suspended"
    actions = {h["action"] for h in case["history"]}
    assert {"moderation.appeal.recorded", "moderation.appeal.decided"} <= actions


async def test_overturn_org_suspension(client: AsyncClient, db_session: AsyncSession) -> None:
    resolver = await _admin(client, db_session, "manager", "1")
    decider = await _admin(client, db_session, "manager", "2")
    owner = await make_user(db_session, "owner@example.com")
    org = await make_org(db_session, "Acme", members=((owner, OrgRole.owner),))
    c = await make_case(db_session, subject_type="organization", subject_id=org.id)
    await resolve_via_api(client, c, "suspended", resolver.headers)
    assert (await fresh(db_session, Organization, org.id)).status == "suspended"
    # Members of a suspended organization can still sign in and appeal.
    resp = await client.post(
        APPEALS,
        json={"case_id": str(c.id), "reason": STATEMENT},
        headers=await user_headers(client, "owner@example.com"),
    )
    assert resp.status_code == 201, resp.text
    resp = await client.post(
        f"{A}/{resp.json()['id']}/decide",
        json={**REASON, "outcome": "overturned"},
        headers=decider.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["organization"]["id"] == str(org.id)
    assert resp.json()["reversal"] == {"org_restored": True, "org_status_after": "active"}
    assert (await fresh(db_session, Organization, org.id)).status == "active"
    assert len(await events(db_session, "org.restored")) == 1


async def test_overturn_removed_job_and_review(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    resolver = await _admin(client, db_session, "manager", "1")
    decider = await _admin(client, db_session, "manager", "2")
    support = await _admin(client, db_session, "support")
    org = await make_org(db_session, "Acme")
    job = await make_job(db_session, org, status=JobStatus.paused)
    mentor = await make_user(db_session, "mentor@example.com")
    author = await make_user(db_session, "author@example.com")
    review = await make_review(db_session, mentor=mentor, reviewer=author)
    c_job = await make_case(db_session, subject_type="job", subject_id=job.id)
    c_review = await make_case(db_session, subject_type="review", subject_id=review.id)
    await resolve_via_api(client, c_job, "removed", resolver.headers)
    await resolve_via_api(client, c_review, "removed", resolver.headers)
    assert (await fresh(db_session, Job, job.id)).status == JobStatus.closed
    assert (await fresh(db_session, SessionReview, review.id)).deleted_at is not None
    expected = {
        c_job.id: ({"job_reopened": True, "job_status_after": "paused"}),
        c_review.id: ({"review_restored": True}),
    }
    for case_id, reversal in expected.items():
        resp = await client.post(
            A,
            json={**REASON, "case_id": str(case_id), "statement": STATEMENT},
            headers=support.headers,
        )
        assert resp.status_code == 201, resp.text
        resp = await client.post(
            f"{A}/{resp.json()['id']}/decide",
            json={**REASON, "outcome": "overturned"},
            headers=decider.headers,
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["reversal"] == reversal
    job_row = await fresh(db_session, Job, job.id)
    assert job_row.status == JobStatus.paused and job_row.closed_at is None
    assert (await fresh(db_session, SessionReview, review.id)).deleted_at is None


async def test_overturn_reports_what_could_not_be_undone(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    resolver = await _admin(client, db_session, "manager", "1")
    decider = await _admin(client, db_session, "manager", "2")
    org = await make_org(db_session, "Acme")
    job = await make_job(db_session, org)
    c = await make_case(db_session, subject_type="job", subject_id=job.id)
    await resolve_via_api(client, c, "removed", resolver.headers)
    job_row = await fresh(db_session, Job, job.id)
    job_row.status = JobStatus.draft  # changed since by the employer
    await db_session.commit()
    support = await _admin(client, db_session, "support")
    resp = await client.post(
        A, json={**REASON, "case_id": str(c.id), "statement": STATEMENT}, headers=support.headers
    )
    resp = await client.post(
        f"{A}/{resp.json()['id']}/decide",
        json={**REASON, "outcome": "overturned"},
        headers=decider.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["reversal"] == {"job_reopened": False, "job_status": "draft"}
    assert (await fresh(db_session, Job, job.id)).status == JobStatus.draft


async def test_record_refusals(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    me = await user_by_email(db_session, support.email)
    user = await make_user(db_session, "subject@example.com")
    dismissed = await decided_case(
        db_session, subject_type="user", subject_id=user.id, action="dismissed"
    )
    about_me = await decided_case(db_session, subject_type="user", subject_id=me.id)

    async def record(case_id: uuid.UUID) -> tuple[int, str | None]:
        resp = await client.post(
            A,
            json={**REASON, "case_id": str(case_id), "statement": STATEMENT},
            headers=support.headers,
        )
        return resp.status_code, resp.json().get("error", {}).get("code")

    assert await record(dismissed.id) == (409, "NOT_APPEALABLE")
    assert await record(about_me.id) == (409, "SELF_ACTION")
    assert (await record(uuid.uuid4()))[0] == 404
    warned = await decided_case(db_session, subject_type="user", subject_id=user.id)
    assert (await record(warned.id))[0] == 201
    assert await record(warned.id) == (409, "APPEAL_EXISTS")


async def test_self_guard_on_decide(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    me = await user_by_email(db_session, manager.email)
    c = await decided_case(db_session, subject_type="user", subject_id=me.id)
    db_session.add(
        ModerationAppeal(
            id=uuid.uuid4(),
            user_id=me.id,
            original_case_id=c.id,
            original_decision="warned",
            reason=STATEMENT,
            status="open",
            priority=c.priority,
        )
    )
    await db_session.commit()
    appeal = (await db_session.execute(select(ModerationAppeal))).scalar_one()
    resp = await client.post(
        f"{A}/{appeal.id}/decide", json={**REASON, "outcome": "overturned"}, headers=manager.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("decide", {**REASON, "outcome": "overturned", "status": "resolved"}),
        ("decide", {**REASON, "outcome": "overturned", "reversal": {}}),
        ("decide", {**REASON, "outcome": "overturned", "decided_by": str(uuid.uuid4())}),
        ("decide", {**REASON, "outcome": "maybe"}),
        ("decide", {"outcome": "upheld"}),
        ("decide", {"reason": "x", "outcome": "upheld"}),
        ("decide", {**REASON, "outcome": "upheld", "decision_note": "x" * 4001}),
        ("assign", {"assignee_id": None, "status": "resolved"}),
    ],
)
async def test_mass_assignment_and_validation(
    client: AsyncClient, db_session: AsyncSession, path: str, body: dict
) -> None:
    _, appeal, _ = await _appeal(client, db_session)
    manager = await _admin(client, db_session, "manager")
    resp = await client.post(f"{A}/{appeal['id']}/{path}", json=body, headers=manager.headers)
    assert resp.status_code == 422
    row = (await db_session.execute(select(ModerationAppeal))).scalar_one()
    assert row.status == "open" and row.outcome is None


@pytest.mark.parametrize(
    "extra",
    [
        {"user_id": str(uuid.uuid4())},
        {"organization_id": str(uuid.uuid4())},
        {"status": "resolved"},
        {"priority": "urgent"},
    ],
)
async def test_record_rejects_server_fields(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    support = await _admin(client, db_session, "support")
    user = await make_user(db_session, "subject@example.com")
    c = await decided_case(db_session, subject_type="user", subject_id=user.id)
    resp = await client.post(
        A,
        json={**REASON, "case_id": str(c.id), "statement": STATEMENT, **extra},
        headers=support.headers,
    )
    assert resp.status_code == 422


async def test_assign_to_non_staff_is_422(client: AsyncClient, db_session: AsyncSession) -> None:
    _, appeal, _ = await _appeal(client, db_session)
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    plain = await make_user(db_session, "plain@example.com")
    for target in (plain.primary_email, analyst.email):
        uid = (await user_by_email(db_session, target)).id
        resp = await client.post(
            f"{A}/{appeal['id']}/assign", json={"assignee_id": str(uid)}, headers=manager.headers
        )
        assert resp.status_code == 422, target
