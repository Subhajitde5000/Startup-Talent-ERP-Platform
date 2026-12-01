"""Verification requests (Step 15d).

Rules (plan 15d, approved):

- Subjects: a user verifies themselves (identity, kyc, founder, mentor,
  investor); an organization owner/admin verifies the organization
  (company, dpiit, investor). Eligibility depends on the user's roles or
  the organization type (D2). Any other type is a 422 on
  ``verification_type``.
- One pending request per subject and type (409 ``VERIFICATION_PENDING``,
  backed by a partial unique index). A currently verified type can be
  renewed only in the last ``VERIFICATION_RENEWAL_WINDOW_DAYS`` before it
  expires (409 ``ALREADY_VERIFIED``) (D3).
- The check list is fixed per type (``CHECK_TEMPLATES``, D1). Every document
  check needs exactly one evidence file at submission: the user's own
  personal file, or a file of the same organization; ready and clean.
  Foreign, missing and unscanned files share one 422.
- Support staff record check results; managers approve, reject or revoke.
  Approval needs every check passed or skipped (409 ``CHECKS_INCOMPLETE``,
  D4) and a live, unsuspended subject (409 ``INVALID_STATE``, D13). Staff
  cannot act on themselves or an organization they belong to
  (409 ``SELF_ACTION``).
- Risk is computed here (D6) and recomputed when a check changes.
- ``users.verification`` follows the user's requests (D7); a verified
  ``company`` request sets ``organizations.verified_at`` and its expiry or
  revocation clears it unless another company verification is current.
- Every admin write records one ``audit_events`` row in the same
  transaction; evidence downloads are audited as sensitive access. Reads
  are not audited. The applicant's submission is recorded in the
  organization/user activity log.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import BackgroundTasks
from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.exceptions import (
    INVALID_STATE,
    SELF_ACTION,
    AppException,
    conflict,
    forbidden,
    not_found,
    rate_limited,
    validation_error,
)
from app.models.activity import ActivityEventType
from app.models.audit import AuditAction, AuditTargetType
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
    RiskTier,
    Verification,
    VerificationCheck,
    VerificationStatus,
    VerificationType,
)
from app.schemas.file import FileDownloadRead
from app.schemas.verification import (
    AdminEvidence,
    AdminVerificationCheck,
    AdminVerificationDetail,
    AdminVerificationHistoryItem,
    AdminVerificationListItem,
    AdminVerificationPage,
    AdminVerificationPersonRef,
    AdminVerificationSubject,
    AdminVerificationSummary,
    EvidenceState,
    MyVerification,
    MyVerificationCheck,
    MyVerificationPage,
    VerificationCategory,
    VerificationCheckUpdate,
    VerificationCreate,
    VerificationDecision,
    VerificationOption,
    VerificationRejection,
    VerificationRequirement,
)
from app.services import activity_service, audit_service, email_service, file_service
from app.services.admin_staff_service import write_guard
from app.services.rate_limiter import rate_limiter
from app.services.storage_service import Storage

PERM_SUMMARY = "verifications.summary"
PERM_READ = "verifications.read"
PERM_REVIEW = "verifications.review"
PERM_DECIDE = "verifications.decide"

VERIFICATION_PENDING = "VERIFICATION_PENDING"
ALREADY_VERIFIED = "ALREADY_VERIFIED"
CHECKS_INCOMPLETE = "CHECKS_INCOMPLETE"
EVIDENCE_DELETED = "EVIDENCE_DELETED"

EVIDENCE_KINDS = ("document", "image", "legal", "other")
PROVIDER_MANUAL = "manual"
HISTORY_PREVIEW = 5
RISK_LOOKBACK_DAYS = 90
NEW_ACCOUNT_DAYS = 7
ORG_SUBMITTER_ROLES = {OrgRole.owner, OrgRole.admin}

# D2: who may ask for which type. ``None`` = anyone of that subject kind.
USER_TYPES: dict[VerificationType, UserRole | None] = {
    VerificationType.identity: None,
    VerificationType.kyc: None,
    VerificationType.founder: UserRole.startup,
    VerificationType.mentor: UserRole.mentor,
    VerificationType.investor: UserRole.investor,
}
ORG_TYPES: dict[VerificationType, set[OrgType] | None] = {
    VerificationType.company: None,
    VerificationType.dpiit: {OrgType.startup},
    VerificationType.investor: {OrgType.investor_firm},
}

TYPE_LABELS: dict[str, str] = {
    VerificationType.identity: "identity",
    VerificationType.kyc: "KYC",
    VerificationType.founder: "founder",
    VerificationType.mentor: "mentor",
    VerificationType.investor: "investor",
    VerificationType.company: "company",
    VerificationType.dpiit: "DPIIT recognition",
}

_CLOSED_OK = {CheckResult.passed.value, CheckResult.skipped.value}


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _opt_aware(value: datetime | None) -> datetime | None:
    return _aware(value) if value is not None else None


def _like(q: str) -> str:
    return "%" + q.lower().replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"


def _as_uuid(q: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(q)
    except ValueError:
        return None


def _template_names(vtype: str) -> list[str]:
    return [name for name, _ in CHECK_TEMPLATES[VerificationType(vtype)]]


def _document_checks(vtype: str) -> set[str]:
    return {name for name, doc in CHECK_TEMPLATES[VerificationType(vtype)] if doc}


def _is_current(v: Verification, now: datetime) -> bool:
    """Verified and not past its expiry (the CLI may not have run yet)."""
    return v.status == VerificationStatus.verified and (
        v.expires_at is None or _aware(v.expires_at) > now
    )


def category_of(vtype: str, org_type: str | None) -> VerificationCategory | None:
    """Queue tab of /admin/verifications (identity/kyc have none)."""
    if vtype in (VerificationType.founder, VerificationType.dpiit):
        return "startup"
    if vtype == VerificationType.mentor:
        return "mentor"
    if vtype == VerificationType.investor:
        return "investor"
    if vtype == VerificationType.company:
        if org_type == OrgType.startup:
            return "startup"
        if org_type in (OrgType.employer, OrgType.agency):
            return "employer"
        if org_type == OrgType.investor_firm:
            return "investor"
    return None


def _category_condition(category: VerificationCategory) -> ColumnElement[bool]:
    vtype, company = Verification.verification_type, VerificationType.company
    if category == "startup":
        return or_(
            vtype.in_([VerificationType.founder, VerificationType.dpiit]),
            and_(vtype == company, Organization.type == OrgType.startup),
        )
    if category == "mentor":
        return vtype == VerificationType.mentor
    if category == "investor":
        return or_(
            vtype == VerificationType.investor,
            and_(vtype == company, Organization.type == OrgType.investor_firm),
        )
    return and_(vtype == company, Organization.type.in_([OrgType.employer, OrgType.agency]))


# ------------------------------------------------------------------ subjects


@dataclass
class Subject:
    user: User | None = None
    org: Organization | None = None

    @property
    def kind(self) -> Literal["user", "organization"]:
        return "user" if self.user is not None else "organization"

    @property
    def id(self) -> uuid.UUID:
        return self.user.id if self.user is not None else self._org.id

    @property
    def _org(self) -> Organization:
        assert self.org is not None
        return self.org

    @property
    def name(self) -> str:
        return self.user.display_name if self.user is not None else self._org.name

    @property
    def region(self) -> str | None:
        if self.user is not None:
            return self.user.region
        parts = [p for p in (self._org.city, self._org.region) if p]
        return ", ".join(parts)[:120] or None

    @property
    def created_at(self) -> datetime:
        return _aware(self.user.created_at if self.user is not None else self._org.created_at)

    @property
    def live(self) -> bool:
        """Not deleted and not suspended (D13)."""
        if self.user is not None:
            return self.user.deleted_at is None and self.user.status in (
                AccountStatus.active,
                AccountStatus.pending,
            )
        return self._org.deleted_at is None and self._org.status == AccountStatus.active.value

    def condition(self) -> ColumnElement[bool]:
        if self.user is not None:
            return Verification.subject_user_id == self.user.id
        return Verification.subject_org_id == self._org.id


async def _subject_of(db: AsyncSession, v: Verification, *, lock: bool = False) -> Subject:
    if v.subject_user_id is not None:
        uq = select(User).where(User.id == v.subject_user_id)
        if lock:
            uq = uq.with_for_update()
        return Subject(
            user=(await db.execute(uq.execution_options(populate_existing=True))).scalar_one()
        )
    oq = select(Organization).where(Organization.id == v.subject_org_id)
    if lock:
        oq = oq.with_for_update()
    return Subject(
        org=(await db.execute(oq.execution_options(populate_existing=True))).scalar_one()
    )


async def _active_roles(db: AsyncSession, user_id: uuid.UUID) -> list[str]:
    rows = await db.execute(
        select(UserRoleRow.role)
        .where(UserRoleRow.user_id == user_id, UserRoleRow.revoked_at.is_(None))
        .order_by(UserRoleRow.is_primary.desc(), UserRoleRow.role)
    )
    return [str(r) for r in rows.scalars()]


async def _is_active_member(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    found = await db.scalar(
        select(OrganizationMember.id).where(
            OrganizationMember.org_id == org_id,
            OrganizationMember.user_id == user_id,
            OrganizationMember.status == MemberStatus.active,
            OrganizationMember.deleted_at.is_(None),
        )
    )
    return found is not None


# ------------------------------------------------------------------ risk + subject state


async def _compute_risk(
    db: AsyncSession, v: Verification, subject: Subject, checks: Sequence[VerificationCheck]
) -> RiskTier:
    """D6: high on any failed check; medium after a recent reject/revoke or
    for an account younger than a week; low otherwise."""
    if any(c.result == CheckResult.failed for c in checks):
        return RiskTier.high
    now = _now()
    if subject.created_at > now - timedelta(days=NEW_ACCOUNT_DAYS):
        return RiskTier.medium
    recent = await db.scalar(
        select(func.count())
        .select_from(Verification)
        .where(
            subject.condition(),
            Verification.id != v.id,
            Verification.status.in_([VerificationStatus.rejected, VerificationStatus.revoked]),
            Verification.reviewed_at >= now - timedelta(days=RISK_LOOKBACK_DAYS),
        )
    )
    return RiskTier.medium if recent else RiskTier.low


async def _sync_user_verification(db: AsyncSession, user: User) -> None:
    """D7: verified if any request is current, else pending if one is open,
    else the latest outcome (revoked counts as rejected)."""
    rows = list(
        (await db.execute(select(Verification).where(Verification.subject_user_id == user.id)))
        .scalars()
        .all()
    )
    if not rows:
        return
    now = _now()
    if any(_is_current(v, now) for v in rows):
        user.verification = ReviewState.verified
        return
    if any(v.status == VerificationStatus.pending for v in rows):
        user.verification = ReviewState.pending
        return

    def outcome_at(v: Verification) -> datetime:
        if v.status == VerificationStatus.expired and v.expires_at is not None:
            return _aware(v.expires_at)
        return _aware(v.reviewed_at or v.submitted_at)

    latest = max(rows, key=outcome_at)
    user.verification = (
        ReviewState.expired if latest.status == VerificationStatus.expired else ReviewState.rejected
    )


async def _clear_org_verified(db: AsyncSession, org: Organization, ended: Verification) -> None:
    """A company verification ended: clear ``verified_at`` unless another
    company verification of the organization is still current."""
    others = (
        await db.execute(
            select(Verification).where(
                Verification.subject_org_id == org.id,
                Verification.verification_type == VerificationType.company,
                Verification.status == VerificationStatus.verified,
                Verification.id != ended.id,
            )
        )
    ).scalars()
    now = _now()
    if not any(_is_current(v, now) for v in others):
        org.verified_at = None


async def _after_outcome(db: AsyncSession, v: Verification, subject: Subject) -> None:
    if subject.user is not None:
        await _sync_user_verification(db, subject.user)
    elif v.verification_type == VerificationType.company and subject.org is not None:
        if v.status == VerificationStatus.verified:
            subject.org.verified_at = v.reviewed_at
        else:
            await _clear_org_verified(db, subject.org, v)


# ------------------------------------------------------------------ notifications


@dataclass(frozen=True)
class Notice:
    to: str
    subject: str
    body: str


async def _recipients(db: AsyncSession, subject: Subject) -> list[str]:
    if subject.user is not None:
        u = subject.user
        ok = u.deleted_at is None and u.status in (AccountStatus.active, AccountStatus.pending)
        return [u.primary_email] if ok else []
    rows = await db.execute(
        select(User.primary_email)
        .join(OrganizationMember, OrganizationMember.user_id == User.id)
        .where(
            OrganizationMember.org_id == subject.id,
            OrganizationMember.status == MemberStatus.active,
            OrganizationMember.deleted_at.is_(None),
            OrganizationMember.role.in_(list(ORG_SUBMITTER_ROLES)),
            User.status == AccountStatus.active,
            User.deleted_at.is_(None),
        )
        .order_by(User.primary_email)
    )
    return list(rows.scalars())


def _notice_text(v: Verification, subject: Subject, event: str) -> tuple[str, str]:
    label = TYPE_LABELS[v.verification_type]
    prefix = f"[{subject.name}] " if subject.kind == "organization" else ""
    whose = (
        f"The {label} verification of {subject.name}" if prefix else f"Your {label} verification"
    )
    if event == "approved":
        until = _aware(v.expires_at).date().isoformat() if v.expires_at else "further notice"
        title, line = "approved", f"{whose} has been approved. It is valid until {until}."
    elif event == "rejected":
        title, line = "was not approved", f"{whose} was not approved."
    elif event == "revoked":
        title, line = "was revoked", f"{whose} has been revoked."
    else:
        title = "has expired"
        line = f"{whose} has expired. Send a new request to be verified again."
    lines = [line]
    if v.applicant_message and event in ("rejected", "revoked"):
        lines += ["", "Message from the Forma review team:", v.applicant_message]
    lines += ["", "— The Forma team"]
    return f"{prefix}{label[0].upper()}{label[1:]} verification {title}", "\n".join(lines)


async def notices_for(
    db: AsyncSession, v: Verification, subject: Subject, event: str
) -> list[Notice]:
    title, body = _notice_text(v, subject, event)
    return [Notice(to, title, body) for to in await _recipients(db, subject)]


async def send_notices(notices: Sequence[Notice]) -> None:
    for n in notices:
        await email_service.safe_send_email(n.to, n.subject, n.body)


def _dispatch(notices: list[Notice], background_tasks: BackgroundTasks | None) -> None:
    if notices and background_tasks is not None:
        background_tasks.add_task(send_notices, notices)


# ------------------------------------------------------------------ shared loading


async def _checks(
    db: AsyncSession, ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[VerificationCheck]]:
    out: dict[uuid.UUID, list[VerificationCheck]] = {i: [] for i in ids}
    if not ids:
        return out
    rows = await db.execute(
        select(VerificationCheck)
        .where(VerificationCheck.verification_id.in_(ids))
        .execution_options(populate_existing=True)
    )
    for c in rows.scalars():
        out[c.verification_id].append(c)
    return out


def _ordered(v: Verification, checks: list[VerificationCheck]) -> list[VerificationCheck]:
    names = _template_names(v.verification_type)
    return sorted(
        checks,
        key=lambda c: (names.index(c.check_name) if c.check_name in names else 99, c.check_name),
    )


async def _files(db: AsyncSession, checks: Sequence[VerificationCheck]) -> dict[uuid.UUID, File]:
    ids = {c.evidence_file_id for c in checks if c.evidence_file_id is not None}
    if not ids:
        return {}
    rows = await db.execute(select(File).where(File.id.in_(ids)))
    return {f.id: f for f in rows.scalars()}


def _evidence_state(
    c: VerificationCheck, files: dict[uuid.UUID, File], doc_checks: set[str]
) -> EvidenceState | None:
    if c.evidence_file_id is None:
        # The file row was purged (FK set to NULL) after the owner deleted it.
        return "deleted" if c.check_name in doc_checks else None
    f = files.get(c.evidence_file_id)
    if f is None or f.deleted_at is not None or f.purged_at is not None:
        return "deleted"
    if f.upload_status == "ready" and f.scan_status == "clean":
        return "available"
    return "not_ready"


def _counts(checks: Sequence[VerificationCheck]) -> dict[str, int]:
    results = [c.result for c in checks]
    return {
        "checks_total": len(results),
        "checks_passed": results.count(CheckResult.passed),
        "checks_failed": results.count(CheckResult.failed),
        "checks_pending": results.count(CheckResult.pending),
    }


def _list_item(
    v: Verification,
    org_type: str | None,
    checks: Sequence[VerificationCheck],
    now: datetime,
    email: str | None = None,
) -> dict[str, Any]:
    sla = _opt_aware(v.sla_due_at)
    return {
        "id": v.id,
        "verification_type": v.verification_type,
        "subject_kind": "user" if v.subject_user_id is not None else "organization",
        "subject_id": v.subject_user_id or v.subject_org_id,
        "category": category_of(v.verification_type, org_type),
        "applicant_name": v.applicant_name,
        "subject_email": email if v.subject_user_id is not None else None,
        "region": v.region,
        "status": v.status,
        "risk": v.risk,
        "sla_due_at": sla,
        "sla_breached": v.status == VerificationStatus.pending and sla is not None and sla < now,
        "submitted_at": _aware(v.submitted_at),
        "reviewed_at": _opt_aware(v.reviewed_at),
        "expires_at": _opt_aware(v.expires_at),
        **_counts(checks),
    }


# ------------------------------------------------------------------ admin: reads


async def list_verifications(
    db: AsyncSession,
    *,
    status: VerificationStatus | None,
    verification_type: VerificationType | None,
    subject_kind: Literal["user", "organization"] | None,
    category: VerificationCategory | None,
    risk: RiskTier | None,
    q: str | None,
    sla_breached: bool | None,
    expiring_within_days: int | None,
    sort: Literal["submitted_desc", "sla_asc", "expires_asc"],
    limit: int,
    offset: int,
) -> AdminVerificationPage:
    now = _now()
    conditions: list[ColumnElement[bool]] = []
    if status is not None:
        conditions.append(Verification.status == status)
    if verification_type is not None:
        conditions.append(Verification.verification_type == verification_type)
    if subject_kind == "user":
        conditions.append(Verification.subject_user_id.is_not(None))
    elif subject_kind == "organization":
        conditions.append(Verification.subject_org_id.is_not(None))
    if category is not None:
        conditions.append(_category_condition(category))
    if risk is not None:
        conditions.append(Verification.risk == risk)
    breached = and_(
        Verification.status == VerificationStatus.pending, Verification.sla_due_at < now
    )
    if sla_breached is True:
        conditions.append(breached)
    elif sla_breached is False:
        conditions.append(~breached)
    if expiring_within_days is not None:
        conditions += [
            Verification.status == VerificationStatus.verified,
            Verification.expires_at > now,
            Verification.expires_at <= now + timedelta(days=expiring_within_days),
        ]
    if q:
        matches: list[ColumnElement[bool]] = [
            func.lower(Verification.applicant_name).like(_like(q), escape="\\")
        ]
        as_id = _as_uuid(q)
        if as_id is not None:
            matches += [
                Verification.id == as_id,
                Verification.subject_user_id == as_id,
                Verification.subject_org_id == as_id,
            ]
        conditions.append(or_(*matches))
    base = (
        select(Verification, Organization.type, User.primary_email)
        .outerjoin(Organization, Organization.id == Verification.subject_org_id)
        .outerjoin(User, User.id == Verification.subject_user_id)
    )
    total = await db.scalar(
        select(func.count())
        .select_from(Verification)
        .outerjoin(Organization, Organization.id == Verification.subject_org_id)
        .where(*conditions)
    )
    sort_key: dict[str, ColumnElement[Any]] = {
        "submitted_desc": Verification.submitted_at.desc(),
        "sla_asc": Verification.sla_due_at.asc(),
        "expires_asc": Verification.expires_at.asc(),
    }
    rows = (
        await db.execute(
            base.where(*conditions)
            .order_by(sort_key[sort], Verification.id)
            .limit(limit)
            .offset(offset)
        )
    ).all()
    checks = await _checks(db, [r[0].id for r in rows])
    return AdminVerificationPage(
        items=[
            AdminVerificationListItem(**_list_item(v, org_type, checks[v.id], now, email))
            for v, org_type, email in rows
        ],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def summary(db: AsyncSession) -> AdminVerificationSummary:
    now = _now()
    week = now - timedelta(days=7)
    pending = Verification.status == VerificationStatus.pending
    verified = Verification.status == VerificationStatus.verified

    def count(*conds: ColumnElement[bool]) -> Any:
        return select(func.count()).select_from(Verification).where(*conds).scalar_subquery()

    row = (
        await db.execute(
            select(
                count(pending),
                count(pending, Verification.sla_due_at < now),
                count(pending, Verification.risk.in_([RiskTier.high, RiskTier.critical])),
                count(
                    verified,
                    Verification.expires_at > now,
                    Verification.expires_at <= now + timedelta(days=30),
                ),
                count(verified),
                count(verified, Verification.reviewed_at >= week),
                count(
                    Verification.status == VerificationStatus.rejected,
                    Verification.reviewed_at >= week,
                ),
            )
        )
    ).one()
    by_type = await db.execute(
        select(Verification.verification_type, func.count())
        .where(pending)
        .group_by(Verification.verification_type)
    )
    found = {VerificationType(t): int(n) for t, n in by_type.all()}
    decided = await db.execute(
        select(Verification.submitted_at, Verification.reviewed_at).where(
            Verification.status.in_([VerificationStatus.verified, VerificationStatus.rejected]),
            Verification.reviewed_at >= week,
        )
    )
    hours = [
        (_aware(reviewed) - _aware(submitted)).total_seconds() / 3600
        for submitted, reviewed in decided.all()
        if reviewed is not None
    ]
    return AdminVerificationSummary(
        pending=row[0],
        sla_breached=row[1],
        high_risk_pending=row[2],
        expiring_within_30_days=row[3],
        verified=row[4],
        approved_last_7_days=row[5],
        rejected_last_7_days=row[6],
        avg_turnaround_hours_7d=round(sum(hours) / len(hours), 1) if hours else None,
        pending_by_type={t: found.get(t, 0) for t in VerificationType},
    )


async def _verification_or_404(
    db: AsyncSession, verification_id: uuid.UUID, *, lock: bool = False
) -> Verification:
    query = (
        select(Verification)
        .where(Verification.id == verification_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    v = (await db.execute(query)).scalar_one_or_none()
    if v is None:
        raise not_found("Verification not found.")
    return v


async def _people(
    db: AsyncSession, ids: set[uuid.UUID | None]
) -> dict[uuid.UUID, AdminVerificationPersonRef]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = await db.execute(select(User.id, User.display_name).where(User.id.in_(wanted)))
    return {uid: AdminVerificationPersonRef(id=uid, display_name=name) for uid, name in rows.all()}


async def _subject_view(db: AsyncSession, subject: Subject) -> AdminVerificationSubject:
    if subject.user is not None:
        u = subject.user
        return AdminVerificationSubject(
            kind="user",
            id=u.id,
            name=u.display_name,
            email=u.primary_email,
            roles=await _active_roles(db, u.id),
            org_type=None,
            status=str(u.status),
            current_verification=str(u.verification),
            verified_at=None,
            created_at=_aware(u.created_at),
            deleted=u.deleted_at is not None or u.status == AccountStatus.deleted,
        )
    org = subject._org
    return AdminVerificationSubject(
        kind="organization",
        id=org.id,
        name=org.name,
        email=None,
        roles=[],
        org_type=str(org.type),
        status=org.status,
        current_verification="verified" if org.verified_at else "unverified",
        verified_at=_opt_aware(org.verified_at),
        created_at=_aware(org.created_at),
        deleted=org.deleted_at is not None,
    )


async def _detail(db: AsyncSession, v: Verification) -> AdminVerificationDetail:
    now = _now()
    subject = await _subject_of(db, v)
    checks = _ordered(v, (await _checks(db, [v.id]))[v.id])
    files = await _files(db, checks)
    people = await _people(db, {v.submitted_by, v.reviewed_by, *(c.checked_by for c in checks)})
    history = (
        await db.execute(
            select(Verification)
            .where(subject.condition(), Verification.id != v.id)
            .order_by(Verification.submitted_at.desc(), Verification.id)
            .limit(HISTORY_PREVIEW)
        )
    ).scalars()
    doc_checks = _document_checks(v.verification_type)

    def evidence(c: VerificationCheck) -> AdminEvidence | None:
        state = _evidence_state(c, files, doc_checks)
        if state is None:
            return None
        f = files.get(c.evidence_file_id) if c.evidence_file_id else None
        if f is None or state == "deleted":
            return AdminEvidence(
                file_id=c.evidence_file_id,
                file_name=None,
                mime_type=None,
                byte_size=None,
                uploaded_at=None,
                state=state,
            )
        return AdminEvidence(
            file_id=c.evidence_file_id,
            file_name=f.file_name,
            mime_type=f.mime_type,
            byte_size=f.byte_size,
            uploaded_at=_opt_aware(f.confirmed_at or f.created_at),
            state=state,
        )

    org_type = str(subject.org.type) if subject.org is not None else None
    return AdminVerificationDetail(
        **_list_item(
            v, org_type, checks, now, subject.user.primary_email if subject.user else None
        ),
        submitted_by=people.get(v.submitted_by) if v.submitted_by else None,
        reviewed_by=people.get(v.reviewed_by) if v.reviewed_by else None,
        decision_reason=v.decision_reason,
        applicant_message=v.applicant_message,
        created_at=_aware(v.created_at),
        updated_at=_aware(v.updated_at),
        checks=[
            AdminVerificationCheck(
                id=c.id,
                check_name=c.check_name,
                requires_document=c.check_name in doc_checks,
                provider=c.provider,
                result=CheckResult(c.result),
                detail=c.detail,
                evidence=evidence(c),
                checked_by=people.get(c.checked_by) if c.checked_by else None,
                checked_at=_opt_aware(c.checked_at),
                updated_at=_aware(c.updated_at),
            )
            for c in checks
        ],
        subject=await _subject_view(db, subject),
        history=[
            AdminVerificationHistoryItem(
                id=h.id,
                verification_type=VerificationType(h.verification_type),
                status=VerificationStatus(h.status),
                submitted_at=_aware(h.submitted_at),
                reviewed_at=_opt_aware(h.reviewed_at),
                expires_at=_opt_aware(h.expires_at),
            )
            for h in history
        ],
    )


async def get_verification(db: AsyncSession, verification_id: uuid.UUID) -> AdminVerificationDetail:
    return await _detail(db, await _verification_or_404(db, verification_id))


async def _check_or_404(
    db: AsyncSession, v: Verification, check_id: uuid.UUID, *, lock: bool = False
) -> VerificationCheck:
    # A check id of another verification is the same 404 as an unknown id.
    query = (
        select(VerificationCheck)
        .where(VerificationCheck.id == check_id, VerificationCheck.verification_id == v.id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    check = (await db.execute(query)).scalar_one_or_none()
    if check is None:
        raise not_found("Check not found.")
    return check


async def evidence_download(
    db: AsyncSession,
    ctx: AdminContext,
    storage: Storage,
    verification_id: uuid.UUID,
    check_id: uuid.UUID,
) -> FileDownloadRead:
    """Short-lived signed URL for one check's evidence (audited)."""
    v = await _verification_or_404(db, verification_id)
    check = await _check_or_404(db, v, check_id)
    if check.evidence_file_id is None:
        if check.check_name in _document_checks(v.verification_type):
            raise not_found("The applicant deleted this file.", code=EVIDENCE_DELETED)
        raise not_found("This check has no evidence file.")
    file = await db.get(File, check.evidence_file_id)
    if file is None or file.deleted_at is not None or file.purged_at is not None:
        raise not_found("The applicant deleted this file.", code=EVIDENCE_DELETED)
    settings = get_settings()
    await file_service.enforce_limit(
        f"file_download:{ctx.user.id}", settings.FILE_DOWNLOAD_LIMIT, 300
    )
    url, expires_in = await file_service.sign_ready_download(file, "original", storage, inline=True)
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.verification_evidence_viewed,
        permission=PERM_READ,
        target_type=AuditTargetType.verification,
        target_id=v.id,
        target_field=f"checks.{check.check_name}.evidence",
        org_id=v.subject_org_id,
        after={"file_id": file.id, "check_id": check.id},
    )
    await db.commit()
    return FileDownloadRead(
        url=url, expires_in=expires_in, file_name=file.file_name, mime_type=file.mime_type
    )


