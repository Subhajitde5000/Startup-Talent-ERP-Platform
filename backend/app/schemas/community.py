"""Community schemas (Step 10a-10d): strict inputs, author-safe reads.

Server-owned fields (status, counters, pin/lock timestamps, accepted
answer, expert label, ``author_id``) never appear in an input schema;
every input forbids extra keys, so sending one is a 422.

Anonymous content never carries the author: ``author`` AND ``author_role``
are both null in every read (the role alone could narrow the author down
inside a small lounge — plan decision 1).
"""

import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.community import PostType, SpaceCategory, SpaceRole
from app.models.moderation import ScanVerdict
from app.models.startup import StartupStage
from app.models.user import UserRole
from app.schemas.common import clean_text

TITLE_MIN = 3
TITLE_MAX = 300
CONTENT_MAX = 10_000
COMMENT_MAX = 5_000
TAGS_MAX = 5
TAG_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$")
RULES_MAX = 10
RULE_MAX_LEN = 300
MAX_LINKS = 5
MAX_MENTIONS = 10
# 10f polls (plan D1): matches the compose modal (2-6 options).
POLL_OPTIONS_MIN = 2
POLL_OPTIONS_MAX = 6
POLL_LABEL_MAX = 140

_LINK_RE = re.compile(r"https?://", re.IGNORECASE)
_MENTION_RE = re.compile(r"(?<![\w.])@[A-Za-z0-9_]{2,}")

