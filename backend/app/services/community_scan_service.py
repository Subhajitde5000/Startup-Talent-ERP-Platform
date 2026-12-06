"""Community content scan (Step 10g).

Every new or edited post and comment is checked before it is saved:

- Built-in rules (this module): an Aadhaar number (12 digits that pass the
  Verhoeff checksum) or a PAN blocks; an Indian mobile number or a UPI
  handle flags. They are code, not configuration, because they need more
  than a phrase list (a checksum, a number shape).
- Policy rules (15g): active keyword / blocklist rules of active policies
  that apply to the ``community`` surface, through the same
  ``policy_service.match_rules`` the staff test uses. A rule's action gives
  the verdict: ``allow`` lets it through, ``flag`` / ``escalate`` /
  ``restrict`` flag, ``hide`` / ``remove`` / ``suspend`` block.
  ``seed_policy`` installs the default "Community content" policy
  (fundraising solicitation and upfront recruitment fees, both block).

The strictest verdict wins:

- ``block``: nothing is saved; 422 ``CONTENT_BLOCKED`` lists the issues
  (rule names and fields, never the matched text). A ``moderation_scans``
  row records it (target id NULL for a new post or comment).
- ``flag``: saved as ``flagged`` (still visible, plan E2) and a 15e
  ``content`` case (``automated_flag``) is opened or joined for staff. An
  edit never clears a flag; resolving the case without removing restores
  ``published`` (``moderation_service``).
- ``allow``: nothing is stored.

``POST /community/scan`` runs the same check for the compose box and stores
nothing. The rate limits of the write run before the scan, so the scan
cannot be used to probe the rules faster than the limits allow.
"""

import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import CONTENT_BLOCKED, AppException, rate_limited
from app.models.audit import AuditAction, AuditTargetType
from app.models.community import (
    CommunityComment,
    CommunityPost,
    ModerationScan,
    PostStatus,
    ScanTarget,
    ScanTrigger,
    ScanVerdict,
)
from app.models.moderation import (
    SEVERITY_RANK,
    CaseSource,
    CaseType,
    ModerationTarget,
    SeverityLevel,
)
from app.models.policy import (
    PolicyAction,
    PolicyRule,
    PolicyStatus,
    PolicySurface,
    RuleState,
    RuleType,
    TrustPolicy,
)
from app.models.user import User
from app.schemas.community import ScanIssue, ScanRequest, ScanResult
from app.services import audit_service, moderation_service, policy_service
from app.services import community_access as access
from app.services.rate_limiter import rate_limiter

_VERDICT_RANK = {ScanVerdict.allow: 0, ScanVerdict.flag: 1, ScanVerdict.block: 2}

ACTION_VERDICT: dict[str, ScanVerdict] = {
    PolicyAction.allow: ScanVerdict.allow,
    PolicyAction.flag: ScanVerdict.flag,
    PolicyAction.escalate: ScanVerdict.flag,
    PolicyAction.restrict: ScanVerdict.flag,
    PolicyAction.hide: ScanVerdict.block,
    PolicyAction.remove: ScanVerdict.block,
    PolicyAction.suspend: ScanVerdict.block,
}

# ------------------------------------------------------------------ built-in rules

# Verhoeff tables (the checksum UIDAI uses for Aadhaar numbers).
_D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
_P = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 7, 8, 6, 0],
    [4, 2, 8, 6, 5, 7, 0, 3, 9, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]


def verhoeff_ok(digits: str) -> bool:
    check = 0
    for i, ch in enumerate(reversed(digits)):
        check = _D[check][_P[i % 8][int(ch)]]
    return check == 0


# 12 digits, first 2-9, optionally grouped 4-4-4 by spaces or hyphens.
_AADHAAR = re.compile(r"(?<![\d\w])([2-9]\d{3})[ -]?(\d{4})[ -]?(\d{4})(?![\d\w])")
# Five letters (the fourth is the holder type), four digits, one letter.
_PAN = re.compile(
    r"(?<![A-Za-z0-9])[A-Za-z]{3}[PCHFATBLJGpchfatbljg][A-Za-z]\d{4}[A-Za-z](?![A-Za-z0-9])"
)
# Ten digits starting 6-9, optional +91 / 91 / 0 prefix, optional 5-5 split.
_MOBILE = re.compile(r"(?<![\d\w+])(?:(?:\+|00)?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?![\d\w])")
# handle@psp with no domain dot after the @ (so e-mail addresses do not match).
_UPI = re.compile(r"(?<![\w.\-])[A-Za-z0-9][\w.\-]{1,255}@[A-Za-z][A-Za-z0-9]{1,63}(?![\w.@\-])")


def _has_aadhaar(text: str) -> bool:
    return any(verhoeff_ok("".join(m.groups())) for m in _AADHAAR.finditer(text))


@dataclass(frozen=True)
class BuiltinRule:
    code: str
    name: str
    verdict: ScanVerdict
    severity: SeverityLevel

    def found(self, text: str) -> bool:
        if self.code == "aadhaar":
            return _has_aadhaar(text)
        pattern = {"pan": _PAN, "mobile": _MOBILE, "upi": _UPI}[self.code]
        return pattern.search(text) is not None


