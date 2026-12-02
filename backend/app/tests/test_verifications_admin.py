"""Step 15d: admin verification review (/admin/verifications).

Covers 401 / user-token rejection, the permission level of every endpoint
(analyst < support < manager), queue filters and totals, the detail view,
check updates (IDOR on check ids, state machine, mass assignment), approve /
reject / revoke with their effects on ``users.verification`` and
``organizations.verified_at``, the self-review guard, evidence downloads
(audited, deleted and unready files), emails, the audit row of every write,
the write rate limit and the expiry job.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.file import File
from app.models.organization import Organization, OrgRole, OrgType
from app.models.user import AccountStatus, ReviewState, User, UserRole
from app.models.verification import (
    CheckResult,
    Verification,
    VerificationCheck,
    VerificationStatus,
    VerificationType,
)
from app.services import email_service, verification_service
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.verification_helpers import (
    fresh,
    make_org,
    make_user,
    make_verification,
)

V = f"{ADMIN}/verifications"
REASON = {"reason": "Reviewed against registry T-2001"}
LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


async def _events(db: AsyncSession, action: str) -> list[AuditEvent]:
    rows = await db.execute(
        select(AuditEvent).where(AuditEvent.action == action).order_by(AuditEvent.id)
    )
    return list(rows.scalars())


def _state(event: AuditEvent, which: str) -> dict:
    state = event.before_state if which == "before" else event.after_state
    assert state is not None
    return state


async def _checks(db: AsyncSession, vid: uuid.UUID) -> dict[str, VerificationCheck]:
    rows = await db.execute(
        select(VerificationCheck)
        .where(VerificationCheck.verification_id == vid)
        .execution_options(populate_existing=True)
    )
    return {c.check_name: c for c in rows.scalars()}


async def _pass_all(db: AsyncSession, vid: uuid.UUID) -> None:
    for c in (await _checks(db, vid)).values():
        c.result = CheckResult.passed
    await db.commit()


# ----------------------------------------------------------------- 401 / user token

ROUTES = [
    ("GET", "", None),
    ("GET", "/summary", None),
    ("GET", f"/{uuid.uuid4()}", None),
    ("GET", f"/{uuid.uuid4()}/checks/{uuid.uuid4()}/evidence", None),
    ("PATCH", f"/{uuid.uuid4()}/checks/{uuid.uuid4()}", {**REASON, "result": "passed"}),
    ("POST", f"/{uuid.uuid4()}/approve", REASON),
    ("POST", f"/{uuid.uuid4()}/reject", REASON),
    ("POST", f"/{uuid.uuid4()}/revoke", REASON),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_every_route_requires_an_admin_token(
    client: AsyncClient, method: str, path: str, body: dict | None
) -> None:
    for headers in ({}, {"Authorization": "Bearer nonsense"}):
        resp = await client.request(method, f"{V}{path}", json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


async def test_a_normal_user_token_is_rejected_everywhere(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await normal_user_headers(client, db_session, "founder@example.com")
    for method, path, body in ROUTES:
        resp = await client.request(method, f"{V}{path}", json=body, headers=headers)
        assert resp.status_code == 401, (method, path, resp.text)


# ----------------------------------------------------------------- levels


async def test_permission_levels_per_endpoint(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    team = {level: await _admin(client, db_session, level) for level in LEVELS}
    user = await make_user(db_session, "subject@example.com")
    v = await make_verification(db_session, user=user)
    checks = await _checks(db_session, v.id)
    cid, doc_cid = checks["name_match"].id, checks["id_document"].id

    # Summary: analyst and above.
    for level in LEVELS:
        resp = await client.get(f"{V}/summary", headers=team[level].headers)
        assert resp.status_code == 200, (level, resp.text)

    support_reads = ["", f"/{v.id}", f"/{v.id}/checks/{doc_cid}/evidence"]
    for path in support_reads:
        resp = await client.get(f"{V}{path}", headers=team["analyst"].headers)
        assert resp.status_code == 403, (path, resp.text)
        for level in ("support", "manager", "super_admin"):
            resp = await client.get(f"{V}{path}", headers=team[level].headers)
            assert resp.status_code == 200, (level, path, resp.text)

    patch = (f"{V}/{v.id}/checks/{cid}", {**REASON, "result": "passed"})
    resp = await client.patch(patch[0], json=patch[1], headers=team["analyst"].headers)
    assert resp.status_code == 403
    resp = await client.patch(patch[0], json=patch[1], headers=team["support"].headers)
    assert resp.status_code == 200, resp.text

    decisions = [
        (f"{V}/{v.id}/approve", REASON),
        (f"{V}/{v.id}/reject", REASON),
        (f"{V}/{v.id}/revoke", REASON),
    ]
    for level in ("analyst", "support"):
        for path, body in decisions:
            resp = await client.post(path, json=body, headers=team[level].headers)
            assert resp.status_code == 403, (level, path, resp.text)
    # Manager gets past the level check (to a real answer).
    resp = await client.post(f"{V}/{v.id}/reject", json=REASON, headers=team["manager"].headers)
    assert resp.status_code == 200, resp.text

    denied = await _events(db_session, "admin.access.denied")
    assert len(denied) >= 10
    # Refused writes changed nothing beyond the one allowed check update.
    assert {c.result for c in (await _checks(db_session, v.id)).values()} == {
        CheckResult.pending,
        CheckResult.passed,
    }


# ----------------------------------------------------------------- queue


async def test_queue_filters_sort_and_pagination(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    now = datetime.now(UTC)
    mentor = await make_user(db_session, "mira@example.com", roles=(UserRole.mentor,))
    seeker = await make_user(db_session, "sam@example.com")
    founder = await make_user(db_session, "fay@example.com", roles=(UserRole.startup,))
    startup = await make_org(db_session, "Rocket Labs", type=OrgType.startup)
    shop = await make_org(db_session, "Hire Shop")
    late = await make_verification(
        db_session,
        user=mentor,
        vtype=VerificationType.mentor,
        submitted_at=now - timedelta(days=3),
        risk="high",
    )
    fresh_one = await make_verification(db_session, user=seeker)
    expiring = await make_verification(
        db_session,
        org=startup,
        vtype=VerificationType.company,
        evidence_owner=founder,
        status=VerificationStatus.verified,
        result=CheckResult.passed,
        expires_at=now + timedelta(days=20),
    )
    far = await make_verification(
        db_session,
        org=shop,
        vtype=VerificationType.company,
        evidence_owner=founder,
        status=VerificationStatus.verified,
        result=CheckResult.passed,
        expires_at=now + timedelta(days=200),
    )
    h = support.headers

    async def ids(query: str) -> list[str]:
        resp = await client.get(f"{V}?{query}", headers=h)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert set(await ids("")) == {str(x.id) for x in (late, fresh_one, expiring, far)}
    assert set(await ids("status=pending")) == {str(late.id), str(fresh_one.id)}
    assert await ids("verification_type=mentor") == [str(late.id)]
    assert set(await ids("subject_kind=organization")) == {str(expiring.id), str(far.id)}
    assert set(await ids("subject_kind=user")) == {str(late.id), str(fresh_one.id)}
    assert await ids("category=startup") == [str(expiring.id)]
    assert await ids("category=employer") == [str(far.id)]
    assert await ids("category=mentor") == [str(late.id)]
    assert await ids("risk=high") == [str(late.id)]
    assert await ids("sla_breached=true") == [str(late.id)]
    assert str(late.id) not in await ids("sla_breached=false")
    assert await ids("expiring_within_days=30") == [str(expiring.id)]
    assert await ids("q=mira") == [str(late.id)]
    assert await ids(f"q={startup.id}") == [str(expiring.id)]
    assert await ids(f"q={fresh_one.id}") == [str(fresh_one.id)]
    assert await ids("q=100%25") == []
    assert (await ids("status=pending&sort=sla_asc"))[0] == str(late.id)
    assert (await ids("status=verified&sort=expires_asc"))[0] == str(expiring.id)

    page = (await client.get(f"{V}?limit=2&offset=2", headers=h)).json()
    assert page["total"] == 4 and len(page["items"]) == 2
    item = (await client.get(f"{V}?verification_type=mentor", headers=h)).json()["items"][0]
    assert item["sla_breached"] is True and item["category"] == "mentor"
    assert item["checks_total"] == 3 and item["checks_pending"] == 3
    assert item["subject_email"] == "mira@example.com"
    org_item = (await client.get(f"{V}?category=employer", headers=h)).json()["items"][0]
    assert org_item["subject_email"] is None
    for bad in ("limit=0", "limit=101", "offset=-1", "expiring_within_days=91", "status=nope"):
        assert (await client.get(f"{V}?{bad}", headers=h)).status_code == 422, bad
    assert (await client.get(f"{V}?q={'x' * 101}", headers=h)).status_code == 422


async def test_summary_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    now = datetime.now(UTC)
    a = await make_user(db_session, "a@example.com")
    b = await make_user(db_session, "b@example.com")
    empty = (await client.get(f"{V}/summary", headers=analyst.headers)).json()
    assert empty["avg_turnaround_hours_7d"] is None
    await make_verification(db_session, user=a, submitted_at=now - timedelta(days=3), risk="high")
    await make_verification(db_session, user=b, vtype=VerificationType.kyc)
    await make_verification(
        db_session,
        user=b,
        status=VerificationStatus.verified,
        result=CheckResult.passed,
        expires_at=now + timedelta(days=10),
        submitted_at=now - timedelta(hours=10),
    )
    await make_verification(
        db_session,
        user=a,
        vtype=VerificationType.kyc,
        status=VerificationStatus.rejected,
        submitted_at=now - timedelta(hours=4),
    )
    body = (await client.get(f"{V}/summary", headers=analyst.headers)).json()
    assert body["pending"] == 2
    assert body["sla_breached"] == 1
    assert body["high_risk_pending"] == 1
    assert body["expiring_within_30_days"] == 1
    assert body["verified"] == 1
    assert body["approved_last_7_days"] == 1
    assert body["rejected_last_7_days"] == 1
    assert body["pending_by_type"]["identity"] == 1 and body["pending_by_type"]["kyc"] == 1
    assert body["pending_by_type"]["dpiit"] == 0
    # (10h + 4h) / 2: approve and reject both count.
    assert body["avg_turnaround_hours_7d"] == 7.0


# ----------------------------------------------------------------- detail


async def test_detail_shows_checks_subject_history_and_evidence_state(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    user = await make_user(db_session, "dev@example.com", roles=(UserRole.startup,))
    old = await make_verification(
        db_session,
        user=user,
        status=VerificationStatus.rejected,
        submitted_at=datetime.now(UTC) - timedelta(days=20),
    )
    v = await make_verification(db_session, user=user)
    checks = await _checks(db_session, v.id)
    file = await fresh(db_session, File, checks["id_document"].evidence_file_id)
    file.deleted_at = datetime.now(UTC)
    await db_session.commit()

    resp = await client.get(f"{V}/{v.id}", headers=support.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert [c["check_name"] for c in body["checks"]] == [
        "id_document",
        "name_match",
        "sanctions_screen",
    ]
    doc = body["checks"][0]
    assert doc["requires_document"] is True and doc["provider"] == "manual"
    assert doc["evidence"]["state"] == "deleted" and doc["evidence"]["file_name"] is None
    assert doc["evidence"]["byte_size"] is None and doc["evidence"]["uploaded_at"] is None
    assert body["checks"][1]["evidence"] is None
    assert body["subject_email"] == "dev@example.com"
    assert body["subject"]["kind"] == "user" and body["subject"]["email"] == "dev@example.com"
    assert body["subject"]["roles"] == ["startup"]
    assert body["history"] == [
        {
            "id": str(old.id),
            "verification_type": "identity",
            "status": "rejected",
            "submitted_at": body["history"][0]["submitted_at"],
            "reviewed_at": body["history"][0]["reviewed_at"],
            "expires_at": None,
        }
    ]
    assert (await client.get(f"{V}/{uuid.uuid4()}", headers=support.headers)).status_code == 404
    assert (await client.get(f"{V}/not-a-uuid", headers=support.headers)).status_code == 422


# ----------------------------------------------------------------- checks


async def test_update_check_audits_and_recomputes_risk(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    user = await make_user(db_session, "risk@example.com")
    v = await make_verification(db_session, user=user)
    cid = (await _checks(db_session, v.id))["sanctions_screen"].id
    resp = await client.patch(
        f"{V}/{v.id}/checks/{cid}",
        json={**REASON, "result": "failed", "detail": "  Name on a watch list  "},
        headers=support.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["risk"] == "high" and body["checks_failed"] == 1
    check = next(c for c in body["checks"] if c["id"] == str(cid))
    assert check["result"] == "failed" and check["detail"] == "Name on a watch list"
    assert check["checked_by"]["display_name"] == "Support"
    (event,) = await _events(db_session, "verification.check_updated")
    assert event.category == "verification" and event.permission == "verifications.review"
    assert event.target_type == "verification" and event.target_id == v.id
    assert event.target_field == "checks.sanctions_screen"
    assert event.reason == REASON["reason"]
    assert (
        _state(event, "before")["result"] == "pending"
        and _state(event, "after")["result"] == "failed"
    )
    assert _state(event, "after")["risk"] == "high"

    # Back to passed: risk drops again (old account, no recent rejections).
    resp = await client.patch(
        f"{V}/{v.id}/checks/{cid}", json={**REASON, "result": "passed"}, headers=support.headers
    )
    assert resp.json()["risk"] == "low"
    # Detail kept when not sent; a no-op is refused.
    assert next(c for c in resp.json()["checks"] if c["id"] == str(cid))["detail"]
    resp = await client.patch(
        f"{V}/{v.id}/checks/{cid}", json={**REASON, "result": "passed"}, headers=support.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"


async def test_update_check_guards(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    a = await make_user(db_session, "a@example.com")
    b = await make_user(db_session, "b@example.com")
    va = await make_verification(db_session, user=a)
    vb = await make_verification(db_session, user=b)
    foreign = (await _checks(db_session, vb.id))["name_match"].id
    own = (await _checks(db_session, va.id))["name_match"].id
    h = support.headers

    # A check of another verification is the same 404 as an unknown id.
    for cid in (foreign, uuid.uuid4()):
        resp = await client.patch(
            f"{V}/{va.id}/checks/{cid}", json={**REASON, "result": "passed"}, headers=h
        )
        assert resp.status_code == 404, resp.text
    resp = await client.patch(
        f"{V}/{uuid.uuid4()}/checks/{own}", json={**REASON, "result": "passed"}, headers=h
    )
    assert resp.status_code == 404

    for body in (
        {"result": "passed"},
        {**REASON, "result": "maybe"},
        {"reason": "no", "result": "passed"},
        {"reason": "x" * 501, "result": "passed"},
        {**REASON, "result": "passed", "detail": "x" * 1001},
        {**REASON, "result": "passed", "checked_by": str(uuid.uuid4())},
        {**REASON, "result": "passed", "provider": "onfido"},
        {**REASON, "result": "passed", "check_name": "renamed"},
        {**REASON, "result": "passed", "evidence_file_id": str(uuid.uuid4())},
    ):
        resp = await client.patch(f"{V}/{va.id}/checks/{own}", json=body, headers=h)
        assert resp.status_code == 422, (body, resp.text)
    assert (await _checks(db_session, va.id))["name_match"].result == CheckResult.pending

    vb_row = await fresh(db_session, Verification, vb.id)
    vb_row.status = VerificationStatus.rejected
    vb_row.reviewed_at = datetime.now(UTC)
    await db_session.commit()
    resp = await client.patch(
        f"{V}/{vb.id}/checks/{foreign}", json={**REASON, "result": "passed"}, headers=h
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    assert await _events(db_session, "verification.check_updated") == []


# ----------------------------------------------------------------- decisions


async def test_approve_flow(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    user = await make_user(db_session, "approve@example.com")
    v = await make_verification(db_session, user=user)

    resp = await client.post(f"{V}/{v.id}/approve", json=REASON, headers=manager.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "CHECKS_INCOMPLETE"
    checks = await _checks(db_session, v.id)
    for name in ("id_document", "name_match"):
        checks[name].result = CheckResult.passed
    checks["sanctions_screen"].result = CheckResult.skipped
    await db_session.commit()

    for extra in ({"status": "verified"}, {"expires_at": "2099-01-01T00:00:00Z"}, {}):
        body = {**REASON, **extra} if extra else {"reason": "x"}
        resp = await client.post(f"{V}/{v.id}/approve", json=body, headers=manager.headers)
        assert resp.status_code == 422, resp.text

    email_service.clear_sent_emails()
    resp = await client.post(f"{V}/{v.id}/approve", json=REASON, headers=manager.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "verified"
    assert body["reviewed_by"]["display_name"] == "Manager"
    assert body["decision_reason"] == REASON["reason"]
    expires = datetime.fromisoformat(body["expires_at"])
    assert abs(expires - (datetime.now(UTC) + timedelta(days=365))) < timedelta(minutes=5)
    assert body["subject"]["current_verification"] == "verified"
    assert (await fresh(db_session, User, user.id)).verification == ReviewState.verified
    (event,) = await _events(db_session, "verification.approved")
    assert event.permission == "verifications.decide" and event.reason == REASON["reason"]
    assert event.before_state == {"status": "pending"}
    assert _state(event, "after")["status"] == "verified"
    sent = email_service.SENT_EMAILS
    assert [m["to"] for m in sent] == ["approve@example.com"]
    assert "approved" in sent[0]["subject"].lower()
    assert "Reviewed against registry" not in sent[0]["body"]

    resp = await client.post(f"{V}/{v.id}/approve", json=REASON, headers=manager.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    resp = await client.post(f"{V}/{v.id}/reject", json=REASON, headers=manager.headers)
    assert resp.status_code == 409


@pytest.mark.parametrize("state", ["suspended", "deleted"])
async def test_cannot_approve_a_dead_subject(
    client: AsyncClient, db_session: AsyncSession, state: str
) -> None:
    manager = await _admin(client, db_session, "manager")
    user = await make_user(db_session, "gone@example.com")
    v = await make_verification(db_session, user=user, result=CheckResult.passed)
    row = await fresh(db_session, User, user.id)
    row.status = AccountStatus(state)
    if state == "deleted":
        row.deleted_at = datetime.now(UTC)
    await db_session.commit()
    resp = await client.post(f"{V}/{v.id}/approve", json=REASON, headers=manager.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    assert (await fresh(db_session, Verification, v.id)).status == "pending"


async def test_reject_with_applicant_message(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    user = await make_user(db_session, "fix@example.com")
    v = await make_verification(db_session, user=user)
    email_service.clear_sent_emails()
    resp = await client.post(
        f"{V}/{v.id}/reject",
        json={**REASON, "applicant_message": "  Upload a scan where the photo is visible.  "},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "rejected"
    assert body["applicant_message"] == "Upload a scan where the photo is visible."
    assert (await fresh(db_session, User, user.id)).verification == ReviewState.rejected
    (event,) = await _events(db_session, "verification.rejected")
    assert _state(event, "after")["applicant_message"] == body["applicant_message"]
    (mail,) = email_service.SENT_EMAILS
    assert mail["to"] == "fix@example.com"
    assert "photo is visible" in mail["body"] and REASON["reason"] not in mail["body"]
    resp = await client.post(
        f"{V}/{v.id}/reject",
        json={**REASON, "applicant_message": "x" * 1001},
        headers=manager.headers,
    )
    assert resp.status_code == 422


async def test_company_approval_sets_org_verified_and_revoke_clears_it(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    owner = await make_user(db_session, "owner@example.com", roles=(UserRole.employer,))
    admin = await make_user(db_session, "orgadmin@example.com", roles=(UserRole.employer,))
    member = await make_user(db_session, "member@example.com", roles=(UserRole.employer,))
    org = await make_org(
        db_session,
        "Verified Co",
        members=((owner, OrgRole.owner), (admin, OrgRole.admin), (member, OrgRole.member)),
    )
    v = await make_verification(
        db_session,
        org=org,
        vtype=VerificationType.company,
        evidence_owner=owner,
        result=CheckResult.passed,
    )
    email_service.clear_sent_emails()
    resp = await client.post(f"{V}/{v.id}/approve", json=REASON, headers=manager.headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["subject"]["current_verification"] == "verified"
    assert (await fresh(db_session, Organization, org.id)).verified_at is not None
    assert sorted(m["to"] for m in email_service.SENT_EMAILS) == [
        "orgadmin@example.com",
        "owner@example.com",
    ]
    assert email_service.SENT_EMAILS[0]["subject"].startswith("[Verified Co]")
    (event,) = await _events(db_session, "verification.approved")
    assert event.org_id == org.id

    # Revoke: only a current verification; clears the org flag.
    pending = await make_verification(
        db_session, org=org, vtype=VerificationType.company, evidence_owner=owner
    )
    resp = await client.post(f"{V}/{pending.id}/revoke", json=REASON, headers=manager.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    resp = await client.post(
        f"{V}/{v.id}/revoke",
        json={**REASON, "applicant_message": "Registry shows the company as struck off."},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "revoked"
    assert (await fresh(db_session, Organization, org.id)).verified_at is None
    (event,) = await _events(db_session, "verification.revoked")
    assert _state(event, "before")["status"] == "verified"


async def test_revoke_keeps_org_verified_while_another_company_check_is_current(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    owner = await make_user(db_session, "owner@example.com", roles=(UserRole.employer,))
    org = await make_org(db_session, "Twice Co", members=((owner, OrgRole.owner),))
    now = datetime.now(UTC)
    old, renewed = [
        await make_verification(
            db_session,
            org=org,
            vtype=VerificationType.company,
            evidence_owner=owner,
            status=VerificationStatus.verified,
            result=CheckResult.passed,
            expires_at=now + timedelta(days=days),
        )
        for days in (5, 365)
    ]
    row = await fresh(db_session, Organization, org.id)
    row.verified_at = now
    await db_session.commit()
    resp = await client.post(f"{V}/{old.id}/revoke", json=REASON, headers=manager.headers)
    assert resp.status_code == 200, resp.text
    assert (await fresh(db_session, Organization, org.id)).verified_at is not None
    assert renewed.id != old.id


async def test_staff_cannot_review_themselves_or_their_org(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    me = (
        await db_session.execute(select(User).where(User.primary_email == "manager@example.com"))
    ).scalar_one()
    mine = await make_verification(db_session, user=me, result=CheckResult.passed)
    org = await make_org(db_session, "Side Gig", members=((me, OrgRole.member),))
    ours = await make_verification(
        db_session, org=org, vtype=VerificationType.company, evidence_owner=me
    )
    cid = (await _checks(db_session, ours.id))["domain_email"].id
    for path, method, body in (
        (f"{V}/{mine.id}/approve", "POST", REASON),
        (f"{V}/{mine.id}/reject", "POST", REASON),
        (f"{V}/{ours.id}/approve", "POST", REASON),
        (f"{V}/{ours.id}/checks/{cid}", "PATCH", {**REASON, "result": "passed"}),
    ):
        resp = await client.request(method, path, json=body, headers=manager.headers)
        assert resp.status_code == 409, (path, resp.text)
        assert resp.json()["error"]["code"] == "SELF_ACTION"
    assert (await fresh(db_session, Verification, mine.id)).status == "pending"


async def test_write_rate_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, settings
) -> None:
    support = await _admin(client, db_session, "support")
    monkeypatch.setattr(settings, "ADMIN_WRITE_LIMIT", 1)
    user = await make_user(db_session, "rl@example.com")
    v = await make_verification(db_session, user=user)
    checks = await _checks(db_session, v.id)
    ok = await client.patch(
        f"{V}/{v.id}/checks/{checks['name_match'].id}",
        json={**REASON, "result": "passed"},
        headers=support.headers,
    )
    assert ok.status_code == 200, ok.text
    resp = await client.patch(
        f"{V}/{v.id}/checks/{checks['sanctions_screen'].id}",
        json={**REASON, "result": "passed"},
        headers=support.headers,
    )
    assert resp.status_code == 429


# ----------------------------------------------------------------- evidence


async def test_evidence_download_is_audited(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    a = await make_user(db_session, "a@example.com")
    b = await make_user(db_session, "b@example.com")
    v = await make_verification(db_session, user=a, vtype=VerificationType.kyc)
    other = await make_verification(db_session, user=b)
    checks = await _checks(db_session, v.id)
    doc, plain = checks["id_document"], checks["pan_check"]
    h = support.headers
    detail = (await client.get(f"{V}/{v.id}", headers=h)).json()
    shown = next(c for c in detail["checks"] if c["id"] == str(doc.id))["evidence"]
    assert shown["state"] == "available" and shown["file_name"] == "evidence.pdf"
    assert shown["byte_size"] > 0 and shown["uploaded_at"]

    resp = await client.get(f"{V}/{v.id}/checks/{doc.id}/evidence", headers=h)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["url"] and body["expires_in"] > 0 and body["file_name"] == "evidence.pdf"
    (event,) = await _events(db_session, "verification.evidence_viewed")
    assert event.category == "sensitive_access" and event.target_id == v.id
    assert event.target_field == "checks.id_document.evidence"

    foreign = (await _checks(db_session, other.id))["id_document"].id
    assert (await client.get(f"{V}/{v.id}/checks/{foreign}/evidence", headers=h)).status_code == 404
    resp = await client.get(f"{V}/{v.id}/checks/{plain.id}/evidence", headers=h)
    assert resp.status_code == 404

    addr = await fresh(db_session, File, checks["address_proof"].evidence_file_id)
    addr.scan_status = "pending"
    addr.upload_status = "pending"
    file = await fresh(db_session, File, doc.evidence_file_id)
    file.deleted_at = datetime.now(UTC)
    await db_session.commit()
    resp = await client.get(f"{V}/{v.id}/checks/{doc.id}/evidence", headers=h)
    assert resp.status_code == 404 and resp.json()["error"]["code"] == "EVIDENCE_DELETED"
    resp = await client.get(f"{V}/{v.id}/checks/{checks['address_proof'].id}/evidence", headers=h)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "FILE_NOT_READY"
    assert len(await _events(db_session, "verification.evidence_viewed")) == 1


# ----------------------------------------------------------------- expiry job


async def test_expire_due_is_idempotent_and_updates_subjects(
    db_session: AsyncSession,
) -> None:
    now = datetime.now(UTC)
    user = await make_user(db_session, "lapsed@example.com")
    owner = await make_user(db_session, "owner@example.com", roles=(UserRole.employer,))
    org = await make_org(db_session, "Lapsed Co", members=((owner, OrgRole.owner),))
    uv = await make_verification(
        db_session,
        user=user,
        status=VerificationStatus.verified,
        result=CheckResult.passed,
        expires_at=now - timedelta(minutes=1),
    )
    ov = await make_verification(
        db_session,
        org=org,
        vtype=VerificationType.company,
        evidence_owner=owner,
        status=VerificationStatus.verified,
        result=CheckResult.passed,
        expires_at=now - timedelta(days=1),
    )
    keep = await make_verification(
        db_session,
        user=owner,
        status=VerificationStatus.verified,
        result=CheckResult.passed,
        expires_at=now + timedelta(days=1),
    )
    u = await fresh(db_session, User, user.id)
    u.verification = ReviewState.verified
    o = await fresh(db_session, Organization, org.id)
    o.verified_at = now - timedelta(days=366)
    await db_session.commit()

    result = await verification_service.expire_due(db_session)
    assert result.expired == 2
    notices = result.notices
    assert sorted(n.to for n in notices) == ["lapsed@example.com", "owner@example.com"]
    assert all("expired" in n.subject for n in notices)
    assert (await fresh(db_session, Verification, uv.id)).status == "expired"
    assert (await fresh(db_session, Verification, ov.id)).status == "expired"
    assert (await fresh(db_session, Verification, keep.id)).status == "verified"
    assert (await fresh(db_session, User, user.id)).verification == ReviewState.expired
    assert (await fresh(db_session, Organization, org.id)).verified_at is None
    events = await _events(db_session, "verification.expired")
    assert len(events) == 2
    assert {e.actor_role for e in events} == {"system"} and {e.source_app for e in events} == {
        "cli"
    }

    again = await verification_service.expire_due(db_session)
    assert again.expired == 0 and again.notices == []
    assert len(await _events(db_session, "verification.expired")) == 2


async def test_expiry_script_runs(db_session: AsyncSession) -> None:
    from scripts import expire_verifications

    user = await make_user(db_session, "script@example.com")
    v = await make_verification(
        db_session,
        user=user,
        status=VerificationStatus.verified,
        result=CheckResult.passed,
        expires_at=datetime.now(UTC) - timedelta(hours=1),
    )
    email_service.clear_sent_emails()
    count = await expire_verifications.run(session_factory=lambda: db_session)
    assert count == 1
    assert (await fresh(db_session, Verification, v.id)).status == "expired"
    assert [m["to"] for m in email_service.SENT_EMAILS] == ["script@example.com"]


async def test_openapi_lists_the_admin_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    base = "/api/v1/admin/verifications"
    assert set(paths[base]) == {"get"}
    assert set(paths[f"{base}/summary"]) == {"get"}
    assert set(paths[f"{base}/{{verification_id}}"]) == {"get"}
    assert set(paths[f"{base}/{{verification_id}}/checks/{{check_id}}"]) == {"patch"}
    assert set(paths[f"{base}/{{verification_id}}/checks/{{check_id}}/evidence"]) == {"get"}
    for action in ("approve", "reject", "revoke"):
        assert set(paths[f"{base}/{{verification_id}}/{action}"]) == {"post"}