# Reaction kinds a member may toggle through /reactions/{kind}; bookmark
# has its own endpoints and the bookmarks list.
VoteKind = Literal["helpful", "insightful", "celebrate"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _check_name(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) < 3:
        raise ValueError("must be at least 3 characters")
    return cleaned


def _check_rules(rules: list[str]) -> list[str]:
    cleaned = [rule.strip() for rule in rules if rule.strip()]
    if any(len(rule) > RULE_MAX_LEN for rule in cleaned):
        raise ValueError(f"each rule must be at most {RULE_MAX_LEN} characters")
    return cleaned


def _check_unique(values: list) -> list:
    if len(set(values)) != len(values):
        raise ValueError("values must be unique")
    return values


def _check_title(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) < TITLE_MIN:
        raise ValueError(f"must be at least {TITLE_MIN} characters")
    return cleaned


def _check_tags(tags: list[str]) -> list[str]:
    cleaned: list[str] = []
    for tag in tags:
        tag = tag.strip()
        if not TAG_PATTERN.match(tag):
            raise ValueError(
                "each tag must be 1-30 characters: letters, digits, '-' or '_', "
                "starting with a letter or digit"
            )
        if tag.lower() not in {t.lower() for t in cleaned}:
            cleaned.append(tag)
    return cleaned


def _check_body(value: str, max_len: int, *, min_len: int = 1) -> str:
    cleaned = value.strip()
    if len(cleaned) < min_len:
        raise ValueError(f"must be at least {min_len} characters")
    if len(cleaned) > max_len:
        raise ValueError(f"must be at most {max_len} characters")
    if len(_LINK_RE.findall(cleaned)) > MAX_LINKS:
        raise ValueError(f"at most {MAX_LINKS} links are allowed")
    if len(_MENTION_RE.findall(cleaned)) > MAX_MENTIONS:
        raise ValueError(f"at most {MAX_MENTIONS} mentions are allowed")
    return cleaned


# ------------------------------------------------------------ space inputs


class SpaceCreate(_Strict):
    """Admin console only. ``allowed_roles`` empty = every role."""

    slug: str = Field(min_length=3, max_length=80, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    name: str = Field(min_length=3, max_length=120)
    category: SpaceCategory = SpaceCategory.discussion
    description: str | None = Field(default=None, max_length=2000)
    rules: list[str] = Field(default_factory=list, max_length=RULES_MAX)
    audience: str | None = Field(default=None, max_length=120)
    allowed_roles: list[UserRole] = Field(default_factory=list)
    allowed_post_types: list[PostType] = Field(min_length=1)
    anonymous_allowed: bool = False
    icon: str | None = Field(default=None, max_length=40)
    display_order: int = Field(default=0, ge=0, le=32_000)

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        return _check_name(value)

    @field_validator("description", "audience", "icon")
    @classmethod
    def _texts(cls, value: str | None) -> str | None:
        return clean_text(value, 2000)

    @field_validator("rules")
    @classmethod
    def _rules(cls, value: list[str]) -> list[str]:
        return _check_rules(value)

    @field_validator("allowed_roles", "allowed_post_types")
    @classmethod
    def _unique(cls, value: list) -> list:
        return _check_unique(value)


class SpaceUpdate(_Strict):
    """Admin console only; the slug is fixed after creation. At least one
    field must be given. ``is_archived`` archives or restores."""

    name: str | None = Field(default=None, min_length=3, max_length=120)
    category: SpaceCategory | None = None
    description: str | None = Field(default=None, max_length=2000)
    rules: list[str] | None = Field(default=None, max_length=RULES_MAX)
    audience: str | None = Field(default=None, max_length=120)
    allowed_roles: list[UserRole] | None = None
    allowed_post_types: list[PostType] | None = Field(default=None, min_length=1)
    anonymous_allowed: bool | None = None
    icon: str | None = Field(default=None, max_length=40)
    display_order: int | None = Field(default=None, ge=0, le=32_000)
    is_archived: bool | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return None if value is None else _check_name(value)

    @field_validator("description", "audience", "icon")
    @classmethod
    def _texts(cls, value: str | None) -> str | None:
        return clean_text(value, 2000)

    @field_validator("rules")
    @classmethod
    def _rules(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else _check_rules(value)

    @field_validator("allowed_roles", "allowed_post_types")
    @classmethod
    def _unique(cls, value: list | None) -> list | None:
        return None if value is None else _check_unique(value)

    @model_validator(mode="after")
    def _something(self) -> "SpaceUpdate":
        if not self.model_fields_set:
            raise ValueError("Give at least one field to change.")
        return self


class SpaceMemberRoleSet(_Strict):
    """Admin console: make a user member, moderator or host of a space.
    ``member`` demotes a moderator/host back to a plain member."""

    role_in_space: SpaceRole


# ------------------------------------------------------- post/comment inputs


class PollCreate(_Strict):
    """10f (plan D1): 2-6 unique options; ``closes_at`` optional (the
    service defaults it to +7 days and caps it at +30 days)."""

    options: list[str] = Field(min_length=POLL_OPTIONS_MIN, max_length=POLL_OPTIONS_MAX)
    closes_at: datetime | None = None

    @field_validator("options")
    @classmethod
    def _options(cls, value: list[str]) -> list[str]:
        cleaned = []
        for label in value:
            label = label.strip()
            if not 1 <= len(label) <= POLL_LABEL_MAX:
                raise ValueError(f"each option must be 1-{POLL_LABEL_MAX} characters")
            cleaned.append(label)
        if len({label.casefold() for label in cleaned}) != len(cleaned):
            raise ValueError("options must be unique")
        return cleaned


class PostCreate(_Strict):
    space_id: uuid.UUID
    author_role: UserRole
    post_type: PostType
    title: str = Field(min_length=TITLE_MIN, max_length=TITLE_MAX)
    content: str = Field(min_length=1, max_length=CONTENT_MAX)
    tags: list[str] = Field(default_factory=list, max_length=TAGS_MAX)
    stage_badge: StartupStage | None = None
    is_anonymous: bool = False
    is_draft: bool = False
    # 10f: required for poll posts, forbidden for every other type.
    poll: PollCreate | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        return _check_title(value)

    @field_validator("content")
    @classmethod
    def _content(cls, value: str) -> str:
        return _check_body(value, CONTENT_MAX)

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str]) -> list[str]:
        return _check_tags(value)

    @model_validator(mode="after")
    def _poll_matches_type(self) -> "PostCreate":
        if self.post_type == PostType.poll and self.poll is None:
            raise ValueError("A poll post needs a poll with options.")
        if self.post_type != PostType.poll and self.poll is not None:
            raise ValueError("Only poll posts can carry a poll.")
        return self


class PostUpdate(_Strict):
    """Author-only edit inside the edit window. ``stage_badge: null``
    clears the badge; everything else keeps its value when omitted."""

    title: str | None = Field(default=None, min_length=TITLE_MIN, max_length=TITLE_MAX)
    content: str | None = Field(default=None, min_length=1, max_length=CONTENT_MAX)
    tags: list[str] | None = Field(default=None, max_length=TAGS_MAX)
    stage_badge: StartupStage | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, value: str | None) -> str | None:
        return None if value is None else _check_title(value)

    @field_validator("content")
    @classmethod
    def _content(cls, value: str | None) -> str | None:
        return None if value is None else _check_body(value, CONTENT_MAX)

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else _check_tags(value)

    @model_validator(mode="after")
    def _something(self) -> "PostUpdate":
        if not self.model_fields_set:
            raise ValueError("Give at least one field to change.")
        return self


