"""Step 15i: consent notices (/admin/consents) and decisions (/consents).

Admin side: 401 / user-token rejection, levels (analyst reads, manager
writes), drafting, validation and mass assignment, publishing (needs a
body; retires the previous active version with two audit rows), an active
notice being immutable, retired being final, mark-audited, version
clashes, the computed opt-in figures and the audit row of every write.

User side: 401 (no token, admin token), only active notices are listed or
decidable, decisions are append-only (repeat = no new row), IP and user
agent come from the request (a body field is a 422), one user never sees
another's decision, the rate limit, and decisions are not audited.
"""

import uuid
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditEvent
from app.models.consent import ConsentRecord, UserConsent
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, make_user
from app.tests.verification_helpers import fresh, user_headers

AC = f"{ADMIN}/consents"
UC = "/api/v1/consents"
REASON = {"reason": "Legal approved the new wording"}
BODY = "We use your email address to send product updates. You can withdraw at any time."


async def _admin(client: AsyncClient, db: AsyncSession, level: str = "manager") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


async def _draft(client, auth: AdminAuth, **extra) -> dict:
    body = {
        **REASON,
        "key": "marketing_emails",
        "title": "Marketing emails",
        "version": "1.0",
        "body": BODY,
        **extra,
    }
    resp = await client.post(AC, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _publish(client, auth: AdminAuth, record_id: str) -> dict:
    resp = await client.patch(
        f"{AC}/{record_id}", json={**REASON, "status": "active"}, headers=auth.headers
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _active(client, auth: AdminAuth, **extra) -> dict:
    return await _publish(client, auth, (await _draft(client, auth, **extra))["id"])


# ----------------------------------------------------------------- 401


_ID = uuid.uuid4()
ADMIN_ROUTES = [
    ("GET", AC, None),
    ("POST", AC, {**REASON, "key": "k_one", "title": "Title", "version": "1"}),
    ("GET", f"{AC}/{_ID}", None),
    ("PATCH", f"{AC}/{_ID}", {**REASON, "title": "New title"}),
]
USER_ROUTES = [("GET", UC, None), ("POST", f"{UC}/{_ID}", {"accepted": True})]


@pytest.mark.parametrize(("method", "path", "body"), ADMIN_ROUTES)
async def test_admin_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


@pytest.mark.parametrize(("method", "path", "body"), USER_ROUTES)
async def test_user_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    admin = await _admin(client, db_session, "support")
    assert (await client.request(method, path, json=body, headers=admin.headers)).status_code == 401


# ----------------------------------------------------------------- admin


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    admins = {lvl: await _admin(client, db_session, lvl) for lvl in ("analyst", "support")}
    manager = await _admin(client, db_session, "manager")
    record = await _draft(client, manager)
    for auth in admins.values():
        assert (await client.get(AC, headers=auth.headers)).status_code == 200
        assert (await client.get(f"{AC}/{record['id']}", headers=auth.headers)).status_code == 200
        body = {**REASON, "key": "other_key", "title": "Other", "version": "1"}
        assert (await client.post(AC, json=body, headers=auth.headers)).status_code == 403
        resp = await client.patch(
            f"{AC}/{record['id']}", json={**REASON, "title": "Changed"}, headers=auth.headers
        )
        assert resp.status_code == 403
    assert (await fresh(db_session, ConsentRecord, uuid.UUID(record["id"]))).title == (
        "Marketing emails"
    )


async def test_draft_and_read(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session)
    body = await _draft(client, manager, language="hi")
    assert body["status"] == "draft" and body["published_at"] is None
    assert body["language"] == "hi" and body["body"] == BODY
    assert body["stats"] == {"accepted": 0, "withdrawn": 0, "decided": 0, "opt_in_rate": None}
    row = (await events(db_session, "consent.record.created"))[0]
    assert row.category == "configuration" and row.permission == "consent.manage"
    assert row.target_type == "consent_record" and str(row.target_id) == body["id"]
    assert (row.after_state or {})["body_length"] == len(BODY) and "body" not in (
        row.after_state or {}
    )
    assert (await client.get(f"{AC}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404


async def test_create_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session)
    good = {**REASON, "key": "marketing_emails", "title": "Marketing", "version": "1.0"}
    for bad in (
        {**good, "key": "Marketing Emails"},
        {**good, "key": "x"},
        {**good, "version": "v 1"},
        {**good, "language": "english"},
        {**good, "title": "ab"},
        {**good, "body": "x" * 50001},
        {k: v for k, v in good.items() if k != "reason"},
        {**good, "status": "active"},
        {**good, "published_at": "2026-01-01T00:00:00Z"},
        {**good, "last_audited_at": "2026-01-01T00:00:00Z"},
        {**good, "opt_in_rate": 99},
    ):
        resp = await client.post(AC, json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad
    assert await db_session.scalar(select(func.count()).select_from(ConsentRecord)) == 0
    await _draft(client, manager)
    clash = await client.post(
        AC, json={**good, "title": "Marketing again"}, headers=manager.headers
    )
    assert clash.status_code == 409 and clash.json()["error"]["code"] == "VERSION_EXISTS"
    # Same version in another language is a different notice.
    await _draft(client, manager, language="bn")


async def test_publish_lifecycle(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session)
    empty = await _draft(client, manager, version="0.9", body=None)
    resp = await client.patch(
        f"{AC}/{empty['id']}", json={**REASON, "status": "active"}, headers=manager.headers
    )
    assert resp.status_code == 422  # no text yet

    v1 = await _active(client, manager)
    assert v1["status"] == "active" and v1["published_at"] is not None
    path = f"{AC}/{v1['id']}"
    for change in ({"title": "Reworded"}, {"body": "Different text"}, {"version": "1.1"}):
        resp = await client.patch(path, json={**REASON, **change}, headers=manager.headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    again = await client.patch(path, json={**REASON, "status": "active"}, headers=manager.headers)
    assert again.status_code == 409

    audited = await client.patch(
        path, json={**REASON, "mark_audited": True}, headers=manager.headers
    )
    assert audited.status_code == 200 and audited.json()["last_audited_at"] is not None
    draft_audit = await client.patch(
        f"{AC}/{empty['id']}", json={**REASON, "mark_audited": True}, headers=manager.headers
    )
    assert draft_audit.status_code == 409

    v2 = await _draft(client, manager, version="2.0", body=BODY + " Now also SMS.")
    edited = await client.patch(
        f"{AC}/{v2['id']}", json={**REASON, "title": "Marketing messages"}, headers=manager.headers
    )
    assert edited.status_code == 200 and edited.json()["title"] == "Marketing messages"
    published = await _publish(client, manager, v2["id"])
    assert published["status"] == "active"
    old = (await client.get(path, headers=manager.headers)).json()
    assert old["status"] == "retired"
    updates = await events(db_session, "consent.record.updated")
    assert [str(e.target_id) for e in updates[-2:]] == [v2["id"], v1["id"]]
    assert (updates[-2].after_state or {})["superseded_id"] == v1["id"]
    assert updates[-1].after_state == {"status": "retired", "superseded_by": v2["id"]}

    for change in ({"status": "active"}, {"title": "Back again"}, {"status": "retired"}):
        resp = await client.patch(path, json={**REASON, **change}, headers=manager.headers)
        assert resp.status_code == 409, change

    page = (
        await client.get(AC, params={"key": "marketing_emails"}, headers=manager.headers)
    ).json()
    assert page["total"] == 3
    assert [i["status"] for i in page["items"]] == ["active", "retired", "draft"]
    active = (await client.get(AC, params={"status": "active"}, headers=manager.headers)).json()
    assert [i["id"] for i in active["items"]] == [v2["id"]]


async def test_update_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session)
    draft = await _draft(client, manager)
    path = f"{AC}/{draft['id']}"
    for body in (
        REASON,
        {**REASON, "status": "draft"},
        {**REASON, "mark_audited": False},
        {**REASON, "title": None},
        {**REASON, "published_at": "2026-01-01T00:00:00Z"},
        {**REASON, "key": "Bad Key"},
    ):
        resp = await client.patch(path, json=body, headers=manager.headers)
        assert resp.status_code == 422, body
    same = await client.patch(
        path, json={**REASON, "title": "Marketing emails"}, headers=manager.headers
    )
    assert same.status_code == 409
    other = await _draft(client, manager, version="2.0")
    clash = await client.patch(
        f"{AC}/{other['id']}", json={**REASON, "version": "1.0"}, headers=manager.headers
    )
    assert clash.status_code == 409 and clash.json()["error"]["code"] == "VERSION_EXISTS"
    retired = await client.patch(
        path, json={**REASON, "status": "retired"}, headers=manager.headers
    )
    assert retired.status_code == 200 and retired.json()["status"] == "retired"


# ----------------------------------------------------------------- user side


async def test_user_decisions(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session)
    notice = await _active(client, manager)
    draft = await _draft(client, manager, key="ai_recording", title="AI recording")
    await make_user(db_session, "asha@example.com")
    await make_user(db_session, "ravi@example.com")
    asha = {**(await user_headers(client, "asha@example.com")), "user-agent": "Forma-Test/1.0"}
    ravi = await user_headers(client, "ravi@example.com")

    listed = (await client.get(UC, headers=asha)).json()["items"]
    assert [i["id"] for i in listed] == [notice["id"]]
    assert listed[0]["decision"] is None and listed[0]["body"] == BODY

    path = f"{UC}/{notice['id']}"
    resp = await client.post(path, json={"accepted": True}, headers=asha)
    assert resp.status_code == 200, resp.text
    assert resp.json()["decision"]["accepted"] is True
    assert (await client.post(path, json={"accepted": True}, headers=asha)).status_code == 200
    rows = list((await db_session.execute(select(UserConsent))).scalars())
    assert len(rows) == 1  # repeating the same decision adds nothing
    assert rows[0].user_agent == "Forma-Test/1.0" and rows[0].ip

    withdrawn = await client.post(path, json={"accepted": False}, headers=asha)
    assert withdrawn.json()["decision"]["accepted"] is False
    assert await db_session.scalar(select(func.count()).select_from(UserConsent)) == 2
    await client.post(path, json={"accepted": True}, headers=ravi)

    # Ravi's list shows his own decision only.
    mine = (await client.get(UC, headers=ravi)).json()["items"][0]
    assert mine["decision"]["accepted"] is True
    detail = (await client.get(f"{AC}/{notice['id']}", headers=manager.headers)).json()
    assert detail["stats"] == {
        "accepted": 1,
        "withdrawn": 1,
        "decided": 2,
        "opt_in_rate": str(Decimal("50.00")),
    }

    for bad in (
        {"accepted": "maybe"},
        {},
        {"accepted": True, "ip": "1.2.3.4"},
        {"accepted": True, "user_agent": "spoofed"},
        {"accepted": True, "user_id": str(uuid.uuid4())},
    ):
        assert (await client.post(path, json=bad, headers=asha)).status_code == 422, bad
    for missing in (draft["id"], str(uuid.uuid4())):
        resp = await client.post(f"{UC}/{missing}", json={"accepted": True}, headers=asha)
        assert resp.status_code == 404
    audited = await db_session.scalar(
        select(func.count())
        .select_from(AuditEvent)
        .where(AuditEvent.target_id == uuid.UUID(notice["id"]))
    )
    assert audited == 2  # created + published; user decisions are not audited


async def test_new_version_needs_a_new_decision(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session)
    v1 = await _active(client, manager)
    await make_user(db_session, "asha@example.com")
    headers = await user_headers(client, "asha@example.com")
    await client.post(f"{UC}/{v1['id']}", json={"accepted": True}, headers=headers)
    v2 = await _active(client, manager, version="2.0")
    items = (await client.get(UC, headers=headers)).json()["items"]
    assert [(i["id"], i["decision"]) for i in items] == [(v2["id"], None)]
    resp = await client.post(f"{UC}/{v1['id']}", json={"accepted": False}, headers=headers)
    assert resp.status_code == 404  # retired
    other_lang = await _active(client, manager, language="hi", version="2.0")
    hindi = (await client.get(UC, params={"language": "hi"}, headers=headers)).json()["items"]
    assert [i["id"] for i in hindi] == [other_lang["id"]]
    assert (await client.get(UC, params={"language": "Hindi"}, headers=headers)).status_code == 422


async def test_decision_rate_limit(
    client: AsyncClient, db_session: AsyncSession, settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = await _admin(client, db_session)
    notice = await _active(client, manager)
    await make_user(db_session, "asha@example.com")
    headers = await user_headers(client, "asha@example.com")
    monkeypatch.setattr(settings, "CONSENT_CHANGE_LIMIT", 2)
    path = f"{UC}/{notice['id']}"
    for accepted in (True, False):
        assert (
            await client.post(path, json={"accepted": accepted}, headers=headers)
        ).status_code == 200
    assert (await client.post(path, json={"accepted": True}, headers=headers)).status_code == 429
