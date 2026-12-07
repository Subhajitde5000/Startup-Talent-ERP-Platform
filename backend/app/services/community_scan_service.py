"""Pre-publication scan of community posts and comments (Step 10g).

Every new post or comment, and every edit that changes the text, is scanned
on the server before it is saved (plan D10-D15):

- **Rules.** The active keyword / blocklist rules of active 15g trust
  policies for the ``community_post`` / ``community_comment`` surface,
  through ``policy_service.live_matches`` (the one matcher; staff edit the
  phrases in /admin/policies). Plus fixed personal-data checks that live in
  code, because 15g never runs regexes typed by staff: Indian mobile
  numbers, UPI handles (known bank suffixes only, so ordinary e-mail
  addresses do not match), PAN and Aadhaar (with its Verhoeff checksum).
- **Verdict** (D11). A 15g rule's action ``remove`` blocks, ``allow``
  allows, anything else flags. PAN and Aadhaar block; phone and UPI flag.
  The strictest match wins.
- **block** (D12): 422 ``CONTENT_BLOCKED`` naming the rules; nothing is
  saved except a ``moderation_scans`` row (no text, ``target_id`` null for a
  new post or comment). The attempt still counted against the post/comment
  rate limit, so the rules cannot be probed for free.
- **flag** (D13): published with status ``flagged`` and a 15e ``content``
  case (source ``automated_flag``; it does not count as a user report).
- **allow**: published. An edit never clears an existing flag or a
  moderator's decision (D15).
- ``preview`` (D14) runs the same scan for the compose box; nothing is
  stored. 30 per minute per user.

The bootstrap rules (``seed_scan_rules``) come from the old frontend
``analyzePostCompliance`` and are created by ``scripts/bootstrap_community.py``
only when missing, so staff edits survive.
"""

import re
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import CONTENT_BLOCKED, AppException
from app.models.moderation import CaseSource, CaseType, ModerationTarget, SeverityLevel
from app.models.moderation_scan import ModerationScan, ScanVerdict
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
from app.schemas.community import CommunityScanMatch, CommunityScanRequest, CommunityScanResult
from app.schemas.policy import keyword_phrases
from app.services import community_access as access
from app.services import moderation_service, policy_service
from app.services.auth_service import require_verified

ENGINE = "rules"

_SURFACE = {
    ModerationTarget.post: PolicySurface.community_post,
    ModerationTarget.comment: PolicySurface.community_comment,
}
_VERDICT_RANK = {ScanVerdict.allow: 0, ScanVerdict.flag: 1, ScanVerdict.block: 2}
_SEVERITY_RANK = {s.value: i for i, s in enumerate(SeverityLevel)}


def verdict_for(action: str) -> ScanVerdict:
    """D11: what a 15g rule action means for a community post."""
    if action == PolicyAction.remove:
        return ScanVerdict.block
    if action == PolicyAction.allow:
        return ScanVerdict.allow
    return ScanVerdict.flag


# ------------------------------------------------------------------ built-in checks

# Verhoeff tables (Aadhaar's check digit).
_D = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 2, 3, 4, 0, 6, 7, 8, 9, 5),
    (2, 3, 4, 0, 1, 7, 8, 9, 5, 6),
    (3, 4, 0, 1, 2, 8, 9, 5, 6, 7),
    (4, 0, 1, 2, 3, 9, 5, 6, 7, 8),
    (5, 9, 8, 7, 6, 0, 4, 3, 2, 1),
    (6, 5, 9, 8, 7, 1, 0, 4, 3, 2),
    (7, 6, 5, 9, 8, 2, 1, 0, 4, 3),
    (8, 7, 6, 5, 9, 3, 2, 1, 0, 4),
    (9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
)
_P = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 5, 7, 6, 2, 8, 3, 0, 9, 4),
    (5, 8, 0, 3, 7, 9, 6, 1, 4, 2),
    (8, 9, 1, 6, 0, 4, 3, 5, 2, 7),
    (9, 4, 5, 3, 1, 2, 6, 8, 7, 0),
    (4, 2, 8, 6, 5, 7, 3, 9, 0, 1),
    (2, 7, 9, 3, 8, 0, 6, 4, 1, 5),
    (7, 0, 4, 6, 9, 1, 3, 2, 5, 8),
)


