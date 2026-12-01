"""Step 10b: pre-publication content scan (D8), rules engine.

A port of the frontend's ``analyzePostCompliance`` so the server enforces
what the composer previews. Pure functions, no I/O:

- ``critical`` rules BLOCK: the post is refused with 422 ``CONTENT_BLOCKED``;
- ``warning`` rules FLAG: the post is published and a ``moderation_scans``
  row records the flag for moderators (10d).

Changes from the frontend version: a phrase must start at a word boundary
and tolerates any run of whitespace (so "pay  for job" cannot slip
through and "prepay for jobs" is not a false hit, while "raising 1 crore"
still matches as it does in the frontend), and the frontend's "skip UPI handles
when the text mentions google/example" exception is dropped, because any
public text could contain those words to dodge the check.
"""

import re
from dataclasses import dataclass

from app.models.community import ScanVerdict

ENGINE = "rules"


@dataclass(frozen=True)
class ScanIssue:
    rule: str
    severity: str  # "critical" | "warning"
    title: str
    message: str
    guidance: str


@dataclass(frozen=True)
class ScanResult:
    verdict: ScanVerdict
    issues: list[ScanIssue]

    @property
    def rules(self) -> list[str]:
        return [i.rule for i in self.issues]


def _phrases(*phrases: str) -> re.Pattern[str]:
    alternatives = "|".join(r"\s+".join(map(re.escape, p.split())) for p in phrases)
    return re.compile(rf"\b(?:{alternatives})")


_SOLICITATION = _phrases(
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
_RECRUITMENT_FEE = _phrases(
    "registration fee for interview",
    "pay for job",
    "upfront interview fee",
    "security deposit for offer",
)
# Indian mobile numbers (optional +91) and UPI-style handles (name@bank).
_PHONE = re.compile(r"(?:\+91[\-\s]?)?(?<!\d)[6-9]\d{9}\b")
_UPI = re.compile(r"\b[a-z0-9.\-_]{2,256}@[a-z]{2,64}\b")

_RULES: tuple[tuple[ScanIssue, tuple[re.Pattern[str], ...]], ...] = (
    (
        ScanIssue(
            rule="investment_solicitation",
            severity="critical",
            title="Prohibited: Public Investment Solicitation",
            message="Platform policies prohibit public offers to sell securities or soliciting "
            "investment in open feeds.",
            guidance="Use Discover, official Intro Requests, or the confidential Data Room instead.",
        ),
        (_SOLICITATION,),
    ),
    (
        ScanIssue(
            rule="recruitment_fee",
            severity="critical",
            title="Prohibited: Upfront Recruitment Fee",
            message="Demanding fees for interviews, training, or job offers is strictly "
            "prohibited under Trust & Safety rules.",
            guidance="All hiring on the platform must be free of application charges for "
            "candidates.",
        ),
        (_RECRUITMENT_FEE,),
    ),
    (
        ScanIssue(
            rule="contact_info",
            severity="warning",
            title="Personal Contact or Payment Info Detected",
            message="Sharing phone numbers or UPI handles in public discussions exposes you to "
            "phishing and spam.",
            guidance="Keep conversations on-platform or use the secure Connect Request feature.",
        ),
        (_PHONE, _UPI),
    ),
)


def scan_text(*parts: str | None) -> ScanResult:
    """Scan the given texts (e.g. title and content) together."""
    text = " ".join(p for p in parts if p).lower()
    issues = [issue for issue, patterns in _RULES if any(p.search(text) for p in patterns)]
    if any(i.severity == "critical" for i in issues):
        verdict = ScanVerdict.block
    elif issues:
        verdict = ScanVerdict.flag
    else:
        verdict = ScanVerdict.allow
    return ScanResult(verdict=verdict, issues=issues)
