"""Step 10a-10c schemas: spaces, membership, posts, the scan, comments and
reactions.

Create / Update / Read are separate (AGENTS.md section 4). Server-owned
fields are ABSENT from the input schemas, so sending one is a 422
(``extra="forbid"``): ``id``, ``member_count``, the timestamps, and on
update also ``slug`` (a slug is a public URL and never changes). Joining
takes no body at all, so a client can never pick its own
``role_in_space``.

10b posts: the author, space, status, counters, ``edited_at`` and the
accepted answer are all server-set; a post body can carry only
``post_type``, ``title``, ``content``, ``tags`` and ``is_anonymous`` (and an
edit only ``title``, ``content`` and ``tags``).

10c comments: only ``body``, ``parent_id`` and ``is_anonymous`` on create
and ``body`` on edit; the expert label, acceptance, counters and status
are server-set. Reactions take no body at all.
"""

import enum
import re
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.community import (
    AMA_TITLE_MAX,
    AMA_TOPIC_MAX,
    AUDIENCE_MAX,
    COMMENT_MAX,
    CONTENT_MAX,
    DESCRIPTION_MAX,
    HOST_TITLE_MAX,
    ICON_MAX,
    NAME_MAX,
    NAME_MIN,
    REASON_MAX,
    REPORT_DESCRIPTION_MAX,
    RULE_MAX,
    RULES_MAX,
    SLUG_MAX,
    TAG_MAX,
    TAGS_MAX,
    TITLE_MAX,
    TITLE_MIN,
    CommunityPostType,
    ModerationTarget,
    PostStatus,
    ReactionKind,
    ReportCategory,
    ReportSeverity,
    ReportStatus,
    ScanVerdict,
    SpaceCategory,
    SpaceRole,
)
from app.models.user import UserRole
from app.schemas.common import clean_text

SLUG_PATTERN = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"
ICON_PATTERN = r"^[A-Za-z0-9]+$"
DISPLAY_ORDER_MAX = 32767  # SMALLINT


def _unique(values: list) -> list:
    if len(set(values)) != len(values):
        raise ValueError("must not contain duplicates")
    return values


def _clean_rules(values: list[str]) -> list[str]:
    cleaned = []
    for rule in values:
        item = clean_text(rule, RULE_MAX)
        if item is None:
            raise ValueError("rules must not be blank")
        cleaned.append(item)
    return cleaned


class _SpaceFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    @field_validator("description", check_fields=False)
    @classmethod
    def _description(cls, v: str | None) -> str | None:
        return clean_text(v, DESCRIPTION_MAX)

    @field_validator("audience", check_fields=False)
    @classmethod
    def _audience(cls, v: str | None) -> str | None:
        return clean_text(v, AUDIENCE_MAX)

    @field_validator("rules", check_fields=False)
    @classmethod
    def _rules(cls, v: list[str] | None) -> list[str] | None:
        return None if v is None else _clean_rules(v)

    @field_validator("allowed_roles", "allowed_post_types", check_fields=False)
    @classmethod
    def _no_duplicates(cls, v: list | None) -> list | None:
        return None if v is None else _unique(v)


class CommunitySpaceCreate(_SpaceFields):
    """A new space (platform admin). ``allowed_roles`` empty = every role."""

    slug: str = Field(min_length=2, max_length=SLUG_MAX, pattern=SLUG_PATTERN)
    name: str = Field(min_length=NAME_MIN, max_length=NAME_MAX)
    category: SpaceCategory = SpaceCategory.open
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    rules: list[str] = Field(default_factory=list, max_length=RULES_MAX)
    audience: str | None = Field(default=None, max_length=AUDIENCE_MAX)
    allowed_roles: list[UserRole] = Field(default_factory=list, max_length=len(UserRole))
    allowed_post_types: list[CommunityPostType] = Field(
        default_factory=lambda: [CommunityPostType.discussion],
        min_length=1,
        max_length=len(CommunityPostType),
    )
    anonymous_allowed: bool = False
    icon: str | None = Field(default=None, max_length=ICON_MAX, pattern=ICON_PATTERN)
    display_order: int = Field(default=0, ge=0, le=DISPLAY_ORDER_MAX)


