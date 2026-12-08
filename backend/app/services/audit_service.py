"""Admin audit log (Step 15b). No HTTP code here.

``record()`` is the ONE helper every admin action uses. Like
``activity_service.record`` it writes inside the caller's transaction: the
caller's own ``commit()`` persists the audit row together with the change,
so the log can never show an action that was rolled back, nor miss one that
committed.

Hash chain
    Each row stores ``prev_hash`` (the previous row's ``row_hash``, or 64
    zeros for the first row) and ``row_hash`` = SHA-256 of a canonical JSON
    form of all its columns. ``record()`` takes a transaction-level advisory
    lock on PostgreSQL, reads the current head and inserts ``id = head + 1``,
    so ids are contiguous (an identity column would skip numbers on every
    rollback) and two writers can never fork the chain. The lock is released
    at commit/rollback, so call ``record()`` as the LAST step before
    ``commit()`` (keeps the lock short and avoids lock-order deadlocks).

What goes in a row
    Who (actor id, the admin level at that moment), what (``action`` from a
    fixed vocabulary; ``category`` is derived from it), the target, before
    and after snapshots, the reason, the outcome and where it came from (IP,
    user agent, admin session, route template, request id, ``admin``/``cli``).
    Snapshots are redacted (secret-looking keys become ``[redacted]``) and
    capped at ``AUDIT_STATE_MAX_BYTES``.

The table is append-only (PostgreSQL triggers). The chain makes tampering
DETECTABLE (``run_integrity_check``); it does not stop a database owner, who
can disable triggers. Anchoring outside the database is Step 17/18 work.
"""

import hashlib
import json
import logging
import re
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from enum import Enum
from typing import Any

from sqlalchemy import ColumnElement, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, has_level
from app.core.config import get_settings
from app.core.exceptions import forbidden, not_found, rate_limited, validation_error
from app.models.admin import AdminMember, AdminPermissionLevel
from app.models.audit import (
    AuditAction,
    AuditActorRole,
    AuditCategory,
    AuditEvent,
    AuditIntegrityCheck,
    AuditOutcome,
    AuditSourceApp,
    AuditTargetType,
    IntegrityMode,
    IntegrityStatus,
)
from app.models.user import User
from app.schemas.audit import (
    AuditEventDetail,
    AuditEventPage,
    AuditEventRead,
    AuditIntegrityCheckPage,
    AuditIntegrityCheckRead,
    AuditSummary,
)
from app.services.rate_limiter import rate_limiter

logger = logging.getLogger(__name__)

GENESIS_HASH = "0" * 64
# Arbitrary constant key for pg_advisory_xact_lock ("15b audit").
_CHAIN_LOCK_KEY = 0x15B_A0D17

