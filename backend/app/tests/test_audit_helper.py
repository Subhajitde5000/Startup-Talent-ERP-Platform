"""Step 15b: the audit helper (``audit_service.record``).

Chain shape (contiguous ids, links, hashes), same-transaction semantics
(rollback leaves neither a row nor a gap), redaction and size cap, the
request facts copied from the admin context, denied-attempt rows, and which
15a actions are (and are not) audited.
"""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin import AdminPermissionLevel
from app.models.audit import AuditAction, AuditEvent, AuditTargetType
from app.services import audit_service
from app.services.audit_service import GENESIS_HASH, SYSTEM_CLI, compute_hash, snapshot
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    PASSWORD,
    admin_with_session,
    clock,
    cookie_header,
    create_admin,
    password_step,
    sign_in,
    trust_test_proxy,
)


async def _rows(db: AsyncSession) -> list[AuditEvent]:
    result = await db.execute(
        select(AuditEvent).order_by(AuditEvent.id).execution_options(populate_existing=True)
    )
    return list(result.scalars())


async def _actions(db: AsyncSession) -> list[str]:
    return [row.action for row in await _rows(db)]


# ----------------------------------------------------------------- chain


async def test_rows_form_a_contiguous_hash_chain(db_session: AsyncSession) -> None:
    for _ in range(3):
        await audit_service.record(
            db_session, SYSTEM_CLI, AuditAction.audit_integrity_checked, after={"n": 1}
        )
        await db_session.commit()
    rows = await _rows(db_session)
    assert [r.id for r in rows] == [1, 2, 3]
    assert rows[0].prev_hash == GENESIS_HASH
    for previous, row in zip(rows, rows[1:], strict=False):
        assert row.prev_hash == previous.row_hash
    for row in rows:
        assert len(row.row_hash) == 64 and compute_hash(row) == row.row_hash
        assert row.category == "system" and row.actor_role == "system"
        assert row.source_app == "cli" and row.actor_id is None


async def test_two_rows_in_one_transaction_chain_correctly(db_session: AsyncSession) -> None:
    first = await audit_service.record(db_session, SYSTEM_CLI, AuditAction.admin_bootstrapped)
    second = await audit_service.record(db_session, SYSTEM_CLI, AuditAction.admin_mfa_reset)
    await db_session.commit()
    assert (first.id, second.id) == (1, 2)
    assert second.prev_hash == first.row_hash


async def test_rolled_back_action_leaves_no_row_and_no_gap(db_session: AsyncSession) -> None:
    await audit_service.record(db_session, SYSTEM_CLI, AuditAction.admin_bootstrapped)
    await db_session.rollback()
    assert await _rows(db_session) == []
    kept = await audit_service.record(db_session, SYSTEM_CLI, AuditAction.admin_bootstrapped)
    await db_session.commit()
    assert kept.id == 1 and kept.prev_hash == GENESIS_HASH


async def test_hash_covers_every_column(db_session: AsyncSession) -> None:
    event = await audit_service.record(
        db_session,
        SYSTEM_CLI,
        AuditAction.admin_staff_updated,
        target_type=AuditTargetType.admin_member,
        target_id=uuid.uuid4(),
        reason="original reason",
        before={"level": "analyst"},
        after={"level": "manager"},
    )
    await db_session.commit()
    original = event.row_hash
    for column, value in (
        ("reason", "edited reason"),
        ("after_state", {"level": "super_admin"}),
        ("actor_role", "manager"),
        ("outcome", "failure"),
        ("created_at", datetime(2020, 1, 1, tzinfo=UTC)),
    ):
        saved = getattr(event, column)
        setattr(event, column, value)
        assert compute_hash(event) != original, column
        setattr(event, column, saved)
    assert compute_hash(event) == original
    await db_session.rollback()


def test_every_action_has_a_category() -> None:
    assert set(audit_service.ACTION_CATEGORY) == set(AuditAction)


# ----------------------------------------------------------------- snapshots


def test_snapshot_redacts_secrets_and_normalises_types() -> None:
    member = uuid.uuid4()
    data = snapshot(
        {
            "password": "hunter2",
            "nested": {"api_key": "k", "emergency_phone": "+91 1", "keep": "yes"},
            "refresh_token": "t",
            "level": AdminPermissionLevel.manager,
            "member": member,
            "when": datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC),
            "nan": float("nan"),
            "items": [1, "two", {"secret": "s"}],
        }
    )
    assert data == {
        "password": "[redacted]",
        "nested": {"api_key": "[redacted]", "emergency_phone": "[redacted]", "keep": "yes"},
        "refresh_token": "[redacted]",
        "level": "manager",
        "member": str(member),
        "when": "2026-01-02T03:04:05+00:00",
        "nan": None,
        "items": [1, "two", {"secret": "[redacted]"}],
    }
    assert snapshot(None) is None


def test_snapshot_over_the_size_cap_is_replaced(monkeypatch, settings) -> None:
    monkeypatch.setattr(settings, "AUDIT_STATE_MAX_BYTES", 1024)
    data = snapshot({"blob": ["x" * 100] * 50})
    assert data is not None and data["_truncated"] is True and data["bytes"] > 1024


# ----------------------------------------------------------------- request facts


