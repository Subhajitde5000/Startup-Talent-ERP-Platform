"""Audit log CSV exports with maker/checker approval (Step 15b, plan D3).

- ``request_export`` (manager+): validated scope (at most
  ``AUDIT_EXPORT_MAX_DAYS`` wide, at most ``AUDIT_EXPORT_MAX_ROWS`` rows),
  status ``pending``. ``to`` is clamped to now, so an export always covers
  history that can no longer grow.
- ``approve`` / ``deny`` (super_admin, never the requester: 409
  ``SELF_ACTION``). Approval generates the CSV in the same request:
  ``approved`` -> ``processing`` -> ``ready`` (or ``failed``).
- ``download``: only the requester, only while ``ready`` and not expired.
  Returns a short-lived signed URL; the download itself is audited.
- Expiry: a ``ready`` export past ``expires_at`` becomes ``expired`` and its
  file is soft-deleted (the Step 4 file maintenance job purges the object).

The file is a ``files`` row (kind ``document``) owned by no organization,
uploaded_by = the requester and stored under ``admin/audit-exports/<id>/``,
which the user-side file API never serves (it only serves ``personal/<id>/``
keys for org-less files).
"""

import csv
import hashlib
import io
import json
import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, has_level
from app.core.config import get_settings
from app.core.exceptions import (
    SELF_ACTION,
    AppException,
    conflict,
    not_found,
    rate_limited,
    validation_error,
)
from app.models.admin import AdminPermissionLevel
from app.models.audit import (
    AuditAction,
    AuditEvent,
    AuditExportRequest,
    AuditTargetType,
    ExportStatus,
)
from app.models.file import File
from app.models.user import User
from app.schemas.admin import AdminReasonRequest
from app.schemas.audit import (
    AuditExportApprove,
    AuditExportCreate,
    AuditExportDownload,
    AuditExportPage,
    AuditExportRead,
)
from app.services import audit_service
from app.services.rate_limiter import rate_limiter
from app.services.storage_service import get_storage

logger = logging.getLogger(__name__)

EXPORT_NOT_PENDING = "EXPORT_NOT_PENDING"
EXPORT_NOT_READY = "EXPORT_NOT_READY"
EXPORT_EXPIRED = "EXPORT_EXPIRED"
FILE_SIZE_LIMIT = 26214400  # files.byte_size CHECK (25 MB)

CSV_COLUMNS = (
    "id",
    "created_at",
    "actor_id",
    "actor_role",
    "permission",
    "category",
    "action",
    "target_type",
    "target_id",
    "target_field",
    "org_id",
    "case_id",
    "reason",
    "outcome",
    "before_state",
    "after_state",
    "ip",
    "device",
    "session_id",
    "source_app",
    "source_route",
    "request_id",
    "prev_hash",
    "row_hash",
)
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def _limit(key: str, limit: int, window: int) -> None:
    if not await rate_limiter.check(key, limit, window):
        raise rate_limited()


