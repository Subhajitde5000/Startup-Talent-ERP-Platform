"""Admin audit log (Step 15b; schema.sql section 17 "AUDIT & ACTIVITY").

Three tables:

``audit_events``
    One row per admin action, written only by ``audit_service`` inside the
    SAME transaction as the change it describes. Append-only: on PostgreSQL
    triggers refuse UPDATE, DELETE and TRUNCATE. Every row carries
    ``prev_hash`` and ``row_hash`` (SHA-256), so the rows form a hash chain
    and ``audit_integrity_checks`` can detect an edited, removed or
    re-ordered row.

``audit_integrity_checks``
    Result of each chain verification. Insert-only (same triggers).

``audit_export_requests``
    Maker/checker CSV exports: a manager+ asks, a different super_admin
    approves or denies, only the requester downloads.

Deviations from schema.sql (approved in the 15b plan):

``audit_events``
- ``id`` is still a bigint, but the helper assigns it (previous id + 1)
  under a transaction lock instead of an identity column. An identity skips
  numbers on rollback, and audit rows are written inside the action's own
  transaction, so every failed action would leave a gap that looks like a
  deleted row.
- ``prev_hash``/``row_hash`` added (the hash chain the UI promises).
- No foreign keys on ``actor_id``/``target_id``/``org_id``: an append-only
  row cannot take ``ON DELETE SET NULL`` (that is an UPDATE, and it would
  break the hash).
- ``actor_role`` is the admin's permission level at the time (or
  ``system`` for the command line) instead of ``user_role``, which would
  only ever say "admin".
- ``target_type`` and ``action`` are text with a fixed vocabulary in code
  (``AuditTargetType``/``AuditAction``) instead of ``moderation_target``;
  ``category`` and ``outcome`` have CHECK constraints.
- ``org_id`` added (indexed) so an organization page can list actions on it.
- ``ip`` is VARCHAR(45) like ``login_attempts``; ``device`` is the user
  agent cut to 255 characters; ``region`` dropped (no geo-IP source).
- ``created_at`` is set by the helper (it is part of the hashed content),
  not by a server default.
- ``before_state``/``after_state`` are plain JSON (PostgreSQL ``json``
  keeps the stored text verbatim, which keeps re-hashing exact).

``audit_integrity_checks``
- Added ``mode``, ``from_id``, ``head_hash`` (the anchor the next
  incremental check starts from), ``mismatch_count`` and ``started_by``.
  ``gaps`` = ids missing, ``failed`` = a hash or link does not match.

``audit_export_requests``
- ``scope`` is the validated filter set as JSON, not free text.
- ``format`` is ``csv`` only (CHECK). Added ``approver_id``,
  ``decided_at``, ``decision_note``, ``row_count`` and a ``failed`` status.
- ``requester_id`` is NOT NULL with RESTRICT: admin members are never
  hard-deleted (they are revoked), so SET NULL would only hide who asked.
"""

import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    String,
    Text,
    event,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class AuditCategory(enum.StrEnum):
    """The eight categories the /admin/audit page filters on."""

    admin_action = "admin_action"
    sensitive_access = "sensitive_access"
    security = "security"
    configuration = "configuration"
    money = "money"
    moderation = "moderation"
    verification = "verification"
    system = "system"


class AuditOutcome(enum.StrEnum):
    success = "success"
    failure = "failure"
    partial = "partial"
    denied = "denied"


class AuditActorRole(enum.StrEnum):
    analyst = "analyst"
    support = "support"
    manager = "manager"
    super_admin = "super_admin"
    system = "system"
    # Step 10h: a community space moderator/host acting on the web app.
    moderator = "moderator"


class AuditSourceApp(enum.StrEnum):
    admin = "admin"
    cli = "cli"
    # Step 10h: member-facing app (community moderation actions).
    web = "web"


