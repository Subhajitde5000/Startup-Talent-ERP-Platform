"""Platform content and templates (Step 15p; schema.sql section 16).

``content_items``
    Announcements, AI evaluation rubrics and document templates (offer
    letters, contracts, NDAs…) that staff write for the non-admin roles
    (/admin/content, /admin/templates, /admin/rubrics). Each item has an
    audience, an owner, a status and a current version.

``content_versions``
    The body of every version of an item (append-only). Adding a version
    makes it the current one; old versions stay readable.

Help articles (15h ``help_articles``) and legal notices (15i
``consent_records``) keep their own tables; the content page reads those
APIs for its Help and Legal tabs.

Read by analysts and above (``content.read``). Created, edited and given
new versions by support and above while a draft or under review
(``content.edit``). Publishing, archiving and any change to a published
item need a manager (``content.publish``). No deletes: archive. Every write
is audited.

Deviations from schema.sql (approved in the 15p plan):

``content_items``
- ``content_type`` is ``announcement`` / ``rubric`` / ``template``.
- ``audience`` (free text) became ``audiences``: one or more of the five
  non-admin roles, a sorted comma-separated string checked against every
  non-empty combination.
- ``status`` is draft / under_review / published / archived. No
  ``scheduled``: nothing would publish it at the time.
- ``version`` is set by the server: the label of the latest version.
  ``published_at`` is set by the server when an item is published.
- ``owner_id`` is an active admin (support or above); the creator by
  default.
- Added ``reference`` (``ANN-`` / ``RUB-`` / ``TPL-YYYY-XXXXXX``),
  ``description``, ``tags`` (up to 10) and ``category`` (one of the six
  template categories; required for templates, empty otherwise).
- Dropped ``view_count`` and ``feedback_score``: nothing counts views or
  collects feedback.

``content_versions``
- ``version`` is assigned by the server (``v1``, ``v2``…), unique per item.
- ``body`` is required, at most 100 000 characters. ``file_id`` dropped
  (no file versions; templates are text with ``{{PLACEHOLDERS}}``).
"""

import enum
import uuid
from datetime import datetime
from itertools import combinations

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

TITLE_MAX = 200
DESCRIPTION_MAX = 1000
TAG_MAX = 40
MAX_TAGS = 10
BODY_MAX = 100_000


class ContentType(enum.StrEnum):
    announcement = "announcement"
    rubric = "rubric"
    template = "template"


CONTENT_PREFIX = {
    ContentType.announcement: "ANN",
    ContentType.rubric: "RUB",
    ContentType.template: "TPL",
}


class ContentStatus(enum.StrEnum):
    draft = "draft"
    under_review = "under_review"
    published = "published"
    archived = "archived"


class TemplateCategory(enum.StrEnum):
    offer_letters = "offer_letters"
    employment_contracts = "employment_contracts"
    consulting_advisory = "consulting_advisory"
    internship_trainee = "internship_trainee"
    confidentiality_nda = "confidentiality_nda"
    contractor_freelance = "contractor_freelance"


class ContentAudience(enum.StrEnum):
    """The non-admin roles (``UserRole`` without ``admin``)."""

    startup = "startup"
    mentor = "mentor"
    investor = "investor"
    jobseeker = "jobseeker"
    employer = "employer"


def audiences_value(values: list[ContentAudience]) -> str:
    chosen = set(values)
    return ",".join(a.value for a in ContentAudience if a in chosen)


def audiences_list(stored: str) -> list[ContentAudience]:
    return [ContentAudience(v) for v in stored.split(",") if v]


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


AUDIENCE_SETS = ",".join(
    f"'{audiences_value(list(combo))}'"
    for size in range(1, len(ContentAudience) + 1)
    for combo in combinations(ContentAudience, size)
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


class ContentItem(Base):
    __tablename__ = "content_items"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reference: Mapped[str] = mapped_column(String(32), nullable=False)
    content_type: Mapped[str] = mapped_column(String(16), nullable=False)
    title: Mapped[str] = mapped_column(String(TITLE_MAX), nullable=False)
    description: Mapped[str | None] = mapped_column(String(DESCRIPTION_MAX))
    category: Mapped[str | None] = mapped_column(String(32))
    audiences: Mapped[str] = mapped_column(String(64), nullable=False)
    tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ContentStatus.draft)
    version: Mapped[str] = mapped_column(String(16), nullable=False, default="v1")
    owner_id: Mapped[uuid.UUID | None] = _admin_fk()
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    __table_args__ = (
        CheckConstraint(f"content_type IN ({_in(ContentType)})", name="content_item_type_valid"),
        CheckConstraint(f"status IN ({_in(ContentStatus)})", name="content_item_status_valid"),
        CheckConstraint(f"audiences IN ({AUDIENCE_SETS})", name="content_item_audiences_valid"),
        CheckConstraint(
            f"category IS NULL OR category IN ({_in(TemplateCategory)})",
            name="content_item_category_valid",
        ),
        # Templates have a category; announcements and rubrics do not.
        CheckConstraint(
            "(content_type = 'template') = (category IS NOT NULL)",
            name="content_item_category_for_templates",
        ),
        CheckConstraint(
            "status <> 'published' OR published_at IS NOT NULL",
            name="content_item_published_at",
        ),
        Index("content_items_reference_key", "reference", unique=True),
        Index("content_items_status_idx", "status", "content_type"),
    )


class ContentVersion(Base):
    __tablename__ = "content_versions"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    content_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("content_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    version: Mapped[str] = mapped_column(String(16), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_by: Mapped[uuid.UUID | None] = _admin_fk()
    created_at: Mapped[datetime] = _created()

    __table_args__ = (
        CheckConstraint(
            f"length(body) BETWEEN 1 AND {BODY_MAX}", name="content_version_body_length"
        ),
        Index("content_versions_unique", "content_id", "version", unique=True),
        Index("content_versions_content_idx", "content_id", "created_at"),
    )
