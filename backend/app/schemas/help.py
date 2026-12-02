"""Help articles (Step 15h): public reads and admin writes, strict inputs.

``updated_by`` and the timestamps are server-owned; every input forbids
extra keys. Article bodies are plain text / Markdown: the frontend must not
render them as raw HTML.
"""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.support import HelpArticleStatus
from app.models.user import UserRole
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text
from app.schemas.moderation import ModerationPersonRef

SLUG_PATTERN = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"
TOPIC_PATTERN = SLUG_PATTERN
SLUG_MAX = 120
TOPIC_MAX = 40
TITLE_MAX = 200
SUMMARY_MAX = 300
BODY_MAX = 50000

ArticleEditStatus = Literal[
    HelpArticleStatus.draft, HelpArticleStatus.published, HelpArticleStatus.archived
]


def _title(value: str) -> str:
    cleaned = clean_text(value, TITLE_MAX)
    if cleaned is None or len(cleaned) < 3:
        raise ValueError("must be at least 3 characters")
    return cleaned


class _ArticleFields(AdminReasonRequest):
    @field_validator("title", check_fields=False)
    @classmethod
    def _clean_title(cls, value: str | None) -> str | None:
        return _title(value) if value is not None else None

    @field_validator("summary", check_fields=False)
    @classmethod
    def _summary(cls, value: str | None) -> str | None:
        return clean_text(value, SUMMARY_MAX)

    @field_validator("body", check_fields=False)
    @classmethod
    def _body(cls, value: str | None) -> str | None:
        return clean_text(value, BODY_MAX)


class HelpArticleCreate(_ArticleFields):
    """``audience``: a role, ``admin`` for an internal staff runbook, or null
    for everyone. A published article needs a body."""

    slug: str = Field(min_length=3, max_length=SLUG_MAX, pattern=SLUG_PATTERN)
    title: str = Field(min_length=3, max_length=TITLE_MAX)
    topic: str | None = Field(
        default=None, min_length=2, max_length=TOPIC_MAX, pattern=TOPIC_PATTERN
    )
    audience: UserRole | None = None
    summary: str | None = Field(default=None, max_length=SUMMARY_MAX)
    body: str | None = Field(default=None, max_length=BODY_MAX)
    status: Literal[HelpArticleStatus.draft, HelpArticleStatus.published] = HelpArticleStatus.draft


class HelpArticleUpdate(_ArticleFields):
    """Change one or more fields; null clears ``topic``, ``audience``,
    ``summary`` and ``body`` (not a published article's body)."""

    slug: str | None = Field(default=None, min_length=3, max_length=SLUG_MAX, pattern=SLUG_PATTERN)
    title: str | None = Field(default=None, min_length=3, max_length=TITLE_MAX)
    topic: str | None = Field(
        default=None, min_length=2, max_length=TOPIC_MAX, pattern=TOPIC_PATTERN
    )
    audience: UserRole | None = None
    summary: str | None = Field(default=None, max_length=SUMMARY_MAX)
    body: str | None = Field(default=None, max_length=BODY_MAX)
    status: ArticleEditStatus | None = None

    @model_validator(mode="after")
    def _something(self) -> "HelpArticleUpdate":
        if not self.model_fields_set - {"reason"}:
            raise ValueError("Give at least one field to change.")
        for name in ("slug", "title", "status"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null.")
        return self


# --------------------------------------------------------------- public views


class HelpArticleListItem(BaseModel):
    id: UUID
    slug: str
    title: str
    topic: str | None
    audience: UserRole | None
    summary: str | None
    updated_at: datetime


class HelpArticlePage(BaseModel):
    items: list[HelpArticleListItem]
    total: int
    limit: int
    offset: int


class HelpArticleRead(HelpArticleListItem):
    body: str | None


# --------------------------------------------------------------- admin views


class AdminHelpArticleListItem(HelpArticleListItem):
    status: HelpArticleStatus
    internal: bool
    updated_by: ModerationPersonRef | None
    created_at: datetime


class AdminHelpArticleCounts(BaseModel):
    """Library-wide totals (not affected by the list filters)."""

    total: int
    published: int
    draft: int
    archived: int
    internal: int
    by_topic: dict[str, int] = Field(
        default_factory=dict,
        description="Articles per topic, archived ones excluded; articles without a topic are not counted.",
    )


class AdminHelpArticlePage(BaseModel):
    items: list[AdminHelpArticleListItem]
    total: int
    limit: int
    offset: int
    counts: AdminHelpArticleCounts


class AdminHelpArticleDetail(AdminHelpArticleListItem):
    body: str | None