class AuditTargetType(enum.StrEnum):
    admin_member = "admin_member"
    admin_session = "admin_session"
    readiness_item = "readiness_item"
    audit_export = "audit_export"
    audit_log = "audit_log"
    route = "route"
    # Step 15c users and organizations.
    user = "user"
    organization = "organization"
    auth_session = "auth_session"
    # Step 15d verifications (a check is addressed through its verification).
    verification = "verification"
    # Step 15e
    moderation_case = "moderation_case"
    user_report = "user_report"
    # Step 15f
    moderation_appeal = "moderation_appeal"
    dispute = "dispute"
    # Step 15g
    trust_policy = "trust_policy"
    policy_rule = "policy_rule"
    policy_blocklist = "policy_blocklist"
    fraud_detection = "fraud_detection"
    security_alert = "security_alert"
    # Step 15h
    support_ticket = "support_ticket"
    help_article = "help_article"
    # Step 15i
    data_request = "data_request"
    consent_record = "consent_record"
    # Step 15j
    processing_record = "processing_record"
    compliance_vendor = "compliance_vendor"
    dpia = "dpia"
    # Step 15k
    compliance_incident = "compliance_incident"
    legal_hold = "legal_hold"
    compliance_training = "compliance_training"
    compliance_calendar_item = "compliance_calendar_item"
    # Step 15l
    feature_flag = "feature_flag"
    platform_limit = "platform_limit"
    # Step 15m
    integration_provider = "integration_provider"
    webhook_endpoint = "webhook_endpoint"
    system_service = "system_service"
    system_incident = "system_incident"
    system_alert = "system_alert"
    # Step 15n
    opportunity = "opportunity"
    matching_rule = "matching_rule"
    fairness_metric = "fairness_metric"
    # Step 15o
    ai_model = "ai_model"
    ai_review = "ai_review"
    # Step 15p
    content_item = "content_item"
    # Step 10a
    community_space = "community_space"
    # Step 10h
    community_post = "community_post"
    community_comment = "community_comment"
    # Step 10i/10j
    community_ama = "community_ama"
    event = "event"


