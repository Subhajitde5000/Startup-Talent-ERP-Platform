"""Community schemas (Steps 10a-10g): strict inputs, separate reads.

Server-owned fields never appear in an input schema, and every input
forbids extra keys (422), so they cannot be mass-assigned:

- spaces: ``member_count`` (and ``role_in_space`` on the user-side join);
- posts: ``author_id``, ``status``, counters, ``pinned_at``, ``locked_at``,
  ``accepted_comment_id``, ``stage_badge``, ``removed_reason``,
  ``edited_at``;
- comments: the expert label, counters, ``status``;
- polls (10f): option ids and ``vote_count``; the close time only at create;
- scans (10g): the verdict and matched rules.

Anonymous content (plan D3) never carries an author: ``author`` is null and
``is_mine`` tells the author which items are theirs.
"""

import enum
import re
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationInfo,
    field_validator,
    model_validator,
)

from app.models.community import (
    COMMENT_MAX,
    CONTENT_MAX,
    TITLE_MAX,
    TITLE_MIN,
    PostStatus,
    PostType,
    ReactionKind,
    SpaceRole,
)
from app.models.community_poll import POLL_MAX_OPTIONS, POLL_MIN_OPTIONS, POLL_OPTION_MAX
from app.models.moderation import SeverityLevel
from app.models.moderation_scan import ScanVerdict
from app.models.user import UserRole
from app.schemas.admin import AdminReasonRequest
from app.schemas.common import clean_text

CommunityRole = Literal[
    UserRole.startup, UserRole.mentor, UserRole.investor, UserRole.jobseeker, UserRole.employer
]
SpaceKind = Literal["open", "lounge"]

SLUG_PATTERN = r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$"
ICON_PATTERN = r"^[A-Za-z][A-Za-z0-9]{0,39}$"
TAG_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_+.\-]{0,29}$")
MAX_TAGS = 5
MAX_RULES = 10
RULE_MAX = 300


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _required(value: str, max_len: int, min_len: int = 1) -> str:
    cleaned = clean_text(value, max_len)
    if cleaned is None or len(cleaned) < min_len:
        raise ValueError(
            "must not be blank" if min_len == 1 else f"must be at least {min_len} characters"
        )
    return cleaned


def _tags(values: list[str]) -> list[str]:
    """Strip ``#``, check the pattern, lower-case (10e, plan D6: the tag
    filter is an exact match) and drop duplicates."""
    out: list[str] = []
    seen: set[str] = set()
    for raw in values:
        tag = raw.strip().lstrip("#").strip()
        if not tag:
            continue
        if not TAG_PATTERN.match(tag):
            raise ValueError(
                "each tag is 1-30 letters, digits or _ + . - and starts with a letter or digit"
            )
        tag = tag.lower()
        if tag not in seen:
            seen.add(tag)
            out.append(tag)
    if len(out) > MAX_TAGS:
        raise ValueError(f"at most {MAX_TAGS} tags")
    return out


def _unique(values: list, name: str) -> list:
    if len(set(values)) != len(values):
        raise ValueError(f"{name} must not repeat")
    return values


# ------------------------------------------------------------------ shared reads


class CommunityAuthorRef(BaseModel):
    """The public face of a member. ``role`` is the role they acted as."""

    id: UUID
    display_name: str
    handle: str | None
    avatar_initials: str | None
    avatar_url: str | None
    headline: str | None
    role: CommunityRole | None
    verified: bool


class CommunitySpaceRef(BaseModel):
    id: UUID
    slug: str
    name: str


# ------------------------------------------------------------------ 10a spaces


class CommunitySpaceSummary(BaseModel):
    """One sidebar entry. A lounge the caller cannot enter (``has_access``
    false) shows only its name, audience, icon and size."""

    id: UUID
    slug: str
    name: str
    kind: SpaceKind
    audience: str | None
    icon: str | None
    display_order: int
    member_count: int
    has_access: bool
    is_archived: bool
    description: str | None = None
    allowed_post_types: list[PostType] | None = None
    anonymous_allowed: bool | None = None
    is_member: bool = False
    role_in_space: SpaceRole | None = None
    can_post: bool = False


class CommunitySpacePage(BaseModel):
    items: list[CommunitySpaceSummary]
    total: int
    limit: int
    offset: int


class CommunitySpaceMemberRead(BaseModel):
    user: CommunityAuthorRef
    role_in_space: SpaceRole
    joined_at: datetime


class CommunitySpaceDetail(CommunitySpaceSummary):
    rules: list[str]
    staff: list[CommunitySpaceMemberRead] = Field(
        description="Moderators and hosts, hosts first (at most 20)."
    )