# ------------------------------------------------------------------ admin: writes


async def _writable(
    db: AsyncSession, ctx: AdminContext, verification_id: uuid.UUID
) -> tuple[Verification, Subject]:
    """Rate limit, the locked request, then the self-review guard."""
    await write_guard(ctx)
    v = await _verification_or_404(db, verification_id, lock=True)
    if v.subject_user_id == ctx.user.id or (
        v.subject_org_id is not None and await _is_active_member(db, v.subject_org_id, ctx.user.id)
    ):
        raise conflict(
            "You cannot review your own verification or one of an organization you belong to.",
            code=SELF_ACTION,
        )
    return v, await _subject_of(db, v, lock=True)


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    v: Verification,
    *,
    permission: str,
    reason: str,
    field: str,
    before: dict[str, Any],
    after: dict[str, Any],
) -> None:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=AuditTargetType.verification,
        target_id=v.id,
        target_field=field,
        org_id=v.subject_org_id,
        reason=reason,
        before=before,
        after=after,
    )


async def _commit_detail(db: AsyncSession, v: Verification) -> AdminVerificationDetail:
    await db.commit()
    return await _detail(db, await _verification_or_404(db, v.id))


async def update_check(
    db: AsyncSession,
    ctx: AdminContext,
    verification_id: uuid.UUID,
    check_id: uuid.UUID,
    payload: VerificationCheckUpdate,
) -> AdminVerificationDetail:
    v, subject = await _writable(db, ctx, verification_id)
    check = await _check_or_404(db, v, check_id, lock=True)
    if v.status != VerificationStatus.pending:
        raise conflict(
            f"Checks can only change while the request is pending (now {v.status}).", INVALID_STATE
        )
    detail = payload.detail if "detail" in payload.model_fields_set else check.detail
    if check.result == payload.result and check.detail == detail:
        raise conflict("Nothing would change.", INVALID_STATE)
    before = {"result": check.result, "detail": check.detail, "risk": v.risk}
    check.result = payload.result
    check.detail = detail
    check.checked_by = ctx.user.id
    check.checked_at = _now()
    checks = (await _checks(db, [v.id]))[v.id]
    v.risk = await _compute_risk(db, v, subject, checks)
    await _audit(
        db,
        ctx,
        AuditAction.verification_check_updated,
        v,
        permission=PERM_REVIEW,
        reason=payload.reason,
        field=f"checks.{check.check_name}",
        before=before,
        after={"result": check.result, "detail": check.detail, "risk": v.risk},
    )
    return await _commit_detail(db, v)


