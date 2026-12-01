"""Shared helpers for the Step 15d verification tests (not a test module)."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.file import File
from app.models.organization import (
    MemberStatus,
    Organization,
    OrganizationMember,
    OrgRole,
    OrgType,
)
from app.models.user import AccountStatus, ReviewState, User, UserRole, UserRoleRow
from app.models.verification import (
    CHECK_TEMPLATES,
    CheckResult,
    Verification,
    VerificationCheck,
    VerificationStatus,
    VerificationType,
)
from app.tests.admin_helpers import USER_PASSWORD, bearer

OLD = datetime.now(UTC) - timedelta(days=400)


async def make_user(
    db: AsyncSession,
    email: str,
    *,
    roles: tuple[UserRole, ...] = (UserRole.jobseeker,),
    status: AccountStatus = AccountStatus.active,
    created_at: datetime | None = OLD,
) -> User:
    """An active, email-verified user. Old by default (so risk starts low)."""
    user = User(
        primary_email=email,
        password_hash=hash_password(USER_PASSWORD),
        display_name=email.split("@")[0].title(),
        status=status,
        verification=ReviewState.unverified,
        email_verified_at=datetime.now(UTC),
        region="Kolkata, WB",
    )
    if created_at is not None:
        user.created_at = created_at
    db.add(user)
    await db.flush()
    for i, role in enumerate(roles):
        db.add(UserRoleRow(user_id=user.id, role=role, is_primary=i == 0))
    await db.commit()
    return user


async def make_org(
    db: AsyncSession,
    name: str,
    *,
    type: OrgType = OrgType.employer,  # noqa: A002
    status: str = "active",
    members: tuple[tuple[User, OrgRole], ...] = (),
    created_at: datetime | None = OLD,
) -> Organization:
    org = Organization(
        name=name,
        slug=name.lower().replace(" ", "-"),
        type=type,
        status=status,
        city="Kolkata",
        region="WB",
    )
    if created_at is not None:
        org.created_at = created_at
    db.add(org)
    await db.flush()
    for user, role in members:
        db.add(
            OrganizationMember(
                org_id=org.id,
                user_id=user.id,
                role=role,
                status=MemberStatus.active,
                joined_at=datetime.now(UTC),
            )
        )
    await db.commit()
    return org


async def make_file(
    db: AsyncSession,
    owner: User,
    *,
    org: Organization | None = None,
    kind: str = "document",
    scan_status: str = "clean",
    upload_status: str = "ready",
    deleted: bool = False,
) -> File:
    fid = uuid.uuid4()
    prefix = f"organizations/{org.id}" if org is not None else f"personal/{owner.id}"
    file = File(
        id=fid,
        owner_org_id=org.id if org is not None else None,
        uploaded_by=owner.id,
        kind=kind,
        file_name="evidence.pdf",
        storage_key=f"{prefix}/{fid}/evidence.pdf",
        mime_type="application/pdf",
        byte_size=10,
        scan_status=scan_status,
        upload_status=upload_status,
        scanned_at=datetime.now(UTC),
        confirmed_at=datetime.now(UTC),
        checksum_sha256="a" * 64,
        upload_expires_at=datetime.now(UTC) + timedelta(days=1),
        deleted_at=datetime.now(UTC) if deleted else None,
    )
    db.add(file)
    await db.commit()
    return file


async def documents_for(
    db: AsyncSession, owner: User, vtype: VerificationType, *, org: Organization | None = None
) -> list[dict[str, str]]:
    """One fresh clean file per document check of ``vtype``."""
    docs = []
    for name, doc in CHECK_TEMPLATES[vtype]:
        if doc:
            file = await make_file(db, owner, org=org)
            docs.append({"check_name": name, "file_id": str(file.id)})
    return docs


async def make_verification(
    db: AsyncSession,
    *,
    user: User | None = None,
    org: Organization | None = None,
    vtype: VerificationType = VerificationType.identity,
    status: VerificationStatus = VerificationStatus.pending,
    result: CheckResult = CheckResult.pending,
    evidence_owner: User | None = None,
    submitted_at: datetime | None = None,
    expires_at: datetime | None = None,
    risk: str = "low",
    applicant_name: str | None = None,
) -> Verification:
    """A request written straight to the database (admin-side tests)."""
    now = datetime.now(UTC)
    submitted = submitted_at or now
    submitter = user or evidence_owner
    v = Verification(
        id=uuid.uuid4(),
        subject_user_id=user.id if user is not None else None,
        subject_org_id=org.id if org is not None else None,
        verification_type=vtype,
        applicant_name=applicant_name
        or (user.display_name if user is not None else org.name if org is not None else None),
        region="Kolkata, WB",
        status=status,
        risk=risk,
        sla_due_at=submitted + timedelta(hours=48),
        submitted_at=submitted,
        submitted_by=submitter.id if submitter is not None else None,
        reviewed_at=None if status == VerificationStatus.pending else now,
        expires_at=expires_at,
    )
    db.add(v)
    await db.flush()
    owner = evidence_owner or user
    for name, doc in CHECK_TEMPLATES[vtype]:
        file_id = None
        if doc and owner is not None:
            file_id = (await make_file(db, owner, org=org)).id
        db.add(
            VerificationCheck(
                verification_id=v.id,
                check_name=name,
                provider="manual",
                result=result,
                evidence_file_id=file_id,
            )
        )
    await db.commit()
    return v


async def user_headers(client: AsyncClient, email: str) -> dict[str, str]:
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": USER_PASSWORD})
    assert resp.status_code == 200, resp.text
    return bearer(resp.json()["access_token"])


async def fresh(db: AsyncSession, model: Any, row_id: uuid.UUID | None) -> Any:
    assert row_id is not None
    return (
        await db.execute(
            select(model).where(model.id == row_id).execution_options(populate_existing=True)
        )
    ).scalar_one()
