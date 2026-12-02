"""Step 15j: compliance registers (/admin/compliance/...).

Covers 401 / user-token rejection on every route, levels (analyst and
support read, only managers write), create / read / update of processing
records, vendors and DPIAs, validation and mass assignment (server-owned
fields are a 422), nothing-changed 409, computed vendor terms state and
DPIA review-overdue, filters and counts, the DPIA lifecycle (author cannot
decide -> 409 SELF_ACTION, decide only from in_review, conditions and
residual risk rules, decided is locked until reopened, reviewer must be
staff), and the audit row of every write.

The registers are platform-wide (no organization), so the cross-reference
checks are the reviewer (must be active staff, support or above).
"""

import uuid
from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.compliance import ComplianceVendor, DataProcessingRecord, DpiaAssessment
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, make_user, user_by_email
from app.tests.verification_helpers import fresh

C = f"{ADMIN}/compliance"
PR = f"{C}/processing-records"
VE = f"{C}/vendors"
DP = f"{C}/dpias"
REASON = {"reason": "Quarterly register review"}


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _record(**extra) -> dict:
    return {
        **REASON,
        "activity": "Interview practice scoring",
        "purpose": "AI interview trainer feedback",
        "legal_basis": "consent",
        "subject_types": "Candidates",
        "recipients": "AI provider, product",
        "retention": "24 months",
        "region": "India",
        **extra,
    }


def _vendor(**extra) -> dict:
    return {
        **REASON,
        "vendor": "AI provider",
        "service": "Interview trainer model",
        "region": "EU",
        "terms": "DPA signed 2025",
        "terms_expires_on": str(date.today() + timedelta(days=200)),
        "risk_tier": "medium",
        **extra,
    }


def _dpia(**extra) -> dict:
    return {
        **REASON,
        "system_name": "Candidate AI readiness scoring",
        "summary": "Scores candidates from practice sessions. Risks: bias, opacity.",
        "risk_level": "high",
        **extra,
    }


