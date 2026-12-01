"""Admin console schemas (Step 15a).

Every request model uses ``extra="forbid"``: server-controlled fields
(``user_id``, ``revoked_at``, ``last_review_at``, ``two_factor_enabled``,
MFA secrets, and on ``/admin/me`` also ``permission_level``,
``ip_allowlist`` and ``session_ttl_min``) are rejected with 422 instead of
being silently dropped, so mass-assignment attempts are visible in tests.
"""

import ipaddress
import re
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.core.totp import RECOVERY_PATTERN, TOTP_PATTERN, normalise_recovery_code
from app.models.admin import AdminPermissionLevel
from app.schemas.common import clean_text

MAX_ALLOWLIST_ENTRIES = 20
_PHONE = re.compile(r"^\+?[0-9][0-9 ()\-]{5,30}$")
_INITIALS = re.compile(r"^[A-Za-z]{1,3}$")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _validate_allowlist(value: list[str]) -> list[str]:
    if len(value) > MAX_ALLOWLIST_ENTRIES:
        raise ValueError(f"at most {MAX_ALLOWLIST_ENTRIES} entries")
    seen: list[str] = []
    for entry in value:
        try:
            net = str(ipaddress.ip_network(entry.strip(), strict=False))
        except ValueError:
            raise ValueError(f"'{entry}' is not a valid IP address or CIDR range") from None
        if net not in seen:
            seen.append(net)
    return seen


def _validate_phone(value: str | None) -> str | None:
    value = clean_text(value, 32)
    if value is not None and not _PHONE.match(value):
        raise ValueError("must be a phone number (digits, spaces, +, - or brackets)")
    return value


# ------------------------------------------------------------------ auth flow


class AdminLoginRequest(_Strict):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class AdminLoginResponse(BaseModel):
    """Password step passed; the MFA step must follow.

    ``mfa_enrollment_required`` (first login, or after an MFA reset) carries
    the new authenticator secret once, as an ``otpauth://`` URI for the QR
    code plus the base32 secret for manual entry.
    """

    status: Literal["mfa_required", "mfa_enrollment_required"]
    challenge_token: str
    expires_in: int
    otpauth_uri: str | None = None
    secret: str | None = None


class AdminMfaVerifyRequest(_Strict):
    challenge_token: str = Field(min_length=1, max_length=2048)
    code: str = Field(min_length=6, max_length=16)

    @field_validator("code")
    @classmethod
    def _code_format(cls, value: str) -> str:
        value = value.strip()
        if TOTP_PATTERN.match(value):
            return value
        normalised = normalise_recovery_code(value)
        if RECOVERY_PATTERN.match(normalised):
            return normalised
        raise ValueError("must be a 6-digit code or a recovery code like abcde-fghij")


