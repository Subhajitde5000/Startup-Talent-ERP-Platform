"""Step 15m: integrations (/admin/integrations/...).

Covers 401 / user-token rejection on every route; levels (analysts and
support read, managers write); providers (key rules and uniqueness, the
computed rotation state, the fallback rule on create and on update,
filters and counts, webhook count); webhook endpoints (the provider must
exist, path rules and uniqueness, the provider is fixed, ``secret_ref`` is
write-only and redacted in the audit log, delivery figures, average
delivery rate); validation and mass assignment (every server-owned field
and the fixed keys are a 422); nothing-changed 409; 404; and the audit row
of every write.
"""

import uuid
from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.integrations import IntegrationProvider, WebhookEndpoint
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events

INT = f"{ADMIN}/integrations"
PR = f"{INT}/providers"
WH = f"{INT}/webhooks"
REASON = {"reason": "Integration register update"}


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _in_days(days: int) -> str:
    return str(date.today() + timedelta(days=days))


def _provider(**extra: Any) -> dict:
    return {
        **REASON,
        "provider_key": "payments-gateway",
        "name": "Payments Gateway (UPI & Net Banking)",
        "category": "payments",
        "quota_used_pct": "78.00",
        "secret_rotation_due": _in_days(90),
        "fallback_enabled": True,
        "fallback_strategy": "Provider B automatic routing",
        **extra,
    }


def _webhook(provider_id: str | uuid.UUID, **extra: Any) -> dict:
    return {
        **REASON,
        "provider_id": str(provider_id),
        "endpoint_path": "/webhooks/payments",
        "signature_scheme": "hmac_sha256",
        "secret_ref": "vault:kv/integrations/payments-webhook",
        "delivery_rate_pct": "99.80",
        "avg_latency_ms": 140,
        **extra,
    }