class CommunitySpaceUpdate(_SpaceFields):
    """Partial update (platform admin); ``is_archived`` archives or restores."""

    name: str | None = Field(default=None, min_length=NAME_MIN, max_length=NAME_MAX)
    category: SpaceCategory | None = None
    description: str | None = Field(default=None, max_length=DESCRIPTION_MAX)
    rules: list[str] | None = Field(default=None, max_length=RULES_MAX)
    audience: str | None = Field(default=None, max_length=AUDIENCE_MAX)
    allowed_roles: list[UserRole] | None = Field(default=None, max_length=len(UserRole))
    allowed_post_types: list[CommunityPostType] | None = Field(
        default=None, min_length=1, max_length=len(CommunityPostType)
    )
    anonymous_allowed: bool | None = None
    icon: str | None = Field(default=None, max_length=ICON_MAX, pattern=ICON_PATTERN)
    display_order: int | None = Field(default=None, ge=0, le=DISPLAY_ORDER_MAX)
    is_archived: bool | None = None


class CommunitySpaceRead(BaseModel):
    """A space as the caller sees it, with their own follow state."""

    id: uuid.UUID
    slug: str
    name: str
    category: SpaceCategory
    description: str | None
    rules: list[str]
    audience: str | None
    allowed_roles: list[UserRole]
    allowed_post_types: list[CommunityPostType]
    anonymous_allowed: bool
    icon: str | None
    member_count: int | None = Field(description="Null on a locked entry (``can_access`` false).")
    is_archived: bool
    display_order: int
    created_at: datetime
    updated_at: datetime
    can_access: bool = Field(
        default=True,
        description="False only on locked entries from ``include_locked=true``: a space "
        "outside the caller's roles, shown by name and audience only (description, rules, "
        "post types and member count withheld; the space itself stays 404).",
    )
    is_joined: bool = Field(description="The caller follows this space.")
    my_role: SpaceRole | None = Field(description="The caller's role in the space, if joined.")
    can_post: bool = Field(
        description="The caller may start posts here: active account with a verified email, "
        "the space is not archived, and the caller is not muted or banned in it."
    )
    restriction: str | None = Field(
        default=None, description="banned / muted while a moderator restriction is in force."
    )


class CommunitySpacePage(BaseModel):
    items: list[CommunitySpaceRead]
    total: int
    limit: int
    offset: int


class CommunityModeratorRead(BaseModel):
    space_id: uuid.UUID
    user_id: uuid.UUID
    display_name: str
    role_in_space: SpaceRole
    joined_at: datetime


# ------------------------------------------------------------------ 10b posts

TAG_RE = re.compile(rf"^[a-z0-9_-]{{1,{TAG_MAX}}}$")


def clean_tags(values: list[str]) -> list[str]:
    """D3: strip, drop a leading ``#``, lower-case; letters, digits, ``_``
    and ``-`` only; case-insensitive duplicates collapse (order kept)."""
    out: list[str] = []
    for raw in values:
        tag = raw.strip().removeprefix("#").lower()
        if not TAG_RE.fullmatch(tag):
            raise ValueError(
                f"each tag must be 1-{TAG_MAX} characters: letters, digits, '_' or '-'"
            )
        if tag not in out:
            out.append(tag)
    if len(out) > TAGS_MAX:
        raise ValueError(f"at most {TAGS_MAX} tags")
    return out


def _clean_title(v: str) -> str:
    v = " ".join(v.split())
    if not TITLE_MIN <= len(v) <= TITLE_MAX:
        raise ValueError(f"must be {TITLE_MIN}-{TITLE_MAX} characters")
    return v


def _clean_content(v: str) -> str:
    v = v.strip()
    if not v:
        raise ValueError("must not be blank")
    return v


class _PostFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("title", check_fields=False)
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        return None if v is None else _clean_title(v)

    @field_validator("content", check_fields=False)
    @classmethod
    def _content(cls, v: str | None) -> str | None:
        return None if v is None else _clean_content(v)

    @field_validator("tags", check_fields=False)
    @classmethod
    def _tags(cls, v: list[str] | None) -> list[str] | None:
        return None if v is None else clean_tags(v)