async def _names(db: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    if not ids:
        return {}
    rows = await db.execute(select(User.id, User.display_name).where(User.id.in_(ids)))
    return {row.id: row.display_name for row in rows}


def _can_decide(ctx: AdminContext, row: AuditExportRequest) -> bool:
    return (
        row.status == ExportStatus.pending
        and row.requester_id != ctx.user.id
        and has_level(ctx.member, AdminPermissionLevel.super_admin)
    )


def _read(ctx: AdminContext, row: AuditExportRequest, names: dict) -> AuditExportRead:
    expires_at = _aware(row.expires_at)
    return AuditExportRead(
        id=row.id,
        scope=row.scope,
        purpose=row.purpose,
        format=row.format,
        status=ExportStatus(row.status),
        requester_id=row.requester_id,
        requester_name=names.get(row.requester_id),
        approver_id=row.approver_id,
        approver_name=names.get(row.approver_id) if row.approver_id else None,
        decided_at=_aware(row.decided_at),
        decision_note=row.decision_note,
        row_count=row.row_count,
        created_at=_aware(row.created_at),  # type: ignore[arg-type]
        updated_at=_aware(row.updated_at),  # type: ignore[arg-type]
        expires_at=expires_at,
        can_decide=_can_decide(ctx, row),
        can_download=(
            row.status == ExportStatus.ready
            and row.requester_id == ctx.user.id
            and expires_at is not None
            and expires_at > _now()
        ),
    )


async def _read_one(db: AsyncSession, ctx: AdminContext, row: AuditExportRequest):
    ids = {row.requester_id} | ({row.approver_id} if row.approver_id else set())
    return _read(ctx, row, await _names(db, ids))


async def expire_due(db: AsyncSession) -> int:
    """Mark ready exports past ``expires_at`` as expired and soft-delete
    their files. Time-driven housekeeping, not an admin action, so it writes
    no audit row. Commits only when something changed."""
    now = _now()
    due = list(
        (
            await db.execute(
                select(AuditExportRequest.id, AuditExportRequest.file_id).where(
                    AuditExportRequest.status == ExportStatus.ready.value,
                    AuditExportRequest.expires_at <= now,
                )
            )
        ).all()
    )
    if not due:
        return 0
    await db.execute(
        update(AuditExportRequest)
        .where(
            AuditExportRequest.id.in_([d.id for d in due]),
            AuditExportRequest.status == ExportStatus.ready.value,
        )
        .values(status=ExportStatus.expired.value, updated_at=now)
        .execution_options(synchronize_session="fetch")
    )
    file_ids = [d.file_id for d in due if d.file_id]
    if file_ids:
        await db.execute(
            update(File)
            .where(File.id.in_(file_ids), File.deleted_at.is_(None))
            .values(deleted_at=now)
            .execution_options(synchronize_session="fetch")
        )
    await db.commit()
    return len(due)


async def _count(db: AsyncSession, f: audit_service.AuditFilter) -> int:
    total = await db.scalar(
        select(func.count()).select_from(AuditEvent).where(*audit_service.conditions(f))
    )
    return int(total or 0)


# ----------------------------------------------------------------- endpoints


async def request_export(
    db: AsyncSession, ctx: AdminContext, payload: AuditExportCreate
) -> AuditExportRead:
    settings = get_settings()
    await _limit(
        f"audit_export_request:{ctx.user.id}",
        settings.AUDIT_EXPORT_REQUEST_LIMIT,
        settings.AUDIT_EXPORT_REQUEST_WINDOW_SECONDS,
    )
    scope = payload.scope
    now = _now()
    start = _aware(scope.start)
    end = min(_aware(scope.end), now)  # type: ignore[type-var]
    if start is None or start >= now:
        raise validation_error("'from' must be in the past.", {"field": "scope.from"})
    f = audit_service.make_filter(
        start=start,
        end=end,
        max_days=settings.AUDIT_EXPORT_MAX_DAYS,
        category=scope.category,
        outcome=scope.outcome,
        action=scope.action,
        actor_id=scope.actor_id,
        target_type=scope.target_type,
        target_id=scope.target_id,
        org_id=scope.org_id,
        q=scope.q,
    )
    rows = await _count(db, f)
    if rows > settings.AUDIT_EXPORT_MAX_ROWS:
        raise validation_error(
            f"This export would contain {rows} rows; the limit is "
            f"{settings.AUDIT_EXPORT_MAX_ROWS}. Narrow the time window or filters.",
            {"field": "scope", "rows": rows, "max_rows": settings.AUDIT_EXPORT_MAX_ROWS},
        )
    export = AuditExportRequest(
        scope=f.scope(),
        purpose=payload.purpose,
        requester_id=ctx.user.id,
        format=payload.format,
        status=ExportStatus.pending.value,
    )
    db.add(export)
    await db.flush()
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.audit_export_requested,
        permission="audit.export.request",
        target_type=AuditTargetType.audit_export,
        target_id=export.id,
        reason=payload.purpose,
        after={"status": ExportStatus.pending, "scope": export.scope, "estimated_rows": rows},
    )
    await db.commit()
    await db.refresh(export)
    return await _read_one(db, ctx, export)


