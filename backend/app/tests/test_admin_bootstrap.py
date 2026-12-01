"""Step 15a: first-admin bootstrap and break-glass MFA reset (CLI only;
there is no public admin sign-up endpoint)."""

import importlib.util
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin import AdminMember, AdminPermissionLevel, UserMfaFactor
from app.models.audit import AuditEvent
from app.models.user import User, UserRole, UserRoleRow
from app.services.admin_staff_service import (
    BootstrapError,
    bootstrap_first_admin,
    break_glass_reset_mfa,
)
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    PASSWORD,
    admin_with_session,
    clock,
    create_admin,
    password_step,
    sign_in,
)
from app.tests.conftest import TestSessionFactory

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "bootstrap_admin.py"


def _load_script():
    spec = importlib.util.spec_from_file_location("bootstrap_admin_cli", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["bootstrap_admin_cli"] = module
    spec.loader.exec_module(module)
    return module


async def _event_types(db: AsyncSession) -> list[str]:
    """Audit actions in chain order (Step 15b: admin events live in audit_events)."""
    return list((await db.execute(select(AuditEvent.action).order_by(AuditEvent.id))).scalars())


async def _cli_event(db: AsyncSession, action: str) -> AuditEvent:
    return (await db.execute(select(AuditEvent).where(AuditEvent.action == action))).scalar_one()


async def test_bootstrap_creates_the_first_super_admin(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await bootstrap_first_admin(
        db_session, email=" Ops@Example.com ", display_name="Ops Lead", password=PASSWORD
    )
    assert user.primary_email == "ops@example.com"
    assert user.password_hash and user.password_hash != PASSWORD
    member = await db_session.get(AdminMember, user.id)
    assert member is not None
    assert member.permission_level == AdminPermissionLevel.super_admin
    assert member.ip_allowlist == [] and member.session_ttl_min == 30
    assert await db_session.get(UserRoleRow, (user.id, UserRole.admin)) is not None
    assert await _event_types(db_session) == ["admin.bootstrapped"]
    event = await _cli_event(db_session, "admin.bootstrapped")
    assert event.source_app == "cli" and event.actor_role == "system" and event.actor_id is None
    assert event.target_id == user.id and event.after_state == {
        "email": "ops@example.com",
        "permission_level": "super_admin",
    }

    auth = await sign_in(client, "ops@example.com")  # enrolls MFA on first sign-in
    me = await client.get(f"{ADMIN}/me", headers=auth.headers)
    assert me.json()["permission_level"] == "super_admin"


async def test_bootstrap_refused_once_an_active_admin_exists(
    db_session: AsyncSession,
) -> None:
    await create_admin(db_session, "existing@example.com", "analyst")
    with pytest.raises(BootstrapError, match="already exists"):
        await bootstrap_first_admin(
            db_session, email="second@example.com", display_name="Second", password=PASSWORD
        )
    assert (
        await db_session.execute(select(User).where(User.primary_email == "second@example.com"))
    ).scalar_one_or_none() is None


async def test_bootstrap_allowed_again_when_every_admin_is_revoked(
    db_session: AsyncSession,
) -> None:
    old = await create_admin(db_session, "old@example.com")
    member = await db_session.get(AdminMember, old.id)
    assert member is not None
    member.revoked_at = datetime.now(UTC)
    await db_session.commit()
    user = await bootstrap_first_admin(
        db_session, email="new@example.com", display_name="New", password=PASSWORD
    )
    assert user.primary_email == "new@example.com"


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"password": "short"}, "at least 12"),
        ({"display_name": "   "}, "display name"),
        ({"email": "taken@example.com"}, "already exists"),
    ],
)
async def test_bootstrap_validation(db_session: AsyncSession, kwargs: dict, message: str) -> None:
    db_session.add(
        User(
            primary_email="taken@example.com",
            display_name="Taken",
            email_verified_at=datetime.now(UTC),
        )
    )
    await db_session.commit()
    args = {"email": "ops@example.com", "display_name": "Ops", "password": PASSWORD, **kwargs}
    with pytest.raises(BootstrapError, match=message):
        await bootstrap_first_admin(db_session, **args)


async def test_break_glass_reset_mfa(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    ended = await break_glass_reset_mfa(db_session, email="OPS@example.com")
    assert ended == 1
    assert (await client.get(f"{ADMIN}/me", headers=auth.headers)).status_code == 401
    live = (
        await db_session.execute(select(UserMfaFactor).where(UserMfaFactor.deleted_at.is_(None)))
    ).all()
    assert live == []
    login = (await password_step(client, "ops@example.com")).json()
    assert login["status"] == "mfa_enrollment_required"
    event = await _cli_event(db_session, "admin.mfa.reset")
    assert event.source_app == "cli" and event.actor_id is None and event.reason
    assert event.after_state == {"mfa_enrolled": False, "sessions_ended": 1}


async def test_break_glass_reset_mfa_needs_an_active_admin(db_session: AsyncSession) -> None:
    db_session.add(
        User(
            primary_email="user@example.com",
            display_name="User",
            email_verified_at=datetime.now(UTC),
        )
    )
    await db_session.commit()
    for email in ("nobody@example.com", "user@example.com"):
        with pytest.raises(BootstrapError):
            await break_glass_reset_mfa(db_session, email=email)


async def test_cli_create_and_reset(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    cli = _load_script()
    monkeypatch.setattr(cli, "async_session_factory", TestSessionFactory)
    monkeypatch.setenv(cli.PASSWORD_ENV, PASSWORD)

    assert await cli.run(["create", "--email", "ops@example.com", "--name", "Ops Lead"]) == 0
    assert "Super admin ops@example.com created" in capsys.readouterr().out
    assert await cli.run(["create", "--email", "two@example.com", "--name", "Two"]) == 1
    assert "Refused: An active admin already exists" in capsys.readouterr().err

    assert await cli.run(["reset-mfa", "--email", "ops@example.com"]) == 0
    assert "0 admin session(s) ended" in capsys.readouterr().out
    assert await cli.run(["reset-mfa", "--email", "nobody@example.com"]) == 1


async def test_cli_never_takes_a_password_argument(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    cli = _load_script()
    monkeypatch.setattr(cli, "async_session_factory", TestSessionFactory)
    monkeypatch.delenv(cli.PASSWORD_ENV, raising=False)
    with pytest.raises(SystemExit):
        await cli.run(["create", "--email", "a@example.com", "--name", "A", "--password", "x"])
    # No env var and no terminal (pytest): refuse instead of hanging on a prompt.
    monkeypatch.setattr(sys.stdin, "isatty", lambda: False)
    assert await cli.run(["create", "--email", "a@example.com", "--name", "A"]) == 1
    assert "FORMA_ADMIN_PASSWORD" in capsys.readouterr().err


async def test_there_is_no_public_admin_signup(client: AsyncClient) -> None:
    for path in ("/auth/register", "/auth/signup", "/register", "/staff/bootstrap"):
        resp = await client.post(f"{ADMIN}{path}", json={"email": "a@example.com"})
        assert resp.status_code in (401, 404, 405), path
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": "evil@example.com", "password": PASSWORD, "role": "admin"},
    )
    assert reg.status_code == 422