class CommentCreate(_Strict):
    author_role: UserRole
    body: str = Field(min_length=1, max_length=COMMENT_MAX)
    parent_id: uuid.UUID | None = None
    is_anonymous: bool = False

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _check_body(value, COMMENT_MAX)


class CommentUpdate(_Strict):
    body: str = Field(min_length=1, max_length=COMMENT_MAX)

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        return _check_body(value, COMMENT_MAX)


class AcceptAnswer(_Strict):
    comment_id: uuid.UUID


# ----------------------------------------------------------------- reads


class AuthorRead(BaseModel):
    """Public author card. Never built for anonymous content."""

    id: uuid.UUID
    display_name: str
    handle: str | None
    avatar_url: str | None
    avatar_initials: str | None
    verified: bool
    # Profile headline ("CEO @ SaaSify"); the author writes it in profile
    # edit (Step 3). Shown under names on posts and comments.
    headline: str | None


class SpaceRead(BaseModel):
    id: uuid.UUID
    slug: str
    name: str
    category: SpaceCategory
    description: str | None
    rules: list[str]
    audience: str | None
    allowed_roles: list[UserRole]
    allowed_post_types: list[PostType]
    anonymous_allowed: bool
    icon: str | None
    member_count: int
    display_order: int
    is_lounge: bool
    is_joined: bool
    my_role_in_space: SpaceRole | None
    created_at: datetime


class SpaceListOut(BaseModel):
    items: list[SpaceRead]


class AdminSpaceRead(BaseModel):
    id: uuid.UUID
    slug: str
    name: str
    category: SpaceCategory
    description: str | None
    rules: list[str]
    audience: str | None
    allowed_roles: list[UserRole]
    allowed_post_types: list[PostType]
    anonymous_allowed: bool
    icon: str | None
    member_count: int
    display_order: int
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class AdminSpaceListOut(BaseModel):
    items: list[AdminSpaceRead]


class SpaceModeratorRead(BaseModel):
    user: AuthorRead
    role_in_space: SpaceRole


class SpaceModeratorsOut(BaseModel):
    items: list[SpaceModeratorRead]


class PollVoteIn(_Strict):
    option_id: uuid.UUID


class PollOptionRead(BaseModel):
    """``vote_count`` is null until the results are visible to the caller
    (after voting, after close, author or space moderator — plan D1)."""

    id: uuid.UUID
    label: str
    display_order: int
    vote_count: int | None


class PollRead(BaseModel):
    post_id: uuid.UUID
    closes_at: datetime | None
    is_closed: bool
    results_visible: bool
    total_votes: int | None
    my_option_id: uuid.UUID | None
    options: list[PollOptionRead]