async def approve(
    db: AsyncSession,
    ctx: AdminContext,
    verification_id: uuid.UUID,
    payload: VerificationDecision,
    background_tasks: BackgroundTasks | None = None,
) -> AdminVerificationDetail:
    v, subject = await _writable(db, ctx, verification_id)
    if v.status != VerificationStatus.pending:
        raise conflict(f"Only pending requests can be approved (now {v.status}).", INVALID_STATE)
    checks = (await _checks(db, [v.id]))[v.id]
    open_checks = sorted(c.check_name for c in checks if c.result not in _CLOSED_OK)
    if open_checks:
        raise conflict(
            "Every check must be passed or skipped first: " + ", ".join(open_checks) + ".",
            CHECKS_INCOMPLETE,
        )
    if not subject.live:
        raise conflict("The applicant account is deleted or suspended.", INVALID_STATE)
    now = _now()
    v.status = VerificationStatus.verified
    v.reviewed_by = ctx.user.id
    v.reviewed_at = now
    v.decision_reason = payload.reason
    v.applicant_message = None
    v.expires_at = now + timedelta(days=get_settings().VERIFICATION_VALIDITY_DAYS)
    await _after_outcome(db, v, subject)
    await _audit(
        db,
        ctx,
        AuditAction.verification_approved,
        v,
        permission=PERM_DECIDE,
        reason=payload.reason,
        field="status",
        before={"status": VerificationStatus.pending},
        after={"status": v.status, "expires_at": v.expires_at, "risk": v.risk},
    )
    notices = await notices_for(db, v, subject, "approved")
    detail = await _commit_detail(db, v)
    _dispatch(notices, background_tasks)
    return detail