@pytest.mark.usefixtures("trust_test_proxy")
async def test_admin_rows_carry_who_and_where(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = {"X-Forwarded-For": "203.0.113.9", "User-Agent": "AuditTest/1.0"}
    await create_admin(db_session, "ops@example.com", "support")
    auth = await sign_in(client, "ops@example.com", headers=headers)
    resp = await client.patch(
        f"{ADMIN}/me",
        json={"department": "Trust"},
        headers={**auth.headers, **headers, "X-Request-ID": "req-15b.audit_1"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.headers["x-request-id"] == "req-15b.audit_1"

    login, update = [
        r for r in await _rows(db_session) if r.action != AuditAction.admin_mfa_enrolled
    ]
    assert login.action == "admin.session.login" and login.target_type == "admin_session"
    assert login.source_route == "POST /api/v1/admin/auth/mfa/verify"
    assert update.action == "admin.profile.updated"
    assert update.actor_role == "support" and update.source_app == "admin"
    assert update.ip == login.ip == "203.0.113.9"
    assert update.device == "AuditTest/1.0"
    assert update.session_id == login.target_id == login.session_id
    assert update.source_route == "PATCH /api/v1/admin/me"
    assert update.request_id == "req-15b.audit_1"
    assert update.target_field == "department"
    assert update.before_state == {"department": None}
    assert update.after_state == {"department": "Trust"}


@pytest.mark.parametrize("bad", ["has spaces", "x" * 65, "semi;colon", "path/like"])
async def test_unsafe_request_id_is_replaced(
    client: AsyncClient, db_session: AsyncSession, bad: str
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "support")
    resp = await client.patch(
        f"{ADMIN}/me",
        json={"department": "Trust"},
        headers={**auth.headers, "X-Request-ID": bad},
    )
    assert resp.status_code == 200
    echoed = resp.headers["x-request-id"]
    assert echoed != bad and uuid.UUID(echoed)
    [update] = [r for r in await _rows(db_session) if r.action == "admin.profile.updated"]
    assert update.request_id == echoed


async def test_sign_in_enrollment_and_sign_out_are_audited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com", "manager")
    auth = await sign_in(client, "ops@example.com")
    assert await _actions(db_session) == ["admin.mfa.enrolled", "admin.session.login"]
    out = await client.post(f"{ADMIN}/auth/logout", headers=cookie_header(auth.refresh))
    assert out.status_code == 204
    rows = await _rows(db_session)
    assert [r.action for r in rows] == [
        "admin.mfa.enrolled",
        "admin.session.login",
        "admin.session.logout",
    ]
    login, logout = rows[1], rows[2]
    assert logout.target_id == login.target_id and logout.actor_role == "manager"
    assert logout.source_route == "POST /api/v1/admin/auth/logout"

    # Recovery-code sign-in is its own event, with the remaining count.
    login_step = (await password_step(client, "ops@example.com")).json()
    verify = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": login_step["challenge_token"], "code": auth.recovery_codes[0]},
    )
    assert verify.status_code == 200, verify.text
    used = [r for r in await _rows(db_session) if r.action == "admin.mfa.recovery_code_used"]
    assert len(used) == 1 and used[0].after_state == {"remaining_codes": 9}


async def test_failed_sign_ins_are_not_audited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Failures stay in login_attempts so they cannot flood the chain."""
    await create_admin(db_session, "ops@example.com")
    assert (await password_step(client, "ops@example.com", "Wrong-Password-1")).status_code == 401
    assert (await password_step(client, "nobody@example.com")).status_code == 401
    assert await _rows(db_session) == []


async def test_denied_attempts_are_audited_and_capped(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "analyst")
    resp = await client.get(f"{ADMIN}/audit/events", headers=auth.headers)
    assert resp.status_code == 403
    denied = [r for r in await _rows(db_session) if r.action == "admin.access.denied"]
    assert len(denied) == 1
    row = denied[0]
    assert row.outcome == "denied" and row.category == "security"
    assert row.permission == "manager" and row.actor_role == "analyst"
    assert row.source_route == "GET /api/v1/admin/audit/events"
    assert row.after_state == {"required_level": "manager", "level": "analyst"}
    for _ in range(14):
        assert (await client.get(f"{ADMIN}/staff", headers=auth.headers)).status_code == 403
    denied = [r for r in await _rows(db_session) if r.action == "admin.access.denied"]
    assert len(denied) == 10  # flood cap: 10 per admin per minute


async def test_staff_actions_record_before_after_and_reason(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await admin_with_session(client, db_session, "boss@example.com", "super_admin")
    target = await create_admin(db_session, "analyst@example.com", "analyst")
    resp = await client.patch(
        f"{ADMIN}/staff/{target.id}",
        json={"permission_level": "support"},
        headers=sup.headers,
    )
    assert resp.status_code == 200
    resp = await client.post(
        f"{ADMIN}/staff/{target.id}/revoke", json={"reason": "contract ended"}, headers=sup.headers
    )
    assert resp.status_code == 200
    rows = {r.action: r for r in await _rows(db_session)}
    updated = rows["admin.staff.updated"]
    assert updated.target_id == target.id and updated.target_field == "permission_level"
    assert updated.before_state == {"permission_level": "analyst"}
    assert updated.after_state == {"permission_level": "support"}
    revoked = rows["admin.staff.revoked"]
    assert revoked.reason == "contract ended" and revoked.permission == "admin.staff.manage"
    assert revoked.before_state == {"status": "active", "permission_level": "support"}


async def test_password_never_reaches_the_log(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await admin_with_session(client, db_session, "ops@example.com")
    for row in await _rows(db_session):
        assert PASSWORD not in str(row.before_state) + str(row.after_state) + str(row.reason)