ACTION_CATEGORY: dict[AuditAction, AuditCategory] = {
    AuditAction.admin_bootstrapped: AuditCategory.admin_action,
    AuditAction.admin_login: AuditCategory.security,
    AuditAction.admin_logout: AuditCategory.security,
    AuditAction.admin_session_revoked: AuditCategory.security,
    AuditAction.admin_mfa_enrolled: AuditCategory.security,
    AuditAction.admin_mfa_reset: AuditCategory.security,
    AuditAction.admin_recovery_code_used: AuditCategory.security,
    AuditAction.admin_recovery_codes_regenerated: AuditCategory.security,
    AuditAction.admin_profile_updated: AuditCategory.admin_action,
    AuditAction.admin_staff_created: AuditCategory.admin_action,
    AuditAction.admin_staff_updated: AuditCategory.admin_action,
    AuditAction.admin_staff_revoked: AuditCategory.admin_action,
    AuditAction.admin_access_denied: AuditCategory.security,
    AuditAction.readiness_signed_off: AuditCategory.verification,
    AuditAction.readiness_rejected: AuditCategory.verification,
    AuditAction.audit_export_requested: AuditCategory.admin_action,
    AuditAction.audit_export_approved: AuditCategory.admin_action,
    AuditAction.audit_export_denied: AuditCategory.admin_action,
    AuditAction.audit_export_downloaded: AuditCategory.sensitive_access,
    AuditAction.audit_integrity_checked: AuditCategory.system,
    AuditAction.user_suspended: AuditCategory.admin_action,
    AuditAction.user_restored: AuditCategory.admin_action,
    AuditAction.user_sessions_revoked: AuditCategory.security,
    AuditAction.user_session_revoked: AuditCategory.security,
    AuditAction.user_verification_set: AuditCategory.verification,
    AuditAction.user_deleted: AuditCategory.admin_action,
    AuditAction.org_suspended: AuditCategory.admin_action,
    AuditAction.org_restored: AuditCategory.admin_action,
    AuditAction.org_verification_set: AuditCategory.verification,
    AuditAction.verification_check_updated: AuditCategory.verification,
    AuditAction.verification_approved: AuditCategory.verification,
    AuditAction.verification_rejected: AuditCategory.verification,
    AuditAction.verification_revoked: AuditCategory.verification,
    AuditAction.verification_expired: AuditCategory.verification,
    AuditAction.verification_evidence_viewed: AuditCategory.sensitive_access,
    AuditAction.moderation_case_opened: AuditCategory.moderation,
    AuditAction.moderation_case_updated: AuditCategory.moderation,
    AuditAction.moderation_case_assigned: AuditCategory.moderation,
    AuditAction.moderation_case_escalated: AuditCategory.moderation,
    AuditAction.moderation_case_resolved: AuditCategory.moderation,
    AuditAction.moderation_report_dismissed: AuditCategory.moderation,
    AuditAction.moderation_appeal_recorded: AuditCategory.moderation,
    AuditAction.moderation_appeal_assigned: AuditCategory.moderation,
    AuditAction.moderation_appeal_decided: AuditCategory.moderation,
    AuditAction.dispute_opened: AuditCategory.moderation,
    AuditAction.dispute_updated: AuditCategory.moderation,
    AuditAction.dispute_resolved: AuditCategory.moderation,
    AuditAction.policy_created: AuditCategory.configuration,
    AuditAction.policy_updated: AuditCategory.configuration,
    AuditAction.policy_rule_created: AuditCategory.configuration,
    AuditAction.policy_rule_updated: AuditCategory.configuration,
    AuditAction.policy_blocklist_created: AuditCategory.configuration,
    AuditAction.policy_blocklist_updated: AuditCategory.configuration,
    AuditAction.fraud_detection_reviewed: AuditCategory.moderation,
    AuditAction.security_alert_updated: AuditCategory.security,
    AuditAction.support_ticket_updated: AuditCategory.admin_action,
    AuditAction.support_ticket_replied: AuditCategory.admin_action,
    AuditAction.help_article_created: AuditCategory.admin_action,
    AuditAction.help_article_updated: AuditCategory.admin_action,
    AuditAction.data_request_created: AuditCategory.admin_action,
    AuditAction.data_request_updated: AuditCategory.admin_action,
    AuditAction.data_request_closed: AuditCategory.admin_action,
    AuditAction.consent_record_created: AuditCategory.configuration,
    AuditAction.consent_record_updated: AuditCategory.configuration,
    AuditAction.processing_record_created: AuditCategory.configuration,
    AuditAction.processing_record_updated: AuditCategory.configuration,
    AuditAction.compliance_vendor_created: AuditCategory.configuration,
    AuditAction.compliance_vendor_updated: AuditCategory.configuration,
    AuditAction.dpia_created: AuditCategory.configuration,
    AuditAction.dpia_updated: AuditCategory.configuration,
    AuditAction.dpia_decided: AuditCategory.configuration,
    AuditAction.compliance_incident_reported: AuditCategory.security,
    AuditAction.compliance_incident_updated: AuditCategory.security,
    AuditAction.compliance_incident_closed: AuditCategory.security,
    AuditAction.legal_hold_placed: AuditCategory.admin_action,
    AuditAction.legal_hold_released: AuditCategory.admin_action,
    AuditAction.compliance_training_created: AuditCategory.configuration,
    AuditAction.compliance_training_updated: AuditCategory.configuration,
    AuditAction.compliance_calendar_created: AuditCategory.configuration,
    AuditAction.compliance_calendar_updated: AuditCategory.configuration,
    AuditAction.feature_flag_created: AuditCategory.configuration,
    AuditAction.feature_flag_updated: AuditCategory.configuration,
    AuditAction.feature_flag_archived: AuditCategory.configuration,
    AuditAction.platform_limit_created: AuditCategory.configuration,
    AuditAction.platform_limit_updated: AuditCategory.configuration,
    AuditAction.admin_preferences_updated: AuditCategory.admin_action,
    AuditAction.integration_provider_created: AuditCategory.configuration,
    AuditAction.integration_provider_updated: AuditCategory.configuration,
    AuditAction.webhook_endpoint_created: AuditCategory.configuration,
    AuditAction.webhook_endpoint_updated: AuditCategory.configuration,
    AuditAction.system_service_created: AuditCategory.system,
    AuditAction.system_service_updated: AuditCategory.system,
    AuditAction.system_service_health_updated: AuditCategory.system,
    AuditAction.system_incident_opened: AuditCategory.system,
    AuditAction.system_incident_updated: AuditCategory.system,
    AuditAction.system_incident_resolved: AuditCategory.system,
    AuditAction.system_alert_raised: AuditCategory.system,
    AuditAction.system_alert_updated: AuditCategory.system,
    AuditAction.system_alert_acknowledged: AuditCategory.system,
    AuditAction.system_alert_resolved: AuditCategory.system,
    # Step 15n
    AuditAction.opportunity_created: AuditCategory.admin_action,
    AuditAction.opportunity_updated: AuditCategory.admin_action,
    AuditAction.opportunity_archived: AuditCategory.admin_action,
    AuditAction.matching_rule_created: AuditCategory.configuration,
    AuditAction.matching_rule_updated: AuditCategory.configuration,
    AuditAction.matching_rule_calibrated: AuditCategory.configuration,
    AuditAction.fairness_metric_recorded: AuditCategory.configuration,
    # Step 15o
    AuditAction.ai_model_created: AuditCategory.configuration,
    AuditAction.ai_model_updated: AuditCategory.configuration,
    AuditAction.ai_model_audited: AuditCategory.configuration,
    AuditAction.ai_review_opened: AuditCategory.admin_action,
    AuditAction.ai_review_claimed: AuditCategory.admin_action,
    AuditAction.ai_review_decided: AuditCategory.admin_action,
    AuditAction.ai_review_closed: AuditCategory.admin_action,
    AuditAction.ai_review_subject_viewed: AuditCategory.sensitive_access,
    # Step 15p
    AuditAction.content_created: AuditCategory.admin_action,
    AuditAction.content_updated: AuditCategory.admin_action,
    AuditAction.content_published: AuditCategory.admin_action,
    AuditAction.content_archived: AuditCategory.admin_action,
    AuditAction.content_version_added: AuditCategory.admin_action,
    # Step 15q
    AuditAction.admin_notifications_read: AuditCategory.admin_action,
    # Step 10a: spaces are reference data, like the 15l platform config.
    AuditAction.community_space_created: AuditCategory.configuration,
    AuditAction.community_space_updated: AuditCategory.configuration,
    AuditAction.community_space_role_set: AuditCategory.configuration,
    # Step 10h: community moderation.
    AuditAction.community_post_hidden: AuditCategory.moderation,
    AuditAction.community_post_removed: AuditCategory.moderation,
    AuditAction.community_post_restored: AuditCategory.moderation,
    AuditAction.community_post_pinned: AuditCategory.moderation,
    AuditAction.community_post_unpinned: AuditCategory.moderation,
    AuditAction.community_post_locked: AuditCategory.moderation,
    AuditAction.community_post_unlocked: AuditCategory.moderation,
    AuditAction.community_comment_hidden: AuditCategory.moderation,
    AuditAction.community_comment_removed: AuditCategory.moderation,
    AuditAction.community_comment_restored: AuditCategory.moderation,
    # Step 10i/10j: admin cancels of AMAs and events.
    AuditAction.community_ama_cancelled: AuditCategory.moderation,
    AuditAction.event_cancelled: AuditCategory.moderation,
}