async def list_exports(
    db: AsyncSession,
    ctx: AdminContext,
    *,
    status: ExportStatus | None,
    mine: bool,
    limit: int,
    offset: int,
) -> AuditExportPage:
    await audit_service.enforce_read_limit(ctx)
    await expire_due(db)
    where = []
    if status is not None:
        where.append(AuditExportRequest.status == status.value)
    if mine:
        where.append(AuditExportRequest.requester_id == ctx.user.id)
    total = await db.scalar(select(func.count()).select_from(AuditExportRequest).where(*where))
    rows = list(
        (
            await db.execute(
                select(AuditExportRequest)
                .where(*where)
                .order_by(AuditExportRequest.created_at.desc(), AuditExportRequest.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    ids: set[uuid.UUID] = set()
    for row in rows:
        ids.add(row.requester_id)
        if row.approver_id:
            ids.add(row.approver_id)
    names = await _names(db, ids)
    return AuditExportPage(
        items=[_read(ctx, r, names) for r in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def _pending_for_decision(
    db: AsyncSession, ctx: AdminContext, export_id: uuid.UUID
) -> AuditExportRequest:
    settings = get_settings()
    await _limit(
        f"audit_export_decide:{ctx.user.id}",
        settings.AUDIT_EXPORT_DECISION_LIMIT,
        settings.AUDIT_EXPORT_DECISION_WINDOW_SECONDS,
    )
    export = (
        await db.execute(
            select(AuditExportRequest)
            .where(AuditExportRequest.id == export_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if export is None:
        raise not_found("Export request not found.")
    if export.requester_id == ctx.user.id:
        raise conflict("You cannot approve or deny your own export request.", code=SELF_ACTION)
    if export.status != ExportStatus.pending:
        raise conflict("This export request has already been decided.", code=EXPORT_NOT_PENDING)
    return export


async def deny(
    db: AsyncSession, ctx: AdminContext, export_id: uuid.UUID, payload: AdminReasonRequest
) -> AuditExportRead:
    export = await _pending_for_decision(db, ctx, export_id)
    export.status = ExportStatus.denied.value
    export.approver_id = ctx.user.id
    export.decided_at = _now()
    export.decision_note = payload.reason
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.audit_export_denied,
        permission="audit.export.decide",
        target_type=AuditTargetType.audit_export,
        target_id=export.id,
        target_field="status",
        reason=payload.reason,
        before={"status": ExportStatus.pending},
        after={"status": ExportStatus.denied},
    )
    await db.commit()
    await db.refresh(export)
    return await _read_one(db, ctx, export)


def _cell(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        text = (_aware(value) or value).isoformat()
    elif isinstance(value, dict | list):
        text = json.dumps(value, sort_keys=True, ensure_ascii=False)
    else:
        text = str(value)
    # Spreadsheet formula injection: a cell starting with = + - @ is quoted.
    return "'" + text if text.startswith(_FORMULA_PREFIXES) else text


async def build_csv(
    db: AsyncSession, f: audit_service.AuditFilter, max_rows: int
) -> tuple[bytes, int]:
    columns = [getattr(AuditEvent, name) for name in CSV_COLUMNS]
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(CSV_COLUMNS)
    count = 0
    last_id = 0
    where = audit_service.conditions(f)
    while True:
        rows = (
            await db.execute(
                select(*columns)
                .where(*where, AuditEvent.id > last_id)
                .order_by(AuditEvent.id)
                .limit(1000)
            )
        ).all()
        if not rows:
            break
        for row in rows:
            count += 1
            if count > max_rows:
                raise ValueError("export exceeds the row limit")
            writer.writerow([_cell(getattr(row, name)) for name in CSV_COLUMNS])
            last_id = row.id
    return buffer.getvalue().encode("utf-8"), count


async def _generate(db: AsyncSession, export: AuditExportRequest) -> None:
    """Approved -> processing -> ready (or failed). Never raises."""
    settings = get_settings()
    export.status = ExportStatus.processing.value
    await db.commit()
    export_id = export.id
    try:
        f = audit_service.AuditFilter.from_scope(export.scope)
        data, count = await build_csv(db, f, settings.AUDIT_EXPORT_MAX_ROWS)
        if len(data) > FILE_SIZE_LIMIT:
            raise ValueError("export larger than the file size limit")
        now = _now()
        name = f"audit-export-{now:%Y%m%d}-{str(export_id)[:8]}.csv"
        key = f"admin/audit-exports/{export_id}/{name}"
        await get_storage().put(key, data, "text/csv")
        file = File(
            owner_org_id=None,
            uploaded_by=export.requester_id,
            kind="document",
            file_name=name,
            storage_key=key,
            mime_type="text/csv",
            byte_size=len(data),
            checksum_sha256=hashlib.sha256(data).hexdigest(),
            # Generated by the server from its own rows, never user bytes.
            scan_status="clean",
            upload_status="ready",
            scanned_at=now,
            confirmed_at=now,
            upload_expires_at=now,
        )
        db.add(file)
        await db.flush()
        export.file_id = file.id
        export.row_count = count
        export.expires_at = now + timedelta(days=settings.AUDIT_EXPORT_TTL_DAYS)
        export.status = ExportStatus.ready.value
        await db.commit()
    except Exception:  # noqa: BLE001 - a failed export must end as 'failed', not 500
        await db.rollback()
        logger.warning("Audit export generation failed", extra={"export_id": str(export_id)})
        failed = await db.get(AuditExportRequest, export_id, populate_existing=True)
        if failed is not None:
            failed.status = ExportStatus.failed.value
            await db.commit()


async def approve(
    db: AsyncSession, ctx: AdminContext, export_id: uuid.UUID, payload: AuditExportApprove
) -> AuditExportRead:
    export = await _pending_for_decision(db, ctx, export_id)
    export.status = ExportStatus.approved.value
    export.approver_id = ctx.user.id
    export.decided_at = _now()
    export.decision_note = payload.note
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.audit_export_approved,
        permission="audit.export.decide",
        target_type=AuditTargetType.audit_export,
        target_id=export.id,
        target_field="status",
        reason=payload.note,
        before={"status": ExportStatus.pending},
        after={"status": ExportStatus.approved, "scope": export.scope},
    )
    await db.commit()
    await _generate(db, export)
    row = await db.get(AuditExportRequest, export_id, populate_existing=True)
    assert row is not None
    return await _read_one(db, ctx, row)


async def download(
    db: AsyncSession, ctx: AdminContext, export_id: uuid.UUID
) -> AuditExportDownload:
    settings = get_settings()
    await expire_due(db)
    export = await db.get(AuditExportRequest, export_id, populate_existing=True)
    # Another admin's export is "not found", never a hint that it exists.
    if export is None or export.requester_id != ctx.user.id:
        raise not_found("Export request not found.")
    if export.status == ExportStatus.expired:
        raise AppException(EXPORT_EXPIRED, "This export has expired. Request a new one.", 410)
    if export.status != ExportStatus.ready or export.file_id is None:
        raise conflict("This export is not ready to download.", code=EXPORT_NOT_READY)
    file = await db.get(File, export.file_id)
    if file is None or file.deleted_at is not None:
        raise AppException(EXPORT_EXPIRED, "This export has expired. Request a new one.", 410)
    await _limit(
        f"audit_export_download:{ctx.user.id}",
        settings.AUDIT_EXPORT_DOWNLOAD_LIMIT,
        settings.AUDIT_EXPORT_DOWNLOAD_WINDOW_SECONDS,
    )
    ttl = settings.AUDIT_EXPORT_URL_TTL_SECONDS
    url = await get_storage().sign_download(file.storage_key, file.file_name, file.mime_type, ttl)
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.audit_export_downloaded,
        permission="audit.export.request",
        target_type=AuditTargetType.audit_export,
        target_id=export.id,
        after={"file_id": file.id, "row_count": export.row_count},
    )
    await db.commit()
    return AuditExportDownload(url=url, expires_in=ttl, file_name=file.file_name)