async def _post(client, path: str, body: dict, auth: AdminAuth) -> dict:
    resp = await client.post(path, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", PR, None),
    ("POST", PR, _record()),
    ("GET", f"{PR}/{_ID}", None),
    ("PATCH", f"{PR}/{_ID}", {**REASON, "status": "retired"}),
    ("GET", VE, None),
    ("POST", VE, _vendor()),
    ("GET", f"{VE}/{_ID}", None),
    ("PATCH", f"{VE}/{_ID}", {**REASON, "status": "terminated"}),
    ("GET", DP, None),
    ("POST", DP, _dpia()),
    ("GET", f"{DP}/{_ID}", None),
    ("PATCH", f"{DP}/{_ID}", {**REASON, "status": "in_review"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    record = await _post(client, PR, _record(), manager)
    vendor = await _post(client, VE, _vendor(), manager)
    dpia = await _post(client, DP, _dpia(), manager)
    for level in ("analyst", "support"):
        auth = await _admin(client, db_session, level)
        for path, row, body in (
            (PR, record, _record(activity="Other")),
            (VE, vendor, _vendor(vendor="Other")),
            (DP, dpia, _dpia(system_name="Other")),
        ):
            assert (await client.get(path, headers=auth.headers)).status_code == 200
            assert (
                await client.get(f"{path}/{row['id']}", headers=auth.headers)
            ).status_code == 200
            assert (await client.post(path, json=body, headers=auth.headers)).status_code == 403
            patch = {**REASON, "status": "retired" if path == PR else "terminated"}
            if path == DP:
                patch = {**REASON, "status": "in_review"}
            resp = await client.patch(f"{path}/{row['id']}", json=patch, headers=auth.headers)
            assert resp.status_code == 403, (level, path)
    for model in (DataProcessingRecord, ComplianceVendor, DpiaAssessment):
        assert await db_session.scalar(select(func.count()).select_from(model)) == 1
    assert (await fresh(db_session, DpiaAssessment, uuid.UUID(dpia["id"]))).status == "draft"


# ----------------------------------------------------------------- processing records


async def test_processing_records(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    body = await _post(client, PR, _record(), manager)
    assert body["status"] == "active" and body["legal_basis"] == "consent"
    assert [h["action"] for h in body["history"]] == ["compliance.processing_record.created"]
    row = (await events(db_session, "compliance.processing_record.created"))[0]
    assert row.category == "configuration" and row.permission == "compliance.manage"
    assert row.target_type == "processing_record" and str(row.target_id) == body["id"]
    path = f"{PR}/{body['id']}"
    resp = await client.patch(
        path,
        json={**REASON, "legal_basis": "legitimate_interest", "retention": None},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["legal_basis"] == "legitimate_interest" and resp.json()["retention"] is None
    upd = (await events(db_session, "compliance.processing_record.updated"))[-1]
    assert upd.target_field == "legal_basis,retention"
    assert upd.before_state == {"legal_basis": "consent", "retention": "24 months"}
    same = await client.patch(path, json={**REASON, "region": "India"}, headers=manager.headers)
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    assert (await client.get(f"{PR}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404

    await _post(client, PR, _record(activity="Mentor payouts", legal_basis="contract"), manager)
    await _post(client, PR, _record(activity="Analytics", status="under_review"), manager)
    page = (await client.get(PR, headers=manager.headers)).json()
    assert [i["activity"] for i in page["items"]] == [
        "Analytics",
        "Interview practice scoring",
        "Mentor payouts",
    ]
    assert page["counts"] == {"active": 2, "under_review": 1, "retired": 0}
    by_basis = await client.get(PR, params={"legal_basis": "contract"}, headers=manager.headers)
    assert [i["activity"] for i in by_basis.json()["items"]] == ["Mentor payouts"]
    found = await client.get(PR, params={"q": "payout"}, headers=manager.headers)
    assert found.json()["total"] == 1


async def test_processing_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    for bad in (
        _record(legal_basis="because"),
        _record(legal_basis=None),
        _record(activity="x"),
        _record(activity="   "),
        _record(purpose="x" * 501),
        _record(status="deleted"),
        {k: v for k, v in _record().items() if k != "reason"},
        _record(id=str(uuid.uuid4())),
        _record(created_at="2026-01-01T00:00:00Z"),
    ):
        body = {k: v for k, v in bad.items() if v is not None or k != "legal_basis"}
        assert (await client.post(PR, json=body, headers=manager.headers)).status_code == 422, bad
    row = await _post(client, PR, _record(), manager)
    for bad in (
        REASON,
        {**REASON, "activity": None},
        {**REASON, "legal_basis": None},
        {**REASON, "status": None},
        {**REASON, "updated_at": "2026-01-01T00:00:00Z"},
    ):
        resp = await client.patch(f"{PR}/{row['id']}", json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad


# ----------------------------------------------------------------- vendors


async def test_vendors(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    today = date.today()
    current = await _post(client, VE, _vendor(), manager)
    assert current["terms_state"] == "current" and current["risk_tier"] == "medium"
    row = (await events(db_session, "compliance.vendor.created"))[0]
    assert row.target_type == "compliance_vendor" and row.permission == "compliance.manage"
    expiring = await _post(
        client,
        VE,
        _vendor(vendor="Email and SMS", terms_expires_on=str(today + timedelta(days=10))),
        manager,
    )
    assert expiring["terms_state"] == "expiring"
    expired = await _post(
        client,
        VE,
        _vendor(
            vendor="KYC", risk_tier="critical", terms_expires_on=str(today - timedelta(days=1))
        ),
        manager,
    )
    assert expired["terms_state"] == "expired"
    none = await _post(client, VE, _vendor(vendor="Payments", terms_expires_on=None), manager)
    assert none["terms_state"] == "none"

    page = (await client.get(VE, headers=manager.headers)).json()
    assert page["counts"] == {
        "active": 4,
        "review_due": 0,
        "terminated": 0,
        "terms_expiring": 1,
        "terms_expired": 1,
        "high_risk": 1,
    }
    for state, wanted in (
        ("expiring", expiring),
        ("expired", expired),
        ("none", none),
        ("current", current),
    ):
        resp = await client.get(VE, params={"terms_state": state}, headers=manager.headers)
        assert [i["id"] for i in resp.json()["items"]] == [wanted["id"]], state
    crit = await client.get(VE, params={"risk_tier": "critical"}, headers=manager.headers)
    assert [i["id"] for i in crit.json()["items"]] == [expired["id"]]

    ended = await client.patch(
        f"{VE}/{expired['id']}", json={**REASON, "status": "terminated"}, headers=manager.headers
    )
    assert ended.status_code == 200 and ended.json()["status"] == "terminated"
    counts = (await client.get(VE, headers=manager.headers)).json()["counts"]
    assert counts["terminated"] == 1 and counts["terms_expired"] == 0 and counts["high_risk"] == 0
    renewed = await client.patch(
        f"{VE}/{expiring['id']}",
        json={**REASON, "terms_expires_on": str(today + timedelta(days=365))},
        headers=manager.headers,
    )
    assert renewed.json()["terms_state"] == "current"
    upd = (await events(db_session, "compliance.vendor.updated"))[-1]
    assert upd.target_field == "terms_expires_on"

    for bad in (
        _vendor(risk_tier="extreme"),
        _vendor(status="gone"),
        _vendor(terms_expires_on="soon"),
        _vendor(vendor="x"),
        _vendor(terms_state="current"),
    ):
        assert (await client.post(VE, json=bad, headers=manager.headers)).status_code == 422, bad
    resp = await client.patch(
        f"{VE}/{current['id']}", json={**REASON, "risk_tier": None}, headers=manager.headers
    )
    assert resp.status_code == 422


# ----------------------------------------------------------------- DPIAs


async def test_dpia_lifecycle(client: AsyncClient, db_session: AsyncSession) -> None:
    author = await _admin(client, db_session, "manager")
    decider = await _admin(client, db_session, "manager", "2")
    author_id = (await user_by_email(db_session, author.email)).id
    decider_id = (await user_by_email(db_session, decider.email)).id
    body = await _post(client, DP, _dpia(), author)
    assert body["status"] == "draft" and body["created_by"]["id"] == str(author_id)
    assert body["reviewer"] is None and body["decided_at"] is None
    created = (await events(db_session, "compliance.dpia.created"))[0]
    assert created.target_type == "dpia" and (created.after_state or {})["summary_length"] > 0
    assert "summary" not in (created.after_state or {})
    path = f"{DP}/{body['id']}"

    async def patch(auth: AdminAuth, **change):
        return await client.patch(path, json={**REASON, **change}, headers=auth.headers)

    early = await patch(decider, status="approved", residual_risk="low")
    assert early.status_code == 409  # still a draft
    assert (await patch(author, status="in_review")).status_code == 200
    own = await patch(author, status="approved", residual_risk="low")
    assert own.status_code == 409 and own.json()["error"]["code"] == "SELF_ACTION"
    for bad in (
        {"status": "approved"},  # no residual risk
        {"status": "approved_with_conditions", "residual_risk": "medium"},  # no conditions
        {"status": "approved", "residual_risk": "low", "conditions": "Only in India"},
        {"status": "approved", "residual_risk": "low", "summary": "Changed"},
        {"status": "approved", "residual_risk": "low", "reviewer_id": str(author_id)},
    ):
        resp = await patch(decider, **bad)
        assert resp.status_code == 422, (bad, resp.text)

    review_on = str(date.today() + timedelta(days=180))
    decided = await patch(
        decider,
        status="approved_with_conditions",
        residual_risk="medium",
        conditions="Human review of every rejection.",
        next_review_on=review_on,
    )
    assert decided.status_code == 200, decided.text
    out = decided.json()
    assert out["status"] == "approved_with_conditions" and out["decided_at"] is not None
    assert out["reviewer"]["id"] == str(decider_id) and out["next_review_on"] == review_on
    assert out["conditions"] == "Human review of every rejection."
    assert out["review_overdue"] is False
    ev = (await events(db_session, "compliance.dpia.decided"))[0]
    assert (ev.before_state or {})["status"] == "in_review"
    assert (ev.after_state or {})["status"] == "approved_with_conditions"
    assert ev.permission == "compliance.manage"

    locked = await patch(author, summary="Sneaky edit")
    assert locked.status_code == 409 and locked.json()["error"]["code"] == "INVALID_STATE"
    assert (await patch(decider, status="rejected")).status_code == 409
    assert (await patch(author, status="draft")).status_code == 422
    later = str(date.today() + timedelta(days=365))
    assert (await patch(author, next_review_on=later)).status_code == 200

    reopened = await patch(author, status="in_review", summary="Re-assessed after model v2.")
    assert reopened.status_code == 200
    out = reopened.json()
    assert out["status"] == "in_review" and out["decided_at"] is None
    assert out["conditions"] is None and out["summary"] == "Re-assessed after model v2."
    rejected = await patch(decider, status="rejected")
    assert rejected.status_code == 200 and rejected.json()["status"] == "rejected"
    actions = [h["action"] for h in rejected.json()["history"]]
    assert actions[0] == "compliance.dpia.decided" and actions.count("compliance.dpia.decided") == 2


async def test_dpia_reviewer_and_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    analyst = await _admin(client, db_session, "analyst")
    plain = await make_user(db_session, "plain@example.com")
    support_id = (await user_by_email(db_session, support.email)).id
    analyst_id = (await user_by_email(db_session, analyst.email)).id
    for reviewer in (plain.id, analyst_id, uuid.uuid4()):
        resp = await client.post(DP, json=_dpia(reviewer_id=str(reviewer)), headers=manager.headers)
        assert resp.status_code == 422, reviewer
    ok = await _post(client, DP, _dpia(reviewer_id=str(support_id), status="in_review"), manager)
    assert ok["reviewer"]["id"] == str(support_id) and ok["status"] == "in_review"
    for bad in (
        _dpia(status="approved"),
        _dpia(risk_level="severe"),
        _dpia(created_by=str(support_id)),
        _dpia(decided_at="2026-01-01T00:00:00Z"),
        _dpia(conditions="Pre-approved"),
        _dpia(summary="x" * 50001),
        _dpia(system_name="x"),
    ):
        assert (await client.post(DP, json=bad, headers=manager.headers)).status_code == 422, bad
    path = f"{DP}/{ok['id']}"
    for bad in (
        REASON,
        {**REASON, "status": None},
        {**REASON, "risk_level": None},
        {**REASON, "reviewer_id": str(plain.id)},
        {**REASON, "created_by": str(support_id)},
        {**REASON, "conditions": "x"},
    ):
        resp = await client.patch(path, json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad


async def test_dpia_filters_and_overdue(client: AsyncClient, db_session: AsyncSession) -> None:
    author = await _admin(client, db_session, "manager")
    decider = await _admin(client, db_session, "manager", "2")
    a = await _post(client, DP, _dpia(system_name="KYC liveness", status="in_review"), author)
    b = await _post(
        client, DP, _dpia(system_name="Dispute arbitrator", risk_level="medium"), author
    )
    resp = await client.patch(
        f"{DP}/{a['id']}",
        json={**REASON, "status": "approved", "residual_risk": "low"},
        headers=decider.headers,
    )
    assert resp.status_code == 200
    row = await fresh(db_session, DpiaAssessment, uuid.UUID(a["id"]))
    row.next_review_on = date.today() - timedelta(days=1)
    await db_session.commit()
    page = (await client.get(DP, headers=author.headers)).json()
    assert page["counts"] == {
        "draft": 1,
        "in_review": 0,
        "approved": 1,
        "approved_with_conditions": 0,
        "rejected": 0,
        "review_overdue": 1,
    }
    item = next(i for i in page["items"] if i["id"] == a["id"])
    assert item["review_overdue"] is True
    overdue = await client.get(DP, params={"review_overdue": "true"}, headers=author.headers)
    assert [i["id"] for i in overdue.json()["items"]] == [a["id"]]
    medium = await client.get(DP, params={"risk_level": "medium"}, headers=author.headers)
    assert [i["id"] for i in medium.json()["items"]] == [b["id"]]
    found = await client.get(DP, params={"q": "kyc"}, headers=author.headers)
    assert [i["id"] for i in found.json()["items"]] == [a["id"]]
    for params in ({"limit": "0"}, {"q": "x" * 101}, {"status": "nope"}):
        assert (await client.get(DP, params=params, headers=author.headers)).status_code == 422