# Categories counted as "privileged actions" on the summary KPI.
PRIVILEGED_CATEGORIES = (
    AuditCategory.admin_action,
    AuditCategory.configuration,
    AuditCategory.money,
    AuditCategory.moderation,
    AuditCategory.verification,
)

_SECRET_KEY = re.compile(
    r"password|secret|token|otp|code_hash|recovery_code|phone|authorization|cookie|api_key",
    re.IGNORECASE,
)
REDACTED = "[redacted]"
_MAX_DEPTH = 6
_MAX_LIST = 200
_MAX_STRING = 2000


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


# ----------------------------------------------------------------- actor


@dataclass(frozen=True)
class AuditActor:
    """Who acted and where the request came from."""

    actor_id: uuid.UUID | None
    actor_role: AuditActorRole
    source_app: AuditSourceApp
    ip: str | None = None
    device: str | None = None
    session_id: uuid.UUID | None = None
    request_id: str | None = None
    route: str | None = None


SYSTEM_CLI = AuditActor(
    actor_id=None, actor_role=AuditActorRole.system, source_app=AuditSourceApp.cli
)


def actor_for_moderator(user_id: uuid.UUID, *, route: str | None = None) -> AuditActor:
    """Step 10h: a community space moderator/host acting on the web app
    (no AdminContext exists for member-facing requests)."""
    return AuditActor(
        actor_id=user_id,
        actor_role=AuditActorRole.moderator,
        source_app=AuditSourceApp.web,
        route=route,
    )