async def _close(
    db: AsyncSession,
    ctx: AdminContext,
    verification_id: uuid.UUID,
    payload: VerificationRejection,
    background_tasks: BackgroundTasks | None,
    *,
    revoke: bool,
) -> AdminVerificationDetail:
    v, subject = await _writable(db, ctx, verification_id)
    now = _now()
    if revoke and not _is_current(v, now):
        raise conflict(
            f"Only current verifications can be revoked (now {v.status}).", INVALID_STATE
        )
    if not revoke and v.status != VerificationStatus.pending:
        raise conflict(f"Only pending requests can be rejected (now {v.status}).", INVALID_STATE)
    before = {"status": v.status, "expires_at": v.expires_at}
    v.status = VerificationStatus.revoked if revoke else VerificationStatus.rejected
    v.reviewed_by = ctx.user.id
    v.reviewed_at = now
    v.decision_reason = payload.reason
    v.applicant_message = payload.applicant_message
    await _after_outcome(db, v, subject)
    await _audit(
        db,
        ctx,
        AuditAction.verification_revoked if revoke else AuditAction.verification_rejected,
        v,
        permission=PERM_DECIDE,
        reason=payload.reason,
        field="status",
        before=before,
        after={"status": v.status, "applicant_message": v.applicant_message},
    )
    notices = await notices_for(db, v, subject, "revoked" if revoke else "rejected")
    detail = await _commit_detail(db, v)
    _dispatch(notices, background_tasks)
    return detail