BUILTIN_RULES: tuple[BuiltinRule, ...] = (
    BuiltinRule("aadhaar", "Aadhaar number", ScanVerdict.block, SeverityLevel.high),
    BuiltinRule("pan", "PAN number", ScanVerdict.block, SeverityLevel.high),
    BuiltinRule("mobile", "Phone number", ScanVerdict.flag, SeverityLevel.medium),
    BuiltinRule("upi", "UPI handle", ScanVerdict.flag, SeverityLevel.medium),
)

# ------------------------------------------------------------------ default policy

POLICY_TITLE = "Community content"
POLICY_VERSION = "1.0"
SOLICITATION_RULE = "Public investment solicitation"
FEE_RULE = "Upfront recruitment fee"
# The phrase lists of the compose-box hint (frontend community-config.js).
SOLICITATION_PHRASES = (
    "invest in my startup",
    "invest in our company",
    "raising 1 cr",
    "raising 2 cr",
    "dm for pitch deck",
    "dm for investment",
    "selling equity",
    "guaranteed returns",
    "guaranteed dividend",
)
FEE_PHRASES = (
    "registration fee for interview",
    "pay for job",
    "upfront interview fee",
    "security deposit for offer",
)


async def seed_policy(db: AsyncSession) -> bool:
    """Install the default "Community content" policy and its two keyword
    rules (both ``hide`` = block) unless a policy with that title and
    version exists (admin edits survive). Audited as the CLI. Returns True
    when it was created."""
    existing = await db.scalar(
        select(TrustPolicy.id).where(
            TrustPolicy.title == POLICY_TITLE, TrustPolicy.version == POLICY_VERSION
        )
    )
    if existing is not None:
        return False
    stamp = access.now()
    policy = TrustPolicy(
        id=uuid.uuid4(),
        title=POLICY_TITLE,
        version=POLICY_VERSION,
        category="community",
        effective_date=stamp.date(),
        severity=SeverityLevel.high,
        status=PolicyStatus.active,
        summary="Posts and comments may not solicit investment in public or ask "
        "candidates for fees. Matches are blocked before they are saved.",
        surfaces=[PolicySurface.community.value],
        actions=[PolicyAction.hide.value, PolicyAction.flag.value],
        created_at=stamp,
        updated_at=stamp,
    )
    db.add(policy)
    await db.flush()
    reason = "bootstrap_community.py: default community content policy"
    await audit_service.record(
        db,
        audit_service.SYSTEM_CLI,
        AuditAction.policy_created,
        target_type=AuditTargetType.trust_policy,
        target_id=policy.id,
        reason=reason,
        after={"title": policy.title, "version": policy.version, "status": policy.status},
    )
    for name, phrases in ((SOLICITATION_RULE, SOLICITATION_PHRASES), (FEE_RULE, FEE_PHRASES)):
        rule = PolicyRule(
            id=uuid.uuid4(),
            policy_id=policy.id,
            name=name,
            rule_type=RuleType.keyword,
            surface=None,
            severity=SeverityLevel.high,
            action=PolicyAction.hide,
            state=RuleState.active,
            pattern="\n".join(phrases),
            created_at=stamp,
            updated_at=stamp,
        )
        db.add(rule)
        await db.flush()
        await audit_service.record(
            db,
            audit_service.SYSTEM_CLI,
            AuditAction.policy_rule_created,
            target_type=AuditTargetType.policy_rule,
            target_id=rule.id,
            reason=reason,
            after={"name": rule.name, "action": rule.action, "state": rule.state},
        )
    await db.commit()
    return True


# ------------------------------------------------------------------ scanning


@dataclass
class Issue:
    kind: str  # builtin | policy
    code: str
    name: str
    verdict: ScanVerdict
    severity: SeverityLevel
    fields: list[str]
    rule_id: uuid.UUID | None = None
    policy_id: uuid.UUID | None = None
    action: str | None = None


@dataclass
class Outcome:
    verdict: ScanVerdict = ScanVerdict.allow
    issues: list[Issue] = field(default_factory=list)

    def stored_rules(self) -> list[dict[str, Any]]:
        """Rule identities for ``moderation_scans`` (never text)."""
        return [
            {
                "kind": i.kind,
                "code": i.code,
                "name": i.name,
                "verdict": i.verdict.value,
                "severity": i.severity.value,
                "fields": i.fields,
                "rule_id": str(i.rule_id) if i.rule_id else None,
                "policy_id": str(i.policy_id) if i.policy_id else None,
                "action": i.action,
            }
            for i in self.issues
            if i.verdict != ScanVerdict.allow
        ]

    @property
    def severity(self) -> SeverityLevel:
        found = [i.severity for i in self.issues if i.verdict != ScanVerdict.allow]
        return max(found, key=lambda s: SEVERITY_RANK[s], default=SeverityLevel.low)