def actor_from_ctx(ctx: AdminContext) -> AuditActor:
    return AuditActor(
        actor_id=ctx.user.id,
        actor_role=AuditActorRole(ctx.member.permission_level.value),
        source_app=AuditSourceApp.admin,
        ip=ctx.ip,
        device=ctx.user_agent,
        session_id=ctx.session.id,
        request_id=ctx.request_id,
        route=ctx.route,
    )


def actor_for_member(
    member: AdminMember,
    *,
    ip: str | None,
    user_agent: str | None,
    session_id: uuid.UUID | None = None,
    request_id: str | None = None,
    route: str | None = None,
) -> AuditActor:
    """For sign-in/sign-out, where no ``AdminContext`` exists yet/any more."""
    return AuditActor(
        actor_id=member.user_id,
        actor_role=AuditActorRole(member.permission_level.value),
        source_app=AuditSourceApp.admin,
        ip=ip,
        device=user_agent,
        session_id=session_id,
        request_id=request_id,
        route=route,
    )


# ----------------------------------------------------------------- snapshots


def _clean(value: Any, depth: int = 0) -> Any:
    if depth > _MAX_DEPTH:
        return "[truncated]"
    if value is None or isinstance(value, bool | int):
        return value
    if isinstance(value, float):
        # PostgreSQL json refuses NaN/Infinity; keep the row writable.
        return value if value == value and value not in (float("inf"), float("-inf")) else None
    if isinstance(value, Enum):
        return _clean(value.value, depth)
    if isinstance(value, datetime):
        return _aware(value).isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, uuid.UUID | Decimal):
        return str(value)
    if isinstance(value, str):
        return value[:_MAX_STRING]
    if isinstance(value, Mapping):
        return {
            str(k): REDACTED if _SECRET_KEY.search(str(k)) else _clean(v, depth + 1)
            for k, v in value.items()
        }
    if isinstance(value, list | tuple | set | frozenset):
        items = sorted(value, key=str) if isinstance(value, set | frozenset) else list(value)
        return [_clean(v, depth + 1) for v in items[:_MAX_LIST]]
    return str(value)[:_MAX_STRING]


def snapshot(value: Mapping[str, Any] | None) -> dict | None:
    """Redact, normalise to plain JSON types and cap the size."""
    if value is None:
        return None
    cleaned = _clean(value)
    encoded = json.dumps(cleaned, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    size = len(encoded.encode())
    if size > get_settings().AUDIT_STATE_MAX_BYTES:
        return {"_truncated": True, "bytes": size}
    return cleaned


# ----------------------------------------------------------------- hashing

HASHED_COLUMNS = (
    "id",
    "prev_hash",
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
)


def _canonical_value(name: str, value: Any) -> Any:
    if value is None:
        return None
    if name == "created_at":
        return _aware(value).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    if isinstance(value, uuid.UUID):
        return str(value)
    return value


def compute_hash(row: Any) -> str:
    """SHA-256 over the canonical JSON of every hashed column. ``row`` is an
    ``AuditEvent`` or a result row with the same attribute names."""
    payload = {name: _canonical_value(name, getattr(row, name)) for name in HASHED_COLUMNS}
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(encoded.encode()).hexdigest()


async def _lock_chain(db: AsyncSession) -> None:
    if db.get_bind().dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _CHAIN_LOCK_KEY})


