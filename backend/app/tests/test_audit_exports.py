"""Step 15b: audit CSV exports with maker/checker approval.

Request (manager+) -> approve/deny (a different super_admin) -> download
(only the requester, while ready). Covers validation, mass assignment, IDOR,
self-approval, expiry, failure handling and the CSV itself.
"""

import csv
import io
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException
from app.models.audit import AuditEvent, AuditExportRequest
from app.models.file import File
from app.services import audit_export_service
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)

EXPORTS = f"{ADMIN}/audit/exports"


class FakeStorage:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.fail = False

    async def put(self, key: str, data: bytes, mime: str) -> None:
        if self.fail:
            raise AppException("STORAGE_UNAVAILABLE", "down", 503)
        self.objects[key] = data

    async def sign_download(self, key: str, name: str, mime: str, ttl: int, **_kw) -> str:
        return f"https://storage.test/{key}?ttl={ttl}"


@pytest.fixture
def storage(monkeypatch: pytest.MonkeyPatch) -> FakeStorage:
    fake = FakeStorage()
    monkeypatch.setattr(audit_export_service, "get_storage", lambda: fake)
    return fake


def _scope(**extra) -> dict:
    now = datetime.now(UTC)
    return {
        "from": (now - timedelta(days=1)).isoformat(),
        "to": (now + timedelta(hours=1)).isoformat(),
        **extra,
    }


def _body(**extra) -> dict:
    return {"scope": _scope(), "purpose": "Quarterly access review for SOC 2", **extra}


async def _people(client: AsyncClient, db: AsyncSession) -> dict[str, AdminAuth]:
    return {
        "manager": await admin_with_session(client, db, "manager@example.com", "manager"),
        "boss": await admin_with_session(client, db, "boss@example.com", "super_admin"),
        "boss2": await admin_with_session(client, db, "boss2@example.com", "super_admin"),
        "manager2": await admin_with_session(client, db, "manager2@example.com", "manager"),
    }


