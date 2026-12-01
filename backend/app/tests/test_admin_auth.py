"""Step 15a: admin console sign-in (password -> MFA), sessions, IP allow-list,
host policy, and the wall between admin and user credentials."""

from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import totp
from app.core.config import Settings
from app.core.security import create_admin_challenge_token
from app.models.admin import MfaFactorKind, UserMfaFactor
from app.models.auth import AuthSession, LoginAttempt
from app.models.user import AccountStatus, User
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    CLOCK,
    PASSWORD,
    admin_with_session,
    bearer,
    clock,
    code_now,
    cookie_header,
    create_admin,
    password_step,
    refresh_from,
    sign_in,
    trust_test_proxy,
)

USER_PASSWORD = "Correct-Horse-Battery-9"


async def _reasons(db: AsyncSession, email: str) -> list[str | None]:
    rows = await db.execute(
        select(LoginAttempt.failure_reason)
        .where(LoginAttempt.email == email)
        .order_by(LoginAttempt.created_at)
    )
    return list(rows.scalars())


async def _normal_user(client: AsyncClient, db: AsyncSession, email: str) -> dict:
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
    return login.json()


async def _session(db: AsyncSession, refresh_token_hash_of: str | None) -> AuthSession:
    from app.core.security import hash_token

    assert refresh_token_hash_of is not None
    return (
        await db.execute(
            select(AuthSession)
            .where(AuthSession.refresh_token_hash == hash_token(refresh_token_hash_of))
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


# ----------------------------------------------------------------- happy path


async def test_first_sign_in_enrolls_totp_then_issues_admin_session(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com")
    login = await password_step(client, "ops@example.com")
    assert login.status_code == 200, login.text
    body = login.json()
    assert body["status"] == "mfa_enrollment_required"
    assert body["expires_in"] == 300
    assert body["otpauth_uri"].startswith("otpauth://totp/Forma%20Admin:ops%40example.com")
    assert "access_token" not in body and "refresh_token" not in body

    verify = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": body["challenge_token"], "code": code_now(body["secret"])},
    )
    assert verify.status_code == 200, verify.text
    tokens = verify.json()
    assert tokens["token_type"] == "bearer" and tokens["expires_in"] == 600
    assert len(tokens["recovery_codes"]) == 10
    assert "refresh_token" not in tokens  # cookie only

    cookie = next(h for h in verify.headers.get_list("set-cookie") if "forma_admin_refresh" in h)
    lowered = cookie.lower()
    assert "httponly" in lowered and "secure" in lowered
    assert "samesite=strict" in lowered and "path=/api/v1/admin/auth" in lowered

    me = await client.get(f"{ADMIN}/me", headers=bearer(tokens["access_token"]))
    assert me.status_code == 200, me.text
    assert me.json()["mfa"] == {
        "totp_enabled": True,
        "totp_confirmed_at": me.json()["mfa"]["totp_confirmed_at"],
        "recovery_codes_remaining": 10,
    }

    # The secret is stored encrypted (AES-GCM), recovery codes only as hashes.
    factors = (
        await db_session.execute(select(UserMfaFactor).where(UserMfaFactor.deleted_at.is_(None)))
    ).scalars()
    for factor in factors:
        if factor.kind == MfaFactorKind.totp:
            assert factor.secret_encrypted is not None
            assert factor.secret_encrypted.startswith("v1:")
            assert body["secret"] not in factor.secret_encrypted
            assert factor.code_hash is None
        else:
            assert factor.code_hash not in tokens["recovery_codes"]
            assert factor.secret_encrypted is None
    user = (
        await db_session.execute(
            select(User)
            .where(User.primary_email == "ops@example.com")
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    assert user.two_factor_enabled is True
    assert (await _reasons(db_session, "ops@example.com"))[-1] is None  # success logged


async def test_enrolled_admin_gets_mfa_challenge_without_a_new_secret(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    login = await password_step(client, "ops@example.com")
    assert login.json()["status"] == "mfa_required"
    assert login.json()["secret"] is None and login.json()["otpauth_uri"] is None
    again = await sign_in(client, "ops@example.com", secret=auth.secret)
    assert again.recovery_codes == []  # shown once, at enrollment only


async def test_abandoned_enrollment_restarts_with_a_fresh_secret(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com")
    first = (await password_step(client, "ops@example.com")).json()
    second = (await password_step(client, "ops@example.com")).json()
    assert second["status"] == "mfa_enrollment_required"
    assert first["secret"] != second["secret"]
    stale = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": second["challenge_token"], "code": code_now(first["secret"])},
    )
    assert stale.status_code == 401


async def test_access_token_lifetime_never_exceeds_idle_timeout(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", session_ttl_min=5)
    assert auth.body["expires_in"] == 300


# ----------------------------------------------------------------- password step


@pytest.mark.parametrize("case", ["wrong_password", "unknown_email", "not_an_admin", "revoked"])
async def test_password_step_failures_are_indistinguishable(
    client: AsyncClient, db_session: AsyncSession, case: str
) -> None:
    await create_admin(db_session, "ops@example.com")
    email, password = "ops@example.com", PASSWORD
    if case == "wrong_password":
        password = "Not-The-Password-1"
    elif case == "unknown_email":
        email = "nobody@example.com"
    elif case == "not_an_admin":
        email = "founder@example.com"
        await _normal_user(client, db_session, email)
        password = USER_PASSWORD
    else:
        from app.models.admin import AdminMember

        user = (
            await db_session.execute(select(User).where(User.primary_email == email))
        ).scalar_one()
        member = await db_session.get(AdminMember, user.id)
        assert member is not None
        member.revoked_at = datetime.now(UTC)
        await db_session.commit()

    resp = await password_step(client, email, password)
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "INVALID_CREDENTIALS"
    assert resp.json()["error"]["message"] == "Invalid email or password."
    assert (await _reasons(db_session, email))[-1] == "admin_invalid_credentials"


async def test_admin_without_a_password_yet_cannot_sign_in(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "new@example.com", password=None)
    resp = await password_step(client, "new@example.com", "Anything-At-All-1")
    assert resp.status_code == 401


async def test_suspended_admin_is_refused(client: AsyncClient, db_session: AsyncSession) -> None:
    await create_admin(db_session, "ops@example.com", status=AccountStatus.suspended)
    resp = await password_step(client, "ops@example.com")
    assert resp.status_code == 403
    assert (await _reasons(db_session, "ops@example.com"))[-1] == "admin_account_inactive"


async def test_password_step_rate_limited_per_account(
    client: AsyncClient, db_session: AsyncSession, settings
) -> None:
    await create_admin(db_session, "ops@example.com")
    for _ in range(settings.ADMIN_LOGIN_ACCOUNT_LIMIT):
        assert (
            await password_step(client, "ops@example.com", "Wrong-Password-11")
        ).status_code == 401
    resp = await password_step(client, "ops@example.com")  # even the right password
    assert resp.status_code == 429
    assert (await _reasons(db_session, "ops@example.com"))[-1] == "admin_rate_limited_account"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"email": "ops@example.com"},
        {"email": "not-an-email", "password": "x"},
        {"email": "ops@example.com", "password": ""},
        {"email": "ops@example.com", "password": "x" * 129},
        {"email": "ops@example.com", "password": PASSWORD, "permission_level": "super_admin"},
    ],
)
async def test_password_step_validation(client: AsyncClient, body: dict) -> None:
    resp = await client.post(f"{ADMIN}/auth/login", json=body)
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "VALIDATION_ERROR"


# ----------------------------------------------------------------- MFA step


async def test_wrong_totp_code_is_rejected_and_logged(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com")
    body = (await password_step(client, "ops@example.com")).json()
    good = code_now(body["secret"])
    bad = f"{(int(good) + 1) % 1_000_000:06d}"
    resp = await client.post(
        f"{ADMIN}/auth/mfa/verify", json={"challenge_token": body["challenge_token"], "code": bad}
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "INVALID_MFA_CODE"
    assert (await _reasons(db_session, "ops@example.com"))[-1] == "admin_mfa_failed"


async def test_totp_code_cannot_be_replayed(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    challenge = (await password_step(client, "ops@example.com")).json()["challenge_token"]
    code = code_now(auth.secret)
    first = await client.post(
        f"{ADMIN}/auth/mfa/verify", json={"challenge_token": challenge, "code": code}
    )
    assert first.status_code == 200
    challenge = (await password_step(client, "ops@example.com")).json()["challenge_token"]
    replay = await client.post(
        f"{ADMIN}/auth/mfa/verify", json={"challenge_token": challenge, "code": code}
    )
    assert replay.status_code == 401  # same time step: refused


async def test_totp_accepts_one_step_of_clock_drift_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    for offset, expected in ((3, 401), (-1, 200)):
        CLOCK.tick(totp.STEP_SECONDS * 5)
        challenge = (await password_step(client, "ops@example.com")).json()["challenge_token"]
        code = totp.code_for_step(auth.secret, totp.current_step() + offset)
        resp = await client.post(
            f"{ADMIN}/auth/mfa/verify", json={"challenge_token": challenge, "code": code}
        )
        assert resp.status_code == expected


async def test_mfa_attempts_are_rate_limited_per_challenge(
    client: AsyncClient, db_session: AsyncSession, settings
) -> None:
    await create_admin(db_session, "ops@example.com")
    body = (await password_step(client, "ops@example.com")).json()
    for _ in range(settings.ADMIN_MFA_CHALLENGE_LIMIT):
        resp = await client.post(
            f"{ADMIN}/auth/mfa/verify",
            json={"challenge_token": body["challenge_token"], "code": "000000"},
        )
        assert resp.status_code == 401
    resp = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": body["challenge_token"], "code": code_now(body["secret"])},
    )
    assert resp.status_code == 429


async def test_recovery_code_signs_in_once(client: AsyncClient, db_session: AsyncSession) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    code = auth.recovery_codes[0]
    challenge = (await password_step(client, "ops@example.com")).json()["challenge_token"]
    resp = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": challenge, "code": code.upper()},  # case-insensitive
    )
    assert resp.status_code == 200, resp.text
    me = await client.get(f"{ADMIN}/me", headers=bearer(resp.json()["access_token"]))
    assert me.json()["mfa"]["recovery_codes_remaining"] == 9

    challenge = (await password_step(client, "ops@example.com")).json()["challenge_token"]
    reuse = await client.post(
        f"{ADMIN}/auth/mfa/verify", json={"challenge_token": challenge, "code": code}
    )
    assert reuse.status_code == 401


async def test_recovery_codes_do_not_complete_enrollment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com")
    body = (await password_step(client, "ops@example.com")).json()
    resp = await client.post(
        f"{ADMIN}/auth/mfa/verify",
        json={"challenge_token": body["challenge_token"], "code": "abcde-fghij"},
    )
    assert resp.status_code == 401


@pytest.mark.parametrize("code", ["12345", "1234567", "abcdef", "abcde_fghij", "zzzzz-zzzz1"])
async def test_mfa_code_format_validation(
    client: AsyncClient, db_session: AsyncSession, code: str
) -> None:
    await create_admin(db_session, "ops@example.com")
    body = (await password_step(client, "ops@example.com")).json()
    resp = await client.post(
        f"{ADMIN}/auth/mfa/verify", json={"challenge_token": body["challenge_token"], "code": code}
    )
    assert resp.status_code == 422


async def test_expired_or_forged_challenge_is_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await create_admin(db_session, "ops@example.com")
    expired = create_admin_challenge_token(user.id, purpose="enroll", minutes=-1)
    for token in (expired, "not-a-jwt"):
        resp = await client.post(
            f"{ADMIN}/auth/mfa/verify", json={"challenge_token": token, "code": "123456"}
        )
        assert resp.status_code == 401


async def test_challenge_token_is_not_an_access_token(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com")
    body = (await password_step(client, "ops@example.com")).json()
    resp = await client.get(f"{ADMIN}/me", headers=bearer(body["challenge_token"]))
    assert resp.status_code == 401


# ----------------------------------------------------------------- user <-> admin wall


async def test_user_token_is_rejected_on_admin_routes(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    tokens = await _normal_user(client, db_session, "founder@example.com")
    resp = await client.get(f"{ADMIN}/me", headers=bearer(tokens["access_token"]))
    assert resp.status_code == 401


async def test_admin_token_is_rejected_on_user_routes(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    resp = await client.get("/api/v1/users/me", headers=auth.headers)
    assert resp.status_code == 401


async def test_admin_account_cannot_use_normal_login(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com")
    resp = await client.post(
        "/api/v1/auth/login", json={"email": "ops@example.com", "password": PASSWORD}
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "INVALID_CREDENTIALS"
    assert (await _reasons(db_session, "ops@example.com"))[-1] == "admin_account_user_login"


async def test_admin_refresh_token_is_rejected_by_user_refresh(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    resp = await client.post("/api/v1/auth/refresh", json={"refresh_token": auth.refresh})
    assert resp.status_code == 401
    # ...and the admin session is untouched by the attempt.
    ok = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert ok.status_code == 200


async def test_user_refresh_token_is_rejected_by_admin_refresh(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    tokens = await _normal_user(client, db_session, "founder@example.com")
    resp = await client.post(
        f"{ADMIN}/auth/refresh", headers=cookie_header(tokens["refresh_token"])
    )
    assert resp.status_code == 401


async def test_user_session_of_a_promoted_account_stops_refreshing(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    from app.models.admin import AdminMember

    tokens = await _normal_user(client, db_session, "founder@example.com")
    user = (
        await db_session.execute(select(User).where(User.primary_email == "founder@example.com"))
    ).scalar_one()
    db_session.add(AdminMember(user_id=user.id, permission_level="analyst"))
    await db_session.commit()
    resp = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert resp.status_code == 401


# ----------------------------------------------------------------- refresh / logout


async def test_refresh_rotates_and_reuse_revokes_the_chain(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    first = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert first.status_code == 200, first.text
    rotated = refresh_from(first)
    assert rotated and rotated != auth.refresh
    # Rotation never extends the absolute end of the session.
    assert first.json()["session_expires_at"] == auth.body["session_expires_at"]
    me = await client.get(f"{ADMIN}/me", headers=bearer(first.json()["access_token"]))
    assert me.status_code == 200

    reuse = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert reuse.status_code == 401
    assert reuse.json()["error"]["code"] == "TOKEN_REUSED"
    after = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(rotated))
    assert after.status_code == 401
    me = await client.get(f"{ADMIN}/me", headers=bearer(first.json()["access_token"]))
    assert me.status_code == 401  # the session row is checked on every request


async def test_refresh_refused_after_idle_timeout(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com", session_ttl_min=15)
    session = await _session(db_session, auth.refresh)
    session.last_used_at = datetime.now(UTC) - timedelta(minutes=16)
    await db_session.commit()
    resp = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "TOKEN_EXPIRED"
    assert (await _session(db_session, auth.refresh)).revoked_reason == "idle_timeout"


async def test_refresh_refused_after_absolute_session_end(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    session = await _session(db_session, auth.refresh)
    session.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()
    resp = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert resp.status_code == 401
    me = await client.get(f"{ADMIN}/me", headers=auth.headers)
    assert me.status_code == 401


async def test_refresh_without_cookie_is_401(client: AsyncClient) -> None:
    resp = await client.post(f"{ADMIN}/auth/refresh")
    assert resp.status_code == 401


async def test_logout_ends_the_session_immediately(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    auth = await admin_with_session(client, db_session, "ops@example.com")
    resp = await client.post(f"{ADMIN}/auth/logout", headers=cookie_header(auth.refresh))
    assert resp.status_code == 204
    cleared = next(h for h in resp.headers.get_list("set-cookie") if "forma_admin_refresh" in h)
    assert "max-age=0" in cleared.lower()
    assert (await client.get(f"{ADMIN}/me", headers=auth.headers)).status_code == 401
    again = await client.post(f"{ADMIN}/auth/refresh", headers=cookie_header(auth.refresh))
    assert again.status_code == 401
    # Logging out twice (or with no cookie) is harmless.
    assert (await client.post(f"{ADMIN}/auth/logout")).status_code == 204


# ----------------------------------------------------------------- IP allow-list + host


@pytest.mark.usefixtures("trust_test_proxy")
async def test_ip_allowlist_on_sign_in_and_every_request(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await create_admin(db_session, "ops@example.com", ip_allowlist=["10.0.0.0/24"])
    inside = {"X-Forwarded-For": "10.0.0.7"}
    outside = {"X-Forwarded-For": "192.168.1.9"}

    refused = await password_step(client, "ops@example.com", headers=outside)
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "ADMIN_IP_NOT_ALLOWED"
    assert (await _reasons(db_session, "ops@example.com"))[-1] == "admin_ip_not_allowed"

    auth = await sign_in(client, "ops@example.com", headers=inside)
    assert (await client.get(f"{ADMIN}/me", headers={**auth.headers, **inside})).status_code == 200
    moved = await client.get(f"{ADMIN}/me", headers={**auth.headers, **outside})
    assert moved.status_code == 403
    refresh = await client.post(
        f"{ADMIN}/auth/refresh", headers={**cookie_header(auth.refresh), **outside}
    )
    assert refresh.status_code == 403


async def test_forwarded_ip_from_an_untrusted_peer_is_ignored(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    # No trusted proxies configured: a client cannot claim an allowed IP.
    await create_admin(db_session, "ops@example.com", ip_allowlist=["10.0.0.0/24"])
    resp = await password_step(client, "ops@example.com", headers={"X-Forwarded-For": "10.0.0.7"})
    assert resp.status_code == 403


async def test_admin_routes_are_404_on_other_hosts(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, settings
) -> None:
    await create_admin(db_session, "ops@example.com")
    monkeypatch.setattr(settings, "ADMIN_ALLOWED_HOSTS", ["admin.forma.test"])
    wrong = await password_step(client, "ops@example.com")
    assert wrong.status_code == 404
    assert (await client.get(f"{ADMIN}/me")).status_code == 404
    right = await password_step(client, "ops@example.com", headers={"Host": "admin.forma.test"})
    assert right.status_code == 200
    # A spoofed X-Forwarded-Host from an untrusted peer does not help.
    spoof = await password_step(
        client, "ops@example.com", headers={"X-Forwarded-Host": "admin.forma.test"}
    )
    assert spoof.status_code == 404


# ----------------------------------------------------------------- settings


def _fresh_settings() -> Settings:
    """Settings from the environment only (no .env file)."""
    return Settings(_env_file=None)  # type: ignore[call-arg]


def test_production_refuses_unsafe_admin_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    base = {
        "ENVIRONMENT": "prod",
        "JWT_SECRET": "p" * 40,
        "FILE_SCANNER": "unconfigured",
    }
    for key, value in base.items():
        monkeypatch.setenv(key, value)
    with pytest.raises(ValueError, match="ADMIN_JWT_SECRET must be set"):
        _fresh_settings()
    monkeypatch.setenv("ADMIN_JWT_SECRET", "p" * 40)
    with pytest.raises(ValueError, match="must differ from JWT_SECRET"):
        _fresh_settings()
    monkeypatch.setenv("ADMIN_JWT_SECRET", "a" * 40)
    with pytest.raises(ValueError, match="MFA_ENCRYPTION_KEY must be set"):
        _fresh_settings()
    monkeypatch.setenv("MFA_ENCRYPTION_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")
    with pytest.raises(ValueError, match="ADMIN_ALLOWED_HOSTS must be set"):
        _fresh_settings()
    monkeypatch.setenv("ADMIN_ALLOWED_HOSTS", "admin.forma.app, ops.forma.app")
    monkeypatch.setenv("TRUSTED_PROXY_IPS", "10.0.0.0/8,127.0.0.1")
    ok = _fresh_settings()
    assert ok.ADMIN_ALLOWED_HOSTS == ["admin.forma.app", "ops.forma.app"]
    assert ok.TRUSTED_PROXY_IPS == ["10.0.0.0/8", "127.0.0.1"]


def test_mfa_key_must_be_32_bytes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MFA_ENCRYPTION_KEY", "dG9vLXNob3J0")
    with pytest.raises(ValueError, match="exactly 32 bytes"):
        _fresh_settings()