async def reject(
    db: AsyncSession,
    ctx: AdminContext,
    verification_id: uuid.UUID,
    payload: VerificationRejection,
    background_tasks: BackgroundTasks | None = None,
) -> AdminVerificationDetail:
    return await _close(db, ctx, verification_id, payload, background_tasks, revoke=False)


async def revoke(
    db: AsyncSession,
    ctx: AdminContext,
    verification_id: uuid.UUID,
    payload: VerificationRejection,
    background_tasks: BackgroundTasks | None = None,
) -> AdminVerificationDetail:
    return await _close(db, ctx, verification_id, payload, background_tasks, revoke=True)


# ------------------------------------------------------------------ expiry (CLI)


@dataclass
class ExpiryResult:
    expired: int
    notices: list[Notice]


async def expire_due(db: AsyncSession) -> ExpiryResult:
    """Mark every verification past ``expires_at`` as expired (idempotent).

    One audit row per request (system actor). Commits; returns how many
    expired and the emails to send.
    """
    now = _now()
    due = list(
        (
            await db.execute(
                select(Verification)
                .where(
                    Verification.status == VerificationStatus.verified,
                    Verification.expires_at <= now,
                )
                .order_by(Verification.expires_at, Verification.id)
                .with_for_update()
            )
        ).scalars()
    )
    notices: list[Notice] = []
    for v in due:
        subject = await _subject_of(db, v, lock=True)
        v.status = VerificationStatus.expired
        await _after_outcome(db, v, subject)
        await audit_service.record(
            db,
            audit_service.SYSTEM_CLI,
            AuditAction.verification_expired,
            target_type=AuditTargetType.verification,
            target_id=v.id,
            target_field="status",
            org_id=v.subject_org_id,
            before={"status": VerificationStatus.verified, "expires_at": v.expires_at},
            after={"status": VerificationStatus.expired},
        )
        notices += await notices_for(db, v, subject, "expired")
    await db.commit()
    return ExpiryResult(expired=len(due), notices=notices)


