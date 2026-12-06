"""Community schemas (Steps 10a-10h): strict inputs, separate reads.

Server-owned fields never appear in an input schema, and every input
forbids extra keys (422), so they cannot be mass-assigned:

- spaces: ``member_count`` (and ``role_in_space`` on the user-side join);
- posts: ``author_id``, ``status``, counters, ``pinned_at``, ``locked_at``,
  ``accepted_comment_id``, ``stage_badge``, ``removed_reason``,
  ``edited_at``;
- comments: the expert label, counters, ``status``;
- polls (10f): ``vote_count`` and the total, ``poll_closes_at`` after
  creation, who voted for what;
- moderation (10g/10h): the scan verdict, ``moderated_by`` / ``_at`` /
  ``_via``, mute ``created_by`` / ``lifted_*``; the author of a hidden item
  and the space are taken from the stored row, never from the request.

Anonymous content (plan D3) never carries an author: ``author`` is null and
``is_mine`` tells the author which items are theirs.
"""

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
    POLL_MAX_OPTIONS,
    POLL_MIN_OPTIONS,
    POLL_OPTION_MAX,
    REASON_MAX,
    REASON_MIN,
    TITLE_MAX,
    TITLE_MIN,
    PostStatus,
    PostType,
    ReactionKind,
    ScanVerdict,
    SpaceRole,
)
from app.models.moderation import ReportCategory, SeverityLevel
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
    """Strip ``#``, check the pattern, drop case-insensitive duplicates."""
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
        if tag.lower() not in seen:
            seen.add(tag.lower())
            out.append(tag)
    if len(out) > MAX_TAGS:
        raise ValueError(f"at most {MAX_TAGS} tags")
    return out


def _unique(values: list, name: str) -> list:
    if len(set(values)) != len(values):
        raise ValueError(f"{name} must not repeat")
    return values


# ------------------------------------------------------------------ shared reads


class AuthorRef(BaseModel):
    """The public face of a member. ``role`` is the role they acted as."""

    id: UUID
    display_name: str
    handle: str | None
    avatar_initials: str | None
    avatar_url: str | None
    headline: str | None
    role: CommunityRole | None
    verified: bool


class SpaceRef(BaseModel):
    id: UUID
    slug: str
    name: str


# ------------------------------------------------------------------ 10a spaces


class SpaceSummary(BaseModel):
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


class SpacePage(BaseModel):
    items: list[SpaceSummary]
    total: int
    limit: int
    offset: int


class SpaceMemberRead(BaseModel):
    user: AuthorRef
    role_in_space: SpaceRole
    joined_at: datetime


class SpaceDetail(SpaceSummary):
    rules: list[str]
    staff: list[SpaceMemberRead] = Field(
        description="Moderators and hosts, hosts first (at most 20)."
    )


class SpaceMemberPage(BaseModel):
    items: list[SpaceMemberRead]
    total: int
    limit: int
    offset: int


class MembershipRead(BaseModel):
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


class AdminSpaceCreate(AdminReasonRequest, _SpaceFields):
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


class AdminSpaceUpdate(AdminReasonRequest, _SpaceFields):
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
    def _not_null(self) -> "AdminSpaceUpdate":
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


class AdminSpaceRead(BaseModel):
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


class AdminSpacePage(BaseModel):
    items: list[AdminSpaceRead]
    total: int
    limit: int
    offset: int


class AdminSpaceRoleSet(AdminReasonRequest):
    """``moderator`` or ``host`` makes the user space staff (they join if
    they had not); ``member`` takes the staff role away."""

    role_in_space: SpaceRole


class AdminSpaceMemberRead(BaseModel):
    space_id: UUID
    user_id: UUID
    display_name: str
    role_in_space: SpaceRole
    member_count: int
    updated_at: datetime


# ------------------------------------------------------------------ 10b posts