class CommunityPostCreate(_PostFields):
    """A new post. ``poll`` is refused until polls exist (D6);
    ``announcement`` / ``ama`` need a space moderator or admin (D5);
    ``is_anonymous`` only where the space allows it (D7)."""

    post_type: CommunityPostType = CommunityPostType.discussion
    title: str = Field(max_length=TITLE_MAX * 2)
    content: str = Field(max_length=CONTENT_MAX)
    # Pre-clean bound; the cleaned list is capped at TAGS_MAX.
    tags: list[str] = Field(default_factory=list, max_length=TAGS_MAX * 2)
    is_anonymous: bool = False


class CommunityPostUpdate(_PostFields):
    """Author edit. The type, space and anonymity of a post never change."""

    title: str | None = Field(default=None, max_length=TITLE_MAX * 2)
    content: str | None = Field(default=None, max_length=CONTENT_MAX)
    tags: list[str] | None = Field(default=None, max_length=TAGS_MAX * 2)


class CommunityAuthor(BaseModel):
    id: uuid.UUID
    display_name: str
    handle: str | None
    avatar_url: str | None
    avatar_initials: str | None
    primary_role: UserRole | None
    verified: bool = Field(description="The account passed identity verification.")


class CommunitySpaceRef(BaseModel):
    id: uuid.UUID
    slug: str
    name: str


class ScanIssueRead(BaseModel):
    rule: str
    severity: str = Field(description="critical = blocks publishing; warning = flagged only.")
    title: str
    message: str
    guidance: str


class CommunityPostRead(BaseModel):
    id: uuid.UUID
    space: CommunitySpaceRef
    post_type: CommunityPostType
    title: str
    content: str
    tags: list[str]
    is_anonymous: bool
    author: CommunityAuthor | None = Field(
        description="Null for anonymous posts, for every viewer including the author."
    )
    status: PostStatus
    helpful_votes: int
    comment_count: int
    has_accepted_answer: bool
    created_at: datetime
    edited_at: datetime | None
    is_mine: bool
    can_edit: bool
    viewer_helpful: bool = Field(description="The caller marked this post helpful.")
    viewer_bookmarked: bool = Field(description="The caller bookmarked this post.")
    is_pinned: bool = False
    is_locked: bool = Field(default=False, description="No new comments or edits.")
    viewer_can_moderate: bool = Field(
        default=False, description="The caller moderates this post's space (or is an admin)."
    )
    removed_reason: str | None = Field(
        default=None, description="Moderators only: why the post was hidden or removed."
    )
    open_reports: int | None = Field(
        default=None, description="Moderators only: open user reports on this post."
    )
    moderation_warnings: list[ScanIssueRead] = Field(
        default_factory=list,
        description="Only on create/update responses: warnings that flagged the post.",
    )


class FeedTab(enum.StrEnum):
    """D10 tabs."""

    for_you = "for_you"  # newest across every space the caller can see
    following = "following"  # newest in followed spaces
    unanswered = "unanswered"  # questions without an accepted answer
    trending = "trending"  # most helpful, last 7 days (D9)
    top = "top"  # most helpful, last 30 days
    reported = "reported"  # moderators/admins: posts with open reports (10d)


class CommunityFeedPage(BaseModel):
    items: list[CommunityPostRead]
    next_cursor: str | None = Field(description="Pass back as ?cursor= for the next page.")
    pinned: list[CommunityPostRead] = Field(
        default_factory=list,
        description="First page of a single-space feed only: that space's pinned posts.",
    )


class CommunityScanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="", max_length=TITLE_MAX * 2)
    content: str = Field(default="", max_length=CONTENT_MAX)


class CommunityScanRead(BaseModel):
    verdict: ScanVerdict
    issues: list[ScanIssueRead]


# ------------------------------------------------------------------ 10c comments


class CommunityCommentCreate(BaseModel):
    """A comment, or a reply when ``parent_id`` names a top-level comment of
    the same post (one reply level, D11)."""

    model_config = ConfigDict(extra="forbid")

    body: str = Field(max_length=COMMENT_MAX)
    parent_id: uuid.UUID | None = None
    is_anonymous: bool = False

    @field_validator("body")
    @classmethod
    def _body(cls, v: str) -> str:
        return _clean_content(v)


class CommunityCommentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    body: str = Field(max_length=COMMENT_MAX)

    @field_validator("body")
    @classmethod
    def _body(cls, v: str) -> str:
        return _clean_content(v)