def _short(value: str | None, limit: int) -> str | None:
    return value[:limit] if value else None


# ----------------------------------------------------------------- writer


async def record(
    db: AsyncSession,
    actor: AuditActor,
    action: AuditAction,
    *,
    permission: str | None = None,
    target_type: AuditTargetType | None = None,
    target_id: uuid.UUID | None = None,
    target_field: str | None = None,
    org_id: uuid.UUID | None = None,
    case_id: uuid.UUID | None = None,
    reason: str | None = None,
    outcome: AuditOutcome = AuditOutcome.success,
    before: Mapping[str, Any] | None = None,
    after: Mapping[str, Any] | None = None,
) -> AuditEvent:
    """Append one row to the chain inside the caller's transaction.

    Flushes (so a second ``record()`` in the same transaction sees the new
    head) but never commits. Call it last, right before ``commit()``.
    """
    await _lock_chain(db)
    head = (
        await db.execute(
            select(AuditEvent.id, AuditEvent.row_hash).order_by(AuditEvent.id.desc()).limit(1)
        )
    ).first()
    event = AuditEvent(
        id=(head.id + 1) if head else 1,
        prev_hash=head.row_hash if head else GENESIS_HASH,
        created_at=_now(),
        actor_id=actor.actor_id,
        actor_role=actor.actor_role.value,
        permission=_short(permission, 64),
        category=ACTION_CATEGORY[action].value,
        action=action.value,
        target_type=target_type.value if target_type else None,
        target_id=target_id,
        target_field=_short(target_field, 64),
        org_id=org_id,
        case_id=case_id,
        reason=_short(reason, 1000),
        outcome=outcome.value,
        before_state=snapshot(before),
        after_state=snapshot(after),
        ip=_short(actor.ip, 45),
        device=_short(actor.device, 255),
        session_id=actor.session_id,
        source_app=actor.source_app.value,
        source_route=_short(actor.route, 255),
        request_id=_short(actor.request_id, 64),
    )
    event.row_hash = compute_hash(event)
    db.add(event)
    await db.flush()
    return event


async def record_admin(
    db: AsyncSession, ctx: AdminContext, action: AuditAction, **kwargs: Any
) -> AuditEvent:
    """``record()`` for an authenticated admin request."""
    return await record(db, actor_from_ctx(ctx), action, **kwargs)


async def record_denied(
    db: AsyncSession, ctx: AdminContext, *, required: AdminPermissionLevel
) -> None:
    """A signed-in admin was refused for a too-low level (plan D6).

    Committed on its own (the request fails right after). Capped at 10 rows
    per admin per minute so a script hammering forbidden routes cannot flood
    the chain; a failure to write never turns the 403 into a 500.
    """
    if not await rate_limiter.check(f"audit_denied:{ctx.user.id}", 10, 60):
        return
    try:
        await record_admin(
            db,
            ctx,
            AuditAction.admin_access_denied,
            permission=required.value,
            target_type=AuditTargetType.route,
            outcome=AuditOutcome.denied,
            after={"required_level": required, "level": ctx.member.permission_level},
        )
        await db.commit()
    except Exception:  # noqa: BLE001 - the 403 must still be returned
        await db.rollback()
        logger.warning("Could not write the access-denied audit row")


# ----------------------------------------------------------------- reads


@dataclass
class AuditFilter:
    start: datetime
    end: datetime
    category: AuditCategory | None = None
    outcome: AuditOutcome | None = None
    action: AuditAction | None = None
    actor_id: uuid.UUID | None = None
    target_type: AuditTargetType | None = None
    target_id: uuid.UUID | None = None
    org_id: uuid.UUID | None = None
    q: str | None = None

    def scope(self) -> dict[str, Any]:
        """JSON form stored on an export request (non-empty filters only)."""
        data: dict[str, Any] = {"from": self.start.isoformat(), "to": self.end.isoformat()}
        for key in ("category", "outcome", "action", "target_type"):
            value = getattr(self, key)
            if value is not None:
                data[key] = value.value
        for key in ("actor_id", "target_id", "org_id"):
            value = getattr(self, key)
            if value is not None:
                data[key] = str(value)
        if self.q:
            data["q"] = self.q
        return data

    @classmethod
    def from_scope(cls, data: Mapping[str, Any]) -> "AuditFilter":
        def _uuid(key: str) -> uuid.UUID | None:
            return uuid.UUID(data[key]) if data.get(key) else None

        return cls(
            start=_aware(datetime.fromisoformat(data["from"])),
            end=_aware(datetime.fromisoformat(data["to"])),
            category=AuditCategory(data["category"]) if data.get("category") else None,
            outcome=AuditOutcome(data["outcome"]) if data.get("outcome") else None,
            action=AuditAction(data["action"]) if data.get("action") else None,
            target_type=AuditTargetType(data["target_type"]) if data.get("target_type") else None,
            actor_id=_uuid("actor_id"),
            target_id=_uuid("target_id"),
            org_id=_uuid("org_id"),
            q=data.get("q"),
        )