class CommunitySpaceMemberPage(BaseModel):
    items: list[CommunitySpaceMemberRead]
    total: int
    limit: int
    offset: int


class CommunityMembershipRead(BaseModel):
    space_id: UUID
    is_member: bool
    role_in_space: SpaceRole | None
    member_count: int


class _SpaceFields(BaseModel):
    @field_validator("name", check_fields=False)
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return None if value is None else _required(value, 120, 2)

    @field_validator("description", "audience", check_fields=False)
    @classmethod
    def _optional_text(cls, value: str | None, info: ValidationInfo) -> str | None:
        return clean_text(value, 1000 if info.field_name == "description" else 120)

    @field_validator("rules", check_fields=False)
    @classmethod
    def _rules(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return [_required(rule, RULE_MAX, 3) for rule in value]

    @field_validator("allowed_roles", check_fields=False)
    @classmethod
    def _roles(cls, value: list | None) -> list | None:
        return None if value is None else _unique(value, "allowed_roles")

    @field_validator("allowed_post_types", check_fields=False)
    @classmethod
    def _types(cls, value: list | None) -> list | None:
        return None if value is None else _unique(value, "allowed_post_types")


class CommunityAdminSpaceCreate(AdminReasonRequest, _SpaceFields):
    """``allowed_roles`` empty = an open space for every role; otherwise a
    role lounge. ``admin`` is not a community role (staff use the console)."""

    slug: str = Field(min_length=1, max_length=64, pattern=SLUG_PATTERN)
    name: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    rules: list[str] = Field(default_factory=list, max_length=MAX_RULES)
    audience: str | None = Field(default=None, max_length=120)
    allowed_roles: list[CommunityRole] = Field(default_factory=list, max_length=5)
    allowed_post_types: list[PostType] = Field(min_length=1, max_length=len(PostType))
    anonymous_allowed: bool = False
    icon: str | None = Field(default=None, max_length=40, pattern=ICON_PATTERN)
    display_order: int = Field(default=0, ge=0, le=1000)


class CommunityAdminSpaceUpdate(AdminReasonRequest, _SpaceFields):
    """Send only what changes. ``is_archived: true`` archives (read-only);
    ``false`` brings it back."""

    slug: str | None = Field(default=None, min_length=1, max_length=64, pattern=SLUG_PATTERN)
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    rules: list[str] | None = Field(default=None, max_length=MAX_RULES)
    audience: str | None = Field(default=None, max_length=120)
    allowed_roles: list[CommunityRole] | None = Field(default=None, max_length=5)
    allowed_post_types: list[PostType] | None = Field(
        default=None, min_length=1, max_length=len(PostType)
    )
    anonymous_allowed: bool | None = None
    icon: str | None = Field(default=None, max_length=40, pattern=ICON_PATTERN)
    display_order: int | None = Field(default=None, ge=0, le=1000)
    is_archived: bool | None = None

    @model_validator(mode="after")
    def _not_null(self) -> "CommunityAdminSpaceUpdate":
        required = (
            "slug",
            "name",
            "rules",
            "allowed_roles",
            "allowed_post_types",
            "anonymous_allowed",
            "display_order",
            "is_archived",
        )
        for name in required:
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        if not self.model_fields_set - {"reason"}:
            raise ValueError("send at least one field to change")
        return self


class CommunityAdminSpaceRead(BaseModel):
    id: UUID
    slug: str
    name: str
    kind: SpaceKind
    description: str | None
    rules: list[str]
    audience: str | None
    allowed_roles: list[CommunityRole]
    allowed_post_types: list[PostType]
    anonymous_allowed: bool
    icon: str | None
    display_order: int
    member_count: int
    staff_count: int
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class CommunityAdminSpacePage(BaseModel):
    items: list[CommunityAdminSpaceRead]
    total: int
    limit: int
    offset: int


class CommunityAdminSpaceRoleSet(AdminReasonRequest):
    """``moderator`` or ``host`` makes the user space staff (they join if
    they had not); ``member`` takes the staff role away."""

    role_in_space: SpaceRole


class CommunityAdminSpaceMemberRead(BaseModel):
    space_id: UUID
    user_id: UUID
    display_name: str
    role_in_space: SpaceRole
    member_count: int
    updated_at: datetime


# ------------------------------------------------------------------ 10b posts


def _poll_options(values: list[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in values:
        label = _required(raw, POLL_OPTION_MAX)
        if label.lower() in seen:
            raise ValueError("options must be different from each other")
        seen.add(label.lower())
        out.append(label)
    if not POLL_MIN_OPTIONS <= len(out) <= POLL_MAX_OPTIONS:
        raise ValueError(f"a poll has {POLL_MIN_OPTIONS} to {POLL_MAX_OPTIONS} options")
    return out


class CommunityPostCreate(_Strict):
    """Publish a post. ``author_role`` (optional) is the role you post as:
    one you hold that the space allows; left out, the server picks one.

    Polls (10f): ``post_type: poll`` with ``poll_options`` (2-6 different
    labels, 1-120 characters); the title is the question.
    ``poll_closes_at`` is optional (default 7 days; 1 hour to 30 days from
    now). ``ama`` is not available yet (Step 10i)."""

    space_id: UUID
    post_type: PostType = PostType.question
    title: str = Field(min_length=TITLE_MIN, max_length=TITLE_MAX)
    content: str = Field(min_length=1, max_length=CONTENT_MAX)
    tags: list[str] = Field(default_factory=list, max_length=20)
    is_anonymous: bool = False
    author_role: CommunityRole | None = None
    poll_options: list[str] | None = Field(default=None, max_length=POLL_MAX_OPTIONS)
    poll_closes_at: datetime | None = None

    @field_validator("poll_options")
    @classmethod
    def _options(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else _poll_options(value)

    @field_validator("poll_closes_at")
    @classmethod
    def _closes(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("must include a time zone")
        return value

    @model_validator(mode="after")
    def _poll_fields(self) -> "CommunityPostCreate":
        if self.post_type == PostType.poll:
            if self.poll_options is None:
                raise ValueError("a poll needs poll_options")
        elif self.poll_options is not None or self.poll_closes_at is not None:
            raise ValueError("poll_options and poll_closes_at are only for polls")
        return self

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        return _required(value, TITLE_MAX, TITLE_MIN)

    @field_validator("content")
    @classmethod
    def _content(cls, value: str) -> str:
        return _required(value, CONTENT_MAX)

    @field_validator("tags")
    @classmethod
    def _tag_list(cls, value: list[str]) -> list[str]:
        return _tags(value)


class CommunityPostUpdate(_Strict):
    """Edit your own post within the edit window. The type, space and
    anonymity cannot change."""

    title: str | None = Field(default=None, min_length=TITLE_MIN, max_length=TITLE_MAX)
    content: str | None = Field(default=None, min_length=1, max_length=CONTENT_MAX)
    tags: list[str] | None = Field(default=None, max_length=20)

    @field_validator("title")
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        if value is None:
            raise ValueError("cannot be null")
        return _required(value, TITLE_MAX, TITLE_MIN)

    @field_validator("content")
    @classmethod
    def _content(cls, value: str | None) -> str | None:
        if value is None:
            raise ValueError("cannot be null")
        return _required(value, CONTENT_MAX)

    @field_validator("tags")
    @classmethod
    def _tag_list(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            raise ValueError("cannot be null")
        return _tags(value)

    @model_validator(mode="after")
    def _something(self) -> "CommunityPostUpdate":
        if not self.model_fields_set:
            raise ValueError("send at least one of title, content or tags")
        return self


class CommunityCommentRead(BaseModel):
    """A deleted comment that still has replies keeps its place with
    ``is_deleted: true`` and no body or author."""

    id: UUID
    post_id: UUID
    parent_id: UUID | None
    body: str | None
    is_deleted: bool
    is_anonymous: bool
    author: CommunityAuthorRef | None
    expert_label: str | None = Field(
        description="'Verified Mentor', 'Verified Investor' or 'Verified Founder' when the "
        "author holds a current verification for the role they commented as."
    )
    is_mine: bool
    is_accepted: bool
    helpful_votes: int
    is_helpful_by_me: bool
    can_edit: bool
    created_at: datetime
    edited_at: datetime | None


class CommunityPollOptionRead(BaseModel):
    id: UUID
    label: str
    position: int
    vote_count: int | None = Field(
        description="Null until you have voted or the poll has closed (plan D9)."
    )


class CommunityPollRead(BaseModel):
    """Who voted is never returned."""

    options: list[CommunityPollOptionRead]
    total_votes: int
    closes_at: datetime
    is_closed: bool
    results_visible: bool = Field(description="True after you voted or once the poll closed.")
    my_option_id: UUID | None


class CommunityPollVoteCreate(_Strict):
    option_id: UUID


class CommunityPostRead(BaseModel):
    id: UUID
    space: CommunitySpaceRef
    post_type: PostType
    title: str
    content: str
    tags: list[str]
    stage_badge: str | None
    status: PostStatus
    is_anonymous: bool
    author: CommunityAuthorRef | None
    is_mine: bool
    helpful_votes: int
    comment_count: int
    view_count: int
    pinned_at: datetime | None
    locked_at: datetime | None
    accepted_comment_id: UUID | None
    accepted_answer: CommunityCommentRead | None
    poll: CommunityPollRead | None = Field(default=None, description="Poll posts only (10f).")
    is_helpful_by_me: bool
    is_bookmarked_by_me: bool
    can_edit: bool
    can_moderate: bool
    created_at: datetime
    edited_at: datetime | None


class CommunityPostPage(BaseModel):
    items: list[CommunityPostRead]
    next_cursor: str | None


# ------------------------------------------------------------------ 10e feed


class CommunityFeedTab(enum.StrEnum):
    for_you = "for_you"
    following = "following"
    unanswered = "unanswered"
    top = "top"


class CommunityFeedPage(CommunityPostPage):
    pinned: list[CommunityPostRead] = Field(
        default_factory=list,
        description="Pinned posts of the space, on the first page of the `for_you` tab when "
        "`space` is set (they are then left out of `items`).",
    )


class CommunityTrendingTag(BaseModel):
    tag: str
    score: int = Field(description="Posts + helpful votes + comments in the window.")
    post_count: int


class CommunityTrendingTags(BaseModel):
    items: list[CommunityTrendingTag]
    window_days: int


class CommunityMeRead(BaseModel):
    """The signed-in member's community card (sidebar and compose box)."""

    user: CommunityAuthorRef = Field(description="As the primary community role.")
    roles: list[CommunityRole] = Field(
        description="Roles the member can post as, primary first (D6)."
    )
    email_verified: bool = Field(description="Writes need a verified email (D1).")
    helpful_votes_received: int = Field(description="Helpful votes on my live posts and comments.")
    accepted_answers: int = Field(description="My live comments chosen as the accepted answer.")


class CommunityAcceptedAnswerSet(_Strict):
    comment_id: UUID


# ------------------------------------------------------------------ 10c comments


class CommunityCommentCreate(_Strict):
    """Comment on a post, or reply to a top-level comment (``parent_id``).
    Replies to replies are refused (two levels)."""

    body: str = Field(min_length=1, max_length=COMMENT_MAX)
    parent_id: UUID | None = None
    is_anonymous: bool = False
    author_role: CommunityRole | None = None

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _required(value, COMMENT_MAX)


class CommunityCommentUpdate(_Strict):
    body: str = Field(min_length=1, max_length=COMMENT_MAX)

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _required(value, COMMENT_MAX)


class CommunityCommentThread(CommunityCommentRead):
    reply_count: int
    replies: list[CommunityCommentRead] = Field(description="The first replies, oldest first.")
    replies_next_cursor: str | None = Field(
        description="Pass to GET /community/comments/{id}/replies for more."
    )


class CommunityCommentPage(BaseModel):
    items: list[CommunityCommentThread]
    next_cursor: str | None


class CommunityReplyPage(BaseModel):
    items: list[CommunityCommentRead]
    next_cursor: str | None


# ------------------------------------------------------------------ 10d reactions


class CommunityReactionState(BaseModel):
    target_id: UUID
    kind: ReactionKind
    active: bool
    helpful_votes: int | None = Field(
        description="The new helpful count (null for bookmarks, which are private)."
    )


# ------------------------------------------------------------------ 10g scan


class CommunityScanRequest(_Strict):
    """Check text against the community rules before posting. Nothing is
    stored. ``kind: comment`` checks a comment (``content`` is its body)."""

    kind: Literal["post", "comment"] = "post"
    title: str | None = Field(default=None, max_length=TITLE_MAX)
    content: str = Field(min_length=1, max_length=CONTENT_MAX)
    poll_options: list[str] | None = Field(default=None, max_length=POLL_MAX_OPTIONS)

    @field_validator("poll_options")
    @classmethod
    def _option_lengths(cls, value: list[str] | None) -> list[str] | None:
        if value is not None and any(len(v) > POLL_OPTION_MAX for v in value):
            raise ValueError(f"each option is at most {POLL_OPTION_MAX} characters")
        return value


class CommunityScanMatch(BaseModel):
    name: str
    severity: SeverityLevel
    verdict: ScanVerdict
    guidance: str | None = Field(description="What to do instead, when the rule says.")
    phrases: list[str] = Field(
        description="The rule phrases that matched (never the personal data found)."
    )


class CommunityScanResult(BaseModel):
    verdict: ScanVerdict = Field(
        description="`block`: posting will be refused; `flag`: it publishes as flagged for "
        "review; `allow`: it publishes."
    )
    matches: list[CommunityScanMatch]