class PostRead(BaseModel):
    id: uuid.UUID
    space_id: uuid.UUID
    space_slug: str
    space_name: str
    post_type: PostType
    title: str
    content: str
    tags: list[str]
    stage_badge: StartupStage | None
    status: str
    is_anonymous: bool
    author: AuthorRead | None
    author_role: UserRole | None
    helpful_votes: int
    comment_count: int
    accepted_comment_id: uuid.UUID | None
    is_pinned: bool
    is_locked: bool
    created_at: datetime
    updated_at: datetime
    can_edit: bool
    # 10d viewer state: reactions by the caller and the bookmark flag.
    my_reactions: list[VoteKind] = Field(default_factory=list)
    is_bookmarked: bool = False
    # Topic discussion room membership (discussion posts).
    participant_count: int = 0
    is_joined: bool = False
    # 10f: present on poll posts only.
    poll: PollRead | None = None
    # 10h (plan D5): filled only for the author of a removed post and for
    # moderation responses; everyone else gets a 404 before this point.
    removed_reason: str | None = None


class CommentRead(BaseModel):
    id: uuid.UUID
    post_id: uuid.UUID
    parent_id: uuid.UUID | None
    # 10h: visible statuses are published/flagged; hidden/removed rows
    # only ever reach moderators (and never reach the public lists).
    status: str = "published"
    is_anonymous: bool
    author: AuthorRead | None
    author_role: UserRole | None
    body: str
    helpful_votes: int
    is_accepted: bool
    expert_label: str | None
    is_expert: bool
    created_at: datetime
    updated_at: datetime
    can_edit: bool
    my_reactions: list[VoteKind] = Field(default_factory=list)


class CommentPage(BaseModel):
    items: list[CommentRead]
    next_cursor: str | None
    has_more: bool


class BookmarkRead(BaseModel):
    """One bookmarked post, trimmed for the bookmarks list."""

    post_id: uuid.UUID
    space_id: uuid.UUID
    space_slug: str
    space_name: str
    post_type: PostType
    title: str
    tags: list[str]
    is_anonymous: bool
    author: AuthorRead | None
    author_role: UserRole | None
    helpful_votes: int
    comment_count: int
    post_created_at: datetime
    bookmarked_at: datetime


class BookmarkPage(BaseModel):
    items: list[BookmarkRead]
    next_cursor: str | None
    has_more: bool


class ParticipantRead(BaseModel):
    user: AuthorRead
    joined_at: datetime


class ParticipantPage(BaseModel):
    items: list[ParticipantRead]
    next_cursor: str | None
    has_more: bool


class CommunityNotificationRead(BaseModel):
    id: uuid.UUID
    post_id: uuid.UUID
    comment_id: uuid.UUID | None = None
    kind: str
    title: str
    body: str
    unread: bool
    created_at: datetime


class CommunityNotificationPage(BaseModel):
    items: list[CommunityNotificationRead]
    unread_count: int
    next_cursor: str | None
    has_more: bool


# ------------------------------------------------------------- 10e feed

FeedTab = Literal["for-you", "following", "joined", "unanswered", "top"]


class FeedPage(BaseModel):
    """Cursor-paginated feed. ``pinned`` is filled only in single-space
    view (plan D6); pinned posts stay out of the cursor stream there."""

    items: list[PostRead]
    next_cursor: str | None
    has_more: bool
    pinned: list[PostRead] = Field(default_factory=list)


class TrendingTagRead(BaseModel):
    tag: str
    count: int


class TrendingTagsOut(BaseModel):
    """Tag counts over visible posts of the last ``window_days`` days
    (bounded scan, documented in the service — plan D2)."""

    items: list[TrendingTagRead]
    window_days: int


class MyCommunityStatsOut(BaseModel):
    """Contribution counters of the signed-in member (sidebar card).

    Counts cover visible (published/flagged), not-deleted content only,
    so hidden or removed contributions never inflate the numbers.
    """

    helpful_votes_received: int
    accepted_answers: int


# ------------------------------------------------------- 10g compose scan


class ScanRequest(_Strict):
    """Compose-preview scan input. Nothing is stored (plan D3)."""

    title: str | None = Field(default=None, max_length=TITLE_MAX)
    content: str = Field(min_length=1, max_length=CONTENT_MAX)


class ScanIssueRead(BaseModel):
    rule_id: str
    severity: Literal["critical", "warning"]
    title: str
    message: str
    guidance: str


