"""Step 15g (part 2): fraud detections (/admin/fraud-detections) and
security alerts (/admin/security-alerts).

Covers 401 / user-token rejection, permission levels (analyst none;
support reads and reviews detections and reads alerts; manager changes
alerts), the review rules (confirm opens or joins a 15e ``fraud`` case,
false positive closes only, final, self guard), filters and counts,
the refresh-token reuse producers (user and admin; repeats counted on the
open alert; sign-out reuse is not an alert), alert state rules, mass
assignment and the audit row of every write.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.fraud import AlertType, FraudDetection, SecurityAlert
from app.models.moderation import ModerationCase, SeverityLevel
from app.models.organization import OrgRole
from app.services import security_alert_service
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    cookie_header,
    normal_user_headers,
    refresh_from,
)
from app.tests.moderation_helpers import (
    events,
    make_job,
    make_org,
    make_user,
    user_by_email,
)
from app.tests.verification_helpers import USER_PASSWORD, fresh

F = f"{ADMIN}/fraud-detections"
S = f"{ADMIN}/security-alerts"
REASON = {"reason": "Checked device and payment signals"}
LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


async def _detection(
    db: AsyncSession,
    *,
    target_type: str | None = "user",
    target_id: uuid.UUID | None = None,
    score: int = 92,
    threat: str = "synthetic_identity",
    label: str | None = "Cluster of 7 accounts",
    detected_at: datetime | None = None,
) -> FraudDetection:
    d = FraudDetection(
        id=uuid.uuid4(),
        threat_type=threat,
        target_type=target_type if target_id is not None else None,
        target_id=target_id,
        target_label=label,
        risk_score=score,
        signals=["Matching device fingerprint", "Sequential phone numbers"],
        automated_action="flag",
        status="open",
        detected_at=detected_at or datetime.now(UTC),
    )
    db.add(d)
    await db.commit()
    return d


async def _alert(db: AsyncSession, user_id: uuid.UUID | None, **kw) -> SecurityAlert:
    now = datetime.now(UTC)
    a = SecurityAlert(
        id=uuid.uuid4(),
        alert_type=kw.get("alert_type", "refresh_token_reuse"),
        severity=kw.get("severity", "high"),
        summary="A rotated refresh token was used again",
        user_id=user_id,
        ip="203.0.113.7",
        status=kw.get("status", "open"),
        occurrences=1,
        last_seen_at=now,
    )
    db.add(a)
    await db.commit()
    return a


# ----------------------------------------------------------------- 401 / user token

_ID = uuid.uuid4()
ROUTES = [
    ("GET", F, None),
    ("GET", f"{F}/{_ID}", None),
    ("POST", f"{F}/{_ID}/review", {**REASON, "outcome": "confirmed"}),
    ("GET", S, None),
    ("PATCH", f"{S}/{_ID}", {**REASON, "status": "resolved"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    admins = {level: await _admin(client, db_session, level) for level in LEVELS}
    d = await _detection(db_session)
    a = await _alert(db_session, None)
    for level, auth in admins.items():
        expected = 403 if level == "analyst" else 200
        for path in (F, f"{F}/{d.id}", S):
            assert (await client.get(path, headers=auth.headers)).status_code == expected
    review = {**REASON, "outcome": "false_positive"}
    resp = await client.post(f"{F}/{d.id}/review", json=review, headers=admins["analyst"].headers)
    assert resp.status_code == 403
    for level in ("analyst", "support"):
        resp = await client.patch(
            f"{S}/{a.id}", json={**REASON, "status": "resolved"}, headers=admins[level].headers
        )
        assert resp.status_code == 403, level
    resp = await client.patch(
        f"{S}/{a.id}", json={**REASON, "status": "acknowledged"}, headers=admins["manager"].headers
    )
    assert resp.status_code == 200, resp.text


async def test_list_filters_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    target = await make_user(db_session, "ring@example.com")
    high = await _detection(db_session, target_id=target.id, score=95)
    low = await _detection(
        db_session,
        target_type=None,
        score=55,
        threat="credential_stuffing",
        label="Endpoint /api/auth/login",
        detected_at=datetime.now(UTC) - timedelta(hours=2),
    )
    page = (await client.get(F, headers=support.headers)).json()
    assert [i["id"] for i in page["items"]] == [str(high.id), str(low.id)]
    assert page["counts"] == {
        "total": 2,
        "open": 2,
        "high_risk_open": 1,
        "confirmed": 0,
        "false_positive": 0,
    }
    item = page["items"][0]
    assert item["target"] == {
        "type": "user",
        "id": str(target.id),
        "label": "Cluster of 7 accounts",
    }
    assert item["signals"] and item["automated_action"] == "flag"
    assert page["items"][1]["target"] is None

    async def ids(params: dict) -> list[str]:
        resp = await client.get(F, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids({"threat_type": "credential_stuffing"}) == [str(low.id)]
    assert await ids({"min_score": 90}) == [str(high.id)]
    assert await ids({"q": "endpoint"}) == [str(low.id)]
    assert await ids({"q": str(target.id)}) == [str(high.id)]
    assert await ids({"target_id": str(target.id)}) == [str(high.id)]
    for bad in ({"min_score": 101}, {"threat_type": "aliens"}, {"limit": 0}, {"q": "x" * 101}):
        assert (await client.get(F, params=bad, headers=support.headers)).status_code == 422
    assert (await client.get(f"{F}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_confirm_opens_or_joins_a_fraud_case(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    target = await make_user(db_session, "ring@example.com")
    first = await _detection(db_session, target_id=target.id, score=95)
    resp = await client.post(
        f"{F}/{first.id}/review",
        json={**REASON, "outcome": "confirmed", "note": "Same device as 6 other accounts."},
        headers=support.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "resolved" and body["outcome"] == "confirmed"
    assert body["review_note"] == "Same device as 6 other accounts."
    assert body["reviewed_by"]["display_name"]
    case = await fresh(db_session, ModerationCase, uuid.UUID(body["case_id"]))
    assert case.case_type == "fraud" and case.source == "automated_flag"
    assert case.severity == "critical" and case.report_count == 0
    assert case.subject_id == target.id
    row = (await events(db_session, "fraud.detection.reviewed"))[0]
    assert row.category == "moderation" and row.permission == "fraud.review"
    assert row.case_id == case.id and row.reason == REASON["reason"]
    # A second confirmed detection about the same user joins the open case.
    second = await _detection(db_session, target_id=target.id, score=60)
    resp = await client.post(
        f"{F}/{second.id}/review", json={**REASON, "outcome": "confirmed"}, headers=support.headers
    )
    assert resp.json()["case_id"] == str(case.id)
    cases = (await db_session.execute(select(ModerationCase))).scalars().all()
    assert len(cases) == 1
    # Final.
    again = await client.post(
        f"{F}/{first.id}/review",
        json={**REASON, "outcome": "false_positive"},
        headers=support.headers,
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "INVALID_STATE"
    detail = (await client.get(f"{F}/{first.id}", headers=support.headers)).json()
    assert [h["action"] for h in detail["history"]] == ["fraud.detection.reviewed"]


async def test_confirm_without_a_case_target_and_false_positive(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    cluster = await _detection(db_session, target_type=None)
    gone = await make_user(db_session, "gone@example.com")
    gone.deleted_at = datetime.now(UTC)
    await db_session.commit()
    deleted = await _detection(db_session, target_id=gone.id)
    org = await make_org(db_session, "Acme")
    job = await make_job(db_session, org)
    job_detection = await _detection(
        db_session, target_type="job", target_id=job.id, threat="scam_job"
    )
    for d in (cluster, deleted):
        resp = await client.post(
            f"{F}/{d.id}/review", json={**REASON, "outcome": "confirmed"}, headers=support.headers
        )
        assert resp.status_code == 200 and resp.json()["case_id"] is None
    resp = await client.post(
        f"{F}/{job_detection.id}/review",
        json={**REASON, "outcome": "false_positive"},
        headers=support.headers,
    )
    assert resp.status_code == 200
    assert resp.json()["outcome"] == "false_positive" and resp.json()["case_id"] is None
    assert (await db_session.execute(select(ModerationCase))).scalars().first() is None
    counts = (await client.get(F, headers=support.headers)).json()["counts"]
    assert counts["confirmed"] == 2 and counts["false_positive"] == 1 and counts["open"] == 0


async def test_review_self_guard(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    me = await user_by_email(db_session, support.email)
    org = await make_org(db_session, "My Co", members=((me, OrgRole.member),))
    for target_type, target_id in (("user", me.id), ("organization", org.id)):
        d = await _detection(db_session, target_type=target_type, target_id=target_id)
        resp = await client.post(
            f"{F}/{d.id}/review",
            json={**REASON, "outcome": "false_positive"},
            headers=support.headers,
        )
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"


@pytest.mark.parametrize(
    "body",
    [
        {**REASON, "outcome": "confirmed", "risk_score": 1},
        {**REASON, "outcome": "confirmed", "signals": []},
        {**REASON, "outcome": "confirmed", "case_id": str(uuid.uuid4())},
        {**REASON, "outcome": "confirmed", "status": "open"},
        {**REASON, "outcome": "confirmed", "reviewed_by": str(uuid.uuid4())},
        {**REASON, "outcome": "mitigated"},
        {"outcome": "confirmed"},
        {**REASON, "outcome": "confirmed", "note": "n" * 4001},
    ],
)
async def test_review_rejects_server_fields(
    client: AsyncClient, db_session: AsyncSession, body: dict
) -> None:
    support = await _admin(client, db_session, "support")
    d = await _detection(db_session)
    resp = await client.post(f"{F}/{d.id}/review", json=body, headers=support.headers)
    assert resp.status_code == 422
    assert (await fresh(db_session, FraudDetection, d.id)).status == "open"


async def _register(client: AsyncClient, db: AsyncSession, email: str) -> dict:
    await make_user(db, email)
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": USER_PASSWORD})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_user_refresh_reuse_raises_one_counted_alert(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    tokens = await _register(client, db_session, "victim@example.com")
    old = tokens["refresh_token"]
    resp = await client.post("/api/v1/auth/refresh", json={"refresh_token": old})
    assert resp.status_code == 200
    for _ in range(2):
        reuse = await client.post("/api/v1/auth/refresh", json={"refresh_token": old})
        assert reuse.status_code == 401 and reuse.json()["error"]["code"] == "TOKEN_REUSED"
    alert = (await db_session.execute(select(SecurityAlert))).scalar_one()
    victim = await user_by_email(db_session, "victim@example.com")
    assert alert.alert_type == "refresh_token_reuse" and alert.user_id == victim.id
    assert alert.severity == "high" and alert.status == "open" and alert.occurrences == 2
    assert alert.ip is not None
    # Raising an alert is not an admin action.
    assert await events(db_session, "security.alert.updated") == []
    support = await _admin(client, db_session, "support")
    page = (await client.get(S, headers=support.headers)).json()
    assert page["total"] == 1 and page["items"][0]["user"]["email"] == "victim@example.com"
    assert page["counts"] == {"total": 1, "open": 1, "acknowledged": 0, "critical_active": 0}


async def test_signed_out_token_is_not_an_alert(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    tokens = await _register(client, db_session, "leaver@example.com")
    out = await client.post("/api/v1/auth/logout", json={"refresh_token": tokens["refresh_token"]})
    assert out.status_code == 204
    await client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert (await db_session.execute(select(SecurityAlert))).scalars().first() is None


async def test_admin_refresh_reuse_raises_a_critical_alert(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await _admin(client, db_session, "support")
    first = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert first.status_code == 200 and refresh_from(first)
    reuse = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert reuse.status_code == 401
    alert = (await db_session.execute(select(SecurityAlert))).scalar_one()
    assert alert.alert_type == "admin_refresh_token_reuse" and alert.severity == "critical"
    assert alert.user_id == (await user_by_email(db_session, auth.email)).id


async def test_alert_updates(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    user = await make_user(db_session, "victim@example.com")
    a = await _alert(db_session, user.id, severity="critical")
    other = await _alert(db_session, None, alert_type="brute_force", severity="medium")
    page = (await client.get(S, params={"active_only": True}, headers=manager.headers)).json()
    assert page["counts"]["critical_active"] == 1 and page["total"] == 2
    filtered = (
        await client.get(S, params={"user_id": str(user.id)}, headers=manager.headers)
    ).json()
    assert [i["id"] for i in filtered["items"]] == [str(a.id)]
    resp = await client.patch(
        f"{S}/{a.id}", json={**REASON, "status": "acknowledged"}, headers=manager.headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "acknowledged" and resp.json()["resolved_at"] is None
    resp = await client.patch(
        f"{S}/{a.id}", json={**REASON, "status": "acknowledged"}, headers=manager.headers
    )
    assert resp.status_code == 409
    resp = await client.patch(
        f"{S}/{a.id}", json={**REASON, "status": "resolved"}, headers=manager.headers
    )
    body = resp.json()
    assert body["status"] == "resolved" and body["resolved_by"] and body["resolved_at"]
    assert body["status_reason"] == REASON["reason"]
    resp = await client.patch(
        f"{S}/{a.id}", json={**REASON, "status": "false_positive"}, headers=manager.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    rows = await events(db_session, "security.alert.updated")
    assert [(r.after_state or {}).get("status") for r in rows] == ["acknowledged", "resolved"]
    assert rows[0].category == "security" and rows[0].permission == "security_alerts.manage"
    for bad in (
        {**REASON, "status": "open"},
        {**REASON, "status": "resolved", "occurrences": 0},
        {**REASON, "status": "resolved", "severity": "low"},
        {"status": "resolved"},
    ):
        resp = await client.patch(f"{S}/{other.id}", json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    assert (
        await client.patch(
            f"{S}/{uuid.uuid4()}", json={**REASON, "status": "resolved"}, headers=manager.headers
        )
    ).status_code == 404
    for param, value in (("status", "closed"), ("severity", "extreme"), ("limit", "101")):
        assert (
            await client.get(S, params={param: value}, headers=manager.headers)
        ).status_code == 422


async def test_alert_about_myself_is_self_action(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    me = await user_by_email(db_session, manager.email)
    a = await _alert(db_session, me.id)
    resp = await client.patch(
        f"{S}/{a.id}", json={**REASON, "status": "resolved"}, headers=manager.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"


async def test_new_occurrence_after_resolution_opens_a_new_alert(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await make_user(db_session, "victim@example.com")
    resolved = await _alert(db_session, user.id, status="resolved")
    await security_alert_service.raise_alert(
        db_session,
        AlertType.refresh_token_reuse,
        severity=SeverityLevel.high,
        summary="again",
        user_id=user.id,
        ip="2001:db8::1",
    )
    await db_session.commit()
    rows = (
        (await db_session.execute(select(SecurityAlert).order_by(SecurityAlert.created_at)))
        .scalars()
        .all()
    )
    assert len(rows) == 2 and rows[0].id == resolved.id and rows[1].status == "open"