# ------------------------------------------------------------------ applicants


def _field_error(loc: list[str | int], message: str) -> AppException:
    return validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )


async def _subject_blocks(
    db: AsyncSession, subject: Subject
) -> dict[str, tuple[Literal["PENDING", "VERIFIED"], datetime | None]]:
    """Per type: why a new request is refused right now (D3)."""
    now = _now()
    window = timedelta(days=get_settings().VERIFICATION_RENEWAL_WINDOW_DAYS)
    rows = (
        await db.execute(
            select(Verification).where(
                subject.condition(),
                Verification.status.in_([VerificationStatus.pending, VerificationStatus.verified]),
            )
        )
    ).scalars()
    out: dict[str, tuple[Literal["PENDING", "VERIFIED"], datetime | None]] = {}
    for v in rows:
        if v.status == VerificationStatus.pending:
            out[v.verification_type] = ("PENDING", None)
        elif _is_current(v, now) and v.verification_type not in out:
            opens = _aware(v.expires_at) - window if v.expires_at else None
            if opens is None or opens > now:
                out[v.verification_type] = ("VERIFIED", opens)
    return out


async def _eligible_types(db: AsyncSession, subject: Subject) -> list[VerificationType]:
    if subject.user is not None:
        roles = set(await _active_roles(db, subject.user.id))
        return [t for t, need in USER_TYPES.items() if need is None or need.value in roles]
    org_type = subject._org.type
    return [t for t, allowed in ORG_TYPES.items() if allowed is None or org_type in allowed]