def verhoeff_valid(digits: str) -> bool:
    check = 0
    for i, ch in enumerate(reversed(digits)):
        check = _D[check][_P[i % 8][int(ch)]]
    return check == 0


_PHONE = re.compile(r"(?<![\d+])(?:(?:\+|00)91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)")
_AADHAAR = re.compile(r"(?<![\d])([2-9]\d{3})[\s-]?(\d{4})[\s-]?(\d{4})(?!\d)")
_PAN = re.compile(r"(?<![A-Za-z0-9])[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z](?![A-Za-z0-9])", re.I)
_UPI_HANDLES = (
    "abfspay apl axisbank axl barodampay boi cnrb fbl freecharge hdfcbank ibl icici "
    "idfcbank ikwik indus jupiteraxis kotak okaxis okhdfcbank okicici oksbi paytm pnb "
    "ptaxis pthdfc ptsbi ptyes rbl sbi unionbank upi waaxis wahdfcbank waicici wasbi "
    "yapl ybl yesbank airtel"
).split()
_UPI = re.compile(
    r"(?<![\w.\-])[\w.\-]{2,64}@(?:" + "|".join(_UPI_HANDLES) + r")(?![\w.\-]*\.[a-z]{2,})(?!\w)",
    re.I,
)


def _aadhaar(text: str) -> bool:
    return any(verhoeff_valid("".join(m.groups())) for m in _AADHAAR.finditer(text))


@dataclass(frozen=True)
class BuiltinCheck:
    key: str
    name: str
    severity: SeverityLevel
    verdict: ScanVerdict
    guidance: str
    found: Callable[[str], bool]


_CONTACT = "Keep conversations on the platform, or use a connect request."
BUILTIN_CHECKS: tuple[BuiltinCheck, ...] = (
    BuiltinCheck(
        "pii.aadhaar",
        "Aadhaar number",
        SeverityLevel.high,
        ScanVerdict.block,
        "Never post identity numbers in public. Remove it and try again.",
        _aadhaar,
    ),
    BuiltinCheck(
        "pii.pan",
        "PAN number",
        SeverityLevel.high,
        ScanVerdict.block,
        "Never post identity numbers in public. Remove it and try again.",
        lambda t: _PAN.search(t) is not None,
    ),
    BuiltinCheck(
        "pii.phone",
        "Phone number",
        SeverityLevel.medium,
        ScanVerdict.flag,
        _CONTACT,
        lambda t: _PHONE.search(t) is not None,
    ),
    BuiltinCheck(
        "pii.upi",
        "UPI payment handle",
        SeverityLevel.medium,
        ScanVerdict.flag,
        _CONTACT,
        lambda t: _UPI.search(t) is not None,
    ),
)


# ------------------------------------------------------------------ scanning


@dataclass
class Hit:
    name: str
    severity: SeverityLevel
    verdict: ScanVerdict
    guidance: str | None
    phrases: list[str] = field(default_factory=list)
    key: str | None = None
    rule_id: uuid.UUID | None = None
    policy_id: uuid.UUID | None = None
    action: str | None = None

    def stored(self) -> dict[str, Any]:
        """For ``moderation_scans.matched_rules``: never the text itself."""
        if self.rule_id is None:
            return {
                "source": "builtin",
                "key": self.key,
                "name": self.name,
                "severity": self.severity.value,
                "verdict": self.verdict.value,
            }
        return {
            "source": "policy",
            "rule_id": str(self.rule_id),
            "policy_id": str(self.policy_id),
            "name": self.name,
            "severity": self.severity.value,
            "action": self.action,
            "verdict": self.verdict.value,
            "phrases": self.phrases,
        }


