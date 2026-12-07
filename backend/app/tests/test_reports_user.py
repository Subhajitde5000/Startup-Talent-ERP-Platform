"""Step 15e: filing reports (POST /reports).

Covers 401 and admin-token rejection, the receipt (no case id or severity),
case creation and joining (report count, severity/priority/SLA only going
up), duplicates, self-reports, the visibility rule per target type (404 for
hidden and unknown targets alike), unsupported targets, validation and mass
assignment, the rate limit, a fresh case after resolution, and the open
report count on the 15c admin user page.
"""

import asyncio
import os
import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.job import JobStatus
from app.models.moderation import CaseStatus, ModerationCase, UserReport
from app.models.organization import OrgRole
from app.models.user import AccountStatus
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    admin_with_session,
    clock,
)
from app.tests.moderation_helpers import (
    REPORTS,
    apply_to,
    make_job,
    make_org,
    make_review,
    make_user,
)
from app.tests.verification_helpers import user_headers


def _body(target_type: str, target_id: uuid.UUID, **extra: object) -> dict:
    return {
        "target_type": target_type,
        "target_id": str(target_id),
        "category": "spam",
        "description": "Sends the same promotional message to everyone.",
        **extra,
    }


async def _cases(db: AsyncSession) -> list[ModerationCase]:
    rows = await db.execute(
        select(ModerationCase)
        .order_by(ModerationCase.created_at)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars())


async def test_requires_a_user_token(client: AsyncClient, db_session: AsyncSession) -> None:
    target = await make_user(db_session, "target@example.com")
    for headers in ({}, {"Authorization": "Bearer nonsense"}):
        resp = await client.post(REPORTS, json=_body("user", target.id), headers=headers)
        assert resp.status_code == 401, resp.text
    admin = await admin_with_session(client, db_session, "staff@example.com", "support")
    resp = await client.post(REPORTS, json=_body("user", target.id), headers=admin.headers)
    assert resp.status_code == 401, resp.text


