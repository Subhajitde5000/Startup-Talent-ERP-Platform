"""Pre-publication compliance scan (Step 10g, plan D3).

The rules are a server-side port of ``analyzePostCompliance`` in
``frontend/app/community/community-data.js`` — the client preview and
the server verdict must agree:

- ``securities_solicitation`` (critical): public offers to sell
  securities / solicit investment in open feeds.
- ``upfront_fee`` (critical): fees demanded for interviews or offers.
- ``pii_contact`` (warning): Indian phone numbers, UPI handles, PAN or
  Aadhaar numbers in public content.

Verdict: any critical rule -> ``block`` (the content is never published;
a 422 ``CONTENT_BLOCKED``); only warnings -> ``flag`` (published with
``status=flagged`` for moderator attention); otherwise ``allow``.
Risk score: 40 per critical + 15 per warning, capped at 100.

Storage (``moderation_scans``): rule ids, verdict and risk only — never
the scanned text. The compose preview endpoint stores nothing at all.
"""

import re
import uuid
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import CONTENT_BLOCKED, AppException, rate_limited
from app.models.moderation import ModerationScan, ModerationTarget, ScanVerdict
from app.models.user import User
from app.schemas.community import ScanIssueRead, ScanResultRead
from app.services.rate_limiter import rate_limiter

CRITICAL_POINTS = 40
WARNING_POINTS = 15
RISK_CAP = 100

_SOLICITATION_PHRASES = (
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
_FEE_PHRASES = (
    "registration fee for interview",
    "pay for job",
    "upfront interview fee",
    "security deposit for offer",
)
# Indian mobile numbers (optional +91), UPI handles, PAN, Aadhaar.
_PHONE = re.compile(r"(?:\+91[-\s]?)?[6789]\d{9}\b")
_UPI = re.compile(r"[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}")
_PAN = re.compile(r"\b[a-z]{5}\d{4}[a-z]\b")
_AADHAAR = re.compile(r"\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b")


@dataclass(frozen=True)
class ScanOutcome:
    verdict: ScanVerdict
    risk_score: int
    matched_rules: list[str]
    issues: list[ScanIssueRead]


def _pii_detected(text: str) -> bool:
    if _PHONE.search(text) or _PAN.search(text) or _AADHAAR.search(text):
        return True
    return bool(_UPI.search(text)) and "google" not in text and "example" not in text


def scan_text(title: str | None, content: str) -> ScanOutcome:
    """Pure rule evaluation — same inputs, same verdict, every time."""
    text = f"{title or ''} {content}".casefold()
    issues: list[ScanIssueRead] = []

    if any(phrase in text for phrase in _SOLICITATION_PHRASES):
        issues.append(
            ScanIssueRead(
                rule_id="securities_solicitation",
                severity="critical",
                title="Prohibited: Public Investment Solicitation",
                message=(
                    "Platform policies prohibit public offers to sell securities or "
                    "soliciting investment in open feeds."
                ),
                guidance=(
                    "Use Discover, official Intro Requests, or the confidential Data "
                    "Room instead."
                ),
            )
        )
    if any(phrase in text for phrase in _FEE_PHRASES):
        issues.append(
            ScanIssueRead(
                rule_id="upfront_fee",
                severity="critical",
                title="Prohibited: Upfront Recruitment Fee",
                message=(
                    "Demanding fees for interviews, training, or job offers is strictly "
                    "prohibited under Trust & Safety rules."
                ),
                guidance=(
                    "All hiring on the platform must be free of application charges for "
                    "candidates."
                ),
            )
        )
    if _pii_detected(text):
        issues.append(
            ScanIssueRead(
                rule_id="pii_contact",
                severity="warning",
                title="Personal Contact or Payment Info Detected",
                message=(
                    "Sharing phone numbers, UPI handles or ID numbers in public "
                    "discussions exposes you to phishing and spam."
                ),
                guidance=(
                    "Keep conversations on-platform or use the secure Connect Request "
                    "feature."
                ),
            )
        )

    criticals = sum(1 for i in issues if i.severity == "critical")
    warnings = len(issues) - criticals
    risk = min(RISK_CAP, criticals * CRITICAL_POINTS + warnings * WARNING_POINTS)
    if criticals:
        verdict = ScanVerdict.block
    elif warnings:
        verdict = ScanVerdict.flag
    else:
        verdict = ScanVerdict.allow
    return ScanOutcome(
        verdict=verdict,
        risk_score=risk,
        matched_rules=[i.rule_id for i in issues],
        issues=issues,
    )


def store_scan(
    db: AsyncSession,
    target_type: ModerationTarget,
    target_id: uuid.UUID,
    outcome: ScanOutcome,
) -> None:
    """Add the evidence row to the caller's transaction (no commit)."""
    db.add(
        ModerationScan(
            target_type=target_type.value,
            target_id=target_id,
            engine="rules",
            risk_score=outcome.risk_score,
            verdict=outcome.verdict.value,
            matched_rules=outcome.matched_rules,
        )
    )


async def enforce_on_publish(
    db: AsyncSession,
    target_type: ModerationTarget,
    target_id: uuid.UUID,
    title: str | None,
    content: str,
) -> ScanOutcome:
    """Scan content that is about to publish and store the evidence row.

    On ``block`` the scan row (rule ids + risk only) is committed on its
    own — the content row is never inserted — and the request fails with
    422 ``CONTENT_BLOCKED``.
    """
    outcome = scan_text(title, content)
    store_scan(db, target_type, target_id, outcome)
    if outcome.verdict == ScanVerdict.block:
        await db.commit()  # keep the evidence; the content was never added
        raise AppException(
            CONTENT_BLOCKED,
            "This content violates platform policies and cannot be published: "
            + "; ".join(i.title for i in outcome.issues if i.severity == "critical"),
            422,
        )
    return outcome


async def preview_scan(user: User, title: str | None, content: str) -> ScanResultRead:
    """The compose-preview scan: rate-limited, never stored (plan D3)."""
    settings = get_settings()
    if not await rate_limiter.check(
        f"community:scan:{user.id}",
        settings.COMMUNITY_SCAN_LIMIT,
        settings.COMMUNITY_WRITE_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many scans. Please wait a moment.")
    outcome = scan_text(title, content)
    return ScanResultRead(
        verdict=outcome.verdict,
        risk_score=outcome.risk_score,
        issues=outcome.issues,
    )