@dataclass
class ScanOutcome:
    verdict: ScanVerdict
    hits: list[Hit]

    @property
    def severity(self) -> SeverityLevel:
        """The highest severity among the hits that decided the verdict."""
        deciding = [h for h in self.hits if h.verdict == self.verdict] or self.hits
        if not deciding:
            return SeverityLevel.low
        return max((h.severity for h in deciding), key=lambda s: _SEVERITY_RANK[s.value])


def _join(parts: Iterable[str | None]) -> str:
    return "\n".join(p for p in parts if p)


async def scan(
    db: AsyncSession, kind: ModerationTarget, parts: Iterable[str | None]
) -> ScanOutcome:
    """Run the rules over the given text parts (title, content, options)."""
    text = _join(parts)
    hits: list[Hit] = [
        Hit(c.name, c.severity, c.verdict, c.guidance, key=c.key)
        for c in BUILTIN_CHECKS
        if c.found(text)
    ]
    _, matches, summaries = await policy_service.live_matches(db, text, _SURFACE[kind])
    for m in matches:
        hits.append(
            Hit(
                m.rule_name,
                m.severity,
                verdict_for(m.action),
                summaries.get(m.policy_id),
                phrases=list(m.phrases),
                rule_id=m.rule_id,
                policy_id=m.policy_id,
                action=m.action.value,
            )
        )
    hits.sort(key=lambda h: (-_VERDICT_RANK[h.verdict], -_SEVERITY_RANK[h.severity.value]))
    verdict = max(
        (h.verdict for h in hits), key=_VERDICT_RANK.__getitem__, default=ScanVerdict.allow
    )
    return ScanOutcome(verdict, hits)


def record(
    db: AsyncSession,
    outcome: ScanOutcome,
    kind: ModerationTarget,
    target_id: uuid.UUID | None,
    author_id: uuid.UUID,
    stamp: datetime,
) -> None:
    """Add the scan row to the caller's transaction."""
    db.add(
        ModerationScan(
            id=uuid.uuid4(),
            target_type=kind,
            target_id=target_id,
            author_id=author_id,
            engine=ENGINE,
            verdict=outcome.verdict,
            matched_rules=[h.stored() for h in outcome.hits],
            created_at=stamp,
        )
    )


def blocked_error(outcome: ScanOutcome, what: str) -> AppException:
    blocking = [h for h in outcome.hits if h.verdict == ScanVerdict.block]
    names = ", ".join(dict.fromkeys(h.name for h in blocking))
    details = [
        {
            "loc": ["body"],
            "msg": f"{h.name}: {h.guidance}" if h.guidance else h.name,
            "type": "content_blocked",
        }
        for h in blocking
    ]
    return AppException(
        CONTENT_BLOCKED,
        f"This {what} breaks the community rules ({names}). Please edit it and try again.",
        422,
        details,
    )


async def refuse(
    db: AsyncSession,
    outcome: ScanOutcome,
    kind: ModerationTarget,
    target_id: uuid.UUID | None,
    author_id: uuid.UUID,
) -> AppException:
    """Store a blocked scan and return the 422 to raise. Callers scan before
    they change anything, so the scan row is all this commits."""
    record(db, outcome, kind, target_id, author_id, access.now())
    await db.commit()
    return blocked_error(outcome, "post" if kind == ModerationTarget.post else "comment")


async def open_flag_case(
    db: AsyncSession, kind: ModerationTarget, target_id: uuid.UUID, outcome: ScanOutcome
) -> None:
    """D13: join or open the 15e ``content`` case for a flagged item (the
    row must already be flushed)."""
    target = await moderation_service._load_target(db, kind, target_id)
    if target is None:
        return
    await moderation_service._join_or_open_case(
        db,
        target,
        outcome.severity,
        access.now(),
        case_type=CaseType.content,
        source=CaseSource.automated_flag,
        count_report=False,
    )


# ------------------------------------------------------------------ preview


