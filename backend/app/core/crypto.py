"""Application-layer encryption for secrets at rest (Step 15a).

AES-256-GCM (``cryptography``) with a 96-bit random nonce per value. The
caller passes associated data (the owning user id), so a ciphertext copied
onto another user's row fails to decrypt instead of silently working.
Stored format: ``v1:`` + urlsafe-base64(nonce || ciphertext+tag).
"""

import base64
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings

_PREFIX = "v1:"


def _key() -> bytes:
    key = base64.urlsafe_b64decode(get_settings().MFA_ENCRYPTION_KEY)
    if len(key) != 32:
        raise ValueError("MFA_ENCRYPTION_KEY must decode to exactly 32 bytes")
    return key


def encrypt(plaintext: str, *, aad: bytes) -> str:
    nonce = os.urandom(12)
    sealed = AESGCM(_key()).encrypt(nonce, plaintext.encode("utf-8"), aad)
    return _PREFIX + base64.urlsafe_b64encode(nonce + sealed).decode("ascii")


def decrypt(token: str, *, aad: bytes) -> str:
    """Raises ``ValueError`` on an unknown format or a failed tag check."""
    if not token.startswith(_PREFIX):
        raise ValueError("unknown ciphertext format")
    raw = base64.urlsafe_b64decode(token[len(_PREFIX) :])
    try:
        plain = AESGCM(_key()).decrypt(raw[:12], raw[12:], aad)
    except Exception as exc:  # InvalidTag: wrong key, tampering or wrong row
        raise ValueError("ciphertext could not be decrypted") from exc
    return plain.decode("utf-8")
