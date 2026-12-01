"""TOTP (RFC 6238 via ``pyotp``) and recovery codes for admin MFA (Step 15a).

- 6 digits, 30-second steps, SHA-1 (what every authenticator app supports).
- One step of clock drift is accepted either side.
- Replay protection: a code is accepted only for a time step strictly after
  the last accepted one, so the same code can never be used twice.
- Recovery codes: 10 single-use codes like ``k3m7q-2xw9p`` (50 bits each),
  stored as SHA-256 hashes; the plain codes are shown exactly once.
"""

import hmac
import re
import secrets
import time

import pyotp

STEP_SECONDS = 30
DRIFT_STEPS = 1
RECOVERY_CODE_COUNT = 10
ISSUER = "Forma Admin"

TOTP_PATTERN = re.compile(r"^\d{6}$")
RECOVERY_PATTERN = re.compile(r"^[a-z2-7]{5}-[a-z2-7]{5}$")
_RECOVERY_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567"


def now_ts() -> float:
    """Current Unix time; tests patch this to move the TOTP clock."""
    return time.time()


def new_secret() -> str:
    return pyotp.random_base32()


def provisioning_uri(secret: str, account: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=account, issuer_name=ISSUER)


def current_step() -> int:
    return int(now_ts() // STEP_SECONDS)


def code_for_step(secret: str, step: int) -> str:
    return pyotp.TOTP(secret).at(step * STEP_SECONDS)


def match_step(secret: str, code: str, *, last_step: int | None) -> int | None:
    """Return the accepted time step for ``code``, or None.

    Every candidate step is compared (constant-time) so timing does not
    reveal which drift window matched.
    """
    if not TOTP_PATTERN.match(code):
        return None
    now_step = current_step()
    matched: int | None = None
    for step in range(now_step - DRIFT_STEPS, now_step + DRIFT_STEPS + 1):
        if hmac.compare_digest(code_for_step(secret, step), code) and (
            last_step is None or step > last_step
        ):
            matched = step
    return matched


def normalise_recovery_code(code: str) -> str:
    return code.strip().lower()


def new_recovery_codes() -> list[str]:
    codes: set[str] = set()
    while len(codes) < RECOVERY_CODE_COUNT:
        raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(10))
        codes.add(f"{raw[:5]}-{raw[5:]}")
    return sorted(codes)