class AdminTokenResponse(BaseModel):
    """The refresh token is NOT in the body: it is set as an HttpOnly,
    SameSite=Strict cookie scoped to the admin auth path (plan A5)."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int
    session_expires_at: datetime
    # Only on the response that completes MFA enrollment; shown once.
    recovery_codes: list[str] | None = None


class RecoveryCodesRegenerateRequest(_Strict):
    code: str = Field(pattern=r"^\d{6}$")


class RecoveryCodesResponse(BaseModel):
    recovery_codes: list[str]


# ------------------------------------------------------------------ own account


class AdminPermissionRead(BaseModel):
    key: str
    label: str
    module: str
    minimum_level: AdminPermissionLevel
    can_write: bool
    can_delete: bool


class AdminMfaStatus(BaseModel):
    totp_enabled: bool
    totp_confirmed_at: datetime | None
    recovery_codes_remaining: int


class AdminMeRead(BaseModel):
    id: UUID
    email: str
    display_name: str
    handle: str | None
    title: str | None
    avatar_url: str | None
    avatar_initials: str | None
    permission_level: AdminPermissionLevel
    department: str | None
    emergency_phone: str | None
    ip_allowlist: list[str]
    session_ttl_min: int
    last_review_at: datetime | None
    admin_since: datetime
    current_session_id: UUID
    # Absolute end of the current session (the 8h cap); refresh never moves it.
    session_expires_at: datetime
    current_ip: str | None
    mfa: AdminMfaStatus
    permissions: list[AdminPermissionRead]


class AdminMeUpdate(_Strict):
    display_name: str | None = Field(default=None, max_length=160)
    title: str | None = Field(default=None, max_length=160)
    department: str | None = Field(default=None, max_length=80)
    emergency_phone: str | None = Field(default=None, max_length=32)
    avatar_initials: str | None = Field(default=None, max_length=3)

    @field_validator("display_name")
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = clean_text(value, 160)
        if cleaned is None:
            raise ValueError("must not be blank")
        return cleaned

    @field_validator("title")
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return clean_text(value, 160)

    @field_validator("department")
    @classmethod
    def _department(cls, value: str | None) -> str | None:
        return clean_text(value, 80)

    _phone = field_validator("emergency_phone")(_validate_phone)

    @field_validator("avatar_initials")
    @classmethod
    def _initials(cls, value: str | None) -> str | None:
        value = clean_text(value, 3)
        if value is not None and not _INITIALS.match(value):
            raise ValueError("must be 1 to 3 letters")
        return value.upper() if value else None

    @model_validator(mode="after")
    def _not_empty(self) -> "AdminMeUpdate":
        if not self.model_fields_set:
            raise ValueError("provide at least one field to update")
        if "display_name" in self.model_fields_set and self.display_name is None:
            raise ValueError("display_name cannot be null")
        return self


class AdminSessionRead(BaseModel):
    id: UUID
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime
    ip: str | None
    user_agent: str | None
    is_current: bool


class AdminSessionPage(BaseModel):
    items: list[AdminSessionRead]
    total: int
    limit: int
    offset: int


# ------------------------------------------------------------------ staff


class AdminStaffRead(BaseModel):
    user_id: UUID
    email: str
    display_name: str
    title: str | None
    permission_level: AdminPermissionLevel
    department: str | None
    # Only a super_admin sees other admins' emergency phone numbers.
    emergency_phone: str | None
    ip_allowlist: list[str]
    session_ttl_min: int
    mfa_enrolled: bool
    status: Literal["active", "revoked"]
    last_login_at: datetime | None
    last_review_at: datetime | None
    created_at: datetime
    revoked_at: datetime | None


class AdminStaffPage(BaseModel):
    items: list[AdminStaffRead]
    total: int
    limit: int
    offset: int


class AdminStaffCreate(_Strict):
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=160)
    permission_level: AdminPermissionLevel
    title: str | None = Field(default=None, max_length=160)
    department: str | None = Field(default=None, max_length=80)
    ip_allowlist: list[str] = Field(default_factory=list)
    session_ttl_min: int = Field(default=30, ge=5, le=480)

    @field_validator("display_name")
    @classmethod
    def _name(cls, value: str) -> str:
        cleaned = clean_text(value, 160)
        if cleaned is None:
            raise ValueError("must not be blank")
        return cleaned

    @field_validator("title")
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return clean_text(value, 160)

    @field_validator("department")
    @classmethod
    def _department(cls, value: str | None) -> str | None:
        return clean_text(value, 80)

    _allowlist = field_validator("ip_allowlist")(_validate_allowlist)


class AdminStaffUpdate(_Strict):
    permission_level: AdminPermissionLevel | None = None
    department: str | None = Field(default=None, max_length=80)
    ip_allowlist: list[str] | None = None
    session_ttl_min: int | None = Field(default=None, ge=5, le=480)

    @field_validator("department")
    @classmethod
    def _department(cls, value: str | None) -> str | None:
        return clean_text(value, 80)

    @field_validator("ip_allowlist")
    @classmethod
    def _allowlist(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else _validate_allowlist(value)

    @model_validator(mode="after")
    def _not_empty(self) -> "AdminStaffUpdate":
        if not self.model_fields_set:
            raise ValueError("provide at least one field to update")
        for field in ("permission_level", "ip_allowlist", "session_ttl_min"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class AdminReasonRequest(_Strict):
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        cleaned = clean_text(value, 500)
        if cleaned is None or len(cleaned) < 3:
            raise ValueError("must be at least 3 characters")
        return cleaned
