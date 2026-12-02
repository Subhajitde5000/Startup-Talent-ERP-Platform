"""Trust policies, rules and blocklists (Step 15g, part 1): strict schemas.

Every input forbids extra keys (422), so server-owned fields (ids, counts,
timestamps, a rule's ``policy_id`` or ``rule_type`` after creation) cannot
be set. Keyword phrases and blocklist entries are normalised here
(trimmed, lower-cased, whitespace collapsed, de-duplicated) so the
evaluator compares like with like.
"""

import re
from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.moderation import SeverityLevel
from app.models.policy import (
    BLOCKLIST_ENTRY_MAX,
    BLOCKLIST_MAX_ENTRIES,
    PolicyAction,
    PolicyStatus,
    PolicySurface,
    RuleState,
    RuleType,
)
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

TITLE_MAX = 200
VERSION_MAX = 20
CATEGORY_MAX = 60
SUMMARY_MAX = 4000
PATTERN_MAX = 4000
KEYWORD_MAX_PHRASES = 50
PHRASE_MIN = 2
EVALUATE_TEXT_MAX = 5000
BLOCKLIST_NAME_MAX = 120

_SPACES = re.compile(r"\s+")


def normalise_phrase(value: str) -> str:
    return _SPACES.sub(" ", value).strip().lower()


def _phrases(values: list[str], *, max_count: int, what: str) -> list[str]:
    seen: dict[str, None] = {}
    for raw in values:
        phrase = normalise_phrase(raw)
        if not phrase:
            continue
        if len(phrase) < PHRASE_MIN:
            raise ValueError(f"each {what} must be at least {PHRASE_MIN} characters")
        if len(phrase) > BLOCKLIST_ENTRY_MAX:
            raise ValueError(f"each {what} must be at most {BLOCKLIST_ENTRY_MAX} characters")
        seen[phrase] = None
    if len(seen) > max_count:
        raise ValueError(f"at most {max_count} {what}s")
    return list(seen)


def keyword_phrases(pattern: str) -> list[str]:
    """The phrases of a keyword rule: one per line."""
    return _phrases(pattern.splitlines(), max_count=KEYWORD_MAX_PHRASES, what="phrase")


def _required(value: str | None, max_len: int, min_len: int) -> str:
    cleaned = clean_text(value, max_len)
    if cleaned is None or len(cleaned) < min_len:
        raise ValueError(f"must be at least {min_len} characters")
    return cleaned


def _unique(values: list) -> list:
    return list(dict.fromkeys(values))


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _no_nulls(model: BaseModel, names: tuple[str, ...]) -> None:
    for name in names:
        if name in model.model_fields_set and getattr(model, name) is None:
            raise ValueError(f"{name} cannot be null.")
    if not model.model_fields_set - {"reason"}:
        raise ValueError("Give at least one field to change.")


# --------------------------------------------------------------- policies


class _PolicyFields(AdminReasonRequest):
    @field_validator("title", check_fields=False)
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return _required(value, TITLE_MAX, 3) if value is not None else None

    @field_validator("version", check_fields=False)
    @classmethod
    def _version(cls, value: str | None) -> str | None:
        return _required(value, VERSION_MAX, 1) if value is not None else None

    @field_validator("category", check_fields=False)
    @classmethod
    def _category(cls, value: str | None) -> str | None:
        return _required(value, CATEGORY_MAX, 2) if value is not None else None

    @field_validator("summary", check_fields=False)
    @classmethod
    def _summary(cls, value: str | None) -> str | None:
        return clean_text(value, SUMMARY_MAX)

    @field_validator("surfaces", "actions", check_fields=False)
    @classmethod
    def _dedupe(cls, value: list | None) -> list | None:
        return _unique(value) if value is not None else None


