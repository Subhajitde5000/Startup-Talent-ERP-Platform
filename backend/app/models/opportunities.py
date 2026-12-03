"""Opportunities (Step 15n; schema.sql section 16).

``opportunities``
    Grants, accelerators, incubators and seed funds the platform shows to
    startups (/admin/opportunities). Staff create a draft, support staff
    edit it and send it for review, a manager makes it live, pauses it or
    archives it. "Expired" is not stored: it is computed from ``deadline``
    on every read.

Read by analysts and above (``opportunities.read``), created and edited by
support and above while a draft or under review (``opportunities.edit``),
and made live, paused, archived or edited while live or paused by managers
and above (``opportunities.publish``). No deletes: archive. Every write is
audited. Matching rules and fairness metrics are in ``app/models/matching.py``.

Deviations from schema.sql (approved in the 15n plan):

- Added ``reference`` (``OPP-YYYY-XXXXXX``) so staff can quote a listing.
- ``category`` is one of the six categories the page offers, not free text.
- ``stages``: one or more startup stages (a sorted, comma-separated string
  checked against every non-empty combination), instead of one ``stage``:
  most programmes accept several stages.
- ``verification_state review_state`` became ``verification_source``
  (government, partner, state government, DPIIT): the page shows who vouches
  for the listing, not a review workflow; the review is ``status``.
- ``status`` is draft / under_review / active / paused / archived. No
  ``expired``: it is computed from ``deadline`` (a stored copy would go
  stale every midnight).
- Added ``support_summary`` (required, what the programme gives, e.g.
  "Up to INR 50 lakh + mentoring") because many listings are not a single
  amount; ``grant_amount`` stays as the optional "up to" number.
- ``currency`` is three upper-case letters; ``url`` must be https (checked by
  the API) and at most 500 characters.
- Dropped ``referred_count``: referrals need ``opportunity_applications``,
  which is deferred (no startup apply flow exists yet).
"""

import enum
import uuid
from datetime import date, datetime
from decimal import Decimal
from itertools import combinations

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.startup import StartupStage

NAME_MAX = 200
PROVIDER_MAX = 200
SUMMARY_MAX = 200
DESCRIPTION_MAX = 4000
URL_MAX = 500


class OpportunityCategory(enum.StrEnum):
    government_grant = "government_grant"
    biotech_healthtech_grant = "biotech_healthtech_grant"
    global_accelerator = "global_accelerator"
    regional_incubator = "regional_incubator"
    state_seed_fund = "state_seed_fund"
    non_dilutive_award = "non_dilutive_award"


class VerificationSource(enum.StrEnum):
    government = "government"
    partner = "partner"
    state_government = "state_government"
    dpiit = "dpiit"


class OpportunityStatus(enum.StrEnum):
    draft = "draft"
    under_review = "under_review"
    active = "active"
    paused = "paused"
    archived = "archived"


# Statuses only managers may set, and in which only managers may edit.
OPPORTUNITY_PUBLISHED = frozenset(
    {OpportunityStatus.active, OpportunityStatus.paused, OpportunityStatus.archived}
)


def stages_value(values: list[StartupStage]) -> str:
    """Stored form: the chosen stages in their enum order, comma-separated."""
    chosen = set(values)
    return ",".join(s.value for s in StartupStage if s in chosen)


def stages_list(stored: str) -> list[StartupStage]:
    return [StartupStage(v) for v in stored.split(",") if v]


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


STAGE_SETS = ",".join(
    f"'{stages_value(list(combo))}'"
    for size in range(1, len(StartupStage) + 1)
    for combo in combinations(StartupStage, size)
)


def _admin_fk() -> Mapped[uuid.UUID | None]:
    return mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("admin_members.user_id", ondelete="SET NULL")
    )


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class Opportunity(Base):
    __tablename__ = "opportunities"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reference: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    provider: Mapped[str | None] = mapped_column(String(PROVIDER_MAX))
    support_summary: Mapped[str] = mapped_column(String(SUMMARY_MAX), nullable=False)
    grant_amount: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    stages: Mapped[str] = mapped_column(String(64), nullable=False)
    deadline: Mapped[date | None] = mapped_column(Date)
    verification_source: Mapped[str] = mapped_column(String(16), nullable=False)
    url: Mapped[str | None] = mapped_column(String(URL_MAX))
    description: Mapped[str | None] = mapped_column(String(DESCRIPTION_MAX))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=OpportunityStatus.draft)
    created_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(
            f"category IN ({_in(OpportunityCategory)})", name="opportunity_category_valid"
        ),
        CheckConstraint(f"stages IN ({STAGE_SETS})", name="opportunity_stages_valid"),
        CheckConstraint(
            f"verification_source IN ({_in(VerificationSource)})",
            name="opportunity_verification_valid",
        ),
        CheckConstraint(f"status IN ({_in(OpportunityStatus)})", name="opportunity_status_valid"),
        CheckConstraint(
            "grant_amount IS NULL OR grant_amount >= 0", name="opportunity_amount_not_negative"
        ),
        CheckConstraint(
            "length(currency) = 3 AND currency = upper(currency)",
            name="opportunity_currency_valid",
        ),
        Index("opportunities_reference_key", "reference", unique=True),
        Index("opportunities_status_idx", "status", "deadline"),
    )