async def scan(db: AsyncSession, fields: dict[str, str]) -> Outcome:
    """Check every non-empty field; one issue per rule (with the fields it
    matched). The strictest verdict wins."""
    issues: dict[str, Issue] = {}
    for name, text in fields.items():
        if not text:
            continue
        for rule in BUILTIN_RULES:
            if rule.found(text):
                key = f"builtin:{rule.code}"
                if key in issues:
                    issues[key].fields.append(name)
                else:
                    issues[key] = Issue(
                        "builtin", rule.code, rule.name, rule.verdict, rule.severity, [name]
                    )
        matches, _ = await policy_service.match_rules(db, text, PolicySurface.community)
        for m in matches:
            key = f"policy:{m.rule_id}"
            if key in issues:
                issues[key].fields.append(name)
                continue
            issues[key] = Issue(
                "policy",
                "policy_rule",
                m.rule_name,
                ACTION_VERDICT.get(m.action, ScanVerdict.flag),
                m.severity,
                [name],
                rule_id=m.rule_id,
                policy_id=m.policy_id,
                action=m.action.value,
            )
    found = list(issues.values())
    verdict = max(
        (i.verdict for i in found), key=lambda v: _VERDICT_RANK[v], default=ScanVerdict.allow
    )
    found.sort(key=lambda i: -_VERDICT_RANK[i.verdict])
    return Outcome(verdict=verdict, issues=found)


def _issue_reads(outcome: Outcome) -> list[ScanIssue]:
    return [
        ScanIssue(code=i.code, name=i.name, verdict=i.verdict, fields=i.fields)
        for i in outcome.issues
        if i.verdict != ScanVerdict.allow
    ]


def _blocked(outcome: Outcome) -> AppException:
    blocking = [i for i in outcome.issues if i.verdict == ScanVerdict.block]
    names = ", ".join(dict.fromkeys(i.name for i in blocking))
    message = f"This can't be posted: it breaks the community rules ({names})."
    details = [
        {
            "loc": ["body", f],
            "msg": i.name,
            "type": "content_blocked",
            "rule": i.code,
        }
        for i in blocking
        for f in i.fields
    ]
    return AppException(CONTENT_BLOCKED, message, 422, details)


def _row(
    target: ScanTarget,
    target_id: uuid.UUID | None,
    actor_id: uuid.UUID,
    trigger: ScanTrigger,
    outcome: Outcome,
) -> ModerationScan:
    return ModerationScan(
        id=uuid.uuid4(),
        target_type=target,
        target_id=target_id,
        actor_id=actor_id,
        trigger=trigger,
        engine="rules",
        verdict=outcome.verdict,
        matched_rules=outcome.stored_rules(),
        created_at=access.now(),
    )


async def refuse_if_blocked(
    db: AsyncSession,
    outcome: Outcome,
    *,
    target: ScanTarget,
    target_id: uuid.UUID | None,
    actor_id: uuid.UUID,
    trigger: ScanTrigger,
) -> None:
    """On ``block``: record the scan in its own transaction (nothing else
    has changed yet) and raise 422 CONTENT_BLOCKED."""
    if outcome.verdict != ScanVerdict.block:
        return
    await db.rollback()  # drop row locks and any pending state first
    db.add(_row(target, target_id, actor_id, trigger, outcome))
    await db.commit()
    raise _blocked(outcome)


async def record_flag(
    db: AsyncSession,
    outcome: Outcome,
    row: CommunityPost | CommunityComment,
    *,
    label: str,
    actor_id: uuid.UUID,
    trigger: ScanTrigger,
) -> None:
    """On ``flag``: mark the row flagged (a hidden or removed row keeps its
    status), store the scan and open or join the 15e content case. The
    caller commits."""
    if outcome.verdict != ScanVerdict.flag:
        return
    if row.status == PostStatus.published:
        row.status = PostStatus.flagged
    is_post = isinstance(row, CommunityPost)
    target = ScanTarget.post if is_post else ScanTarget.comment
    db.add(_row(target, row.id, actor_id, trigger, outcome))
    subject = moderation_service.Target(
        type=ModerationTarget.post if is_post else ModerationTarget.comment,
        id=row.id,
        label=label[:200],
    )
    await moderation_service._join_or_open_case(
        db,
        subject,
        outcome.severity,
        access.now(),
        case_type=CaseType.content,
        source=CaseSource.automated_flag,
        count_report=False,
    )


async def check(db: AsyncSession, user: User, payload: ScanRequest) -> ScanResult:
    """``POST /community/scan``: the compose-box check. Stores nothing."""
    settings = get_settings()
    if not await rate_limiter.check(
        f"community_scan:{user.id}",
        settings.COMMUNITY_SCAN_LIMIT,
        settings.COMMUNITY_SCAN_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many checks. Please try again later.")
    fields = {"title": payload.title or "", "content": payload.content or ""}
    outcome = await scan(db, fields)
    return ScanResult(verdict=outcome.verdict, issues=_issue_reads(outcome))