class PolicyCreate(_PolicyFields):
    """A new policy. ``status`` may be draft or active; retire with PATCH.
    ``owner_id`` is an admin (support or above) responsible for it."""

    title: str = Field(min_length=3, max_length=TITLE_MAX)
    version: str = Field(default="1.0", min_length=1, max_length=VERSION_MAX)
    category: str = Field(min_length=2, max_length=CATEGORY_MAX)
    effective_date: date | None = None
    severity: SeverityLevel = SeverityLevel.medium
    status: Literal[PolicyStatus.draft, PolicyStatus.active] = PolicyStatus.draft
    summary: str | None = Field(default=None, max_length=SUMMARY_MAX)
    surfaces: list[PolicySurface] = Field(default_factory=list, max_length=len(PolicySurface))
    actions: list[PolicyAction] = Field(default_factory=list, max_length=len(PolicyAction))
    owner_id: UUID | None = None


class PolicyUpdate(_PolicyFields):
    """Edit in place (D8). Change ``version`` when the text changes; the
    audit log keeps every earlier state. ``status: retired`` stops all its
    rules from matching."""

    title: str | None = Field(default=None, min_length=3, max_length=TITLE_MAX)
    version: str | None = Field(default=None, min_length=1, max_length=VERSION_MAX)
    category: str | None = Field(default=None, min_length=2, max_length=CATEGORY_MAX)
    effective_date: date | None = None
    severity: SeverityLevel | None = None
    status: PolicyStatus | None = None
    summary: str | None = Field(default=None, max_length=SUMMARY_MAX)
    surfaces: list[PolicySurface] | None = Field(default=None, max_length=len(PolicySurface))
    actions: list[PolicyAction] | None = Field(default=None, max_length=len(PolicyAction))
    owner_id: UUID | None = None

    @model_validator(mode="after")
    def _check(self) -> "PolicyUpdate":
        _no_nulls(
            self, ("title", "version", "category", "severity", "status", "surfaces", "actions")
        )
        return self


# --------------------------------------------------------------- rules


class RuleCreate(AdminReasonRequest):
    """A rule of a policy. ``keyword``: ``pattern`` holds phrases, one per
    line (matched case-insensitively as whole words). ``blocklist``: needs
    ``blocklist_id``, no pattern. ``regex`` / ``classifier`` /
    ``heuristic``: ``pattern`` is a description for a later engine; these
    rules stay ``draft`` (422 ``RULE_NOT_EXECUTABLE`` otherwise)."""

    name: str = Field(min_length=3, max_length=TITLE_MAX)
    rule_type: RuleType
    surface: PolicySurface | None = None
    severity: SeverityLevel = SeverityLevel.medium
    action: PolicyAction = PolicyAction.flag
    state: RuleState = RuleState.draft
    pattern: str | None = Field(default=None, max_length=PATTERN_MAX)
    blocklist_id: UUID | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        return _required(value, TITLE_MAX, 3)


class RuleUpdate(AdminReasonRequest):
    """``rule_type`` and the policy cannot change (make a new rule).
    ``surface: null`` = every surface of the policy."""

    name: str | None = Field(default=None, min_length=3, max_length=TITLE_MAX)
    surface: PolicySurface | None = None
    severity: SeverityLevel | None = None
    action: PolicyAction | None = None
    state: RuleState | None = None
    pattern: str | None = Field(default=None, max_length=PATTERN_MAX)
    blocklist_id: UUID | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, TITLE_MAX, 3) if value is not None else None

    @model_validator(mode="after")
    def _check(self) -> "RuleUpdate":
        _no_nulls(self, ("name", "severity", "action", "state"))
        return self


# --------------------------------------------------------------- blocklists


