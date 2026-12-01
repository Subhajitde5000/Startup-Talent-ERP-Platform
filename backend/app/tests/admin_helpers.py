"""Shared helpers for the Step 15a admin-console tests (not a test module).

- ``create_admin`` writes the user + ``admin_members`` row directly, the way
  ``scripts/bootstrap_admin.py`` / ``POST /admin/staff`` would.
- ``sign_in`` runs the real two-step flow (password -> TOTP) and returns the
  admin bearer headers, the refresh cookie and the authenticator secret.
- ``clock`` (autouse when imported into a test module) moves the TOTP clock
  30 s forward before every generated code, because a code is single-use
  per time step (replay protection) and tests sign in many times quickly.
- The refresh cookie is ``Secure``, so httpx will not send it back to
  ``http://test`` on its own: tests pass it explicitly with
  ``cookie_header``.
"""

import re
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import totp
from app.core.security import hash_password
from app.models.admin import AdminMember, AdminPermissionLevel
from app.models.user import AccountStatus, User, UserRole, UserRoleRow

PASSWORD = "Admin-Console-Pass-2026"
REFRESH_COOKIE = "forma_admin_refresh"
ADMIN = "/api/v1/admin"


class _Clock:
    def __init__(self) -> None:
        self.now = time.time()

    def tick(self, seconds: float = totp.STEP_SECONDS) -> None:
        self.now += seconds


CLOCK = _Clock()


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> _Clock:
    CLOCK.now = time.time()
    monkeypatch.setattr(totp, "now_ts", lambda: CLOCK.now)
    return CLOCK


@pytest.fixture
def trust_test_proxy(monkeypatch: pytest.MonkeyPatch, settings) -> None:
    """httpx's ASGITransport peer is 127.0.0.1: trust it as a proxy so tests
    can choose the client IP with X-Forwarded-For."""
    monkeypatch.setattr(settings, "TRUSTED_PROXY_IPS", ["127.0.0.1"])


async def create_admin(
    db: AsyncSession,
    email: str,
    level: AdminPermissionLevel | str = AdminPermissionLevel.super_admin,
    *,
    password: str | None = PASSWORD,
    ip_allowlist: list[str] | None = None,
    session_ttl_min: int = 30,
    display_name: str | None = None,
    status: AccountStatus = AccountStatus.active,
) -> User:
    user = User(
        primary_email=email,
        password_hash=hash_password(password) if password else None,
        display_name=display_name or email.split("@")[0].replace(".", " ").title(),
        status=status,
        email_verified_at=datetime.now(UTC),
    )
    db.add(user)
    await db.flush()
    db.add(UserRoleRow(user_id=user.id, role=UserRole.admin, is_primary=True))
    db.add(
        AdminMember(
            user_id=user.id,
            permission_level=AdminPermissionLevel(level),
            ip_allowlist=ip_allowlist or [],
            session_ttl_min=session_ttl_min,
        )
    )
    await db.commit()
    return user


def code_now(secret: str) -> str:
    CLOCK.tick()
    return totp.code_for_step(secret, totp.current_step())


def refresh_from(resp: Response) -> str | None:
    for header in resp.headers.get_list("set-cookie"):
        match = re.match(rf"{REFRESH_COOKIE}=([^;]*)", header)
        if match:
            return match.group(1).strip('"') or None
    return None


def cookie_header(refresh: str | None) -> dict[str, str]:
    return {"Cookie": f"{REFRESH_COOKIE}={refresh}"} if refresh else {}


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@dataclass
class AdminAuth:
    email: str
    secret: str
    headers: dict[str, str]
    refresh: str | None
    access_token: str
    recovery_codes: list[str] = field(default_factory=list)
    body: dict = field(default_factory=dict)


async def password_step(
    client: AsyncClient, email: str, password: str = PASSWORD, headers: dict | None = None
) -> Response:
    return await client.post(
        f"{ADMIN}/auth/login", json={"email": email, "password": password}, headers=headers
    )


async def sign_in(
    client: AsyncClient,
    email: str,
    *,
    secret: str | None = None,
    password: str = PASSWORD,
    headers: dict | None = None,
) -> AdminAuth:
    """Full sign-in. Pass ``secret`` for an admin who already enrolled."""
    login = await password_step(client, email, password, headers)
    assert login.status_code == 200, login.text
    body = login.json()
    if body["status"] == "mfa_enrollment_required":
        secret = body["secret"]
    assert secret, "admin already enrolled: pass its secret"
    verify = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": body["challenge_token"], "code": code_now(secret)},
        headers=headers,
    )
    assert verify.status_code == 200, verify.text
    tokens = verify.json()
    return AdminAuth(
        email=email,
        secret=secret,
        headers=bearer(tokens["access_token"]),
        refresh=refresh_from(verify),
        access_token=tokens["access_token"],
        recovery_codes=tokens.get("recovery_codes") or [],
        body=tokens,
    )


async def admin_with_session(
    client: AsyncClient,
    db: AsyncSession,
    email: str,
    level: AdminPermissionLevel | str = AdminPermissionLevel.super_admin,
    **kwargs,
) -> AdminAuth:
    await create_admin(db, email, level, **kwargs)
    return await sign_in(client, email)


USER_PASSWORD = "Correct-Horse-Battery-9"


async def normal_user_headers(client: AsyncClient, db: AsyncSession, email: str) -> dict[str, str]:
    """Bearer headers of an ordinary (non-admin) user, for the "a user token
    is rejected on admin routes" checks every admin sub-step needs."""
    from sqlalchemy import select

    resp = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": USER_PASSWORD, "role": "startup"},
    )
    assert resp.status_code == 201, resp.text
    user = (await db.execute(select(User).where(User.primary_email == email))).scalar_one()
    user.email_verified_at = datetime.now(UTC)
    user.status = AccountStatus.active
    await db.commit()
    login = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": USER_PASSWORD}
    )
    assert login.status_code == 200, login.text
    return bearer(login.json()["access_token"])