class CommunityCommentRead(BaseModel):
    """A comment. A deleted comment stays as a placeholder (D11): ``is_deleted``
    true, and ``body`` / ``author`` / the expert label empty."""

    id: uuid.UUID
    post_id: uuid.UUID
    parent_id: uuid.UUID | None
    body: str | None
    is_deleted: bool
    status: PostStatus = Field(
        description="hidden / removed comments have no body or author for non-moderators."
    )
    removed_reason: str | None = Field(default=None, description="Moderators only.")
    is_anonymous: bool
    author: CommunityAuthor | None = Field(
        description="Null for anonymous or deleted comments, for every viewer."
    )
    is_expert: bool
    expert_label: str | None
    helpful_votes: int
    is_accepted: bool
    created_at: datetime
    edited_at: datetime | None
    is_mine: bool
    can_edit: bool
    viewer_helpful: bool
    reply_count: int = 0
    replies: list["CommunityCommentRead"] = Field(
        default_factory=list, description="Replies, oldest first (top-level comments only)."
    )
    moderation_warnings: list[ScanIssueRead] = Field(
        default_factory=list,
        description="Only on create/update responses: warnings that flagged the comment.",
    )


class CommunityCommentPage(BaseModel):
    items: list[CommunityCommentRead]
    next_cursor: str | None
    accepted: CommunityCommentRead | None = Field(
        default=None,
        description="First page only: the accepted answer, wherever it sits in the thread.",
    )


class CommunityAcceptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    comment_id: uuid.UUID


class CommunityReactionRead(BaseModel):
    target_type: str = Field(description="post or comment")
    target_id: uuid.UUID
    kind: ReactionKind
    reacted: bool = Field(description="The caller's reaction is now on.")
    helpful_votes: int | None = Field(
        description="The target's helpful count after the change (null for bookmarks, which "
        "are private)."
    )


# ------------------------------------------------------------------ 10d


def _clean_reason(v: str | None) -> str | None:
    return clean_text(v, REASON_MAX)


class CommunityModerationUpdate(BaseModel):
    """Hide, remove or restore (``published``) a post or comment. A reason is
    required to hide or remove; restoring clears it."""

    model_config = ConfigDict(extra="forbid")

    status: PostStatus
    reason: str | None = Field(default=None, max_length=REASON_MAX)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str | None) -> str | None:
        return _clean_reason(v)


class RestrictionKind(enum.StrEnum):
    mute = "mute"
    ban = "ban"


class CommunityRestrictionUpdate(BaseModel):
    """Mute (until a time) or ban a user in one space (D14)."""

    model_config = ConfigDict(extra="forbid")

    kind: RestrictionKind
    muted_until: datetime | None = Field(
        default=None, description="Required for a mute: a future time, at most 365 days ahead."
    )
    reason: str = Field(max_length=REASON_MAX)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        cleaned = _clean_reason(v)
        if cleaned is None:
            raise ValueError("a reason is required")
        return cleaned


class CommunityRestrictionRead(BaseModel):
    space_id: uuid.UUID
    user: CommunityAuthor
    restriction: str | None = Field(description="banned / muted, or null once lifted.")
    muted_until: datetime | None
    banned_at: datetime | None
    reason: str | None
    is_following: bool


class CommunityRestrictionPage(BaseModel):
    items: list[CommunityRestrictionRead]
    total: int
    limit: int
    offset: int


class CommunityReportCreate(BaseModel):
    """D13. ``severity`` and ``status`` are server-set, so they are not fields."""

    model_config = ConfigDict(extra="forbid")

    target_type: ModerationTarget
    target_id: uuid.UUID
    category: ReportCategory
    description: str | None = Field(default=None, max_length=REPORT_DESCRIPTION_MAX)

    @field_validator("description")
    @classmethod
    def _description(cls, v: str | None) -> str | None:
        return clean_text(v, REPORT_DESCRIPTION_MAX)