def make_filter(
    *,
    start: datetime | None,
    end: datetime | None,
    max_days: int,
    default_days: int = 30,
    **filters: Any,
) -> AuditFilter:
    """Validate the time window: ``end`` defaults to now, ``start`` to
    ``end - default_days``; ``start < end`` and at most ``max_days`` apart."""
    end = _aware(end) if end else _now()
    start = _aware(start) if start else end - timedelta(days=default_days)
    if start >= end:
        raise validation_error("'from' must be before 'to'.", {"field": "from"})
    if end - start > timedelta(days=max_days):
        raise validation_error(
            f"The time window can be at most {max_days} days.",
            {"field": "from", "max_days": max_days},
        )
    q = filters.pop("q", None)
    q = q.strip() if q else None
    return AuditFilter(start=start, end=end, q=q or None, **filters)


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def conditions(f: AuditFilter) -> list[ColumnElement[bool]]:
    where: list[ColumnElement[bool]] = [
        AuditEvent.created_at >= f.start,
        AuditEvent.created_at < f.end,
    ]
    if f.category is not None:
        where.append(AuditEvent.category == f.category.value)
    if f.outcome is not None:
        where.append(AuditEvent.outcome == f.outcome.value)
    if f.action is not None:
        where.append(AuditEvent.action == f.action.value)
    if f.actor_id is not None:
        where.append(AuditEvent.actor_id == f.actor_id)
    if f.target_type is not None:
        where.append(AuditEvent.target_type == f.target_type.value)
    if f.target_id is not None:
        where.append(AuditEvent.target_id == f.target_id)
    if f.org_id is not None:
        where.append(AuditEvent.org_id == f.org_id)
    if f.q:
        pattern = f"%{_escape_like(f.q.lower())}%"
        where.append(
            or_(
                func.lower(AuditEvent.action).like(pattern, escape="\\"),
                func.lower(AuditEvent.reason).like(pattern, escape="\\"),
                func.lower(AuditEvent.request_id).like(pattern, escape="\\"),
            )
        )
    return where


async def enforce_read_limit(ctx: AdminContext) -> None:
    settings = get_settings()
    if not await rate_limiter.check(
        f"audit_read:{ctx.user.id}", settings.AUDIT_READ_LIMIT, settings.AUDIT_READ_WINDOW_SECONDS
    ):
        raise rate_limited()