async def _post(client, path: str, body: dict, auth: AdminAuth) -> dict:
    resp = await client.post(path, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _count(db: AsyncSession, model) -> int:
    return int(await db.scalar(select(func.count()).select_from(model)) or 0)


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", PR, None),
    ("POST", PR, _provider()),
    ("GET", f"{PR}/{_ID}", None),
    ("PATCH", f"{PR}/{_ID}", {**REASON, "status": "degraded"}),
    ("GET", WH, None),
    ("POST", WH, _webhook(_ID)),
    ("GET", f"{WH}/{_ID}", None),
    ("PATCH", f"{WH}/{_ID}", {**REASON, "status": "paused"}),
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
    provider = await _post(client, PR, _provider(), manager)
    hook = await _post(client, WH, _webhook(provider["id"]), manager)
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")

    for auth in (analyst, support):
        for path in (PR, f"{PR}/{provider['id']}", WH, f"{WH}/{hook['id']}"):
            assert (await client.get(path, headers=auth.headers)).status_code == 200, path
        for method, path, body in (
            ("POST", PR, _provider(provider_key="other-provider")),
            ("PATCH", f"{PR}/{provider['id']}", {**REASON, "status": "degraded"}),
            ("POST", WH, _webhook(provider["id"], endpoint_path="/webhooks/other")),
            ("PATCH", f"{WH}/{hook['id']}", {**REASON, "status": "paused"}),
        ):
            resp = await client.request(method, path, json=body, headers=auth.headers)
            assert resp.status_code == 403, (auth.email, method, path)

    assert await _count(db_session, IntegrationProvider) == 1
    assert await _count(db_session, WebhookEndpoint) == 1
    unchanged = (await client.get(f"{PR}/{provider['id']}", headers=manager.headers)).json()
    assert unchanged["status"] == "active"


# ----------------------------------------------------------------- providers


async def test_provider_create_rotation_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    body = await _post(client, PR, _provider(), manager)
    assert body["provider_key"] == "payments-gateway" and body["status"] == "active"
    assert body["quota_used_pct"] == "78.00" and body["rotation_state"] == "current"
    assert body["fallback_enabled"] is True and body["webhook_count"] == 0
    assert [h["action"] for h in body["history"]] == ["integration.provider.created"]
    row = (await events(db_session, "integration.provider.created"))[0]
    assert row.category == "configuration" and row.permission == "integrations.manage"
    assert row.target_type == "integration_provider" and str(row.target_id) == body["id"]
    assert (row.after_state or {})["provider_key"] == "payments-gateway"

    for key, due, state in (
        ("kyc-provider", _in_days(10), "due_soon"),
        ("sms-provider", _in_days(30), "due_soon"),
        ("email-provider", _in_days(-1), "overdue"),
        ("ai-provider", None, "none"),
    ):
        made = await _post(
            client,
            PR,
            _provider(provider_key=key, secret_rotation_due=due, fallback_enabled=False),
            manager,
        )
        assert made["rotation_state"] == state, key

    dup = await client.post(PR, json=_provider(name="Again"), headers=manager.headers)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "KEY_TAKEN"
    assert await _count(db_session, IntegrationProvider) == 5


async def test_provider_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    bad: dict[str, Any]
    for bad in (
        _provider(provider_key="Payments"),
        _provider(provider_key="pay_gateway"),
        _provider(provider_key="p"),
        _provider(category="email"),
        _provider(status="paused"),
        _provider(quota_used_pct="101"),
        _provider(quota_used_pct="-1"),
        _provider(quota_used_pct="12.345"),
        _provider(secret_rotation_due="soon"),
        _provider(fallback_strategy=None),  # enabled without a strategy
        _provider(fallback_strategy="   "),
        _provider(fallback_strategy="f" * 201),
        _provider(name=" "),
        _provider(id=str(uuid.uuid4())),
        _provider(rotation_state="current"),
        _provider(webhook_count=3),
        _provider(created_at="2026-01-01T00:00:00Z"),
        {k: v for k, v in _provider().items() if k != "reason"},
        {k: v for k, v in _provider().items() if k != "category"},
    ):
        assert (await client.post(PR, json=bad, headers=manager.headers)).status_code == 422, bad
    assert await _count(db_session, IntegrationProvider) == 0

    made = await _post(
        client, PR, _provider(fallback_enabled=False, fallback_strategy=None), manager
    )
    path = f"{PR}/{made['id']}"

    async def patch(**change: Any):
        return await client.patch(path, json={**REASON, **change}, headers=manager.headers)

    for bad in (
        {},
        {"provider_key": "renamed"},
        {"name": None},
        {"status": None},
        {"fallback_enabled": None},
        {"rotation_state": "none"},
        {"webhook_count": 1},
        {"updated_at": "2026-01-01T00:00:00Z"},
    ):
        assert (await patch(**bad)).status_code == 422, bad

    # Fallback rule after the change.
    enable = await patch(fallback_enabled=True)
    assert enable.status_code == 422
    assert enable.json()["error"]["details"][0]["loc"] == ["body", "fallback_enabled"]
    both = await patch(fallback_enabled=True, fallback_strategy="Manual quorum review")
    assert both.status_code == 200 and both.json()["fallback_enabled"] is True
    clear = await patch(fallback_strategy=None)
    assert clear.status_code == 422
    assert clear.json()["error"]["details"][0]["loc"] == ["body", "fallback_strategy"]

    moved = await patch(status="degraded", quota_used_pct="91.5", secret_rotation_due=None)
    assert moved.status_code == 200
    assert moved.json()["status"] == "degraded" and moved.json()["rotation_state"] == "none"
    upd = (await events(db_session, "integration.provider.updated"))[-1]
    assert upd.target_field == "quota_used_pct,secret_rotation_due,status"
    assert (upd.before_state or {})["status"] == "active"

    same = await patch(status="degraded")
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    missing = await client.patch(
        f"{PR}/{uuid.uuid4()}", json={**REASON, "status": "failed"}, headers=manager.headers
    )
    assert missing.status_code == 404
    assert (await client.get(f"{PR}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404


async def test_provider_list_filters_and_counts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    pay = await _post(client, PR, _provider(name="B Payments"), manager)
    await _post(
        client,
        PR,
        _provider(
            provider_key="kyc",
            name="A Identity verification",
            category="identity",
            status="degraded",
            secret_rotation_due=_in_days(5),
            fallback_enabled=False,
            fallback_strategy=None,
        ),
        manager,
    )
    await _post(
        client,
        PR,
        _provider(
            provider_key="speech",
            name="C Speech to text",
            category="ai",
            status="failed",
            secret_rotation_due=_in_days(-3),
            fallback_strategy="Offline prompts",
        ),
        manager,
    )
    await _post(client, WH, _webhook(pay["id"]), manager)
    await _post(
        client, WH, _webhook(pay["id"], endpoint_path="/webhooks/payments/refunds"), manager
    )

    async def keys(**params: Any) -> list[str]:
        resp = await client.get(PR, params=params, headers=analyst.headers)
        assert resp.status_code == 200, resp.text
        return [i["provider_key"] for i in resp.json()["items"]]

    assert await keys() == ["kyc", "payments-gateway", "speech"]  # by name
    assert await keys(status="degraded") == ["kyc"]
    assert await keys(category="ai") == ["speech"]
    assert await keys(rotation_state="due_soon") == ["kyc"]
    assert await keys(rotation_state="overdue") == ["speech"]
    assert await keys(rotation_state="current") == ["payments-gateway"]
    assert await keys(fallback_enabled="false") == ["kyc"]
    assert await keys(q="SPEECH") == ["speech"]
    page = (await client.get(PR, params={"limit": 1}, headers=analyst.headers)).json()
    assert page["total"] == 3 and len(page["items"]) == 1
    assert page["counts"] == {
        "active": 1,
        "degraded": 1,
        "disabled": 0,
        "failed": 1,
        "rotation_due_soon": 1,
        "rotation_overdue": 1,
    }
    detail = (await client.get(f"{PR}/{pay['id']}", headers=analyst.headers)).json()
    assert detail["webhook_count"] == 2
    for bad in ({"limit": 101}, {"rotation_state": "soon"}, {"category": "email"}):
        assert (await client.get(PR, params=bad, headers=analyst.headers)).status_code == 422


# ----------------------------------------------------------------- webhooks


async def test_webhook_create_secret_ref_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    provider = await _post(client, PR, _provider(), manager)
    body = await _post(client, WH, _webhook(provider["id"]), manager)
    assert body["provider"] == {
        "id": provider["id"],
        "provider_key": "payments-gateway",
        "name": provider["name"],
    }
    assert body["endpoint_path"] == "/webhooks/payments" and body["status"] == "active"
    assert body["signature_scheme"] == "hmac_sha256"
    assert body["secret_ref_set"] is True and "secret_ref" not in body
    assert body["delivery_rate_pct"] == "99.80" and body["avg_latency_ms"] == 140
    row = (await events(db_session, "integration.webhook.created"))[0]
    assert row.category == "configuration" and row.permission == "integrations.manage"
    assert row.target_type == "webhook_endpoint" and str(row.target_id) == body["id"]
    after = row.after_state or {}
    assert after["secret_ref"] == "[redacted]" and after["provider_id"] == provider["id"]
    listed = (await client.get(WH, headers=manager.headers)).json()["items"][0]
    assert "secret_ref" not in listed and listed["secret_ref_set"] is True

    path = f"{WH}/{body['id']}"

    async def patch(**change: Any):
        return await client.patch(path, json={**REASON, **change}, headers=manager.headers)

    rotated = await patch(secret_ref="vault:kv/integrations/payments-webhook-v2")
    assert rotated.status_code == 200 and rotated.json()["secret_ref_set"] is True
    upd = (await events(db_session, "integration.webhook.updated"))[-1]
    assert upd.target_field == "secret_ref"
    assert (upd.before_state or {})["secret_ref"] == "[redacted]"
    assert (upd.after_state or {})["secret_ref"] == "[redacted]"
    cleared = await patch(secret_ref=None)
    assert cleared.status_code == 200 and cleared.json()["secret_ref_set"] is False

    moved = await patch(status="paused", avg_latency_ms=None, signature_scheme="jwt_rs256")
    assert moved.status_code == 200
    assert moved.json()["status"] == "paused" and moved.json()["avg_latency_ms"] is None
    assert moved.json()["signature_scheme"] == "jwt_rs256"
    same = await patch(status="paused")
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"

    # Paths are unique, on create and on change.
    other = await _post(
        client, WH, _webhook(provider["id"], endpoint_path="/webhooks/kyc"), manager
    )
    dup = await client.post(WH, json=_webhook(provider["id"]), headers=manager.headers)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "KEY_TAKEN"
    taken = await client.patch(
        f"{WH}/{other['id']}",
        json={**REASON, "endpoint_path": "/webhooks/payments"},
        headers=manager.headers,
    )
    assert taken.status_code == 409 and taken.json()["error"]["code"] == "KEY_TAKEN"
    renamed = await patch(endpoint_path="/webhooks/payments/v2")
    assert renamed.status_code == 200 and renamed.json()["endpoint_path"] == "/webhooks/payments/v2"

    missing = await client.patch(
        f"{WH}/{uuid.uuid4()}", json={**REASON, "status": "paused"}, headers=manager.headers
    )
    assert missing.status_code == 404
    assert (await client.get(f"{WH}/{uuid.uuid4()}", headers=manager.headers)).status_code == 404


async def test_webhook_validation_and_references(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    provider = await _post(client, PR, _provider(), manager)
    pid = provider["id"]

    unknown = await client.post(WH, json=_webhook(uuid.uuid4()), headers=manager.headers)
    assert unknown.status_code == 422, unknown.text
    assert unknown.json()["error"]["details"][0]["loc"] == ["body", "provider_id"]

    bad: dict[str, Any]
    for bad in (
        _webhook(pid, endpoint_path="/payments"),
        _webhook(pid, endpoint_path="https://example.com/webhooks/payments"),
        _webhook(pid, endpoint_path="/webhooks/Payments"),
        _webhook(pid, endpoint_path="/webhooks/payments/"),
        _webhook(pid, endpoint_path="/webhooks//payments"),
        _webhook(pid, endpoint_path="/webhooks/"),
        _webhook(pid, endpoint_path="/webhooks/" + "a" * 191),
        _webhook(pid, signature_scheme="md5"),
        _webhook(pid, secret_ref="sk_live_51HxQ9a2eZvKYlo2C"),  # a pasted secret, not a ref
        _webhook(pid, secret_ref="vault: kv/space"),
        _webhook(pid, secret_ref="v" * 201),
        _webhook(pid, delivery_rate_pct="100.01"),
        _webhook(pid, avg_latency_ms=-1),
        _webhook(pid, status="failed"),
        {**_webhook(pid), "provider_id": "not-a-uuid"},
        _webhook(pid, id=str(uuid.uuid4())),
        _webhook(pid, secret_ref_set=True),
        _webhook(pid, provider={"id": pid}),
        _webhook(pid, created_at="2026-01-01T00:00:00Z"),
        {k: v for k, v in _webhook(pid).items() if k != "reason"},
        {k: v for k, v in _webhook(pid).items() if k != "signature_scheme"},
    ):
        assert (await client.post(WH, json=bad, headers=manager.headers)).status_code == 422, bad
    assert await _count(db_session, WebhookEndpoint) == 0

    made = await _post(client, WH, _webhook(pid, secret_ref=None), manager)
    assert made["secret_ref_set"] is False
    for change in (
        {},
        {"provider_id": pid},
        {"endpoint_path": None},
        {"status": None},
        {"secret_ref_set": False},
        {"endpoint_path": "/hooks/x"},
    ):
        resp = await client.patch(
            f"{WH}/{made['id']}", json={**REASON, **change}, headers=manager.headers
        )
        assert resp.status_code == 422, change


async def test_webhook_list_filters_and_counts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    pay = await _post(client, PR, _provider(), manager)
    kyc = await _post(
        client, PR, _provider(provider_key="kyc", name="KYC", category="identity"), manager
    )
    await _post(client, WH, _webhook(pay["id"], delivery_rate_pct="99.00"), manager)
    await _post(
        client,
        WH,
        _webhook(
            kyc["id"],
            endpoint_path="/webhooks/kyc",
            signature_scheme="jwt_rs256",
            delivery_rate_pct="98.00",
        ),
        manager,
    )
    await _post(
        client,
        WH,
        _webhook(
            pay["id"], endpoint_path="/webhooks/email", delivery_rate_pct="10.00", status="paused"
        ),
        manager,
    )

    async def paths(**params: Any) -> list[str]:
        resp = await client.get(WH, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["endpoint_path"] for i in resp.json()["items"]]

    assert await paths() == ["/webhooks/email", "/webhooks/kyc", "/webhooks/payments"]
    assert await paths(provider_id=kyc["id"]) == ["/webhooks/kyc"]
    assert await paths(status="paused") == ["/webhooks/email"]
    assert await paths(signature_scheme="jwt_rs256") == ["/webhooks/kyc"]
    assert await paths(q="PAY") == ["/webhooks/payments"]
    counts = (await client.get(WH, headers=support.headers)).json()["counts"]
    # The paused endpoint is not in the average.
    assert counts == {"active": 2, "paused": 1, "disabled": 0, "avg_delivery_rate_pct": "98.50"}