class AuditAction(enum.StrEnum):
    """Fixed vocabulary (AGENTS.md section 6). Later sub-steps append theirs.

    The category of each action lives in ``audit_service.ACTION_CATEGORY``
    so a caller cannot file a login under "money" by mistake.
    """

    # Step 15a admin accounts (moved here from activity_events).
    admin_bootstrapped = "admin.bootstrapped"
    admin_login = "admin.session.login"
    admin_logout = "admin.session.logout"
    admin_session_revoked = "admin.session.revoked"
    admin_mfa_enrolled = "admin.mfa.enrolled"
    admin_mfa_reset = "admin.mfa.reset"
    admin_recovery_code_used = "admin.mfa.recovery_code_used"
    admin_recovery_codes_regenerated = "admin.mfa.recovery_codes_regenerated"
    admin_profile_updated = "admin.profile.updated"
    admin_staff_created = "admin.staff.created"
    admin_staff_updated = "admin.staff.updated"
    admin_staff_revoked = "admin.staff.revoked"
    # Step 15b: an authenticated admin refused for a too-low level (D6).
    admin_access_denied = "admin.access.denied"
    # Step 5f readiness review by an admin (previously not audited at all).
    readiness_signed_off = "readiness.signed_off"
    readiness_rejected = "readiness.rejected"
    # Step 15b's own actions.
    audit_export_requested = "audit.export.requested"
    audit_export_approved = "audit.export.approved"
    audit_export_denied = "audit.export.denied"
    audit_export_downloaded = "audit.export.downloaded"
    audit_integrity_checked = "audit.integrity.checked"
    # Step 15c: users and organizations managed from the console.
    user_suspended = "user.suspended"
    user_restored = "user.restored"
    user_sessions_revoked = "user.sessions.revoked"
    user_session_revoked = "user.session.revoked"
    user_verification_set = "user.verification.set"
    user_deleted = "user.deleted"
    org_suspended = "org.suspended"
    org_restored = "org.restored"
    org_verification_set = "org.verification.set"
    # Step 15d: verification review. ``expired`` is written by the CLI
    # (system actor); evidence downloads are sensitive access.
    verification_check_updated = "verification.check_updated"
    verification_approved = "verification.approved"
    verification_rejected = "verification.rejected"
    verification_revoked = "verification.revoked"
    verification_expired = "verification.expired"
    verification_evidence_viewed = "verification.evidence_viewed"
    # Step 15e: moderation
    moderation_case_opened = "moderation.case.opened"
    moderation_case_updated = "moderation.case.updated"
    moderation_case_assigned = "moderation.case.assigned"
    moderation_case_escalated = "moderation.case.escalated"
    moderation_case_resolved = "moderation.case.resolved"
    moderation_report_dismissed = "moderation.report.dismissed"
    # Step 15f: appeals (an appeal filed by the user themselves is not an
    # admin action and is not audited, like 15e reports) and disputes.
    moderation_appeal_recorded = "moderation.appeal.recorded"
    moderation_appeal_assigned = "moderation.appeal.assigned"
    moderation_appeal_decided = "moderation.appeal.decided"
    dispute_opened = "dispute.opened"
    dispute_updated = "dispute.updated"
    dispute_resolved = "dispute.resolved"
    # Step 15g: policy engine (configuration), fraud review and security
    # alerts. Alerts raised by the system are records themselves, not
    # audited; staff changes to them are.
    policy_created = "policy.created"
    policy_updated = "policy.updated"
    policy_rule_created = "policy.rule.created"
    policy_rule_updated = "policy.rule.updated"
    policy_blocklist_created = "policy.blocklist.created"
    policy_blocklist_updated = "policy.blocklist.updated"
    fraud_detection_reviewed = "fraud.detection.reviewed"
    security_alert_updated = "security.alert.updated"
    # Step 15h: support work and help articles. A ticket or reply from the
    # requester is the record itself and is not audited (like 15e reports).
    support_ticket_updated = "support.ticket.updated"
    support_ticket_replied = "support.ticket.replied"
    help_article_created = "help.article.created"
    help_article_updated = "help.article.updated"
    # Step 15i: data requests and consent notices. A user's own consent
    # decision is kept in user_consents (append-only), not audited.
    data_request_created = "data_request.created"
    data_request_updated = "data_request.updated"
    data_request_closed = "data_request.closed"
    consent_record_created = "consent.record.created"
    consent_record_updated = "consent.record.updated"
    # Step 15j: compliance registers.
    processing_record_created = "compliance.processing_record.created"
    processing_record_updated = "compliance.processing_record.updated"
    compliance_vendor_created = "compliance.vendor.created"
    compliance_vendor_updated = "compliance.vendor.updated"
    dpia_created = "compliance.dpia.created"
    dpia_updated = "compliance.dpia.updated"
    dpia_decided = "compliance.dpia.decided"
    # Step 15k: compliance operations.
    compliance_incident_reported = "compliance.incident.reported"
    compliance_incident_updated = "compliance.incident.updated"
    compliance_incident_closed = "compliance.incident.closed"
    legal_hold_placed = "compliance.legal_hold.placed"
    legal_hold_released = "compliance.legal_hold.released"
    compliance_training_created = "compliance.training.created"
    compliance_training_updated = "compliance.training.updated"
    compliance_calendar_created = "compliance.calendar.created"
    compliance_calendar_updated = "compliance.calendar.updated"
    # Step 15l: platform configuration.
    feature_flag_created = "config.flag.created"
    feature_flag_updated = "config.flag.updated"
    feature_flag_archived = "config.flag.archived"
    platform_limit_created = "config.limit.created"
    platform_limit_updated = "config.limit.updated"
    admin_preferences_updated = "admin.preferences.updated"
    # Step 15m: integrations and system status.
    integration_provider_created = "integration.provider.created"
    integration_provider_updated = "integration.provider.updated"
    webhook_endpoint_created = "integration.webhook.created"
    webhook_endpoint_updated = "integration.webhook.updated"
    system_service_created = "system.service.created"
    system_service_updated = "system.service.updated"
    system_service_health_updated = "system.service.health_updated"
    system_incident_opened = "system.incident.opened"
    system_incident_updated = "system.incident.updated"
    system_incident_resolved = "system.incident.resolved"
    system_alert_raised = "system.alert.raised"
    system_alert_updated = "system.alert.updated"
    system_alert_acknowledged = "system.alert.acknowledged"
    system_alert_resolved = "system.alert.resolved"
    # Step 15n: opportunities and matching.
    opportunity_created = "opportunity.created"
    opportunity_updated = "opportunity.updated"
    opportunity_archived = "opportunity.archived"
    matching_rule_created = "matching.rule.created"
    matching_rule_updated = "matching.rule.updated"
    matching_rule_calibrated = "matching.rule.calibrated"
    fairness_metric_recorded = "matching.fairness.recorded"
    # Step 15o: AI quality.
    ai_model_created = "ai.model.created"
    ai_model_updated = "ai.model.updated"
    ai_model_audited = "ai.model.audited"
    ai_review_opened = "ai.review.opened"
    ai_review_claimed = "ai.review.claimed"
    ai_review_decided = "ai.review.decided"
    ai_review_closed = "ai.review.closed"
    ai_review_subject_viewed = "ai.review.subject_viewed"
    # Step 15p: content and templates.
    content_created = "content.created"
    content_updated = "content.updated"
    content_published = "content.published"
    content_archived = "content.archived"
    content_version_added = "content.version.added"
    # Step 15q: an admin marked their own console notifications read.
    admin_notifications_read = "admin.notifications.read"
    # Step 10a: community spaces managed from the console (reference data).
    community_space_created = "community.space.created"
    community_space_updated = "community.space.updated"
    community_space_role_set = "community.space.role_set"
    # Step 10h: community moderation (space moderators on the web app and
    # admin case resolutions both land here).
    community_post_hidden = "community.post.hidden"
    community_post_removed = "community.post.removed"
    community_post_restored = "community.post.restored"
    community_post_pinned = "community.post.pinned"
    community_post_unpinned = "community.post.unpinned"
    community_post_locked = "community.post.locked"
    community_post_unlocked = "community.post.unlocked"
    community_comment_hidden = "community.comment.hidden"
    community_comment_removed = "community.comment.removed"
    community_comment_restored = "community.comment.restored"
    # Step 10i/10j: a platform admin cancelling someone else's AMA or event
    # (a trust action; hosts cancelling their own are ordinary lifecycle
    # changes and are not audited, like deleting one's own post).
    community_ama_cancelled = "community.ama.cancelled"
    event_cancelled = "event.cancelled"


