"""Compliance registers (Step 15j): processing records, vendors, DPIAs.

- Read: analyst and above (``compliance.read``). Write: manager and above
  (``compliance.manage``). No deletes: retire a processing record,
  terminate a vendor.
- Every write takes a reason and records one ``audit_events`` row
  (category ``configuration``) in the same transaction; a write that
  changes nothing is 409 ``INVALID_STATE``.
- Vendors: ``terms_state`` is computed from ``terms_expires_on``
  (``expiring`` within ``TERMS_WARNING_DAYS``).
- DPIAs: the creating manager is the author (``created_by``). It moves
  draft -> in_review -> approved / approved_with_conditions / rejected.
  Deciding needs ``in_review``, a different manager than the author (409
  ``SELF_ACTION``), a residual risk for the approving outcomes and
  conditions for the conditional one. The decider becomes the reviewer.
  A decided assessment only changes reviewer / next review date, or is
  reopened (back to in_review: decision and conditions are cleared; the
  history keeps them).
"""

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, SELF_ACTION, conflict, not_found, validation_error
from app.models.audit import AuditAction, AuditTargetType
from app.models.compliance import (
    DPIA_DECIDED,
    ComplianceVendor,
    DataProcessingRecord,
    DpiaAssessment,
    DpiaStatus,
    LegalBasis,
    ProcessingStatus,
    VendorStatus,
)
from app.models.verification import RiskTier
from app.schemas.compliance import (
    DpiaCounts,
    DpiaCreate,
    DpiaDetail,
    DpiaPage,
    DpiaRead,
    DpiaUpdate,
    ProcessingCounts,
    ProcessingRecordCreate,
    ProcessingRecordDetail,
    ProcessingRecordPage,
    ProcessingRecordRead,
    ProcessingRecordUpdate,
    TermsState,
    VendorCounts,
    VendorCreate,
    VendorDetail,
    VendorPage,
    VendorRead,
    VendorUpdate,
)
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard

ms = moderation_service

PERM = "compliance.manage"
TERMS_WARNING_DAYS = 30
_DECIDED = [s.value for s in DPIA_DECIDED]


def _now() -> datetime:
    return datetime.now(UTC)


def _today() -> date:
    return _now().date()


def _field_error(loc: list[str | int], message: str) -> Exception:
    return validation_error(
        message, details=[{"loc": ["body", *loc], "msg": message, "type": "value_error"}]
    )