class CommunityReportTarget(BaseModel):
    """What a moderator needs to judge the report without another request.
    An anonymous author stays masked here too (D7)."""

    type: ModerationTarget
    id: uuid.UUID
    post_id: uuid.UUID
    title: str | None = Field(description="The post title (the parent post's, for comments).")
    excerpt: str | None = Field(description="Up to 280 characters; null once deleted.")
    author: CommunityAuthor | None
    is_anonymous: bool
    status: PostStatus
    is_deleted: bool


class CommunityReportRead(BaseModel):
    id: uuid.UUID
    space: CommunitySpaceRef
    category: ReportCategory
    severity: ReportSeverity
    status: ReportStatus
    description: str | None
    created_at: datetime
    resolved_at: datetime | None
    target: CommunityReportTarget
    reporter: CommunityAuthor | None = Field(
        default=None, description="Moderators only; null once the account is deleted."
    )


class CommunityReportPage(BaseModel):
    items: list[CommunityReportRead]
    next_cursor: str | None


class TargetAction(enum.StrEnum):
    hide = "hide"
    remove = "remove"


class CommunityReportResolve(BaseModel):
    """Close a report. It closes every open report on the same target; with
    ``target_action`` the target is hidden or removed in the same step."""

    model_config = ConfigDict(extra="forbid")

    status: ReportStatus
    target_action: TargetAction | None = None
    reason: str | None = Field(default=None, max_length=REASON_MAX)

    @field_validator("status")
    @classmethod
    def _closed(cls, v: ReportStatus) -> ReportStatus:
        if v == ReportStatus.open:
            raise ValueError("must be actioned or dismissed")
        return v

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str | None) -> str | None:
        return _clean_reason(v)


class CommunityRevealRequest(BaseModel):
    """D7: why an admin needs an anonymous author's identity (audited)."""

    model_config = ConfigDict(extra="forbid")

    reason: str = Field(max_length=REASON_MAX)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        cleaned = _clean_reason(v)
        if cleaned is None:
            raise ValueError("a reason is required")
        return cleaned


# ------------------------------------------------------------------ 10e


class _AmaFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, max_length=AMA_TITLE_MAX)
    host_user_id: uuid.UUID | None = None
    host_title: str | None = Field(default=None, max_length=HOST_TITLE_MAX)
    topic: str | None = Field(default=None, max_length=AMA_TOPIC_MAX)
    starts_at: datetime | None = None
    ends_at: datetime | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = clean_text(v, AMA_TITLE_MAX)
        if cleaned is None:
            raise ValueError("must not be blank")
        return cleaned

    @field_validator("host_title")
    @classmethod
    def _host_title(cls, v: str | None) -> str | None:
        return clean_text(v, HOST_TITLE_MAX)

    @field_validator("topic")
    @classmethod
    def _topic(cls, v: str | None) -> str | None:
        return clean_text(v, AMA_TOPIC_MAX)

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _aware(cls, v: datetime | None) -> datetime | None:
        if v is not None and v.tzinfo is None:
            raise ValueError("must include a timezone offset")
        return v


class CommunityAmaCreate(_AmaFields):
    """D15: platform admins schedule AMAs. ``attendee_count`` and
    ``cancelled_at`` are server-owned, so they are not fields."""

    title: str = Field(max_length=AMA_TITLE_MAX)
    host_user_id: uuid.UUID
    starts_at: datetime
    ends_at: datetime


class CommunityAmaUpdate(_AmaFields):
    """Partial update; ``host_title`` / ``topic`` accept null to clear."""


class CommunityAmaRead(BaseModel):
    id: uuid.UUID
    title: str
    topic: str | None
    host: CommunityAuthor | None = Field(description="Null once the host's account is gone.")
    host_title: str | None
    starts_at: datetime
    ends_at: datetime
    attendee_count: int
    is_cancelled: bool
    is_live: bool = Field(description="Started and not yet ended (and not cancelled).")
    has_ended: bool
    viewer_rsvped: bool
    can_rsvp: bool = Field(description="The caller can RSVP now (not ended, not cancelled).")
    created_at: datetime
    updated_at: datetime


class AmaWhen(enum.StrEnum):
    upcoming = "upcoming"  # not ended yet (live ones included), soonest first
    past = "past"  # ended, most recent first
    mine = "mine"  # the caller's RSVPs that have not ended, soonest first


class CommunityAmaPage(BaseModel):
    items: list[CommunityAmaRead]
    next_cursor: str | None