async def preview(
    db: AsyncSession, user: User, payload: CommunityScanRequest
) -> CommunityScanResult:
    await require_verified(user)
    await access.limit_scans(user)
    kind = ModerationTarget.post if payload.kind == "post" else ModerationTarget.comment
    parts = [payload.title, payload.content, *(payload.poll_options or [])]
    outcome = await scan(db, kind, parts)
    return CommunityScanResult(
        verdict=outcome.verdict,
        matches=[
            CommunityScanMatch(
                name=h.name,
                severity=h.severity,
                verdict=h.verdict,
                guidance=h.guidance,
                phrases=h.phrases,
            )
            for h in outcome.hits
        ],
    )


# ------------------------------------------------------------------ bootstrap rules

_SURFACES = [PolicySurface.community_post.value, PolicySurface.community_comment.value]

# (policy title, guidance = policy summary, severity, action, rule name, phrases)
DEFAULT_SCAN_POLICIES: tuple[tuple[str, str, SeverityLevel, PolicyAction, str, list[str]], ...] = (
    (
        "Community: public investment solicitation",
        "Public offers to sell securities or requests for investment are not allowed in open "
        "feeds. Use Discover, an intro request or the confidential data room instead.",
        SeverityLevel.critical,
        PolicyAction.remove,
        "Public investment solicitation",
        [
            "invest in my startup",
            "invest in our company",
            "raising 1 cr",
            "raising 2 cr",
            "dm for pitch deck",
            "dm for investment",
            "selling equity",
            "guaranteed returns",
            "guaranteed dividend",
        ],
    ),
    (
        "Community: upfront recruitment fees",
        "Asking candidates to pay for interviews, training or job offers is not allowed. "
        "Hiring on the platform is free for candidates.",
        SeverityLevel.critical,
        PolicyAction.remove,
        "Upfront recruitment fee",
        [
            "registration fee for interview",
            "pay for job",
            "upfront interview fee",
            "security deposit for offer",
        ],
    ),
    (
        "Community: commercial spam",
        "Promotions and paid-follower or get-rich offers are not allowed. Share a tool only "
        "when it answers the discussion, and say if you are affiliated.",
        SeverityLevel.medium,
        PolicyAction.flag,
        "Commercial spam",
        [
            "buy followers",
            "buy instagram followers",
            "earn money from home",
            "work from home and earn",
            "guaranteed income",
            "100% guaranteed profit",
            "crypto signals",
            "join my telegram",
            "join our telegram",
            "dm for promotion",
            "paid promotion available",
            "click the link in my bio",
            "make money fast",
        ],
    ),
)


async def seed_scan_rules(db: AsyncSession) -> int:
    """Create the missing community scan policies (one keyword rule each);
    returns how many policies were inserted. A policy that exists (matched
    by title) is never changed."""
    existing = set(
        (
            await db.execute(
                select(TrustPolicy.title).where(
                    TrustPolicy.title.in_([p[0] for p in DEFAULT_SCAN_POLICIES])
                )
            )
        ).scalars()
    )
    stamp = access.now()
    added = 0
    for title, summary, severity, action, rule_name, phrases in DEFAULT_SCAN_POLICIES:
        if title in existing:
            continue
        policy = TrustPolicy(
            id=uuid.uuid4(),
            title=title,
            version="1.0",
            category="community",
            severity=severity,
            status=PolicyStatus.active,
            summary=summary,
            surfaces=list(_SURFACES),
            actions=[action.value],
            created_at=stamp,
            updated_at=stamp,
        )
        db.add(policy)
        await db.flush()
        db.add(
            PolicyRule(
                id=uuid.uuid4(),
                policy_id=policy.id,
                name=rule_name,
                rule_type=RuleType.keyword,
                severity=severity,
                action=action,
                state=RuleState.active,
                pattern="\n".join(keyword_phrases("\n".join(phrases))),
                created_at=stamp,
                updated_at=stamp,
            )
        )
        added += 1
    await db.commit()
    return added
