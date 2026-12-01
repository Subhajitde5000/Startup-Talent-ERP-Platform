"""Step 15b: audit hash-chain verification and append-only protection.

Tampering is simulated with raw SQL. On PostgreSQL the append-only trigger
has to be disabled first, which is exactly the "database owner can bypass
it" caveat: the chain then still DETECTS the change.
"""

import importlib.util
import sys
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditAction, AuditEvent, AuditIntegrityCheck
from app.services import audit_service
from app.services.audit_service import SYSTEM_CLI
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
)
from app.tests.conftest import TestSessionFactory, test_engine

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "verify_audit_chain.py"
IS_PG = test_engine.dialect.name == "postgresql"


async def _seed(db: AsyncSession, count: int) -> None:
    for n in range(count):
        await audit_service.record(db, SYSTEM_CLI, AuditAction.admin_bootstrapped, after={"n": n})
        await db.commit()


async def _tamper(db: AsyncSession, sql: str, params: dict | None = None) -> None:
    if IS_PG:
        await db.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_change"))
    await db.execute(text(sql), params or {})
    if IS_PG:
        await db.execute(text("ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_change"))
    await db.commit()


async def _check(client: AsyncClient, auth: AdminAuth, mode: str | None = None) -> dict:
    body = {"mode": mode} if mode else {}
    resp = await client.post(f"{ADMIN}/audit/integrity-checks", json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_clean_chain_is_ok_and_incremental_continues(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    await _seed(db_session, 3)  # chain: enrolled, login, 3 seeded = 5 rows
    first = await _check(client, auth)
    assert first["status"] == "ok" and first["mode"] == "incremental"
    assert (first["from_id"], first["verified_through"]) == (1, 5)
    assert first["gap_count"] == first["mismatch_count"] == 0
    assert first["source"] == "admin" and first["started_by"]
    # The check itself was audited (row 6); the next run starts after 5.
    second = await _check(client, auth)
    assert second["status"] == "ok"
    assert (second["from_id"], second["verified_through"]) == (6, 6)
    history = await client.get(f"{ADMIN}/audit/integrity-checks", headers=auth.headers)
    assert [c["id"] for c in history.json()["items"]] == [second["id"], first["id"]]
    event = (
        await db_session.execute(
            select(AuditEvent).where(AuditEvent.action == "audit.integrity.checked").limit(1)
        )
    ).scalar_one()
    assert event.outcome == "success"
    assert event.after_state is not None and event.after_state["status"] == "ok"


async def test_edited_row_fails_the_check(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    await _seed(db_session, 3)
    await _tamper(db_session, "UPDATE audit_events SET reason = 'nothing to see' WHERE id = 3")
    result = await _check(client, auth)
    assert result["status"] == "failed" and result["mismatch_count"] == 1
    assert result["gap_count"] == 0
    failed = (
        await db_session.execute(
            select(AuditEvent).where(AuditEvent.action == "audit.integrity.checked")
        )
    ).scalar_one()
    assert failed.outcome == "failure"


async def test_rehashed_edit_breaks_the_next_link(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Recomputing the edited row's own hash is not enough: the next row
    still points at the old hash."""
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    await _seed(db_session, 3)
    row = await db_session.get(AuditEvent, 3)
    assert row is not None
    row.reason = "rewritten"
    new_hash = audit_service.compute_hash(row)
    await db_session.rollback()
    await _tamper(
        db_session,
        "UPDATE audit_events SET reason = 'rewritten', row_hash = :h WHERE id = 3",
        {"h": new_hash},
    )
    result = await _check(client, auth)
    assert result["status"] == "failed" and result["mismatch_count"] == 1


async def test_deleted_row_shows_a_gap_and_a_broken_link(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    await _seed(db_session, 3)
    await _tamper(db_session, "DELETE FROM audit_events WHERE id = 4")
    result = await _check(client, auth)
    assert result["status"] == "failed"
    assert result["gap_count"] == 1 and result["mismatch_count"] == 1


async def test_deleted_tail_is_caught_by_the_anchor(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    await _seed(db_session, 3)
    ok = await _check(client, auth)
    assert ok["status"] == "ok" and ok["verified_through"] == 5
    # Remove the tail, including the anchor row 5 and the check's own row 6.
    await _tamper(db_session, "DELETE FROM audit_events WHERE id >= 5")
    result = await _check(client, auth)
    assert result["status"] == "failed" and result["mismatch_count"] >= 1
    # A full run also sees it, and the failure stays visible on later runs.
    sup = await admin_with_session(client, db_session, "boss@example.com", "super_admin")
    full = await _check(client, sup, "full")
    assert full["status"] == "failed" and full["from_id"] == 1


async def test_full_mode_needs_a_super_admin(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await admin_with_session(client, db_session, "ops@example.com", "manager")
    resp = await client.post(
        f"{ADMIN}/audit/integrity-checks", json={"mode": "full"}, headers=manager.headers
    )
    assert resp.status_code == 403
    denied = (
        await db_session.execute(
            select(AuditEvent).where(AuditEvent.action == "admin.access.denied")
        )
    ).scalar_one()
    assert denied.permission == "super_admin"
    assert (await db_session.execute(select(AuditIntegrityCheck))).first() is None
    sup = await admin_with_session(client, db_session, "boss@example.com", "super_admin")
    result = await _check(client, sup, "full")
    assert result["mode"] == "full" and result["status"] == "ok" and result["from_id"] == 1


@pytest.mark.parametrize(
    "body",
    [
        {"mode": "sometimes"},
        {"status": "ok"},
        {"mode": "incremental", "verified_through": 999},
        {"mode": "incremental", "started_by": "00000000-0000-0000-0000-000000000000"},
    ],
)
async def test_integrity_request_body_is_strict(
    client: AsyncClient, db_session: AsyncSession, body: dict
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "super_admin")
    resp = await client.post(f"{ADMIN}/audit/integrity-checks", json=body, headers=auth.headers)
    assert resp.status_code == 422, body


async def test_integrity_rate_limits(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "super_admin")
    monkeypatch.setattr(settings, "AUDIT_INTEGRITY_LIMIT", 1)
    monkeypatch.setattr(settings, "AUDIT_INTEGRITY_FULL_LIMIT", 1)
    await _check(client, auth)
    again = await client.post(f"{ADMIN}/audit/integrity-checks", json={}, headers=auth.headers)
    assert again.status_code == 429
    await _check(client, auth, "full")
    again = await client.post(
        f"{ADMIN}/audit/integrity-checks", json={"mode": "full"}, headers=auth.headers
    )
    assert again.status_code == 429


async def test_empty_chain_is_ok(db_session: AsyncSession) -> None:
    result = await audit_service.verify_chain(db_session, audit_service.IntegrityMode.full)
    assert result.status == "ok" and result.verified_through == 0 and result.head_hash is None


def _load_script():
    spec = importlib.util.spec_from_file_location("verify_audit_chain_cli", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["verify_audit_chain_cli"] = module
    spec.loader.exec_module(module)
    return module


async def test_cli_script_exit_codes(db_session: AsyncSession, monkeypatch, capsys) -> None:
    script = _load_script()
    monkeypatch.setattr(script, "async_session_factory", TestSessionFactory)
    await _seed(db_session, 2)
    assert await script.run([]) == 0
    assert "incremental check #1: ok" in capsys.readouterr().out
    check = (await db_session.execute(select(AuditIntegrityCheck))).scalar_one()
    assert check.started_by is None
    cli_row = await db_session.get(AuditEvent, 3)
    assert cli_row is not None and cli_row.source_app == "cli" and cli_row.actor_role == "system"
    await _tamper(db_session, "UPDATE audit_events SET reason = 'x' WHERE id = 1")
    assert await script.run(["--full"]) == 2


@pytest.mark.skipif(not IS_PG, reason="append-only triggers exist on PostgreSQL only")
@pytest.mark.parametrize(
    "sql",
    [
        "UPDATE audit_events SET reason = 'x'",
        "DELETE FROM audit_events",
        "TRUNCATE audit_events",
        "UPDATE audit_integrity_checks SET status = 'ok'",
        "DELETE FROM audit_integrity_checks",
        "TRUNCATE audit_integrity_checks",
    ],
)
async def test_audit_tables_are_append_only_in_postgres(
    client: AsyncClient, db_session: AsyncSession, sql: str
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", "manager")
    await _check(client, auth)
    async with TestSessionFactory() as db:
        with pytest.raises(DBAPIError, match="append-only"):
            await db.execute(text(sql))
        await db.rollback()
    async with TestSessionFactory() as db:
        assert (await db.execute(text("SELECT count(*) FROM audit_events"))).scalar_one() == 3
