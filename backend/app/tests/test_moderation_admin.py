"""Step 15e: admin moderation (/admin/moderation, /admin/reports).

Covers 401 / user-token rejection, the permission level of every endpoint
(analyst < support < manager) including the manager-only resolve actions,
assignment and escalated cases, queue filters and totals, the detail view
(subject, reports with reporter, history), update / assign / escalate /
resolve with their state rules, enforcement (suspend a user or an
organization through the 15c code, close a job, hide a review), the
self-moderation guard, staff-opened cases, report list / detail / dismiss,
mass assignment, the audit row of every write and the write rate limit.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin import AdminMember
from app.models.auth import AuthSession
from app.models.job import Job, JobStatus
from app.models.moderation import (
    CaseStatus,
    CaseType,
    ModerationCase,
    ReportCategory,
    SeverityLevel,
    UserReport,
)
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
from app.tests.moderation_helpers import (
    events,
    make_case,
    make_job,
    make_org,
    make_report,
    make_review,
    make_user,
    user_by_email,
)
from app.tests.verification_helpers import fresh, user_headers

M = f"{ADMIN}/moderation"
R = f"{ADMIN}/reports"
REASON = {"reason": "Checked against policy POL-001"}
LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


async def _user_case(db: AsyncSession, email: str = "subject@example.com", **kw):
    user = await make_user(db, email)
    case = await make_case(
        db, subject_type="user", subject_id=user.id, label=user.display_name, **kw
    )
    return user, case


# ----------------------------------------------------------------- 401 / user token

_ID = uuid.uuid4()
ROUTES = [
    ("GET", f"{M}/summary", None),
    ("GET", f"{M}/cases", None),
    ("POST", f"{M}/cases", {**REASON, "subject_type": "user", "subject_id": str(_ID)}),
    ("GET", f"{M}/cases/{_ID}", None),
    ("PATCH", f"{M}/cases/{_ID}", {**REASON, "priority": "high"}),
    ("POST", f"{M}/cases/{_ID}/assign", {"assignee_id": None}),
    ("POST", f"{M}/cases/{_ID}/escalate", REASON),
    ("POST", f"{M}/cases/{_ID}/resolve", {**REASON, "action": "dismissed"}),
    ("GET", R, None),
    ("GET", f"{R}/{_ID}", None),
    ("POST", f"{R}/{_ID}/dismiss", REASON),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_every_route_requires_an_admin_token(
    client: AsyncClient, method: str, path: str, body: dict | None
) -> None:
    for headers in ({}, {"Authorization": "Bearer nonsense"}):
        resp = await client.request(method, path, json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


async def test_a_normal_user_token_is_rejected_everywhere(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await normal_user_headers(client, db_session, "founder@example.com")
    for method, path, body in ROUTES:
        resp = await client.request(method, path, json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


# ----------------------------------------------------------------- levels


async def test_permission_levels_per_endpoint(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = {level: await _admin(client, db_session, level) for level in LEVELS}
    reporter = await make_user(db_session, "reporter@example.com")
    _, case = await _user_case(db_session)
    report = await make_report(db_session, case, reporter)

    for level in LEVELS:
        resp = await client.get(f"{M}/summary", headers=team[level].headers)
        assert resp.status_code == 200, (level, resp.text)

    for path in (f"{M}/cases", f"{M}/cases/{case.id}", R, f"{R}/{report.id}"):
        resp = await client.get(path, headers=team["analyst"].headers)
        assert resp.status_code == 403, (path, resp.text)
        for level in ("support", "manager", "super_admin"):
            resp = await client.get(path, headers=team[level].headers)
            assert resp.status_code == 200, (level, path, resp.text)

    writes = [
        ("POST", f"{M}/cases", {**REASON, "subject_type": "user", "subject_id": str(reporter.id)}),
        ("PATCH", f"{M}/cases/{case.id}", {**REASON, "priority": "high"}),
        ("POST", f"{M}/cases/{case.id}/assign", {"assignee_id": None}),
        ("POST", f"{M}/cases/{case.id}/escalate", REASON),
        ("POST", f"{M}/cases/{case.id}/resolve", {**REASON, "action": "dismissed"}),
        ("POST", f"{R}/{report.id}/dismiss", REASON),
    ]
    for method, path, body in writes:
        resp = await client.request(method, path, json=body, headers=team["analyst"].headers)
        assert resp.status_code == 403, (path, resp.text)
    assert await events(db_session, "moderation.case.updated") == []


async def test_remove_and_suspend_need_a_manager(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    user, case = await _user_case(db_session)
    for action in ("suspended", "removed"):
        resp = await client.post(
            f"{M}/cases/{case.id}/resolve",
            json={**REASON, "action": action},
            headers=support.headers,
        )
        assert resp.status_code == 403, (action, resp.text)
    assert (await fresh(db_session, User, user.id)).status == AccountStatus.active
    resp = await client.post(
        f"{M}/cases/{case.id}/resolve",
        json={**REASON, "action": "suspended"},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text


# ----------------------------------------------------------------- list + summary


async def test_queue_filters_sorts_and_totals(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    me = await user_by_email(db_session, "support@example.com")
    now = datetime.now(UTC)
    _, breached = await _user_case(
        db_session,
        "a@example.com",
        severity=SeverityLevel.high,
        created_at=now - timedelta(hours=30),
        sla_due_at=now - timedelta(hours=6),
    )
    _, at_risk = await _user_case(
        db_session,
        "b@example.com",
        severity=SeverityLevel.critical,
        sla_due_at=now + timedelta(minutes=5),
        assigned_to=me.id,
    )
    _, fine = await _user_case(db_session, "c@example.com", severity=SeverityLevel.low)
    _, done = await _user_case(db_session, "d@example.com", status=CaseStatus.resolved)
    org = await make_org(db_session, "Scam Jobs Ltd")
    job = await make_job(db_session, org, title="Earn 5000 daily")
    job_case = await make_case(
        db_session, subject_type="job", subject_id=job.id, label="Earn 5000 daily · Scam Jobs Ltd"
    )

    async def ids(**params: str | int | bool) -> list[str]:
        resp = await client.get(f"{M}/cases", params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [item["id"] for item in resp.json()["items"]]

    assert set(await ids()) == {str(c.id) for c in (breached, at_risk, fine, done, job_case)}
    assert str(done.id) not in await ids(active_only=True)
    assert await ids(status="resolved") == [str(done.id)]
    assert await ids(sla="breached") == [str(breached.id)]
    assert await ids(sla="at_risk") == [str(at_risk.id)]
    assert str(fine.id) in await ids(sla="ok") and str(done.id) not in await ids(sla="ok")
    assert await ids(assigned="me") == [str(at_risk.id)]
    assert str(at_risk.id) not in await ids(assigned="unassigned")
    assert await ids(assignee_id=str(me.id)) == [str(at_risk.id)]
    assert await ids(subject_type="job") == [str(job_case.id)]
    assert await ids(q="earn 5000") == [str(job_case.id)]
    assert await ids(q=str(job.id)) == [str(job_case.id)]
    assert await ids(q=str(job_case.id)) == [str(job_case.id)]
    assert await ids(q="100%_") == []
    assert (await ids(sort="severity_desc"))[0] == str(at_risk.id)
    assert (await ids(sort="sla_asc"))[0] == str(breached.id)

    page = await client.get(f"{M}/cases", params={"limit": 2}, headers=support.headers)
    body = page.json()
    assert body["total"] == 5 and len(body["items"]) == 2
    item = next(
        i
        for i in (await client.get(f"{M}/cases", headers=support.headers)).json()["items"]
        if i["id"] == str(at_risk.id)
    )
    assert item["assigned_to"]["id"] == str(me.id)
    assert item["sla_state"] == "at_risk" and item["subject"]["type"] == "user"
    resolved_item = next(
        i
        for i in (await client.get(f"{M}/cases", headers=support.headers)).json()["items"]
        if i["id"] == str(done.id)
    )
    assert resolved_item["sla_state"] is None

    for bad in (
        {"q": "x" * 101},
        {"sort": "random"},
        {"limit": 101},
        {"sla": "late"},
        {"assigned": "you"},
    ):
        resp = await client.get(f"{M}/cases", params=bad, headers=support.headers)
        assert resp.status_code == 422, bad

    summary = (await client.get(f"{M}/summary", headers=support.headers)).json()
    assert summary["active_cases"] == 4
    assert summary["sla_breached"] == 1 and summary["sla_at_risk"] == 1
    assert summary["unassigned"] == 3
    assert summary["by_status"]["open"] == 4 and "resolved" not in summary["by_status"]
    assert summary["by_severity"]["critical"] == 1
    assert summary["resolved_last_7_days"] == 1
    assert set(summary) >= {"open_reports", "reports_last_24h", "avg_resolution_hours_7d"}


# ----------------------------------------------------------------- detail


async def test_case_detail_shows_subject_reports_and_history(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    org = await make_org(db_session, "Scam Jobs Ltd")
    job = await make_job(db_session, org, title="Earn 5000 daily")
    case = await make_case(db_session, subject_type="job", subject_id=job.id, label="old label")
    reporter = await make_user(db_session, "reporter@example.com")
    await make_report(db_session, case, reporter, category=ReportCategory.scam)
    await make_report(db_session, case, None, category=ReportCategory.scam)
    await make_report(db_session, case, await make_user(db_session, "r2@example.com"))

    resp = await client.patch(
        f"{M}/cases/{case.id}", json={**REASON, "status": "in_review"}, headers=support.headers
    )
    assert resp.status_code == 200, resp.text
    body = (await client.get(f"{M}/cases/{case.id}", headers=support.headers)).json()
    assert body["status"] == "in_review"
    assert body["categories"] == ["scam", "spam"]
    assert body["reports_total"] == 3 and len(body["reports"]) == 3
    emails = {r["reporter"]["email"] if r["reporter"] else None for r in body["reports"]}
    assert emails == {"reporter@example.com", "r2@example.com", None}
    subject = body["subject_detail"]
    assert subject["exists"] is True and subject["status"] == "open"
    assert subject["label"] == "Earn 5000 daily · Scam Jobs Ltd"
    assert subject["org_id"] == str(org.id) and "Deposit" in subject["preview"]
    assert [h["action"] for h in body["history"]] == ["moderation.case.updated"]
    assert body["history"][0]["reason"] == REASON["reason"]
    assert body["history"][0]["actor"]["display_name"]

    resp = await client.get(f"{M}/cases/{uuid.uuid4()}", headers=support.headers)
    assert resp.status_code == 404
    resp = await client.get(f"{M}/cases/not-a-uuid", headers=support.headers)
    assert resp.status_code == 422


# ----------------------------------------------------------------- update


async def test_update_case_rules_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    _, case = await _user_case(db_session)
    url = f"{M}/cases/{case.id}"

    resp = await client.patch(url, json={**REASON, "priority": "urgent"}, headers=support.headers)
    assert resp.status_code == 200, resp.text
    row = await fresh(db_session, ModerationCase, case.id)
    assert row.priority == "urgent"
    created = row.created_at if row.created_at.tzinfo else row.created_at.replace(tzinfo=UTC)
    due = row.sla_due_at if row.sla_due_at.tzinfo else row.sla_due_at.replace(tzinfo=UTC)
    assert due - created == timedelta(hours=4)
    [event] = await events(db_session, "moderation.case.updated")
    assert event.category == "moderation" and event.case_id == case.id
    assert event.permission == "moderation.triage"
    assert (event.before_state or {})["priority"] == "normal" and (event.after_state or {})[
        "priority"
    ] == "urgent"

    resp = await client.patch(url, json={**REASON, "priority": "urgent"}, headers=support.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"

    bad = [
        REASON,
        {**REASON, "status": "resolved"},
        {**REASON, "status": "escalated"},
        {**REASON, "priority": "asap"},
        {"priority": "high"},
        {**REASON, "reason": "no"},
        {**REASON, "priority": "high", "report_count": 99},
        {**REASON, "priority": "high", "assigned_to": str(uuid.uuid4())},
        {**REASON, "priority": "high", "sla_due_at": "2030-01-01T00:00:00Z"},
        {**REASON, "priority": "high", "resolution_action": "removed"},
        {**REASON, "priority": "high", "subject_id": str(uuid.uuid4())},
    ]
    for body in bad:
        resp = await client.patch(url, json=body, headers=support.headers)
        assert resp.status_code == 422, (body, resp.text)
    row = await fresh(db_session, ModerationCase, case.id)
    assert row.report_count == 0 and row.assigned_to is None

    _, resolved = await _user_case(db_session, "done@example.com", status=CaseStatus.resolved)
    resp = await client.patch(
        f"{M}/cases/{resolved.id}", json={**REASON, "priority": "high"}, headers=support.headers
    )
    assert resp.status_code == 409


async def test_escalated_cases_need_a_manager(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    _, case = await _user_case(db_session, severity=SeverityLevel.high)

    resp = await client.post(f"{M}/cases/{case.id}/escalate", json=REASON, headers=support.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "escalated" and resp.json()["priority"] == "urgent"
    resp = await client.post(f"{M}/cases/{case.id}/escalate", json=REASON, headers=support.headers)
    assert resp.status_code == 409

    for method, path, body in (
        ("PATCH", f"{M}/cases/{case.id}", {**REASON, "status": "in_review"}),
        ("POST", f"{M}/cases/{case.id}/assign", {"assignee_id": None, "reason": "take it"}),
        ("POST", f"{M}/cases/{case.id}/resolve", {**REASON, "action": "dismissed"}),
    ):
        resp = await client.request(method, path, json=body, headers=support.headers)
        assert resp.status_code in (403, 409), (path, resp.text)
    resp = await client.patch(
        f"{M}/cases/{case.id}", json={**REASON, "status": "in_review"}, headers=support.headers
    )
    assert resp.status_code == 403

    resp = await client.post(
        f"{M}/cases/{case.id}/resolve",
        json={**REASON, "action": "warned"},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["enforcement"] == {"notice_sent": False}
    [event] = await events(db_session, "moderation.case.escalated")
    assert (event.before_state or {})["priority"] == "high" and (event.after_state or {})[
        "status"
    ] == "escalated"


# ----------------------------------------------------------------- assign


async def test_assignment_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    me = await user_by_email(db_session, support.email)
    boss = await user_by_email(db_session, manager.email)
    analyst_user = await user_by_email(db_session, analyst.email)
    _, case = await _user_case(db_session)
    url = f"{M}/cases/{case.id}/assign"

    resp = await client.post(url, json={"assignee_id": str(me.id)}, headers=support.headers)
    assert resp.status_code == 200 and resp.json()["assigned_to"]["id"] == str(me.id)
    resp = await client.post(url, json={"assignee_id": str(me.id)}, headers=support.headers)
    assert resp.status_code == 409
    # Support cannot hand the case to someone else...
    resp = await client.post(url, json={"assignee_id": str(boss.id)}, headers=support.headers)
    assert resp.status_code == 403
    # ...but may drop it.
    resp = await client.post(url, json={"assignee_id": None}, headers=support.headers)
    assert resp.status_code == 200 and resp.json()["assigned_to"] is None

    resp = await client.post(
        url, json={"assignee_id": str(me.id), "reason": "Your queue"}, headers=manager.headers
    )
    assert resp.status_code == 200, resp.text
    # Support cannot take over a colleague's case.
    other = await _admin(client, db_session, "super_admin")
    resp = await client.post(url, json={"assignee_id": None}, headers=other.headers)
    assert resp.status_code == 200
    resp = await client.post(url, json={"assignee_id": str(boss.id)}, headers=manager.headers)
    assert resp.status_code == 200
    resp = await client.post(url, json={"assignee_id": str(me.id)}, headers=support.headers)
    assert resp.status_code == 403

    for bad_id in (
        analyst_user.id,
        uuid.uuid4(),
        (await make_user(db_session, "x@example.com")).id,
    ):
        resp = await client.post(url, json={"assignee_id": str(bad_id)}, headers=manager.headers)
        assert resp.status_code == 422, resp.text
    member = await db_session.get(AdminMember, me.id)
    assert member is not None
    member.revoked_at = datetime.now(UTC)
    await db_session.commit()
    resp = await client.post(url, json={"assignee_id": str(me.id)}, headers=manager.headers)
    assert resp.status_code == 422
    for body in ({}, {"assignee_id": None, "status": "open"}, {"assignee_id": None, "reason": "x"}):
        resp = await client.post(url, json=body, headers=manager.headers)
        assert resp.status_code == 422, body

    perms = [e.permission for e in await events(db_session, "moderation.case.assigned")]
    # Self-assignment is triage; moving someone else's case is enforce.
    assert perms == [
        "moderation.triage",  # support takes it
        "moderation.triage",  # support drops it
        "moderation.enforce",  # manager gives it to support
        "moderation.enforce",  # super admin takes it off support
        "moderation.triage",  # manager takes the unassigned case
    ]


# ----------------------------------------------------------------- resolve + enforcement


async def test_dismiss_resolves_open_reports(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    _, case = await _user_case(db_session)
    open_report = await make_report(db_session, case, await make_user(db_session, "r1@example.com"))
    closed = await make_report(
        db_session, case, await make_user(db_session, "r2@example.com"), status=CaseStatus.closed
    )
    resp = await client.post(
        f"{M}/cases/{case.id}/resolve",
        json={**REASON, "action": "dismissed", "note": "Benign promotional message."},
        headers=support.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "resolved" and body["resolution_action"] == "dismissed"
    assert body["resolution_note"] == "Benign promotional message."
    assert body["resolved_by"]["display_name"] and body["enforcement"] is None
    assert (await fresh(db_session, UserReport, open_report.id)).status == "resolved"
    assert (await fresh(db_session, UserReport, closed.id)).status == "closed"
    [event] = await events(db_session, "moderation.case.resolved")
    assert (event.after_state or {})["reports_resolved"] == 1
    assert event.permission == "moderation.triage"

    again = await client.post(
        f"{M}/cases/{case.id}/resolve", json={**REASON, "action": "warned"}, headers=support.headers
    )
    assert again.status_code == 409
    for bad in (
        {**REASON, "action": "banned"},
        {"action": "dismissed"},
        {**REASON, "action": "dismissed", "resolved_by": str(uuid.uuid4())},
    ):
        resp = await client.post(f"{M}/cases/{case.id}/resolve", json=bad, headers=support.headers)
        assert resp.status_code == 422, bad


async def test_suspend_a_user_reuses_15c(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    user, case = await _user_case(db_session)
    await user_headers(client, user.primary_email)  # a live session to end
    resp = await client.post(
        f"{M}/cases/{case.id}/resolve",
        json={**REASON, "action": "suspended"},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["enforcement"] == {"user_status_before": "active", "sessions_ended": 1}
    assert (await fresh(db_session, User, user.id)).status == AccountStatus.suspended
    live = await db_session.execute(
        select(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None))
    )
    assert live.first() is None
    [suspended] = await events(db_session, "user.suspended")
    assert suspended.permission == "moderation.enforce" and suspended.reason == REASON["reason"]
    [resolved] = await events(db_session, "moderation.case.resolved")
    assert resolved.permission == "moderation.enforce"


async def test_suspend_refusals_leave_the_case_open(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    await _admin(client, db_session, "support")
    staff = await user_by_email(db_session, "support@example.com")
    staff_case = await make_case(db_session, subject_type="user", subject_id=staff.id)
    resp = await client.post(
        f"{M}/cases/{staff_case.id}/resolve",
        json={**REASON, "action": "suspended"},
        headers=manager.headers,
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "ADMIN_ACCOUNT"
    assert (await fresh(db_session, ModerationCase, staff_case.id)).status == "open"
    assert await events(db_session, "moderation.case.resolved") == []

    user, case = await _user_case(db_session, "u@example.com")
    resp = await client.post(
        f"{M}/cases/{case.id}/resolve",
        json={**REASON, "action": "removed"},
        headers=manager.headers,
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "UNSUPPORTED_ACTION"
    org = await make_org(db_session, "Some Co")
    job = await make_job(db_session, org)
    job_case = await make_case(db_session, subject_type="job", subject_id=job.id)
    resp = await client.post(
        f"{M}/cases/{job_case.id}/resolve",
        json={**REASON, "action": "suspended"},
        headers=manager.headers,
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "UNSUPPORTED_ACTION"
    assert (await fresh(db_session, ModerationCase, job_case.id)).status == "open"


async def test_suspend_an_organization(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    org = await make_org(db_session, "Fake Ventures")
    case = await make_case(db_session, subject_type="organization", subject_id=org.id)
    resp = await client.post(
        f"{M}/cases/{case.id}/resolve",
        json={**REASON, "action": "suspended"},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert (await fresh(db_session, Organization, org.id)).status == "suspended"
    [event] = await events(db_session, "org.suspended")
    assert event.permission == "moderation.enforce" and event.org_id == org.id
    [resolved] = await events(db_session, "moderation.case.resolved")
    assert resolved.org_id == org.id


async def test_remove_closes_a_job_and_hides_a_review(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    org = await make_org(db_session, "Scam Jobs Ltd")
    job = await make_job(db_session, org)
    job_case = await make_case(db_session, subject_type="job", subject_id=job.id)
    resp = await client.post(
        f"{M}/cases/{job_case.id}/resolve",
        json={**REASON, "action": "removed"},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["enforcement"] == {"job_status_before": "open", "job_closed": True}
    row = await fresh(db_session, Job, job.id)
    assert row.status == JobStatus.closed and row.closed_at is not None

    mentor = await make_user(db_session, "mentor@example.com")
    author = await make_user(db_session, "author@example.com")
    review = await make_review(db_session, mentor=mentor, reviewer=author)
    review_case = await make_case(db_session, subject_type="review", subject_id=review.id)
    resp = await client.post(
        f"{M}/cases/{review_case.id}/resolve",
        json={**REASON, "action": "removed"},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert (await fresh(db_session, SessionReview, review.id)).deleted_at is not None
    detail = (await client.get(f"{M}/cases/{review_case.id}", headers=manager.headers)).json()
    assert detail["subject_detail"]["status"] == "removed"
    assert detail["subject_detail"]["exists"] is False


async def test_staff_cannot_moderate_themselves_or_their_org(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    me = await user_by_email(db_session, manager.email)
    org = await make_org(db_session, "My Side Co", members=((me, OrgRole.member),))
    job = await make_job(db_session, org)
    mentor_review = await make_review(
        db_session, mentor=me, reviewer=await make_user(db_session, "a@example.com")
    )
    cases = [
        await make_case(db_session, subject_type="user", subject_id=me.id),
        await make_case(db_session, subject_type="organization", subject_id=org.id),
        await make_case(db_session, subject_type="job", subject_id=job.id),
        await make_case(db_session, subject_type="review", subject_id=mentor_review.id),
    ]
    for case in cases:
        for method, path, body in (
            ("PATCH", f"{M}/cases/{case.id}", {**REASON, "priority": "high"}),
            ("POST", f"{M}/cases/{case.id}/resolve", {**REASON, "action": "dismissed"}),
        ):
            resp = await client.request(method, path, json=body, headers=manager.headers)
            assert resp.status_code == 409, (case.subject_type, resp.text)
            assert resp.json()["error"]["code"] == "SELF_ACTION"
    resp = await client.post(
        f"{M}/cases",
        json={**REASON, "subject_type": "organization", "subject_id": str(org.id)},
        headers=manager.headers,
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"


# ----------------------------------------------------------------- staff cases


async def test_staff_can_open_a_case(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    org = await make_org(db_session, "Nova Labs")
    draft = await make_job(db_session, org, status=JobStatus.draft, title="Draft role")
    body = {**REASON, "subject_type": "job", "subject_id": str(draft.id), "severity": "high"}
    resp = await client.post(f"{M}/cases", json=body, headers=support.headers)
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["case_type"] == "staff" and created["source"] == "staff"
    assert created["priority"] == "high" and created["report_count"] == 0
    assert created["subject"]["label"] == "Draft role · Nova Labs"
    [event] = await events(db_session, "moderation.case.opened")
    assert event.reason == REASON["reason"] and str(event.case_id) == created["id"]

    again = await client.post(f"{M}/cases", json=body, headers=support.headers)
    assert again.status_code == 409 and again.json()["error"]["code"] == "CASE_EXISTS"
    # A user-report case about the same subject is a different case type.
    await make_case(db_session, subject_type="organization", subject_id=org.id)
    resp = await client.post(
        f"{M}/cases",
        json={**REASON, "subject_type": "organization", "subject_id": str(org.id)},
        headers=support.headers,
    )
    assert resp.status_code == 201

    resp = await client.post(
        f"{M}/cases",
        json={**REASON, "subject_type": "user", "subject_id": str(uuid.uuid4())},
        headers=support.headers,
    )
    assert resp.status_code == 404
    resp = await client.post(
        f"{M}/cases",
        json={**REASON, "subject_type": "message", "subject_id": str(uuid.uuid4())},
        headers=support.headers,
    )
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "TARGET_NOT_SUPPORTED"
    for extra in (
        {"status": "resolved"},
        {"case_type": "fraud"},
        {"report_count": 3},
        {"assigned_to": None},
    ):
        resp = await client.post(
            f"{M}/cases",
            json={**REASON, "subject_type": "organization", "subject_id": str(org.id), **extra},
            headers=support.headers,
        )
        assert resp.status_code == 422, extra


# ----------------------------------------------------------------- reports


async def test_report_list_detail_and_dismiss(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    _, case = await _user_case(db_session)
    priya = await make_user(db_session, "priya.sharma@talent.net")
    scam = await make_report(
        db_session, case, priya, category=ReportCategory.scam, severity=SeverityLevel.high
    )
    spam = await make_report(db_session, case, await make_user(db_session, "x@example.com"))

    async def ids(**params: str | int | bool) -> list[str]:
        resp = await client.get(R, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert set(await ids()) == {str(scam.id), str(spam.id)}
    assert await ids(category="scam") == [str(scam.id)]
    assert await ids(severity="low") == [str(spam.id)]
    assert await ids(q="priya.sharma") == [str(scam.id)]
    assert await ids(q=str(scam.id)) == [str(scam.id)]
    assert set(await ids(case_id=str(case.id))) == {str(scam.id), str(spam.id)}
    assert await ids(target_type="job") == []
    assert (await ids(sort="severity_desc"))[0] == str(scam.id)
    resp = await client.get(R, params={"category": "Spam"}, headers=support.headers)
    assert resp.status_code == 422

    detail = (await client.get(f"{R}/{scam.id}", headers=support.headers)).json()
    assert detail["reporter"]["email"] == "priya.sharma@talent.net"
    assert detail["target"]["label"] == case.subject_label
    assert detail["case"]["id"] == str(case.id) and detail["case_status"] == "open"
    assert (await client.get(f"{R}/{uuid.uuid4()}", headers=support.headers)).status_code == 404

    resp = await client.post(f"{R}/{spam.id}/dismiss", json=REASON, headers=support.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "closed" and resp.json()["dismiss_reason"] == REASON["reason"]
    assert (await fresh(db_session, ModerationCase, case.id)).report_count == 1
    [event] = await events(db_session, "moderation.report.dismissed")
    assert event.target_type == "user_report" and event.case_id == case.id
    assert (event.before_state or {})["case_report_count"] == 2
    assert (event.after_state or {})["case_report_count"] == 1
    again = await client.post(f"{R}/{spam.id}/dismiss", json=REASON, headers=support.headers)
    assert again.status_code == 409
    resp = await client.post(
        f"{R}/{scam.id}/dismiss", json={**REASON, "status": "open"}, headers=support.headers
    )
    assert resp.status_code == 422
    history = (await client.get(f"{M}/cases/{case.id}", headers=support.headers)).json()["history"]
    assert [h["action"] for h in history] == ["moderation.report.dismissed"]


async def test_staff_cannot_dismiss_their_own_report_or_one_about_them(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    me = await user_by_email(db_session, support.email)
    _, case = await _user_case(db_session)
    mine = await make_report(db_session, case, me)
    resp = await client.post(f"{R}/{mine.id}/dismiss", json=REASON, headers=support.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
    about_me = await make_case(db_session, subject_type="user", subject_id=me.id)
    report = await make_report(db_session, about_me, await make_user(db_session, "r@example.com"))
    resp = await client.post(f"{R}/{report.id}/dismiss", json=REASON, headers=support.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"


# ----------------------------------------------------------------- end-to-end + limits


async def test_report_to_resolution_end_to_end(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    await make_user(db_session, "reporter@example.com")
    target = await make_user(db_session, "target@example.com")
    resp = await client.post(
        "/api/v1/reports",
        json={
            "target_type": "user",
            "target_id": str(target.id),
            "category": "impersonation",
            "description": "Claims to be Forma billing staff.",
        },
        headers=await user_headers(client, "reporter@example.com"),
    )
    assert resp.status_code == 201, resp.text
    queue = (
        await client.get(f"{M}/cases", params={"active_only": True}, headers=support.headers)
    ).json()
    [item] = queue["items"]
    assert item["severity"] == "high" and item["categories"] == ["impersonation"]
    case_id = item["id"]
    summary = (await client.get(f"{M}/summary", headers=support.headers)).json()
    assert summary["open_reports"] == 1 and summary["reports_last_24h"] == 1
    resp = await client.post(
        f"{M}/cases/{case_id}/resolve", json={**REASON, "action": "warned"}, headers=support.headers
    )
    assert resp.status_code == 200
    report = (await db_session.execute(select(UserReport))).scalar_one()
    await db_session.refresh(report)
    assert report.status == "resolved" and report.resolved_at is not None
    assert (
        await fresh(db_session, ModerationCase, uuid.UUID(case_id))
    ).case_type == CaseType.user_report


async def test_write_rate_limit(
    client: AsyncClient, db_session: AsyncSession, settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    support = await _admin(client, db_session, "support")
    monkeypatch.setattr(settings, "ADMIN_WRITE_LIMIT", 1)
    _, case = await _user_case(db_session)
    url = f"{M}/cases/{case.id}"
    first = await client.patch(url, json={**REASON, "priority": "high"}, headers=support.headers)
    assert first.status_code == 200, first.text
    second = await client.patch(url, json={**REASON, "priority": "low"}, headers=support.headers)
    assert second.status_code == 429


async def test_report_counts_and_case_outcome(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Phase B fields: registry-wide counts (ignoring filters) and the owning
    case's decision on every report row."""
    support = await _admin(client, db_session, "support")
    _, warned = await _user_case(db_session, "w@example.com")
    _, benign = await _user_case(db_session, "b@example.com")
    _, still_open = await _user_case(db_session, "o@example.com")
    r1 = await make_report(db_session, warned, await make_user(db_session, "r1@example.com"))
    await make_report(db_session, benign, await make_user(db_session, "r2@example.com"))
    alone = await make_report(db_session, still_open, await make_user(db_session, "r3@example.com"))
    await make_report(db_session, still_open, await make_user(db_session, "r4@example.com"))
    for case_row, action in ((warned, "warned"), (benign, "dismissed")):
        resp = await client.post(
            f"{M}/cases/{case_row.id}/resolve",
            json={**REASON, "action": action},
            headers=support.headers,
        )
        assert resp.status_code == 200, resp.text
    resp = await client.post(f"{R}/{alone.id}/dismiss", json=REASON, headers=support.headers)
    assert resp.status_code == 200

    body = (await client.get(R, params={"category": "scam"}, headers=support.headers)).json()
    assert body["total"] == 0
    assert body["counts"] == {"total": 4, "open": 1, "actioned": 1, "dismissed": 2}
    items = {i["id"]: i for i in (await client.get(R, headers=support.headers)).json()["items"]}
    assert items[str(r1.id)]["case_resolution_action"] == "warned"
    assert items[str(alone.id)]["case_resolution_action"] is None
    detail = (await client.get(f"{R}/{r1.id}", headers=support.headers)).json()
    assert detail["case_resolution_action"] == "warned"
