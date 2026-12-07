"""Trust policies, rules and blocklists (Step 15g, part 1).

Tables ``trust_policies``, ``policy_rules`` and ``policy_blocklists``, plus
the ``moderation_cases.policy_id`` link that 15e left out until this table
existed. Differences from ``database/schema.sql`` (approved in the 15g
plan):

- ``trust_policies.hit_count``, ``policy_rules.hits_30d`` and
  ``precision_pct`` are dropped: nothing evaluates live content yet (D10),
  so any number there would be made up. They come back with a real counter.
- Postgres arrays and enums become JSON lists and text + CHECK, as
  everywhere else in this codebase (SQLite runs the tests). ``surfaces`` is
  a fixed list (``POLICY_SURFACES``); ``actions`` holds ``policy_action``
  values. Both are validated by the API schemas, not the database.
- ``category`` is free text (at most 60 characters) and ``version`` at most
  20; ``title`` at most 200; ``summary`` at most 4000.
- ``policy_rules.rule_type`` is a fixed list (``RuleType``). Only
  ``keyword`` and ``blocklist`` rules can run (D9); ``regex``,
  ``classifier`` and ``heuristic`` rules are descriptions for a later engine
  and stay ``draft`` (a CHECK enforces it). User regexes are never executed.
- ``policy_rules.blocklist_id`` added: a ``blocklist`` rule matches the
  entries of that list (RESTRICT, so a list in use cannot vanish).
- ``policy_blocklists.examples`` (text[]) becomes ``entries`` (JSON list,
  at most 1000 entries of at most 120 characters); ``entry_count`` is
  computed from it, not stored; ``last_updated`` is ``updated_at``. ``name``
  is unique.
- Policies are edited in place (D8): ``version`` is a label staff change
  when the text changes; the audit log keeps every earlier state.
- No deletes: a policy is ``retired``, a rule ``paused``.
"""

import enum
import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.moderation import SeverityLevel


class PolicyStatus(enum.StrEnum):
    draft = "draft"
    active = "active"
    retired = "retired"


class PolicyAction(enum.StrEnum):
    allow = "allow"
    flag = "flag"
    hide = "hide"
    remove = "remove"
    restrict = "restrict"
    suspend = "suspend"
    escalate = "escalate"


class PolicySurface(enum.StrEnum):
    job_posting = "job_posting"
    screening_question = "screening_question"
    message = "message"
    offer_letter = "offer_letter"
    assessment = "assessment"
    profile = "profile"
    mentorship_session = "mentorship_session"
    applicant_note = "applicant_note"
    data_room = "data_room"
    review = "review"
    # Step 10g: the pre-publication scan of community posts and comments.
    community_post = "community_post"
    community_comment = "community_comment"


class RuleType(enum.StrEnum):
    keyword = "keyword"
    blocklist = "blocklist"
    regex = "regex"
    classifier = "classifier"
    heuristic = "heuristic"


class RuleState(enum.StrEnum):
    active = "active"
    paused = "paused"
    draft = "draft"


# Rule types the evaluator can run (D9). Everything else stays draft.
EXECUTABLE_RULES: frozenset[RuleType] = frozenset({RuleType.keyword, RuleType.blocklist})

BLOCKLIST_MAX_ENTRIES = 1000
BLOCKLIST_ENTRY_MAX = 120


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


_SEVERITIES = _in(SeverityLevel)
_EXECUTABLE = ",".join(f"'{t.value}'" for t in sorted(EXECUTABLE_RULES))


class TrustPolicy(Base):
    __tablename__ = "trust_policies"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    version: Mapped[str] = mapped_column(String(20), nullable=False, default="1.0")
    category: Mapped[str] = mapped_column(String(60), nullable=False)
    effective_date: Mapped[date | None] = mapped_column(Date)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SeverityLevel.medium)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=PolicyStatus.draft)
    summary: Mapped[str | None] = mapped_column(Text)
    surfaces: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    actions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(PolicyStatus)})", name="trust_policy_status_valid"),
        CheckConstraint(f"severity IN ({_SEVERITIES})", name="trust_policy_severity_valid"),
        UniqueConstraint("title", "version", name="trust_policy_version_unique"),
        Index("trust_policies_status_idx", "status", "category"),
    )


class PolicyBlocklist(Base):
    __tablename__ = "policy_blocklists"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    category: Mapped[str] = mapped_column(String(60), nullable=False)
    # Lower-cased, trimmed, de-duplicated phrases (the API normalises them).
    entries: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class PolicyRule(Base):
    __tablename__ = "policy_rules"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    policy_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("trust_policies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    rule_type: Mapped[str] = mapped_column(String(16), nullable=False)
    # Null = every surface of the policy.
    surface: Mapped[str | None] = mapped_column(String(32))
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default=SeverityLevel.medium)
    action: Mapped[str] = mapped_column(String(16), nullable=False, default=PolicyAction.flag)
    state: Mapped[str] = mapped_column(String(16), nullable=False, default=RuleState.draft)
    # keyword: phrases, one per line. regex/classifier/heuristic: a
    # description only, never executed. blocklist: unused.
    pattern: Mapped[str | None] = mapped_column(Text)
    blocklist_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("policy_blocklists.id", ondelete="RESTRICT")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"state IN ({_in(RuleState)})", name="policy_rule_state_valid"),
        CheckConstraint(f"rule_type IN ({_in(RuleType)})", name="policy_rule_type_valid"),
        CheckConstraint(f"severity IN ({_SEVERITIES})", name="policy_rule_severity_valid"),
        CheckConstraint(f"action IN ({_in(PolicyAction)})", name="policy_rule_action_valid"),
        CheckConstraint(
            f"surface IS NULL OR surface IN ({_in(PolicySurface)})",
            name="policy_rule_surface_valid",
        ),
        # D9: only keyword and blocklist rules may leave draft.
        CheckConstraint(
            f"state = 'draft' OR rule_type IN ({_EXECUTABLE})", name="policy_rule_executable"
        ),
        CheckConstraint(
            "(rule_type = 'blocklist') = (blocklist_id IS NOT NULL)",
            name="policy_rule_blocklist_pair",
        ),
        Index("policy_rules_policy_idx", "policy_id", "state"),
        Index("policy_rules_blocklist_idx", "blocklist_id"),
    )
