"""Admin console schemas for users and organizations (Step 15c).

Request models are strict (``extra="forbid"``): fields the server owns
(``status``, ``deleted_at``, ``verified_at``, ``verification``,
``two_factor_enabled``, role rows, ids) are rejected with 422 instead of
being silently dropped, so mass-assignment attempts show up in tests.

Fields the platform does not have yet are left out instead of being faked:
plan tier (Step 14). Open user reports came with Step 15e.
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.organization import MemberStatus, OrgRole, OrgType
from app.models.user import AccountStatus, ReviewState, UserRole
from app.schemas.admin import AdminReasonRequest
from app.schemas.profile import DeleteRequestRead

# ------------------------------------------------------------------ users


class AdminUserOrgRef(BaseModel):
    """One organization the user is an active member of."""

    org_id: UUID
    name: str
    type: OrgType
    status: str
    role: OrgRole


class AdminUserListItem(BaseModel):
    id: UUID
    email: str
    display_name: str
    roles: list[UserRole]
    status: AccountStatus
    verification: ReviewState
    two_factor_enabled: bool
    region: str | None
    # First active membership (owner/admin first, then oldest) and how many there are in total.
    primary_org: AdminUserOrgRef | None
    org_count: int
    # True for active admin staff: console actions on them go through /staff.
    is_admin: bool
    email_verified: bool
    created_at: datetime
    last_active_at: datetime | None


class AdminUserPage(BaseModel):
    items: list[AdminUserListItem]
    total: int
    limit: int
    offset: int


class AdminUserSummary(BaseModel):
    """Head-of-page numbers. Deleted accounts are not counted anywhere."""

    total_users: int
    signups_last_7_days: int
    # Percentage (0-100, one decimal) of counted users with 2FA on.
    two_factor_rate: float
    suspended: int
    by_role: dict[str, int]
    by_status: dict[str, int]
    active_organizations: int


class AdminUserMembership(BaseModel):
    org_id: UUID
    name: str
    type: OrgType
    org_status: str
    role: OrgRole
    status: MemberStatus
    title: str | None
    joined_at: datetime | None


class AdminUserSession(BaseModel):
    """A live sign-in session (refresh token itself is never returned)."""

    id: UUID
    kind: str
    user_agent: str | None
    ip: str | None
    region: str | None
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime


class AdminUserDetail(AdminUserListItem):
    handle: str | None
    headline: str | None
    locale: str
    timezone: str
    email_verified_at: datetime | None
    updated_at: datetime
    deleted_at: datetime | None
    memberships: list[AdminUserMembership]
    sessions: list[AdminUserSession]
    # Latest data (erasure/access) requests, newest first, read only. The
    # workflow on them is Step 15i.
    data_requests: list[DeleteRequestRead]
    # Open user reports filed against this account (Step 15e).
    open_reports: int


class AdminUserVerificationUpdate(AdminReasonRequest):
    state: Literal[ReviewState.verified, ReviewState.rejected, ReviewState.unverified]


class AdminUserDeleteRequest(AdminReasonRequest):
    # Typed confirmation: must equal the account's email (case-insensitive).
    confirm_email: str = Field(min_length=3, max_length=320)

    @field_validator("confirm_email")
    @classmethod
    def _strip(cls, value: str) -> str:
        return value.strip()


# ------------------------------------------------------------------ organizations


class AdminOrgListItem(BaseModel):
    id: UUID
    name: str
    slug: str
    type: OrgType
    status: str
    verified_at: datetime | None
    city: str | None
    region: str | None
    country: str | None
    member_count: int
    created_at: datetime


class AdminOrgPage(BaseModel):
    items: list[AdminOrgListItem]
    total: int
    limit: int
    offset: int


class AdminOrgMember(BaseModel):
    user_id: UUID
    display_name: str
    email: str
    # The member's own account verification (the "KYC state" column).
    verification: ReviewState
    role: OrgRole
    status: MemberStatus
    title: str | None
    is_founder: bool
    joined_at: datetime | None


class AdminOrgDetail(AdminOrgListItem):
    summary: str | None
    website: str | None
    founded_year: int | None
    logo_url: str | None
    logo_initials: str | None
    updated_at: datetime
    # Open (published, not deleted) jobs of the organization (Step 7 data).
    open_jobs: int
    # Active members, owners first, at most ``MEMBER_PREVIEW``; the total is
    # ``member_count``.
    members: list[AdminOrgMember]


class AdminOrgVerificationUpdate(AdminReasonRequest):
    verified: bool