class PollCreate(_Strict):
    """The choices of a poll post (10f). Options are fixed once posted.
    ``closes_at`` must be 1 hour to 30 days ahead (checked by the server's
    clock); left out, the poll closes 7 days after posting."""

    options: list[str] = Field(min_length=POLL_MIN_OPTIONS, max_length=POLL_MAX_OPTIONS)
    closes_at: datetime | None = None

    @field_validator("options")
    @classmethod
    def _options(cls, values: list[str]) -> list[str]:
        out: list[str] = []
        seen: set[str] = set()
        for raw in values:
            label = _required(raw, POLL_OPTION_MAX)
            if label.casefold() in seen:
                raise ValueError("options must not repeat")
            seen.add(label.casefold())
            out.append(label)
        return out

    @field_validator("closes_at")
    @classmethod
    def _aware(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("must include a time zone, e.g. 2026-12-01T18:00:00+05:30")
        return value


class PostCreate(_Strict):
    """Publish a post. ``author_role`` (optional) is the role you post as:
    one you hold that the space allows; left out, the server picks one.
    A ``poll`` post (10f) needs ``poll``; other types must not send it.
    ``ama`` is not available yet (Step 10i)."""

    space_id: UUID
    post_type: PostType = PostType.question
    title: str = Field(min_length=TITLE_MIN, max_length=TITLE_MAX)
    content: str = Field(min_length=1, max_length=CONTENT_MAX)
    tags: list[str] = Field(default_factory=list, max_length=20)
    is_anonymous: bool = False
    author_role: CommunityRole | None = None
    poll: PollCreate | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        return _required(value, TITLE_MAX, TITLE_MIN)

    @model_validator(mode="after")
    def _poll_matches_type(self) -> "PostCreate":
        if self.post_type == PostType.poll and self.poll is None:
            raise ValueError("a poll post needs 'poll' (its options and closing time)")
        if self.post_type != PostType.poll and self.poll is not None:
            raise ValueError("'poll' is only for posts of type poll")
        return self

    @field_validator("content")
    @classmethod
    def _content(cls, value: str) -> str:
        return _required(value, CONTENT_MAX)

    @field_validator("tags")
    @classmethod
    def _tag_list(cls, value: list[str]) -> list[str]:
        return _tags(value)


class PostUpdate(_Strict):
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
    def _something(self) -> "PostUpdate":
        if not self.model_fields_set:
            raise ValueError("send at least one of title, content or tags")
        return self


class CommentRead(BaseModel):
    """A deleted comment that still has replies keeps its place with
    ``is_deleted: true`` and no body or author."""

    id: UUID
    post_id: UUID
    parent_id: UUID | None
    body: str | None
    is_deleted: bool
    is_anonymous: bool
    author: AuthorRef | None
    expert_label: str | None = Field(
        description="'Verified Mentor', 'Verified Investor' or 'Verified Founder' when the "
        "author holds a current verification for the role they commented as."
    )
    is_mine: bool
    is_accepted: bool
    helpful_votes: int
    is_helpful_by_me: bool
    can_edit: bool
    status: PostStatus = PostStatus.published
    moderation_note: str | None = Field(
        default=None,
        description="10h: why it is hidden or removed. Only for its author and the "
        "space's moderators and hosts; null otherwise.",
    )
    created_at: datetime
    edited_at: datetime | None


class PollOptionRead(BaseModel):
    id: UUID
    label: str
    vote_count: int | None = Field(
        description="Hidden (null) until you have voted or the poll has closed."
    )


class PollRead(BaseModel):
    options: list[PollOptionRead]
    total_votes: int
    closes_at: datetime
    is_closed: bool
    results_visible: bool
    my_option_id: UUID | None
    can_vote: bool
    can_close: bool


class PollVote(_Strict):
    option_id: UUID


class PostRead(BaseModel):
    id: UUID
    space: SpaceRef
    post_type: PostType
    title: str
    content: str
    tags: list[str]
    stage_badge: str | None
    status: PostStatus
    is_anonymous: bool
    author: AuthorRef | None
    is_mine: bool
    helpful_votes: int
    comment_count: int
    view_count: int
    pinned_at: datetime | None
    locked_at: datetime | None
    accepted_comment_id: UUID | None
    accepted_answer: CommentRead | None
    is_helpful_by_me: bool
    is_bookmarked_by_me: bool
    can_edit: bool
    can_moderate: bool
    poll: PollRead | None = None
    moderation_note: str | None = Field(
        default=None,
        description="10h: why it is hidden or removed. Only for its author and the "
        "space's moderators and hosts; null otherwise.",
    )
    created_at: datetime
    edited_at: datetime | None


class PostPage(BaseModel):
    items: list[PostRead]
    next_cursor: str | None


# ------------------------------------------------------------------ 10e feed


class FeedPage(PostPage):
    pinned: list[PostRead] = Field(
        default_factory=list,
        description="A space's pinned posts, on the first page of its for_you tab only "
        "(they are left out of items there).",
    )


class TrendingTag(BaseModel):
    tag: str = Field(description="The most common spelling")
    key: str = Field(description="Lower-case form; pass either as the feed's tag filter")
    post_count: int


class TrendingTags(BaseModel):
    items: list[TrendingTag]
    window_days: int


class AcceptedAnswerSet(_Strict):
    comment_id: UUID


# ------------------------------------------------------------------ 10c comments


class CommentCreate(_Strict):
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


class CommentUpdate(_Strict):
    body: str = Field(min_length=1, max_length=COMMENT_MAX)

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _required(value, COMMENT_MAX)


class CommentThread(CommentRead):
    reply_count: int
    replies: list[CommentRead] = Field(description="The first replies, oldest first.")
    replies_next_cursor: str | None = Field(
        description="Pass to GET /community/comments/{id}/replies for more."
    )


class CommentPage(BaseModel):
    items: list[CommentThread]
    next_cursor: str | None


class ReplyPage(BaseModel):
    items: list[CommentRead]
    next_cursor: str | None


# ------------------------------------------------------------------ 10d reactions


class ReactionState(BaseModel):
    target_id: UUID
    kind: ReactionKind
    active: bool
    helpful_votes: int | None = Field(
        description="The new helpful count (null for bookmarks, which are private)."
    )


class MyCommunityStats(BaseModel):
    """The caller's own totals for the sidebar card. Private to the caller,
    so anonymous posts and comments count too."""

    helpful_votes_received: int = Field(
        description="Helpful votes on my posts and comments that are not deleted."
    )
    accepted_answers: int = Field(
        description="My comments that are the accepted answer of a post that is not deleted."
    )


# ------------------------------------------------------------------ 10g scan


class ScanRequest(_Strict):
    """The compose-box check. Comments send their text as ``content``."""

    title: str | None = Field(default=None, max_length=TITLE_MAX)
    content: str = Field(min_length=1, max_length=CONTENT_MAX)


class ScanIssue(BaseModel):
    code: str = Field(
        description="aadhaar, pan, mobile, upi (built in) or policy_rule (a 15g rule)."
    )
    name: str
    verdict: ScanVerdict = Field(description="flag or block.")
    fields: list[str]


class ScanResult(BaseModel):
    verdict: ScanVerdict = Field(
        description="allow: fine. flag: it will be published and reviewed. "
        "block: it will be refused (422 CONTENT_BLOCKED)."
    )
    issues: list[ScanIssue]


# ------------------------------------------------------------------ 10h moderation


class ModerationReason(_Strict):
    reason: str = Field(min_length=REASON_MIN, max_length=REASON_MAX)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        return _required(value, REASON_MAX, REASON_MIN)


class CategoryCount(BaseModel):
    category: ReportCategory
    count: int


class ReportedItem(BaseModel):
    """One reported or automatically flagged post or comment. Reporters,
    report texts and staff notes are never included."""

    target_type: Literal["post", "comment"]
    target_id: UUID
    post_id: UUID
    space: SpaceRef
    title: str = Field(description="The post title (for a comment: the title of its post).")
    preview: str | None = Field(description="The first 280 characters of the text.")
    status: PostStatus
    author: AuthorRef | None = Field(description="Null for anonymous or deleted authors.")
    is_anonymous: bool
    report_count: int
    categories: list[CategoryCount]
    rules: list[str] = Field(description="Names of the scan rules that flagged it.")
    severity: SeverityLevel
    first_flagged_at: datetime
    last_activity_at: datetime


class ReportedPage(BaseModel):
    items: list[ReportedItem]
    next_cursor: str | None


class AdminReportedItem(ReportedItem):
    case_ids: list[UUID]
    moderated_via: str | None


class AdminReportedPage(BaseModel):
    items: list[AdminReportedItem]
    total: int
    limit: int
    offset: int


class AdminPostModeration(AdminReasonRequest):
    action: Literal["hide", "unhide", "pin", "unpin", "lock", "unlock"]


class AdminCommentModeration(AdminReasonRequest):
    action: Literal["hide", "unhide"]


class AdminModerationState(BaseModel):
    target_type: Literal["post", "comment"]
    id: UUID
    status: PostStatus
    pinned_at: datetime | None = None
    locked_at: datetime | None = None
    removed_reason: str | None
    moderated_via: str | None
    moderated_at: datetime | None
    changed: bool = Field(description="False when it was already in the requested state.")


class AuthorLookupCreate(AdminReasonRequest):
    target_type: Literal["post", "comment"]
    target_id: UUID


class AuthorLookupResult(BaseModel):
    target_type: Literal["post", "comment"]
    target_id: UUID
    is_anonymous: bool
    author_id: UUID | None = Field(description="Null when the author's account is deleted.")
    display_name: str | None
    primary_email: str | None
    author_role: str


class MuteCreate(AdminReasonRequest):
    user_id: UUID
    muted_until: datetime = Field(description="1 hour to 30 days from now.")


class MutePerson(BaseModel):
    id: UUID
    display_name: str | None


class MuteRead(BaseModel):
    id: UUID
    user: MutePerson
    reason: str
    muted_until: datetime
    active: bool
    created_by: MutePerson | None
    created_at: datetime
    lifted_at: datetime | None
    lifted_by: MutePerson | None


class MutePage(BaseModel):
    items: list[MuteRead]
    total: int
    limit: int
    offset: int