async def _request(client: AsyncClient, auth: AdminAuth, **extra) -> dict:
    resp = await client.post(EXPORTS, json=_body(**extra), headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _actions(db: AsyncSession) -> list[str]:
    rows = await db.execute(select(AuditEvent.action).order_by(AuditEvent.id))
    return list(rows.scalars())


async def test_full_flow_request_approve_download(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    export = await _request(client, p["manager"])
    assert export["status"] == "pending" and export["format"] == "csv"
    assert export["requester_name"] == "Manager" and export["approver_id"] is None
    assert export["can_decide"] is False and export["can_download"] is False
    assert datetime.fromisoformat(export["scope"]["to"]) <= datetime.now(UTC)  # clamped

    listed = (await client.get(EXPORTS, headers=p["boss"].headers)).json()
    [row] = listed["items"]
    assert row["id"] == export["id"] and row["can_decide"] is True

    resp = await client.post(
        f"{EXPORTS}/{export['id']}/approve",
        json={"note": "ok for audit"},
        headers=p["boss"].headers,
    )
    assert resp.status_code == 200, resp.text
    ready = resp.json()
    assert ready["status"] == "ready" and ready["approver_name"] == "Boss"
    assert ready["decision_note"] == "ok for audit" and ready["decided_at"]
    # 4 admins x 2 sign-in rows. ``to`` was clamped to the request time, so
    # the request/approval rows written afterwards are not in this export.
    assert ready["row_count"] == 8
    assert ready["expires_at"] and ready["can_decide"] is False

    [(key, data)] = storage.objects.items()
    assert key.startswith(f"admin/audit-exports/{export['id']}/") and key.endswith(".csv")
    rows = list(csv.reader(io.StringIO(data.decode())))
    assert rows[0] == list(audit_export_service.CSV_COLUMNS)
    assert len(rows) == 9
    assert rows[-1][6] == "admin.session.login"

    stored = await db_session.get(AuditExportRequest, uuid.UUID(export["id"]))
    assert stored is not None and stored.file_id is not None
    file = await db_session.get(File, stored.file_id)
    assert file is not None and file.owner_org_id is None
    assert file.upload_status == "ready" and file.byte_size == len(data)

    # Only the requester can download; others get 404 (no existence hint).
    for other in ("boss", "boss2", "manager2"):
        resp = await client.get(f"{EXPORTS}/{export['id']}/download", headers=p[other].headers)
        assert resp.status_code == 404, other
    mine = (await client.get(EXPORTS, headers=p["manager"].headers)).json()["items"][0]
    assert mine["can_download"] is True
    resp = await client.get(f"{EXPORTS}/{export['id']}/download", headers=p["manager"].headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["url"].startswith(f"https://storage.test/{key}")
    assert resp.json()["expires_in"] == 300

    assert (await _actions(db_session))[-3:] == [
        "audit.export.requested",
        "audit.export.approved",
        "audit.export.downloaded",
    ]
    downloaded = (
        await db_session.execute(
            select(AuditEvent).where(AuditEvent.action == "audit.export.downloaded")
        )
    ).scalar_one()
    assert downloaded.category == "sensitive_access"
    assert str(downloaded.target_id) == export["id"]


async def test_requester_can_never_decide_own_request(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    export = await _request(client, p["boss"])
    assert export["can_decide"] is False
    for action, body in (("approve", {}), ("deny", {"reason": "changed my mind"})):
        resp = await client.post(
            f"{EXPORTS}/{export['id']}/{action}", json=body, headers=p["boss"].headers
        )
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
    other = await client.post(
        f"{EXPORTS}/{export['id']}/approve", json={}, headers=p["boss2"].headers
    )
    assert other.status_code == 200 and other.json()["status"] == "ready"


async def test_deny_needs_a_reason_and_decisions_are_final(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    export = await _request(client, p["manager"])
    url = f"{EXPORTS}/{export['id']}"
    for body in ({}, {"reason": "no"}, {"reason": "x" * 501}):
        resp = await client.post(f"{url}/deny", json=body, headers=p["boss"].headers)
        assert resp.status_code == 422, body
    resp = await client.post(f"{url}/deny", json={"reason": "Too broad"}, headers=p["boss"].headers)
    assert resp.status_code == 200
    assert resp.json()["status"] == "denied" and resp.json()["decision_note"] == "Too broad"
    for action, body in (("approve", {}), ("deny", {"reason": "again please"})):
        resp = await client.post(f"{url}/{action}", json=body, headers=p["boss2"].headers)
        assert resp.status_code == 409 and resp.json()["error"]["code"] == "EXPORT_NOT_PENDING"
    resp = await client.get(f"{url}/download", headers=p["manager"].headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "EXPORT_NOT_READY"
    denied = (
        await db_session.execute(
            select(AuditEvent).where(AuditEvent.action == "audit.export.denied")
        )
    ).scalar_one()
    assert denied.reason == "Too broad" and denied.before_state == {"status": "pending"}
    assert storage.objects == {}


async def test_unknown_export_is_404(client: AsyncClient, db_session: AsyncSession) -> None:
    sup = await admin_with_session(client, db_session, "boss@example.com", "super_admin")
    missing = uuid.uuid4()
    for method, path, body in (
        ("POST", f"{EXPORTS}/{missing}/approve", {}),
        ("POST", f"{EXPORTS}/{missing}/deny", {"reason": "not found"}),
        ("GET", f"{EXPORTS}/{missing}/download", None),
    ):
        resp = await client.request(method, path, json=body, headers=sup.headers)
        assert resp.status_code == 404, path
    resp = await client.get(f"{EXPORTS}/not-a-uuid/download", headers=sup.headers)
    assert resp.status_code == 422


@pytest.mark.parametrize(
    "field",
    [
        {"status": "ready"},
        {"requester_id": str(uuid.uuid4())},
        {"approver_id": str(uuid.uuid4())},
        {"file_id": str(uuid.uuid4())},
        {"row_count": 1},
        {"expires_at": "2030-01-01T00:00:00Z"},
        {"decided_at": "2030-01-01T00:00:00Z"},
        {"id": str(uuid.uuid4())},
        {"format": "pdf"},
    ],
)
async def test_server_controlled_fields_are_rejected(
    client: AsyncClient, db_session: AsyncSession, field: dict
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    resp = await client.post(EXPORTS, json=_body(**field), headers=auth.headers)
    assert resp.status_code == 422, field
    assert (await db_session.execute(select(AuditExportRequest))).first() is None


async def test_approve_body_is_strict(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    export = await _request(client, p["manager"])
    for body in ({"status": "ready"}, {"approver_id": str(uuid.uuid4())}, {"note": "x" * 501}):
        resp = await client.post(
            f"{EXPORTS}/{export['id']}/approve", json=body, headers=p["boss"].headers
        )
        assert resp.status_code == 422, body


async def test_request_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    now = datetime.now(UTC)
    bad_bodies = [
        {"scope": _scope(), "purpose": "short"},
        {"scope": _scope(), "purpose": "   padded    "},
        {"scope": _scope(), "purpose": "x" * 501},
        {"scope": {"to": now.isoformat()}, "purpose": "A long enough purpose"},
        {"scope": _scope(unknown="x"), "purpose": "A long enough purpose"},
        {"scope": _scope(category="gossip"), "purpose": "A long enough purpose"},
        {"scope": _scope(actor_id="nope"), "purpose": "A long enough purpose"},
        {"scope": _scope(q="x" * 101), "purpose": "A long enough purpose"},
        {"purpose": "A long enough purpose"},
    ]
    for body in bad_bodies:
        resp = await client.post(EXPORTS, json=body, headers=auth.headers)
        assert resp.status_code == 422, body
    windows = [
        {"from": (now - timedelta(days=100)).isoformat(), "to": now.isoformat()},
        {
            "from": (now + timedelta(hours=1)).isoformat(),
            "to": (now + timedelta(hours=2)).isoformat(),
        },
        {"from": now.isoformat(), "to": (now - timedelta(days=1)).isoformat()},
    ]
    for scope in windows:
        resp = await client.post(
            EXPORTS,
            json={"scope": scope, "purpose": "A long enough purpose"},
            headers=auth.headers,
        )
        assert resp.status_code == 422, scope
        assert resp.json()["error"]["code"] == "VALIDATION_ERROR"


async def test_row_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    monkeypatch.setattr(settings, "AUDIT_EXPORT_MAX_ROWS", 1)
    resp = await client.post(EXPORTS, json=_body(), headers=auth.headers)
    assert resp.status_code == 422
    assert resp.json()["error"]["details"] == {"field": "scope", "rows": 2, "max_rows": 1}
    narrow = _body()
    narrow["scope"]["action"] = "admin.session.login"
    assert (await client.post(EXPORTS, json=narrow, headers=auth.headers)).status_code == 201


async def test_scope_filters_apply_to_the_csv(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    body = _body()
    body["scope"]["category"] = "security"
    body["scope"]["actor_id"] = (await client.get(f"{ADMIN}/me", headers=p["boss"].headers)).json()[
        "id"
    ]
    resp = await client.post(EXPORTS, json=body, headers=p["manager"].headers)
    assert resp.status_code == 201, resp.text
    assert resp.json()["scope"]["category"] == "security"
    export = resp.json()
    ready = await client.post(
        f"{EXPORTS}/{export['id']}/approve", json={}, headers=p["boss2"].headers
    )
    assert ready.json()["row_count"] == 2  # boss: enrolled + login
    [data] = storage.objects.values()
    rows = list(csv.DictReader(io.StringIO(data.decode())))
    assert {r["actor_id"] for r in rows} == {body["scope"]["actor_id"]}
    assert {r["category"] for r in rows} == {"security"}


async def test_csv_neutralises_spreadsheet_formulas(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    first = await _request(client, p["manager"], purpose='=HYPERLINK("http://evil.test","x")')
    await client.post(
        f"{EXPORTS}/{first['id']}/deny", json={"reason": "@SUM(1+1) bad"}, headers=p["boss"].headers
    )
    second = await _request(client, p["manager"])
    await client.post(f"{EXPORTS}/{second['id']}/approve", json={}, headers=p["boss"].headers)
    [data] = storage.objects.values()
    rows = list(csv.DictReader(io.StringIO(data.decode())))
    reasons = {r["reason"] for r in rows if r["reason"]}
    assert '\'=HYPERLINK("http://evil.test","x")' in reasons
    assert "'@SUM(1+1) bad" in reasons
    for row in rows:
        for value in row.values():
            assert not value.startswith(("=", "+", "-", "@")), value


async def test_expired_export_cannot_be_downloaded(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    export = await _request(client, p["manager"])
    await client.post(f"{EXPORTS}/{export['id']}/approve", json={}, headers=p["boss"].headers)
    await db_session.execute(
        update(AuditExportRequest)
        .where(AuditExportRequest.id == uuid.UUID(export["id"]))
        .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
    )
    await db_session.commit()
    resp = await client.get(f"{EXPORTS}/{export['id']}/download", headers=p["manager"].headers)
    assert resp.status_code == 410 and resp.json()["error"]["code"] == "EXPORT_EXPIRED"
    row = (
        await db_session.execute(
            select(AuditExportRequest).execution_options(populate_existing=True)
        )
    ).scalar_one()
    assert row.status == "expired"
    file = (
        await db_session.execute(
            select(File).where(File.id == row.file_id).execution_options(populate_existing=True)
        )
    ).scalar_one()
    assert file.deleted_at is not None  # the file job purges the object later
    listed = (await client.get(EXPORTS, headers=p["manager"].headers)).json()["items"][0]
    assert listed["status"] == "expired" and listed["can_download"] is False


async def test_storage_failure_ends_as_failed(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    export = await _request(client, p["manager"])
    storage.fail = True
    resp = await client.post(
        f"{EXPORTS}/{export['id']}/approve", json={}, headers=p["boss"].headers
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "failed" and resp.json()["approver_id"]
    assert (await db_session.execute(select(File))).first() is None
    resp = await client.get(f"{EXPORTS}/{export['id']}/download", headers=p["manager"].headers)
    assert resp.status_code == 409


async def test_list_filters(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    a = await _request(client, p["manager"])
    b = await _request(client, p["manager2"])
    await client.post(
        f"{EXPORTS}/{a['id']}/deny", json={"reason": "Too broad"}, headers=p["boss"].headers
    )

    async def ids(auth: AdminAuth, **params) -> list[str]:
        resp = await client.get(EXPORTS, params=params, headers=auth.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert set(await ids(p["manager"])) == {a["id"], b["id"]}
    assert await ids(p["manager"], mine="true") == [a["id"]]
    assert await ids(p["boss"], status="pending") == [b["id"]]
    assert await ids(p["boss"], status="denied") == [a["id"]]
    for params in ({"status": "lost"}, {"limit": 101}, {"offset": -1}):
        resp = await client.get(EXPORTS, params=params, headers=p["boss"].headers)
        assert resp.status_code == 422, params


async def test_export_rate_limits(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage, monkeypatch, settings
) -> None:
    p = await _people(client, db_session)
    monkeypatch.setattr(settings, "AUDIT_EXPORT_REQUEST_LIMIT", 1)
    monkeypatch.setattr(settings, "AUDIT_EXPORT_DOWNLOAD_LIMIT", 1)
    monkeypatch.setattr(settings, "AUDIT_EXPORT_DECISION_LIMIT", 1)
    export = await _request(client, p["manager"])
    again = await client.post(EXPORTS, json=_body(), headers=p["manager"].headers)
    assert again.status_code == 429
    other = await _request(client, p["manager2"])
    await client.post(f"{EXPORTS}/{export['id']}/approve", json={}, headers=p["boss"].headers)
    limited = await client.post(
        f"{EXPORTS}/{other['id']}/approve", json={}, headers=p["boss"].headers
    )
    assert limited.status_code == 429
    url = f"{EXPORTS}/{export['id']}/download"
    assert (await client.get(url, headers=p["manager"].headers)).status_code == 200
    assert (await client.get(url, headers=p["manager"].headers)).status_code == 429


async def test_user_file_api_never_serves_the_export(
    client: AsyncClient, db_session: AsyncSession, storage: FakeStorage
) -> None:
    p = await _people(client, db_session)
    export = await _request(client, p["manager"])
    await client.post(f"{EXPORTS}/{export['id']}/approve", json={}, headers=p["boss"].headers)
    file = (await db_session.execute(select(File))).scalar_one()
    user = await normal_user_headers(client, db_session, "founder@example.com")
    assert (await client.get(f"/api/v1/files/{file.id}", headers=user)).status_code == 404
    mine = await client.get("/api/v1/users/me/files", headers=user)
    assert mine.status_code == 200 and mine.json()["total"] == 0
