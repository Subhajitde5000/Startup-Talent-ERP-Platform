"""Admin content and templates (Step 15p): request and response bodies.

Server-owned fields (``id``, ``reference``, ``version``, ``published_at``,
``created_at``, ``updated_at``; on versions ``content_id``, ``version``,
``created_by``) are never accepted: every request model forbids extra
fields. ``content_type`` is fixed after creation.

Class names start with ``ContentItem`` / ``ContentVersion``: ``Template*``
is taken by the onboarding templates (``schemas/onboarding.py``) and
OpenAPI schema names must be unique.
"""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.content import (
    BODY_MAX,
    DESCRIPTION_MAX,
    MAX_TAGS,
    TAG_MAX,
    TITLE_MAX,
    ContentAudience,
    ContentStatus,
    ContentType,
    TemplateCategory,
)
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.compliance import _required, _Update
from app.schemas.moderation import AdminCaseHistoryItem, ModerationPersonRef

Audiences = Annotated[list[ContentAudience], Field(min_length=1, max_length=len(ContentAudience))]
Tags = Annotated[list[str], Field(max_length=MAX_TAGS)]
Body = Annotated[str, Field(min_length=1, max_length=BODY_MAX)]
NewStatus = Literal[ContentStatus.draft, ContentStatus.under_review]


def _body(value: str) -> str:
    # Kept as written (Markdown and {{PLACEHOLDERS}} are whitespace-sensitive),
    # but it must say something.
    if not value.strip():
        raise ValueError("must not be blank")
    return value


class _ContentFields(AdminReasonRequest):
    @field_validator("title", check_fields=False)
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return _required(value, TITLE_MAX) if value is not None else None

    @field_validator("description", check_fields=False)
    @classmethod
    def _description(cls, value: str | None) -> str | None:
        return clean_text(value, DESCRIPTION_MAX)

    @field_validator("audiences", check_fields=False)
    @classmethod
    def _audiences(cls, value: list[ContentAudience] | None) -> list[ContentAudience] | None:
        if value is not None and len(set(value)) != len(value):
            raise ValueError("each audience at most once")
        return value

    @field_validator("tags", check_fields=False)
    @classmethod
    def _tags(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned: list[str] = []
        seen: set[str] = set()
        for tag in value:
            text = clean_text(tag, TAG_MAX)
            if text is None:
                raise ValueError("tags must not be blank")
            if text.lower() in seen:
                raise ValueError(f"tag '{text}' is given twice")
            seen.add(text.lower())
            cleaned.append(text)
        return cleaned


class ContentItemCreate(_ContentFields):
    """Creates the item and its first version (``v1``). ``category`` is
    required for templates and not allowed otherwise. ``owner_id`` defaults
    to you and must be active support staff or above."""

    content_type: ContentType
    title: str = Field(max_length=TITLE_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    category: TemplateCategory | None = None
    audiences: Audiences
    tags: Tags = Field(default_factory=list)
    owner_id: UUID | None = None
    status: NewStatus = ContentStatus.draft
    body: Body

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _body(value)

    @model_validator(mode="after")
    def _category_for_templates(self) -> "ContentItemCreate":
        if self.content_type == ContentType.template and self.category is None:
            raise ValueError("A template needs a category.")
        if self.content_type != ContentType.template and self.category is not None:
            raise ValueError("Only templates have a category.")
        return self


class ContentItemUpdate(_ContentFields, _Update):
    """Publishing, archiving and any change to a published item need a
    manager. Archived is final. The body changes through a new version."""

    NOT_NULL = ("title", "audiences", "tags", "owner_id", "status")

    title: str | None = Field(default=None, max_length=TITLE_MAX)
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    category: TemplateCategory | None = None
    audiences: Audiences | None = None
    tags: Tags | None = None
    owner_id: UUID | None = None
    status: ContentStatus | None = None


class ContentVersionCreate(AdminReasonRequest):
    """A new body. The server assigns the next label (``v2``, ``v3``…)."""

    body: Body

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _body(value)


class ContentItemRead(BaseModel):
    id: UUID
    reference: str
    content_type: ContentType
    title: str
    description: str | None
    category: TemplateCategory | None
    audiences: list[ContentAudience]
    tags: list[str]
    status: ContentStatus
    # Label of the current (latest) version.
    version: str
    owner: ModerationPersonRef | None
    published_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ContentVersionSummary(BaseModel):
    id: UUID
    version: str
    body_length: int
    created_by: ModerationPersonRef | None
    created_at: datetime


class ContentVersionRead(BaseModel):
    id: UUID
    content_id: UUID
    version: str
    body: str
    created_by: ModerationPersonRef | None
    created_at: datetime


class ContentItemDetail(ContentItemRead):
    # The current version's body.
    body: str
    # Newest first.
    versions: list[ContentVersionSummary]
    history: list[AdminCaseHistoryItem]


class ContentItemCounts(BaseModel):
    """Per status, over the items of the requested ``type`` (all types if
    none was given)."""

    draft: int
    under_review: int
    published: int
    archived: int


class ContentTypeCounts(BaseModel):
    announcement: int
    rubric: int
    template: int


class TemplateCategoryCounts(BaseModel):
    """Templates per category, over all templates (whatever the filters)."""

    offer_letters: int
    employment_contracts: int
    consulting_advisory: int
    internship_trainee: int
    confidentiality_nda: int
    contractor_freelance: int


class ContentItemPage(BaseModel):
    items: list[ContentItemRead]
    total: int
    limit: int
    offset: int
    counts: ContentItemCounts
    by_type: ContentTypeCounts
    by_category: TemplateCategoryCounts