async def _names(db: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    if not ids:
        return {}
    rows = await db.execute(select(User.id, User.display_name).where(User.id.in_(ids)))
    return {row.id: row.display_name for row in rows}


def _read(event: AuditEvent, names: dict[uuid.UUID, str]) -> AuditEventRead:
    return AuditEventRead(
        id=event.id,
        created_at=_aware(event.created_at),
        actor_id=event.actor_id,
        actor_role=AuditActorRole(event.actor_role),
        actor_name=names.get(event.actor_id) if event.actor_id else None,
        permission=event.permission,
        category=AuditCategory(event.category),
        action=event.action,
        target_type=event.target_type,
        target_id=event.target_id,
        target_field=event.target_field,
        org_id=event.org_id,
        case_id=event.case_id,
        reason=event.reason,
        outcome=AuditOutcome(event.outcome),
        source_app=AuditSourceApp(event.source_app),
        source_route=event.source_route,
        request_id=event.request_id,
    )


async def list_events(
    db: AsyncSession, ctx: AdminContext, f: AuditFilter, *, limit: int, offset: int
) -> AuditEventPage:
    await enforce_read_limit(ctx)
    where = conditions(f)
    total = await db.scalar(select(func.count()).select_from(AuditEvent).where(*where))
    rows = list(
        (
            await db.execute(
                select(AuditEvent)
                .where(*where)
                .order_by(AuditEvent.id.desc())
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    names = await _names(db, {r.actor_id for r in rows if r.actor_id})
    return AuditEventPage(
        items=[_read(r, names) for r in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def get_event(db: AsyncSession, ctx: AdminContext, event_id: int) -> AuditEventDetail:
    await enforce_read_limit(ctx)
    event = await db.get(AuditEvent, event_id)
    if event is None:
        raise not_found("Audit event not found.")
    names = await _names(db, {event.actor_id} if event.actor_id else set())
    return AuditEventDetail(
        **_read(event, names).model_dump(),
        before_state=event.before_state,
        after_state=event.after_state,
        ip=event.ip,
        device=event.device,
        session_id=event.session_id,
        prev_hash=event.prev_hash,
        row_hash=event.row_hash,
    )


def _check_read(check: AuditIntegrityCheck) -> AuditIntegrityCheckRead:
    return AuditIntegrityCheckRead(
        id=check.id,
        mode=IntegrityMode(check.mode),
        status=IntegrityStatus(check.status),
        from_id=check.from_id,
        verified_through=check.verified_through,
        gap_count=check.gap_count,
        mismatch_count=check.mismatch_count,
        head_hash=check.head_hash,
        started_by=check.started_by,
        source="admin" if check.started_by else "cli",
        checked_at=_aware(check.checked_at),
    )


async def summary(db: AsyncSession, ctx: AdminContext) -> AuditSummary:
    await enforce_read_limit(ctx)
    since = _now() - timedelta(hours=24)
    recent = AuditEvent.created_at >= since
    events = await db.scalar(select(func.count()).select_from(AuditEvent).where(recent))
    privileged = await db.scalar(
        select(func.count())
        .select_from(AuditEvent)
        .where(recent, AuditEvent.category.in_([c.value for c in PRIVILEGED_CATEGORIES]))
    )
    denied = await db.scalar(
        select(func.count())
        .select_from(AuditEvent)
        .where(recent, AuditEvent.outcome == AuditOutcome.denied.value)
    )
    head = await db.scalar(select(func.max(AuditEvent.id)))
    latest = (
        await db.execute(
            select(AuditIntegrityCheck).order_by(AuditIntegrityCheck.id.desc()).limit(1)
        )
    ).scalar_one_or_none()
    return AuditSummary(
        since=since,
        events_24h=int(events or 0),
        privileged_actions_24h=int(privileged or 0),
        denied_24h=int(denied or 0),
        chain_head_id=int(head) if head else None,
        latest_integrity_check=_check_read(latest) if latest else None,
    )


async def list_integrity_checks(
    db: AsyncSession, ctx: AdminContext, *, limit: int, offset: int
) -> AuditIntegrityCheckPage:
    await enforce_read_limit(ctx)
    total = await db.scalar(select(func.count()).select_from(AuditIntegrityCheck))
    rows = (
        await db.execute(
            select(AuditIntegrityCheck)
            .order_by(AuditIntegrityCheck.id.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars()
    return AuditIntegrityCheckPage(
        items=[_check_read(r) for r in rows], total=int(total or 0), limit=limit, offset=offset
    )


# ----------------------------------------------------------------- integrity

_BATCH = 1000
_HASH_SELECT = [getattr(AuditEvent, name) for name in HASHED_COLUMNS] + [AuditEvent.row_hash]


@dataclass
class ChainResult:
    mode: IntegrityMode
    from_id: int
    verified_through: int
    head_hash: str | None
    gap_count: int
    mismatch_count: int

    @property
    def status(self) -> IntegrityStatus:
        if self.mismatch_count:
            return IntegrityStatus.failed
        if self.gap_count:
            return IntegrityStatus.gaps
        return IntegrityStatus.ok


async def _last_ok(db: AsyncSession) -> AuditIntegrityCheck | None:
    return (
        await db.execute(
            select(AuditIntegrityCheck)
            .where(
                AuditIntegrityCheck.status == IntegrityStatus.ok.value,
                AuditIntegrityCheck.head_hash.is_not(None),
            )
            .order_by(AuditIntegrityCheck.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def _anchor_intact(db: AsyncSession, anchor: AuditIntegrityCheck) -> bool:
    """The row a previous ``ok`` check ended on must still exist unchanged:
    catches a deleted/rewritten tail that a fresh walk alone would miss."""
    row = (
        await db.execute(select(*_HASH_SELECT).where(AuditEvent.id == anchor.verified_through))
    ).first()
    return (
        row is not None and row.row_hash == anchor.head_hash and compute_hash(row) == row.row_hash
    )


async def verify_chain(db: AsyncSession, mode: IntegrityMode) -> ChainResult:
    """Walk the chain in id order (keyset batches, plain rows, nothing kept
    in the session). ``incremental`` starts after the last ``ok`` anchor;
    ``full`` starts at id 1. Both re-check the anchor."""
    anchor = await _last_ok(db)
    mismatches = 0
    if anchor is not None and not await _anchor_intact(db, anchor):
        mismatches += 1
    if mode == IntegrityMode.incremental and anchor is not None:
        last_id, prev = anchor.verified_through, anchor.head_hash
    else:
        last_id, prev = 0, GENESIS_HASH
    from_id = last_id + 1
    gaps = 0
    while True:
        rows = (
            await db.execute(
                select(*_HASH_SELECT)
                .where(AuditEvent.id > last_id)
                .order_by(AuditEvent.id)
                .limit(_BATCH)
            )
        ).all()
        if not rows:
            break
        for row in rows:
            if row.id != last_id + 1:
                gaps += row.id - last_id - 1
            if row.prev_hash != prev or compute_hash(row) != row.row_hash:
                mismatches += 1
            prev, last_id = row.row_hash, row.id
    verified_through = last_id
    return ChainResult(
        mode=mode,
        from_id=from_id,
        verified_through=verified_through,
        head_hash=prev if verified_through else None,
        gap_count=gaps,
        mismatch_count=mismatches,
    )


async def run_integrity_check(
    db: AsyncSession,
    actor: AuditActor,
    mode: IntegrityMode,
    *,
    started_by: uuid.UUID | None,
) -> AuditIntegrityCheck:
    result = await verify_chain(db, mode)
    check = AuditIntegrityCheck(
        mode=mode.value,
        from_id=result.from_id,
        verified_through=result.verified_through,
        head_hash=result.head_hash,
        status=result.status.value,
        gap_count=result.gap_count,
        mismatch_count=result.mismatch_count,
        started_by=started_by,
        checked_at=_now(),
    )
    db.add(check)
    await db.flush()
    await record(
        db,
        actor,
        AuditAction.audit_integrity_checked,
        permission="audit.integrity.full" if mode == IntegrityMode.full else "audit.integrity.run",
        target_type=AuditTargetType.audit_log,
        outcome=AuditOutcome.success
        if result.status == IntegrityStatus.ok
        else AuditOutcome.failure,
        after={
            "check_id": check.id,
            "mode": mode,
            "status": result.status,
            "from_id": result.from_id,
            "verified_through": result.verified_through,
            "gap_count": result.gap_count,
            "mismatch_count": result.mismatch_count,
        },
    )
    await db.commit()
    await db.refresh(check)
    return check


async def start_integrity_check(
    db: AsyncSession, ctx: AdminContext, mode: IntegrityMode
) -> AuditIntegrityCheckRead:
    settings = get_settings()
    full = mode == IntegrityMode.full
    if full and not has_level(ctx.member, AdminPermissionLevel.super_admin):
        await record_denied(db, ctx, required=AdminPermissionLevel.super_admin)
        raise forbidden("A full re-verification needs a super admin.")
    if not await rate_limiter.check(
        f"audit_integrity:{'full' if full else 'inc'}:{ctx.user.id}",
        settings.AUDIT_INTEGRITY_FULL_LIMIT if full else settings.AUDIT_INTEGRITY_LIMIT,
        settings.AUDIT_INTEGRITY_WINDOW_SECONDS,
    ):
        raise rate_limited()
    check = await run_integrity_check(db, actor_from_ctx(ctx), mode, started_by=ctx.user.id)
    return _check_read(check)