async def _locked(db: AsyncSession, model: Any, row_id: uuid.UUID, what: str) -> Any:
    found = (
        await db.execute(
            select(model)
            .where(model.id == row_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if found is None:
        raise not_found(f"{what} not found.")
    return found


async def _get(db: AsyncSession, model: Any, row_id: uuid.UUID, what: str) -> Any:
    found = await db.get(model, row_id, populate_existing=True)
    if found is None:
        raise not_found(f"{what} not found.")
    return found


def _state(row: Any, fields: tuple[str, ...]) -> dict[str, Any]:
    state: dict[str, Any] = {}
    for name in fields:
        value = getattr(row, name)
        if name == "summary" or name == "conditions":
            # Long text: the audit row keeps its length, not the body.
            state[f"{name}_length"] = len(value) if value else 0
        elif isinstance(value, datetime):
            state[name] = ms._aware(value)
        else:
            state[name] = value
    return state


async def _write(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    target_type: AuditTargetType,
    row: Any,
    *,
    reason: str,
    before: dict[str, Any] | None,
    after: dict[str, Any],
    permission: str = PERM,
) -> None:
    """Audit (only the changed keys on an update) and commit; 409 if nothing changed."""
    if before is not None:
        changed = sorted(k for k in after if after[k] != before.get(k))
        if not changed:
            raise conflict("Nothing would change.", INVALID_STATE)
        before = {k: before.get(k) for k in changed}
        after = {k: after[k] for k in changed}
        row.updated_at = _now()
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=permission,
        target_type=target_type,
        target_id=row.id,
        target_field=",".join(after) if before is not None else None,
        reason=reason,
        before=audit_service.snapshot(before),
        after=audit_service.snapshot(after),
    )
    await db.commit()


def _search(q: str | None, *columns: Any) -> ColumnElement[bool] | None:
    if not q:
        return None
    like = ms._like(q)
    as_id = ms._as_uuid(q)
    text_match = or_(*(func.lower(func.coalesce(c, "")).like(like, escape="\\") for c in columns))
    model_id = columns[0].class_.id
    return or_(model_id == as_id, text_match) if as_id is not None else text_match


async def _status_counts(db: AsyncSession, model: Any) -> dict[str, int]:
    rows = await db.execute(select(model.status, func.count()).group_by(model.status))
    return {status: int(n) for status, n in rows.all()}


async def _page(
    db: AsyncSession,
    model: Any,
    conds: list[ColumnElement[bool]],
    order: list[Any],
    limit: int,
    offset: int,
) -> tuple[list[Any], int]:
    total = await db.scalar(select(func.count()).select_from(model).where(*conds))
    rows = list(
        (
            await db.execute(
                select(model).where(*conds).order_by(*order, model.id).limit(limit).offset(offset)
            )
        ).scalars()
    )
    return rows, int(total or 0)


# ------------------------------------------------------------------ processing


_PROCESSING_FIELDS = (
    "activity",
    "purpose",
    "legal_basis",
    "subject_types",
    "recipients",
    "retention",
    "region",
    "status",
)


def _processing(row: DataProcessingRecord) -> dict[str, Any]:
    return {
        **{f: getattr(row, f) for f in _PROCESSING_FIELDS},
        "id": row.id,
        "created_at": ms._aware(row.created_at),
        "updated_at": ms._aware(row.updated_at),
    }


async def list_processing(
    db: AsyncSession,
    *,
    status: ProcessingStatus | None,
    legal_basis: LegalBasis | None,
    q: str | None,
    limit: int,
    offset: int,
) -> ProcessingRecordPage:
    m = DataProcessingRecord
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if legal_basis is not None:
        conds.append(m.legal_basis == legal_basis)
    match = _search(q, m.activity, m.purpose, m.recipients)
    if match is not None:
        conds.append(match)
    rows, total = await _page(db, m, conds, [func.lower(m.activity)], limit, offset)
    counts = await _status_counts(db, m)
    return ProcessingRecordPage(
        items=[ProcessingRecordRead(**_processing(r)) for r in rows],
        total=total,
        limit=limit,
        offset=offset,
        counts=ProcessingCounts(**{s.value: counts.get(s.value, 0) for s in ProcessingStatus}),
    )


async def get_processing(db: AsyncSession, record_id: uuid.UUID) -> ProcessingRecordDetail:
    row = await _get(db, DataProcessingRecord, record_id, "Processing record")
    return ProcessingRecordDetail(
        **_processing(row),
        history=await ms.target_history(db, AuditTargetType.processing_record, row.id),
    )


async def create_processing(
    db: AsyncSession, ctx: AdminContext, payload: ProcessingRecordCreate
) -> ProcessingRecordDetail:
    await write_guard(ctx)
    now = _now()
    row = DataProcessingRecord(
        id=uuid.uuid4(),
        **payload.model_dump(include=set(_PROCESSING_FIELDS)),
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await _write(
        db,
        ctx,
        AuditAction.processing_record_created,
        AuditTargetType.processing_record,
        row,
        reason=payload.reason,
        before=None,
        after=_state(row, _PROCESSING_FIELDS),
    )
    return await get_processing(db, row.id)


async def update_processing(
    db: AsyncSession, ctx: AdminContext, record_id: uuid.UUID, payload: ProcessingRecordUpdate
) -> ProcessingRecordDetail:
    await write_guard(ctx)
    row = await _locked(db, DataProcessingRecord, record_id, "Processing record")
    before = _state(row, _PROCESSING_FIELDS)
    for name in payload.model_fields_set & set(_PROCESSING_FIELDS):
        setattr(row, name, getattr(payload, name))
    await _write(
        db,
        ctx,
        AuditAction.processing_record_updated,
        AuditTargetType.processing_record,
        row,
        reason=payload.reason,
        before=before,
        after=_state(row, _PROCESSING_FIELDS),
    )
    return await get_processing(db, row.id)


# ------------------------------------------------------------------ vendors


_VENDOR_FIELDS = (
    "vendor",
    "service",
    "region",
    "terms",
    "terms_expires_on",
    "risk_tier",
    "status",
)


def _terms_state(expires: date | None, today: date) -> TermsState:
    if expires is None:
        return "none"
    if expires < today:
        return "expired"
    if expires <= today + timedelta(days=TERMS_WARNING_DAYS):
        return "expiring"
    return "current"


def _vendor(row: ComplianceVendor, today: date) -> dict[str, Any]:
    return {
        **{f: getattr(row, f) for f in _VENDOR_FIELDS},
        "id": row.id,
        "terms_state": _terms_state(row.terms_expires_on, today),
        "created_at": ms._aware(row.created_at),
        "updated_at": ms._aware(row.updated_at),
    }


async def list_vendors(
    db: AsyncSession,
    *,
    status: VendorStatus | None,
    risk_tier: RiskTier | None,
    terms_state: TermsState | None,
    q: str | None,
    limit: int,
    offset: int,
) -> VendorPage:
    m = ComplianceVendor
    today = _today()
    warn = today + timedelta(days=TERMS_WARNING_DAYS)
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if risk_tier is not None:
        conds.append(m.risk_tier == risk_tier)
    if terms_state == "none":
        conds.append(m.terms_expires_on.is_(None))
    elif terms_state == "expired":
        conds.append(m.terms_expires_on < today)
    elif terms_state == "expiring":
        conds.append(and_(m.terms_expires_on >= today, m.terms_expires_on <= warn))
    elif terms_state == "current":
        conds.append(m.terms_expires_on > warn)
    match = _search(q, m.vendor, m.service, m.region)
    if match is not None:
        conds.append(match)
    rows, total = await _page(db, m, conds, [func.lower(m.vendor)], limit, offset)
    by_status = await _status_counts(db, m)
    live = m.status != VendorStatus.terminated

    def _count(cond: ColumnElement[bool]) -> Any:
        return select(func.count()).select_from(m).where(cond).scalar_subquery()

    expiring, expired, high = (
        await db.execute(
            select(
                _count(and_(live, m.terms_expires_on >= today, m.terms_expires_on <= warn)),
                _count(and_(live, m.terms_expires_on < today)),
                _count(and_(live, m.risk_tier.in_([RiskTier.high, RiskTier.critical]))),
            )
        )
    ).one()
    return VendorPage(
        items=[VendorRead(**_vendor(r, today)) for r in rows],
        total=total,
        limit=limit,
        offset=offset,
        counts=VendorCounts(
            **{s.value: by_status.get(s.value, 0) for s in VendorStatus},
            terms_expiring=expiring,
            terms_expired=expired,
            high_risk=high,
        ),
    )


async def get_vendor(db: AsyncSession, vendor_id: uuid.UUID) -> VendorDetail:
    row = await _get(db, ComplianceVendor, vendor_id, "Vendor")
    return VendorDetail(
        **_vendor(row, _today()),
        history=await ms.target_history(db, AuditTargetType.compliance_vendor, row.id),
    )


async def create_vendor(db: AsyncSession, ctx: AdminContext, payload: VendorCreate) -> VendorDetail:
    await write_guard(ctx)
    now = _now()
    row = ComplianceVendor(
        id=uuid.uuid4(),
        **payload.model_dump(include=set(_VENDOR_FIELDS)),
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await _write(
        db,
        ctx,
        AuditAction.compliance_vendor_created,
        AuditTargetType.compliance_vendor,
        row,
        reason=payload.reason,
        before=None,
        after=_state(row, _VENDOR_FIELDS),
    )
    return await get_vendor(db, row.id)


async def update_vendor(
    db: AsyncSession, ctx: AdminContext, vendor_id: uuid.UUID, payload: VendorUpdate
) -> VendorDetail:
    await write_guard(ctx)
    row = await _locked(db, ComplianceVendor, vendor_id, "Vendor")
    before = _state(row, _VENDOR_FIELDS)
    for name in payload.model_fields_set & set(_VENDOR_FIELDS):
        setattr(row, name, getattr(payload, name))
    await _write(
        db,
        ctx,
        AuditAction.compliance_vendor_updated,
        AuditTargetType.compliance_vendor,
        row,
        reason=payload.reason,
        before=before,
        after=_state(row, _VENDOR_FIELDS),
    )
    return await get_vendor(db, row.id)


# ------------------------------------------------------------------ DPIAs


_DPIA_FIELDS = (
    "system_name",
    "summary",
    "risk_level",
    "residual_risk",
    "reviewer_id",
    "next_review_on",
    "status",
    "conditions",
    "decided_at",
)
_DPIA_CONTENT = {"system_name", "summary", "risk_level", "residual_risk"}


def _overdue(row: DpiaAssessment, today: date) -> bool:
    return row.status in _DECIDED and row.next_review_on is not None and row.next_review_on < today


async def _dpia_items(db: AsyncSession, rows: list[DpiaAssessment]) -> list[dict[str, Any]]:
    people = await ms._people(db, {p for r in rows for p in (r.reviewer_id, r.created_by)})
    today = _today()
    return [
        {
            "id": r.id,
            "system_name": r.system_name,
            "risk_level": r.risk_level,
            "residual_risk": r.residual_risk,
            "status": r.status,
            "reviewer": people.get(r.reviewer_id) if r.reviewer_id else None,
            "created_by": people.get(r.created_by) if r.created_by else None,
            "decided_at": ms._opt_aware(r.decided_at),
            "next_review_on": r.next_review_on,
            "review_overdue": _overdue(r, today),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def list_dpias(
    db: AsyncSession,
    *,
    status: DpiaStatus | None,
    risk_level: RiskTier | None,
    review_overdue: bool,
    q: str | None,
    limit: int,
    offset: int,
) -> DpiaPage:
    m = DpiaAssessment
    today = _today()
    overdue = and_(m.status.in_(_DECIDED), m.next_review_on < today)
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if risk_level is not None:
        conds.append(m.risk_level == risk_level)
    if review_overdue:
        conds.append(overdue)
    match = _search(q, m.system_name)
    if match is not None:
        conds.append(match)
    rows, total = await _page(db, m, conds, [m.updated_at.desc()], limit, offset)
    by_status = await _status_counts(db, m)
    overdue_n = await db.scalar(select(func.count()).select_from(m).where(overdue))
    return DpiaPage(
        items=[DpiaRead(**i) for i in await _dpia_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=DpiaCounts(
            **{s.value: by_status.get(s.value, 0) for s in DpiaStatus},
            review_overdue=int(overdue_n or 0),
        ),
    )


async def get_dpia(db: AsyncSession, dpia_id: uuid.UUID) -> DpiaDetail:
    row = await _get(db, DpiaAssessment, dpia_id, "DPIA")
    item = (await _dpia_items(db, [row]))[0]
    return DpiaDetail(
        **item,
        summary=row.summary,
        conditions=row.conditions,
        history=await ms.target_history(db, AuditTargetType.dpia, row.id),
    )


async def create_dpia(db: AsyncSession, ctx: AdminContext, payload: DpiaCreate) -> DpiaDetail:
    await write_guard(ctx)
    if payload.reviewer_id is not None:
        await ms.check_assignee(db, payload.reviewer_id, "DPIAs", field="reviewer_id")
    now = _now()
    row = DpiaAssessment(
        id=uuid.uuid4(),
        system_name=payload.system_name,
        summary=payload.summary,
        risk_level=payload.risk_level,
        residual_risk=payload.residual_risk,
        reviewer_id=payload.reviewer_id,
        next_review_on=payload.next_review_on,
        status=payload.status,
        created_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await _write(
        db,
        ctx,
        AuditAction.dpia_created,
        AuditTargetType.dpia,
        row,
        reason=payload.reason,
        before=None,
        after={**_state(row, _DPIA_FIELDS), "created_by": ctx.user.id},
    )
    return await get_dpia(db, row.id)


async def update_dpia(
    db: AsyncSession, ctx: AdminContext, dpia_id: uuid.UUID, payload: DpiaUpdate
) -> DpiaDetail:
    await write_guard(ctx)
    row = await _locked(db, DpiaAssessment, dpia_id, "DPIA")
    given = payload.model_fields_set - {"reason"}
    before = _state(row, _DPIA_FIELDS)
    target = payload.status if "status" in given else None
    deciding = target is not None and target in DPIA_DECIDED and target != row.status
    decided = row.status in _DECIDED
    action = AuditAction.dpia_updated

    if "reviewer_id" in given and payload.reviewer_id is not None:
        await ms.check_assignee(db, payload.reviewer_id, "DPIAs", field="reviewer_id")
    if "conditions" in given and target != DpiaStatus.approved_with_conditions:
        raise _field_error(
            ["conditions"], "Conditions are only given with status approved_with_conditions."
        )

    if deciding:
        if decided:
            raise conflict(f"The assessment is already {row.status}.", INVALID_STATE)
        if row.status != DpiaStatus.in_review:
            raise conflict("Send the assessment to review before deciding it.", INVALID_STATE)
        if row.created_by == ctx.user.id:
            raise conflict("You cannot decide an assessment you wrote.", SELF_ACTION)
        if "reviewer_id" in given:
            raise _field_error(["reviewer_id"], "The manager who decides becomes the reviewer.")
        edits = sorted(given & (_DPIA_CONTENT - {"residual_risk"}))
        if edits:
            raise _field_error([edits[0]], "Edit the assessment before deciding it, not with it.")
        residual = payload.residual_risk if "residual_risk" in given else row.residual_risk
        if target != DpiaStatus.rejected and residual is None:
            raise _field_error(["residual_risk"], "Give the residual risk to approve.")
        if target == DpiaStatus.approved_with_conditions and not payload.conditions:
            raise _field_error(["conditions"], "Give the conditions of the approval.")
        row.residual_risk = residual
        row.conditions = payload.conditions
        row.reviewer_id = ctx.user.id
        row.decided_at = _now()
        if "next_review_on" in given:
            row.next_review_on = payload.next_review_on
        row.status = target
        action = AuditAction.dpia_decided
    else:
        if decided:
            reopen = target == DpiaStatus.in_review
            blocked = given - {"reviewer_id", "next_review_on", "status"}
            if target is not None and target != row.status and not reopen:
                raise _field_error(["status"], "A decided assessment can only be reopened.")
            if blocked and not reopen:
                raise conflict(
                    "A decided assessment cannot be edited. Reopen it first.", INVALID_STATE
                )
            if reopen:
                row.decided_at = None
                row.conditions = None
        elif target is not None and target not in (DpiaStatus.draft, DpiaStatus.in_review):
            raise _field_error(["status"], "Unknown status change.")  # pragma: no cover
        for name in given & (_DPIA_CONTENT | {"reviewer_id", "next_review_on", "status"}):
            setattr(row, name, getattr(payload, name))
    await _write(
        db,
        ctx,
        action,
        AuditTargetType.dpia,
        row,
        reason=payload.reason,
        before=before,
        after=_state(row, _DPIA_FIELDS),
    )
    return await get_dpia(db, row.id)
