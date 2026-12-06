"""Application exceptions and consistent error format.

Every error response is:
    { "error": { "code": "...", "message": "...", "details": ... } }
"""

from typing import Any


class AppException(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        details: Any = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details


def error_body(code: str, message: str, details: Any = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details}}


# Common codes (stable, machine-readable for the frontend)
class AuthError(AppException):
    pass


def invalid_credentials() -> AuthError:
    # Generic: never reveal whether the email exists or which field failed.
    return AuthError("INVALID_CREDENTIALS", "Invalid email or password.", 401)


def invalid_token(message: str = "Invalid or expired token.") -> AuthError:
    return AuthError("INVALID_TOKEN", message, 401)


def token_expired() -> AuthError:
    return AuthError("TOKEN_EXPIRED", "Token has expired.", 401)


def token_reused() -> AuthError:
    return AuthError("TOKEN_REUSED", "Refresh token reuse detected.", 401)


def email_not_verified() -> AuthError:
    return AuthError(
        "EMAIL_NOT_VERIFIED",
        "Please verify your email to continue.",
        403,
    )


def account_suspended() -> AuthError:
    return AuthError(
        "ACCOUNT_SUSPENDED",
        "Your account has been suspended.",
        403,
    )


def account_inactive() -> AuthError:
    return AuthError(
        "ACCOUNT_INACTIVE",
        "Your account is not active.",
        403,
    )


def forbidden(message: str = "You do not have permission to perform this action.") -> AuthError:
    return AuthError("FORBIDDEN", message, 403)


def rate_limited(message: str = "Too many requests. Please try again later.") -> AuthError:
    return AuthError("RATE_LIMITED", message, 429)


def invalid_mfa_code() -> AuthError:
    """Step 15a: wrong, reused or expired TOTP / recovery code."""
    return AuthError("INVALID_MFA_CODE", "Invalid verification code.", 401)


def admin_ip_not_allowed() -> AuthError:
    """Step 15a: request IP is outside the admin's allow-list."""
    return AuthError("ADMIN_IP_NOT_ALLOWED", "Access from this network is not allowed.", 403)


def validation_error(message: str, details: Any = None) -> AppException:
    return AppException("VALIDATION_ERROR", message, 422, details)


def conflict(message: str, code: str = "CONFLICT") -> AppException:
    """409. ``code`` lets a caller return a stable machine-readable code
    (Step 3d: the team page distinguishes LAST_OWNER from a generic
    conflict) without changing the default other endpoints already use."""
    return AppException(code, message, 409)


def not_found(message: str = "Resource not found.", code: str = "NOT_FOUND") -> AppException:
    return AppException(code, message, 404)


# Stable codes for team-management refusals (Step 3d item 15). Clients may
# branch on these; the HTTP status stays 409/403 so generic handling still
# works.
LAST_OWNER = "LAST_OWNER"
OWNER_TARGET = "OWNER_TARGET"
SELF_ACTION = "SELF_ACTION"
OWNER_VIA_TRANSFER_ONLY = "OWNER_VIA_TRANSFER_ONLY"
MEMBER_NOT_ACTIVE = "MEMBER_NOT_ACTIVE"
INVITE_NOT_PENDING = "INVITE_NOT_PENDING"
# Step 15a admin staff refusals (HTTP 409).
LAST_SUPER_ADMIN = "LAST_SUPER_ADMIN"
ADMIN_REVOKED = "ADMIN_REVOKED"
EMAIL_IN_USE = "EMAIL_IN_USE"
# Step 15c user / organization management refusals (HTTP 409).
ADMIN_ACCOUNT = "ADMIN_ACCOUNT"
INVALID_STATE = "INVALID_STATE"
# Step 15k: a notifiable incident cannot close before the regulator is told.
NOTIFICATION_MISSING = "NOTIFICATION_MISSING"
# Step 15l: a feature flag or platform limit key is already used.
KEY_TAKEN = "KEY_TAKEN"
# Steps 10a-10f community refusals. 409 unless noted.
SPACE_ARCHIVED = "SPACE_ARCHIVED"
SPACE_STAFF_CANNOT_LEAVE = "SPACE_STAFF_CANNOT_LEAVE"
NO_SPACE_ACCESS = "NO_SPACE_ACCESS"  # 422: admin gave a space role to someone who cannot enter
ROLE_NOT_HELD = "ROLE_NOT_HELD"  # 422
ROLE_NOT_ALLOWED = "ROLE_NOT_ALLOWED"  # 403
POST_TYPE_NOT_ALLOWED = "POST_TYPE_NOT_ALLOWED"  # 422
AMA_NOT_AVAILABLE = "AMA_NOT_AVAILABLE"  # 422 until Step 10i
ANONYMOUS_NOT_ALLOWED = "ANONYMOUS_NOT_ALLOWED"  # 422
TOO_MANY_LINKS = "TOO_MANY_LINKS"  # 422
TOO_MANY_MENTIONS = "TOO_MANY_MENTIONS"  # 422
DUPLICATE_POST = "DUPLICATE_POST"
EDIT_WINDOW_CLOSED = "EDIT_WINDOW_CLOSED"
POST_LOCKED = "POST_LOCKED"
PIN_LIMIT = "PIN_LIMIT"
MAX_DEPTH = "MAX_DEPTH"  # 422
NOT_A_QUESTION = "NOT_A_QUESTION"
OWN_ANSWER = "OWN_ANSWER"
OWN_CONTENT = "OWN_CONTENT"
# Step 10f polls.
POLL_NOT_FOUND = "POLL_NOT_FOUND"  # 404: the post is not a poll
POLL_OPTION_NOT_FOUND = "POLL_OPTION_NOT_FOUND"  # 404: not an option of this poll
POLL_CLOSED = "POLL_CLOSED"
ALREADY_VOTED = "ALREADY_VOTED"
INVALID_CLOSE_TIME = "INVALID_CLOSE_TIME"  # 422
# Step 10g content scan.
CONTENT_BLOCKED = "CONTENT_BLOCKED"  # 422: details list the issues
# Step 10h community moderation.
COMMUNITY_MUTED = "COMMUNITY_MUTED"  # 403
ADMIN_HIDDEN = "ADMIN_HIDDEN"  # 409: hidden by admin staff, space staff cannot undo
ALREADY_MUTED = "ALREADY_MUTED"  # 409: the member already has an active mute