async def _options(
    db: AsyncSession, subject: Subject, *, may_submit: bool
) -> list[VerificationOption]:
    blocks = await _subject_blocks(db, subject)
    out = []
    for t in await _eligible_types(db, subject):
        block = blocks.get(t)
        reason: Literal["PENDING", "VERIFIED", "ROLE"] | None = block[0] if block else None
        if reason is None and not may_submit:
            reason = "ROLE"
        out.append(
            VerificationOption(
                verification_type=t,
                can_submit=reason is None,
                blocked_reason=reason,
                renewal_opens_at=block[1] if block else None,
                checks=[
                    VerificationRequirement(check_name=name, requires_document=doc)
                    for name, doc in CHECK_TEMPLATES[t]
                ],
                accepted_file_kinds=list(EVIDENCE_KINDS),
            )
        )
    return out


def _my_view(
    v: Verification, checks: list[VerificationCheck], files: dict[uuid.UUID, File]
) -> MyVerification:
    doc_checks = _document_checks(v.verification_type)
    return MyVerification(
        id=v.id,
        verification_type=VerificationType(v.verification_type),
        subject_kind="user" if v.subject_user_id is not None else "organization",
        status=VerificationStatus(v.status),
        submitted_at=_aware(v.submitted_at),
        reviewed_at=_opt_aware(v.reviewed_at),
        expires_at=_opt_aware(v.expires_at),
        applicant_message=v.applicant_message,
        checks=[
            MyVerificationCheck(
                check_name=c.check_name,
                requires_document=c.check_name in doc_checks,
                result=CheckResult(c.result),
                evidence_file_id=c.evidence_file_id,
                evidence_state=_evidence_state(c, files, doc_checks),
            )
            for c in _ordered(v, checks)
        ],
    )