class IntegrityStatus(enum.StrEnum):
    ok = "ok"
    gaps = "gaps"
    failed = "failed"


class IntegrityMode(enum.StrEnum):
    incremental = "incremental"
    full = "full"


class ExportStatus(enum.StrEnum):
    pending = "pending"
    approved = "approved"
    processing = "processing"
    ready = "ready"
    expired = "expired"
    denied = "denied"
    failed = "failed"


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


_BIGINT = BigInteger().with_variant(Integer, "sqlite")


class AuditEvent(Base):
    __tablename__ = "audit_events"

    # Assigned by audit_service under a lock: contiguous, no identity.
    id: Mapped[int] = mapped_column(_BIGINT, primary_key=True, autoincrement=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    actor_role: Mapped[str] = mapped_column(String(16), nullable=False)
    permission: Mapped[str | None] = mapped_column(String(64))
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    target_type: Mapped[str | None] = mapped_column(String(32))
    target_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    target_field: Mapped[str | None] = mapped_column(String(64))
    org_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    case_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    reason: Mapped[str | None] = mapped_column(Text)
    outcome: Mapped[str] = mapped_column(String(16), nullable=False)
    before_state: Mapped[dict | None] = mapped_column(JSON)
    after_state: Mapped[dict | None] = mapped_column(JSON)
    ip: Mapped[str | None] = mapped_column(String(45))
    device: Mapped[str | None] = mapped_column(String(255))
    session_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    source_app: Mapped[str] = mapped_column(String(16), nullable=False)
    source_route: Mapped[str | None] = mapped_column(String(255))
    request_id: Mapped[str | None] = mapped_column(String(64))
    prev_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    row_hash: Mapped[str] = mapped_column(String(64), nullable=False)

    __table_args__ = (
        CheckConstraint(f"category IN ({_in(AuditCategory)})", name="audit_category_valid"),
        CheckConstraint(f"outcome IN ({_in(AuditOutcome)})", name="audit_outcome_valid"),
        CheckConstraint(f"actor_role IN ({_in(AuditActorRole)})", name="audit_actor_role_valid"),
        CheckConstraint(f"source_app IN ({_in(AuditSourceApp)})", name="audit_source_app_valid"),
        CheckConstraint(
            "length(prev_hash) = 64 AND length(row_hash) = 64", name="audit_hash_length"
        ),
        Index("audit_events_created_idx", created_at.desc()),
        Index("audit_events_actor_idx", "actor_id", created_at.desc()),
        Index("audit_events_target_idx", "target_type", "target_id", created_at.desc()),
        Index("audit_events_category_idx", "category", created_at.desc()),
        Index("audit_events_org_idx", "org_id", created_at.desc()),
    )


class AuditIntegrityCheck(Base):
    __tablename__ = "audit_integrity_checks"

    id: Mapped[int] = mapped_column(_BIGINT, Identity(always=True), primary_key=True)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    from_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    verified_through: Mapped[int] = mapped_column(BigInteger, nullable=False)
    head_hash: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    gap_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    mismatch_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    started_by: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(IntegrityStatus)})", name="audit_integrity_status_valid"),
        CheckConstraint(f"mode IN ({_in(IntegrityMode)})", name="audit_integrity_mode_valid"),
        CheckConstraint(
            "gap_count >= 0 AND mismatch_count >= 0", name="audit_integrity_counts_valid"
        ),
        Index("audit_integrity_checked_idx", checked_at.desc()),
    )