async def test_report_opens_a_case_and_returns_a_receipt_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_user(db_session, "reporter@example.com")
    target = await make_user(db_session, "target@example.com")
    headers = await user_headers(client, "reporter@example.com")
    resp = await client.post(
        REPORTS, json=_body("user", target.id, category="harassment"), headers=headers
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert set(body) == {"id", "target_type", "target_id", "category", "status", "created_at"}
    assert body["status"] == "open" and body["category"] == "harassment"

    [case] = await _cases(db_session)
    assert case.case_type == "user_report" and case.source == "user_report"
    assert case.subject_type == "user" and case.subject_id == target.id
    assert case.subject_label == target.display_name
    assert case.report_count == 1
    # D3/D4: harassment -> medium -> normal priority -> 72 h SLA.
    assert (case.severity, case.priority, case.status) == ("medium", "normal", "open")
    assert case.sla_due_at is not None
    report = await db_session.get(UserReport, uuid.UUID(body["id"]))
    assert report is not None and report.case_id == case.id and report.severity == "medium"


async def test_more_reports_join_the_case_and_only_raise_severity(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    target = await make_user(db_session, "target@example.com")
    for name in ("a", "b", "c"):
        await make_user(db_session, f"{name}@example.com")
    first = await client.post(
        REPORTS, json=_body("user", target.id), headers=await user_headers(client, "a@example.com")
    )
    assert first.status_code == 201, first.text
    [case] = await _cases(db_session)
    assert (case.severity, case.priority) == ("low", "low")
    slow_due = case.sla_due_at
    assert slow_due is not None

    scam = await client.post(
        REPORTS,
        json=_body("user", target.id, category="scam"),
        headers=await user_headers(client, "b@example.com"),
    )
    assert scam.status_code == 201, scam.text
    [case] = await _cases(db_session)
    assert case.report_count == 2
    assert (case.severity, case.priority) == ("high", "high")
    assert case.sla_due_at is not None and case.sla_due_at < slow_due

    spam = await client.post(
        REPORTS, json=_body("user", target.id), headers=await user_headers(client, "c@example.com")
    )
    assert spam.status_code == 201
    [case] = await _cases(db_session)
    assert case.report_count == 3 and (case.severity, case.priority) == ("high", "high")


async def test_duplicate_open_report_is_409(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_user(db_session, "reporter@example.com")
    target = await make_user(db_session, "target@example.com")
    headers = await user_headers(client, "reporter@example.com")
    assert (
        await client.post(REPORTS, json=_body("user", target.id), headers=headers)
    ).status_code == 201
    again = await client.post(
        REPORTS, json=_body("user", target.id, category="scam"), headers=headers
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "DUPLICATE_REPORT"
    [case] = await _cases(db_session)
    assert case.report_count == 1


async def test_self_reports_are_refused(client: AsyncClient, db_session: AsyncSession) -> None:
    me = await make_user(db_session, "me@example.com")
    org = await make_org(db_session, "My Co", members=((me, OrgRole.member),))
    job = await make_job(db_session, org)
    mentor = await make_user(db_session, "mentor@example.com")
    review = await make_review(db_session, mentor=mentor, reviewer=me)
    headers = await user_headers(client, "me@example.com")
    for ttype, tid in (
        ("user", me.id),
        ("organization", org.id),
        ("job", job.id),
        ("review", review.id),
    ):
        resp = await client.post(REPORTS, json=_body(ttype, tid), headers=headers)
        assert resp.status_code == 409, (ttype, resp.text)
        assert resp.json()["error"]["code"] == "SELF_REPORT"
    assert await _cases(db_session) == []


async def test_hidden_and_unknown_targets_are_the_same_404(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    reporter = await make_user(db_session, "reporter@example.com")
    deleted = await make_user(db_session, "gone@example.com", status=AccountStatus.deleted)
    suspended_org = await make_org(db_session, "Hidden Co", status="suspended")
    org = await make_org(db_session, "Open Co")
    draft = await make_job(db_session, org, status=JobStatus.draft)
    archived = await make_job(db_session, org, deleted=True)
    closed = await make_job(db_session, org, status=JobStatus.closed)
    mentor = await make_user(db_session, "mentor@example.com")
    author = await make_user(db_session, "author@example.com")
    private_review = await make_review(db_session, mentor=mentor, reviewer=author, public=False)
    headers = await user_headers(client, "reporter@example.com")
    hidden = [
        ("user", uuid.uuid4()),
        ("user", deleted.id),
        ("organization", suspended_org.id),
        ("organization", uuid.uuid4()),
        ("job", draft.id),
        ("job", archived.id),
        ("job", closed.id),
        ("review", private_review.id),
        ("review", uuid.uuid4()),
    ]
    for ttype, tid in hidden:
        resp = await client.post(REPORTS, json=_body(ttype, tid), headers=headers)
        assert resp.status_code == 404, (ttype, resp.text)
        assert resp.json()["error"]["message"] == "Not found."

    # A closed job is reportable by someone who applied to it.
    await apply_to(db_session, closed, reporter)
    resp = await client.post(REPORTS, json=_body("job", closed.id), headers=headers)
    assert resp.status_code == 201, resp.text
    # A private review is reportable by the mentor it is about.
    mentor_headers = await user_headers(client, "mentor@example.com")
    resp = await client.post(
        REPORTS, json=_body("review", private_review.id), headers=mentor_headers
    )
    assert resp.status_code == 201, resp.text


async def test_visible_targets_of_every_supported_type(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_user(db_session, "reporter@example.com")
    suspended = await make_user(db_session, "sus@example.com", status=AccountStatus.suspended)
    org = await make_org(db_session, "Open Co")
    job = await make_job(db_session, org, title="Data Entry")
    mentor = await make_user(db_session, "mentor@example.com")
    author = await make_user(db_session, "author@example.com")
    review = await make_review(db_session, mentor=mentor, reviewer=author, public=True)
    headers = await user_headers(client, "reporter@example.com")
    for ttype, tid in (
        ("user", suspended.id),
        ("organization", org.id),
        ("job", job.id),
        ("review", review.id),
    ):
        resp = await client.post(REPORTS, json=_body(ttype, tid), headers=headers)
        assert resp.status_code == 201, (ttype, resp.text)
    labels = {c.subject_type: c.subject_label for c in await _cases(db_session)}
    assert labels == {
        "user": suspended.display_name,
        "organization": "Open Co",
        "job": "Data Entry · Open Co",
        "review": f"Session review for {mentor.display_name}",
    }


# post and comment are supported since Step 10g (test_community_reports.py).
@pytest.mark.parametrize("ttype", ["message", "application", "offer", "document"])
async def test_unsupported_targets_are_422(
    client: AsyncClient, db_session: AsyncSession, ttype: str
) -> None:
    await make_user(db_session, "reporter@example.com")
    headers = await user_headers(client, "reporter@example.com")
    resp = await client.post(REPORTS, json=_body(ttype, uuid.uuid4()), headers=headers)
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "TARGET_NOT_SUPPORTED"


async def test_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_user(db_session, "reporter@example.com")
    target = await make_user(db_session, "target@example.com")
    headers = await user_headers(client, "reporter@example.com")
    bad = [
        _body("user", target.id, description="short"),
        _body("user", target.id, description="          x         "),
        _body("user", target.id, description="x" * 2001),
        _body("user", target.id, category="Advance Fee Scam"),
        _body("planet", target.id),
        {**_body("user", target.id), "target_id": "not-a-uuid"},
        _body("user", target.id, severity="critical"),
        _body("user", target.id, status="resolved"),
        _body("user", target.id, case_id=str(uuid.uuid4())),
        _body("user", target.id, reporter_id=str(uuid.uuid4())),
        _body("user", target.id, priority="urgent"),
    ]
    for body in bad:
        resp = await client.post(REPORTS, json=body, headers=headers)
        assert resp.status_code == 422, (body, resp.text)
    assert await _cases(db_session) == []


async def test_report_rate_limit(
    client: AsyncClient, db_session: AsyncSession, settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "REPORT_SUBMIT_LIMIT", 2)
    await make_user(db_session, "reporter@example.com")
    targets = [await make_user(db_session, f"t{i}@example.com") for i in range(3)]
    headers = await user_headers(client, "reporter@example.com")
    codes = [
        (await client.post(REPORTS, json=_body("user", t.id), headers=headers)).status_code
        for t in targets
    ]
    assert codes == [201, 201, 429]


async def test_after_resolution_a_new_report_opens_a_new_case(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await make_user(db_session, "reporter@example.com")
    target = await make_user(db_session, "target@example.com")
    headers = await user_headers(client, "reporter@example.com")
    assert (
        await client.post(REPORTS, json=_body("user", target.id), headers=headers)
    ).status_code == 201
    [case] = await _cases(db_session)
    case.status = CaseStatus.resolved
    case.resolution_action = "dismissed"
    case.resolved_at = datetime.now(UTC)
    for r in (await db_session.execute(select(UserReport))).scalars():
        r.status = CaseStatus.resolved
    await db_session.commit()
    again = await client.post(REPORTS, json=_body("user", target.id), headers=headers)
    assert again.status_code == 201, again.text
    cases = await _cases(db_session)
    assert len(cases) == 2 and cases[1].status == "open" and cases[1].report_count == 1


async def test_admin_user_detail_counts_open_reports(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    target = await make_user(db_session, "target@example.com")
    for name in ("a", "b"):
        await make_user(db_session, f"{name}@example.com")
        resp = await client.post(
            REPORTS,
            json=_body("user", target.id),
            headers=await user_headers(client, f"{name}@example.com"),
        )
        assert resp.status_code == 201
    admin = await admin_with_session(client, db_session, "support@example.com", "support")
    resp = await client.get(f"{ADMIN}/users/{target.id}", headers=admin.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["open_reports"] == 2


@pytest.mark.skipif(
    not os.environ["DATABASE_URL"].startswith("postgresql"),
    reason="the in-memory SQLite test database shares one connection: no real concurrency",
)
async def test_simultaneous_first_reports_share_one_case(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Two first reports at the same moment: the partial unique index makes
    the loser join the winner's case (real concurrency on PostgreSQL)."""
    target = await make_user(db_session, "target@example.com")
    heads = []
    for name in ("a", "b", "c"):
        await make_user(db_session, f"{name}@example.com")
        heads.append(await user_headers(client, f"{name}@example.com"))
    results = await asyncio.gather(
        *(client.post(REPORTS, json=_body("user", target.id), headers=h) for h in heads)
    )
    assert [r.status_code for r in results] == [201, 201, 201], [r.text for r in results]
    [case] = await _cases(db_session)
    assert case.report_count == 3