class ScanResultRead(BaseModel):
    verdict: ScanVerdict
    risk_score: int
    issues: list[ScanIssueRead]


# -------------------------------------------------------- 10h moderation


class ModerationRemoveRequest(_Strict):
    """Removal always carries a reason the author can read (plan D5)."""

    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 3:
            raise ValueError("must be at least 3 characters")
        return value


class ReportedTargetRead(BaseModel):
    """Snapshot of the reported post/comment for the moderation queue.
    Anonymous authors stay masked here too (plan decision 1)."""

    target_type: Literal["post", "comment"]
    target_id: uuid.UUID
    space_id: uuid.UUID
    space_slug: str
    post_id: uuid.UUID
    title: str | None
    excerpt: str
    status: str
    is_anonymous: bool
    author: AuthorRead | None
    author_role: UserRole | None
    created_at: datetime


class ReportedItemRead(BaseModel):
    """One open report in the moderator queue (reporter stays private)."""

    report_id: uuid.UUID
    category: str
    description: str
    created_at: datetime
    target: ReportedTargetRead


class ReportedPage(BaseModel):
    items: list[ReportedItemRead]
    next_cursor: str | None
    has_more: bool


# ------------------------------------------------------------- 10i AMAs

AMA_TITLE_MIN = 3
AMA_TITLE_MAX = 200
AMA_TOPIC_MAX = 2000


class AmaCreate(_Strict):
    """Verified mentors/investors (and platform admins) only. Status,
    host and attendee count are server-owned."""

    title: str = Field(min_length=AMA_TITLE_MIN, max_length=AMA_TITLE_MAX)
    topic: str | None = Field(default=None, max_length=AMA_TOPIC_MAX)
    starts_at: datetime
    ends_at: datetime | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _check_title(v)

    @field_validator("topic")
    @classmethod
    def _topic(cls, v: str | None) -> str | None:
        return clean_text(v, AMA_TOPIC_MAX)

    @model_validator(mode="after")
    def _times(self) -> "AmaCreate":
        if self.ends_at is not None and self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        return self


class AmaUpdate(_Strict):
    """Host or platform admin; only before the AMA starts."""

    title: str | None = Field(default=None, min_length=AMA_TITLE_MIN, max_length=AMA_TITLE_MAX)
    topic: str | None = Field(default=None, max_length=AMA_TOPIC_MAX)
    starts_at: datetime | None = None
    ends_at: datetime | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        return None if v is None else _check_title(v)

    @field_validator("topic")
    @classmethod
    def _topic(cls, v: str | None) -> str | None:
        return clean_text(v, AMA_TOPIC_MAX)


class AmaRead(BaseModel):
    id: uuid.UUID
    title: str
    topic: str | None
    host: AuthorRead | None
    starts_at: datetime
    ends_at: datetime | None
    attendee_count: int
    status: str
    # Whether the caller has RSVPed (never trusted from the client).
    my_rsvp: bool
    is_host: bool
    created_at: datetime


class AmaPage(BaseModel):
    items: list[AmaRead]
    next_cursor: str | None
    has_more: bool

# ------------------------------------------------- community user profile


class CommunityProfileRead(BaseModel):
    """Public community profile card plus the viewer's follow state.

    ``post_count`` counts only what the viewer may see: for the owner
    every non-deleted post of theirs; for everyone else only visible,
    non-anonymous posts in spaces the viewer's roles may enter.
    """

    user: AuthorRead
    joined_at: datetime
    post_count: int
    follower_count: int
    following_count: int
    is_me: bool
    is_following: bool
    follows_me: bool


class FollowRead(BaseModel):
    """One row of a followers/following list."""

    user: AuthorRead
    followed_at: datetime
    # Viewer state for follow-back buttons; never trusted from a client.
    is_following: bool
    is_me: bool


class FollowPage(BaseModel):
    items: list[FollowRead]
    next_cursor: str | None
    has_more: bool


class ProfilePostPage(BaseModel):
    items: list[PostRead]
    next_cursor: str | None
    has_more: bool