class _BlocklistFields(AdminReasonRequest):
    @field_validator("name", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return _required(value, BLOCKLIST_NAME_MAX, 2) if value is not None else None

    @field_validator("category", check_fields=False)
    @classmethod
    def _category(cls, value: str | None) -> str | None:
        return _required(value, CATEGORY_MAX, 2) if value is not None else None

    @field_validator("entries", check_fields=False)
    @classmethod
    def _entries(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _phrases(value, max_count=BLOCKLIST_MAX_ENTRIES, what="entry")


class BlocklistCreate(_BlocklistFields):
    """Entries are phrases matched case-insensitively as whole words; they
    are trimmed, lower-cased and de-duplicated (at most 1000, each 2-120
    characters)."""

    name: str = Field(min_length=2, max_length=BLOCKLIST_NAME_MAX)
    category: str = Field(min_length=2, max_length=CATEGORY_MAX)
    entries: list[str] = Field(default_factory=list, max_length=BLOCKLIST_MAX_ENTRIES * 2)


class BlocklistUpdate(_BlocklistFields):
    """``entries`` replaces the whole list."""

    name: str | None = Field(default=None, min_length=2, max_length=BLOCKLIST_NAME_MAX)
    category: str | None = Field(default=None, min_length=2, max_length=CATEGORY_MAX)
    entries: list[str] | None = Field(default=None, max_length=BLOCKLIST_MAX_ENTRIES * 2)

    @model_validator(mode="after")
    def _check(self) -> "BlocklistUpdate":
        _no_nulls(self, ("name", "category", "entries"))
        return self


# --------------------------------------------------------------- evaluate


class EvaluateRequest(_Strict):
    """Test text against the live rules (active keyword and blocklist rules
    of active policies). Nothing is stored or enforced."""

    text: str = Field(min_length=1, max_length=EVALUATE_TEXT_MAX)
    surface: PolicySurface | None = None


class EvaluateMatch(BaseModel):
    policy_id: UUID
    policy_title: str
    rule_id: UUID
    rule_name: str
    rule_type: RuleType
    severity: SeverityLevel
    action: PolicyAction
    phrases: list[str]


class EvaluateResult(BaseModel):
    matched: bool
    rules_checked: int
    # The action of the most severe match (ties: the strictest action).
    suggested_action: PolicyAction | None
    max_severity: SeverityLevel | None
    matches: list[EvaluateMatch]


# --------------------------------------------------------------- views


class PolicyRef(BaseModel):
    id: UUID
    title: str
    version: str
    status: PolicyStatus


class BlocklistRef(BaseModel):
    id: UUID
    name: str


class RuleView(BaseModel):
    id: UUID
    policy: PolicyRef
    name: str
    rule_type: RuleType
    surface: PolicySurface | None
    severity: SeverityLevel
    action: PolicyAction
    state: RuleState
    pattern: str | None
    blocklist: BlocklistRef | None
    # False for regex / classifier / heuristic (never run, D9).
    executable: bool
    created_at: datetime
    updated_at: datetime


class RulePage(BaseModel):
    items: list[RuleView]
    total: int
    limit: int
    offset: int


class PolicyListItem(BaseModel):
    id: UUID
    title: str
    version: str
    category: str
    effective_date: date | None
    severity: SeverityLevel
    status: PolicyStatus
    summary: str | None
    surfaces: list[PolicySurface]
    actions: list[PolicyAction]
    owner: ModerationPersonRef | None
    rule_count: int
    active_rule_count: int
    created_at: datetime
    updated_at: datetime


class PolicyCounts(BaseModel):
    """Registry-wide totals (not affected by the list filters)."""

    total: int
    active: int
    draft: int
    retired: int
    active_rules: int


class PolicyPage(BaseModel):
    items: list[PolicyListItem]
    total: int
    limit: int
    offset: int
    counts: PolicyCounts


class PolicyDetail(PolicyListItem):
    rules: list[RuleView]
    # Moderation cases linked to this policy that are still being worked.
    active_cases: int
    history: list[AdminCaseHistoryItem]


class BlocklistListItem(BaseModel):
    id: UUID
    name: str
    category: str
    entry_count: int
    examples: list[str]
    rule_count: int
    created_at: datetime
    updated_at: datetime


class BlocklistPage(BaseModel):
    items: list[BlocklistListItem]
    total: int
    limit: int
    offset: int


class BlocklistDetail(BlocklistListItem):
    entries: list[str]
    history: list[AdminCaseHistoryItem]