class AuditExportRequest(Base):
    __tablename__ = "audit_export_requests"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    scope: Mapped[dict] = mapped_column(JSON, nullable=False)
    purpose: Mapped[str] = mapped_column(Text, nullable=False)
    requester_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("admin_members.user_id", ondelete="RESTRICT"),
        nullable=False,
    )
    format: Mapped[str] = mapped_column(String(8), nullable=False, default="csv")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ExportStatus.pending)
    approver_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="RESTRICT")
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)
    row_count: Mapped[int | None] = mapped_column(Integer)
    file_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("files.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(ExportStatus)})", name="audit_export_status_valid"),
        CheckConstraint("format IN ('csv')", name="audit_export_format_valid"),
        CheckConstraint("length(purpose) BETWEEN 10 AND 500", name="audit_export_purpose_length"),
        CheckConstraint(
            "approver_id IS NULL OR approver_id <> requester_id",
            name="audit_export_maker_checker",
        ),
        CheckConstraint(
            "status NOT IN ('approved','processing','ready','expired','denied','failed')"
            " OR (approver_id IS NOT NULL AND decided_at IS NOT NULL)",
            name="audit_export_decided",
        ),
        CheckConstraint(
            "status <> 'ready' OR (file_id IS NOT NULL AND expires_at IS NOT NULL)",
            name="audit_export_ready_valid",
        ),
        Index("audit_export_requests_requester_idx", "requester_id", created_at.desc()),
        Index(
            "audit_export_requests_status_idx",
            "status",
            created_at.desc(),
        ),
    )


# ---------------------------------------------------------------- append-only
# PostgreSQL triggers that refuse UPDATE/DELETE/TRUNCATE on the two insert-
# only tables. The Alembic revision 0055 creates the same objects; these DDL
# hooks cover ``Base.metadata.create_all`` (the PostgreSQL test run), so the
# tests exercise the real protection. SQLite has no equivalent; the tests
# that need it run on PostgreSQL.

APPEND_ONLY_FUNCTION = """
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit table % is append-only (% refused)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$
"""

APPEND_ONLY_TABLES = ("audit_events", "audit_integrity_checks")


def append_only_triggers(table: str) -> list[str]:
    return [
        f"CREATE TRIGGER {table}_no_change BEFORE UPDATE OR DELETE ON {table} "
        "FOR EACH ROW EXECUTE FUNCTION audit_append_only()",
        f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
        "FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only()",
    ]


def _install_triggers(target, connection, **_kw) -> None:  # noqa: ANN001
    if connection.dialect.name != "postgresql":
        return
    connection.execute(text(APPEND_ONLY_FUNCTION))
    for statement in append_only_triggers(target.name):
        connection.execute(text(statement))


for _model in (AuditEvent, AuditIntegrityCheck):
    event.listen(_model.__table__, "after_create", _install_triggers)