async def _page(
    db: AsyncSession, subject: Subject, *, may_submit: bool, limit: int, offset: int
) -> MyVerificationPage:
    total = await db.scalar(
        select(func.count()).select_from(Verification).where(subject.condition())
    )
    rows = list(
        (
            await db.execute(
                select(Verification)
                .where(subject.condition())
                .order_by(Verification.submitted_at.desc(), Verification.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    checks = await _checks(db, [v.id for v in rows])
    files = await _files(db, [c for cs in checks.values() for c in cs])
    return MyVerificationPage(
        items=[_my_view(v, checks[v.id], files) for v in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
        options=await _options(db, subject, may_submit=may_submit),
    )


async def list_mine(db: AsyncSession, user: User, *, limit: int, offset: int) -> MyVerificationPage:
    return await _page(db, Subject(user=user), may_submit=True, limit=limit, offset=offset)


async def list_for_org(
    db: AsyncSession, user: User, org_id: uuid.UUID, *, limit: int, offset: int
) -> MyVerificationPage:
    membership = await file_service.org_access(db, user, org_id)
    org = await db.get(Organization, org_id)
    assert org is not None
    return await _page(
        db,
        Subject(org=org),
        may_submit=membership.role in ORG_SUBMITTER_ROLES,
        limit=limit,
        offset=offset,
    )


async def _submit_limit(user: User) -> None:
    settings = get_settings()
    if not await rate_limiter.check(
        f"verification_submit:{user.id}",
        settings.VERIFICATION_SUBMIT_LIMIT,
        settings.VERIFICATION_SUBMIT_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many verification requests. Please try again later.")


async def _create(
    db: AsyncSession, user: User, subject: Subject, payload: VerificationCreate
) -> MyVerification:
    vtype = payload.verification_type
    if vtype not in await _eligible_types(db, subject):
        raise _field_error(
            ["verification_type"],
            f"{TYPE_LABELS[vtype][0].upper()}{TYPE_LABELS[vtype][1:]} verification is not "
            f"available for this {'account' if subject.kind == 'user' else 'organization'}.",
        )
    block = (await _subject_blocks(db, subject)).get(vtype)
    if block and block[0] == "PENDING":
        raise conflict("A request of this type is already being reviewed.", VERIFICATION_PENDING)
    if block:
        raise conflict(
            "This verification is current; renewal opens closer to its expiry date.",
            ALREADY_VERIFIED,
        )
    template = CHECK_TEMPLATES[vtype]
    doc_names = {name for name, doc in template if doc}
    evidence: dict[str, uuid.UUID] = {}
    for i, doc in enumerate(payload.documents):
        if doc.check_name not in doc_names:
            raise _field_error(
                ["documents", i, "check_name"],
                "Not a document check of this verification type. Expected one of: "
                + ", ".join(sorted(doc_names))
                + ".",
            )
        if doc.check_name in evidence:
            raise _field_error(
                ["documents", i, "check_name"], "Each document check takes one file."
            )
        try:
            if subject.user is not None:
                await file_service.require_personal_attachment(
                    db, user, doc.file_id, EVIDENCE_KINDS, "file_id"
                )
            else:
                await file_service.require_org_attachment(
                    db, user, subject.id, doc.file_id, EVIDENCE_KINDS, "file_id"
                )
        except AppException as exc:
            if exc.status_code != 422:
                raise
            raise _field_error(["documents", i, "file_id"], exc.message) from None
        evidence[doc.check_name] = doc.file_id
    missing = sorted(doc_names - evidence.keys())
    if missing:
        raise _field_error(["documents"], "Attach a file for: " + ", ".join(missing) + ".")

    now = _now()
    v = Verification(
        id=uuid.uuid4(),
        subject_user_id=subject.user.id if subject.user is not None else None,
        subject_org_id=subject.org.id if subject.org is not None else None,
        verification_type=vtype,
        applicant_name=subject.name[:200],
        region=subject.region,
        status=VerificationStatus.pending,
        risk=RiskTier.low,
        sla_due_at=now + timedelta(hours=get_settings().VERIFICATION_SLA_HOURS),
        submitted_at=now,
        submitted_by=user.id,
    )
    checks = [
        VerificationCheck(
            id=uuid.uuid4(),
            verification_id=v.id,
            check_name=name,
            provider=PROVIDER_MANUAL,
            result=CheckResult.pending,
            evidence_file_id=evidence.get(name),
        )
        for name, _ in template
    ]
    v.risk = await _compute_risk(db, v, subject, checks)
    db.add(v)
    try:
        await db.flush()
        db.add_all(checks)
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise conflict(
            "A request of this type is already being reviewed.", VERIFICATION_PENDING
        ) from None
    if subject.user is not None:
        await _sync_user_verification(db, subject.user)
    activity_service.record(
        db,
        event_type=ActivityEventType.verification_submitted,
        summary=f"{user.display_name} sent a {TYPE_LABELS[vtype]} verification request",
        org_id=v.subject_org_id,
        actor_id=user.id,
        entity_type="verification",
        entity_id=v.id,
    )
    await db.commit()
    files = await _files(db, checks)
    return _my_view(v, checks, files)


async def submit_for_user(
    db: AsyncSession, user: User, payload: VerificationCreate
) -> MyVerification:
    await _submit_limit(user)
    return await _create(db, user, Subject(user=user), payload)


async def submit_for_org(
    db: AsyncSession, user: User, org_id: uuid.UUID, payload: VerificationCreate
) -> MyVerification:
    # Non-members (and suspended/deleted organizations) get 404; members
    # below owner/admin get 403.
    membership = await file_service.org_access(db, user, org_id)
    if membership.role not in ORG_SUBMITTER_ROLES:
        raise forbidden("Only organization owners and admins can request verification.")
    await _submit_limit(user)
    org = (
        await db.execute(select(Organization).where(Organization.id == org_id).with_for_update())
    ).scalar_one()
    return await _create(db, user, Subject(org=org), payload)
