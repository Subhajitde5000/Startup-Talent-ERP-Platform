"""Community models (Step 10; schema.sql section 11 "COMMUNITY").

10a adds spaces and space membership. Deviations from schema.sql, all
approved in the Step 10 plan:

1. ``community_spaces.category`` holds ``open`` / ``lounge`` (D1). The
   schema.sql values (discussion/question/...) repeated
   ``allowed_post_types``; the frontend groups spaces as open topic spaces
   versus role lounges.
2. ``rules``, ``allowed_roles`` and ``allowed_post_types`` are JSON lists,
   the repo convention for list columns (5a precedent) so the SQLite test
   suite runs. Spaces are a small admin-curated table, so nothing filters
   on these columns in SQL; the schemas validate every element.
   ``allowed_roles`` empty means every role.
3. ``allowed_post_types`` uses the D5 vocabulary (``CommunityPostType``):
   schema.sql's ``showcase`` is renamed ``milestone`` (the frontend word)
   and ``looking_for`` / ``resource`` are added.
4. ``slug`` is VARCHAR with a ``lower(slug)`` unique index instead of
   citext (the ``organizations.slug`` precedent).
5. ``community_space_members.role_in_space`` is ``member`` / ``moderator``
   only (D2: nothing uses ``host``) and the table gains ``updated_at``
   (AGENTS.md section 6). The mute/ban columns arrive with 10d.

10b adds posts, their tags and pre-publication scan records. Deviations
from schema.sql (D3, D7–D9):

6. ``community_posts.status`` is ``published`` / ``hidden`` / ``removed``:
   there are no drafts, and a scan warning is a ``moderation_scans`` row,
   not a post status (D8). ``hidden`` / ``removed`` are set in 10d.
7. ``author_id`` is always stored, also for anonymous posts (D7); masking
   happens when the post is read.
8. Tags live in ``community_post_tags`` (D3) instead of a ``text[]`` with a
   GIN index; they are stored lower-case, so tag filters are exact matches,
   with a ``position`` so they read back in the author's order.
9. ``stage_badge``, ``pinned_at``, ``locked_at`` and ``removed_reason`` are
   not created here: the moderation columns arrive with 10d and the stage
   badge is an open item (it would be copied from an org the author belongs
   to, which needs a decision). ``edited_at`` is added because
   ``updated_at`` also moves when a counter changes.
10. ``accepted_comment_id`` is created now (so the "unanswered" feed keeps
    one definition); its foreign key is added with the comments table in
    10c, as schema.sql itself does with an ALTER.
11. ``moderation_scans``: ``target_id`` is nullable (a blocked post never
    exists), ``actor_id`` and ``space_id`` are added (who tried, and which
    space's moderators may see it in 10d), ``risk_score`` is dropped (the
    rules engine has no score and the platform shows no made-up numbers)
    and ``updated_at`` is added (AGENTS.md section 6).
12. The schema.sql trending index ``(space_id, helpful_votes)`` and the
    full-text index are not created: trending/top read a recent
    ``created_at`` window (D9) and search is Step 13.

10c adds comments and reactions (D11, D12):

13. Acceptance lives only in ``community_posts.accepted_comment_id`` (now a
    real foreign key). schema.sql also had ``community_comments.is_accepted``
    plus a unique index; two copies of one fact can disagree, so the column
    is dropped and ``is_accepted`` is derived when reading.
14. Comments get ``edited_at`` (as posts) and the 10b post statuses.
    ``is_expert`` / ``expert_label`` are server-set from a verified mentor
    profile when the comment is written (D11), never on anonymous comments.
15. ``community_reactions.kind`` is ``helpful`` / ``bookmark`` (D12);
    bookmarks are for posts only (CHECK). Uniqueness is two partial unique
    indexes (per post, per comment) instead of a ``COALESCE`` expression
    index; the table gains ``updated_at``.

10d adds reports and moderation (D10, D13, D14):

16. ``user_reports`` is created here for community targets (``post`` /
    ``comment``); 15e widens ``target_type`` and adds ``moderation_cases``
    with the ``case_id`` link. Statuses are ``open`` / ``actioned`` /
    ``dismissed`` (D13) instead of the case workflow values, ``severity`` is
    server-set from the category, and the table gains ``space_id`` (so a
    space moderator sees only their space's reports) and ``resolved_by``.
    One report per reporter and target (unique index).
17. Posts gain ``pinned_at``, ``locked_at`` and ``removed_reason`` (as in
    schema.sql) and comments gain ``removed_reason``.
18. Mute and ban live on ``community_space_members`` (D14):
    ``muted_until``, ``banned_at`` and ``restriction_reason``. Because a ban
    must survive an unfollow, the row also gains ``is_following``: leaving
    a space while restricted keeps the row and clears the flag, and
    ``member_count`` counts following rows only.

10e adds AMAs and RSVPs (D15):

19. ``community_amas`` gains ``host_title`` (the tagline the frontend shows
    under the host's name, e.g. "Ex-Google Staff Eng"), ``cancelled_at``
    (an admin cancels instead of deleting, so people who RSVP'd still see
    what happened). Admin changes are audited in ``activity_events``.
    ``ends_at`` is NOT NULL (schema.sql allows null): "upcoming" means "not
    ended yet" and the calendar link needs an end, so the API requires it.
    CHECKs keep ``ends_at > starts_at`` and ``attendee_count >= 0``.
20. ``attendee_count`` is the number of RSVP rows, changed only by atomic
    UPDATEs in the RSVP transaction (D15); it is never client-writable.
21. ``community_rsvps`` gains an index on ``user_id`` ("my RSVPs") and keeps
    the schema.sql primary key ``(ama_id, user_id)``.

Joining a space means FOLLOWING it (D4): it drives the "Following" feed
and ``member_count``. Access is decided by ``allowed_roles`` alone.
"""

import enum
import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class SpaceCategory(enum.StrEnum):
    open = "open"
    lounge = "lounge"


class SpaceRole(enum.StrEnum):
    member = "member"
    moderator = "moderator"


class PostStatus(enum.StrEnum):
    published = "published"
    hidden = "hidden"
    removed = "removed"


class ScanVerdict(enum.StrEnum):
    allow = "allow"
    flag = "flag"
    block = "block"


class ReactionKind(enum.StrEnum):
    helpful = "helpful"
    bookmark = "bookmark"


class ReportCategory(enum.StrEnum):
    """D13: the five categories of the frontend report dialog."""

    unsolicited_fundraising = "unsolicited_fundraising"
    pii_harvesting = "pii_harvesting"
    upfront_fee_scam = "upfront_fee_scam"
    spam_commercial = "spam_commercial"
    harassment_abuse = "harassment_abuse"


class ReportSeverity(enum.StrEnum):
    info = "info"
    low = "low"
    medium = "medium"
    high = "high"
    critical = "critical"


class ReportStatus(enum.StrEnum):
    open = "open"
    actioned = "actioned"
    dismissed = "dismissed"


class ModerationTarget(enum.StrEnum):
    post = "post"
    comment = "comment"


class CommunityPostType(enum.StrEnum):
    """Post types (D5). ``announcement`` and ``ama`` are moderator-only and
    ``poll`` stays unpostable until polls are built (D6); both rules are
    enforced where posts are created (10b)."""

    question = "question"
    discussion = "discussion"
    poll = "poll"
    milestone = "milestone"
    looking_for = "looking_for"
    resource = "resource"
    announcement = "announcement"
    ama = "ama"


SLUG_MAX = 80
NAME_MIN = 2
NAME_MAX = 120
DESCRIPTION_MAX = 1000
AUDIENCE_MAX = 200
RULES_MAX = 10
RULE_MAX = 300
ICON_MAX = 40
TITLE_MIN = 3
TITLE_MAX = 300
CONTENT_MAX = 20000
TAG_MAX = 40
TAGS_MAX = 5
COMMENT_MAX = 10000
EXPERT_LABEL_MAX = 120
REASON_MAX = 500
REPORT_DESCRIPTION_MAX = 1000
AMA_TITLE_MAX = 200
AMA_TOPIC_MAX = 1000
HOST_TITLE_MAX = 120


class CommunitySpace(Base):
    """A discussion space with role-based access and allowed post types."""

    __tablename__ = "community_spaces"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    slug: Mapped[str] = mapped_column(String(SLUG_MAX), nullable=False)
    name: Mapped[str] = mapped_column(String(NAME_MAX), nullable=False)
    category: Mapped[SpaceCategory] = mapped_column(
        String(8), nullable=False, default=SpaceCategory.open, server_default="open"
    )
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    rules: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    audience: Mapped[str | None] = mapped_column(String(AUDIENCE_MAX), nullable=True)
    allowed_roles: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    allowed_post_types: Mapped[list[str]] = mapped_column(
        JSON,
        nullable=False,
        default=lambda: ["discussion"],
        server_default=text("'[\"discussion\"]'"),
    )
    anonymous_allowed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    icon: Mapped[str | None] = mapped_column(String(ICON_MAX), nullable=True)
    # Server-maintained follower counter; changed only by atomic UPDATEs in
    # the same transaction as the membership row.
    member_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    display_order: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint("category IN ('open','lounge')", name="community_spaces_category_valid"),
        CheckConstraint("member_count >= 0", name="community_spaces_member_count_check"),
        CheckConstraint(
            f"length(trim(name)) BETWEEN {NAME_MIN} AND {NAME_MAX}",
            name="community_spaces_name_check",
        ),
        CheckConstraint("length(slug) BETWEEN 2 AND 80", name="community_spaces_slug_check"),
        Index("community_spaces_slug_key", func.lower(slug), unique=True),
        # The space list is ordered by display_order and skips archived rows.
        Index(
            "community_spaces_order_idx",
            "display_order",
            sqlite_where=text("NOT is_archived"),
            postgresql_where=text("NOT is_archived"),
        ),
    )


class CommunitySpaceMember(Base):
    """A user following a space; ``moderator`` rows can moderate it (10d)."""

    __tablename__ = "community_space_members"

    space_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_spaces.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    role_in_space: Mapped[SpaceRole] = mapped_column(
        String(16), nullable=False, default=SpaceRole.member, server_default="member"
    )
    joined_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # 10d: following is separate from the row, which also holds restrictions.
    is_following: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    muted_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    banned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    restriction_reason: Mapped[str | None] = mapped_column(String(REASON_MAX), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "role_in_space IN ('member','moderator')", name="community_space_members_role_valid"
        ),
        # "Spaces I follow" and moderator lookups go by user.
        Index("community_space_members_user_idx", "user_id"),
        CheckConstraint(
            "role_in_space = 'member' OR is_following",
            name="community_space_members_moderator_follows",
        ),
    )


_LIVE_POST = "status = 'published' AND deleted_at IS NULL"


class CommunityPost(Base):
    """A post in a space. Counters are server-maintained (10c)."""

    __tablename__ = "community_posts"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    space_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_spaces.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Stored even when ``is_anonymous`` (D7); SET NULL when the account goes.
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    post_type: Mapped[CommunityPostType] = mapped_column(
        String(16), nullable=False, default=CommunityPostType.discussion
    )
    title: Mapped[str] = mapped_column(String(TITLE_MAX), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[PostStatus] = mapped_column(
        String(16), nullable=False, default=PostStatus.published, server_default="published"
    )
    helpful_votes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    comment_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # The single source of truth for the accepted answer (10c).
    accepted_comment_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey(
            "community_comments.id",
            ondelete="SET NULL",
            use_alter=True,
            name="community_posts_accepted_comment_fk",
        ),
        nullable=True,
    )
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # 10d moderation.
    pinned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    removed_reason: Mapped[str | None] = mapped_column(String(REASON_MAX), nullable=True)
    # Python-side default as well, so keyset cursors compare equal values on
    # SQLite (its CURRENT_TIMESTAMP has no fractional seconds).
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint(
            "post_type IN ('question','discussion','poll','milestone','looking_for',"
            "'resource','announcement','ama')",
            name="community_posts_type_valid",
        ),
        CheckConstraint(
            "status IN ('published','hidden','removed')", name="community_posts_status_valid"
        ),
        CheckConstraint(
            f"length(trim(title)) BETWEEN {TITLE_MIN} AND {TITLE_MAX}",
            name="community_posts_title_check",
        ),
        CheckConstraint(
            f"length(trim(content)) BETWEEN 1 AND {CONTENT_MAX}",
            name="community_posts_content_check",
        ),
        CheckConstraint("helpful_votes >= 0", name="community_posts_helpful_votes_check"),
        CheckConstraint("comment_count >= 0", name="community_posts_comment_count_check"),
        # Feed in one space (newest first, keyset on (created_at, id)).
        Index(
            "community_posts_feed_idx",
            "space_id",
            "created_at",
            "id",
            postgresql_where=text(_LIVE_POST),
            sqlite_where=text(_LIVE_POST),
        ),
        # Feeds across spaces (for-you, following, trending/top windows).
        Index(
            "community_posts_latest_idx",
            "created_at",
            "id",
            postgresql_where=text(_LIVE_POST),
            sqlite_where=text(_LIVE_POST),
        ),
        # 10d: a space's pinned posts (first feed page, the pin cap).
        Index(
            "community_posts_pinned_idx",
            "space_id",
            "pinned_at",
            postgresql_where=text("pinned_at IS NOT NULL"),
            sqlite_where=text("pinned_at IS NOT NULL"),
        ),
    )


class CommunityPostTag(Base):
    """One lower-case tag on a post (D3: at most 5 per post)."""

    __tablename__ = "community_post_tags"

    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    tag: Mapped[str] = mapped_column(String(TAG_MAX), primary_key=True)
    # Display order as the author typed them (0-based).
    position: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            f"length(tag) BETWEEN 1 AND {TAG_MAX}", name="community_post_tags_tag_check"
        ),
        CheckConstraint("tag = lower(tag)", name="community_post_tags_lower_check"),
        CheckConstraint(
            f"position BETWEEN 0 AND {TAGS_MAX - 1}", name="community_post_tags_position_check"
        ),
        # The tag feed starts from the tag.
        Index("community_post_tags_tag_idx", "tag", "post_id"),
    )


class ModerationScan(Base):
    """A pre-publication scan that blocked or flagged content (D8)."""

    __tablename__ = "moderation_scans"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    target_type: Mapped[ModerationTarget] = mapped_column(String(16), nullable=False)
    # NULL when the content was blocked and never saved.
    target_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    space_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_spaces.id", ondelete="CASCADE"),
        nullable=True,
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    engine: Mapped[str] = mapped_column(
        String(32), nullable=False, default="rules", server_default="rules"
    )
    verdict: Mapped[ScanVerdict] = mapped_column(String(8), nullable=False)
    matched_rules: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "verdict IN ('allow','flag','block')", name="moderation_scan_verdict_valid"
        ),
        CheckConstraint(
            "target_type IN ('post','comment')", name="moderation_scans_target_type_valid"
        ),
        Index("moderation_scans_target_idx", "target_type", "target_id", "created_at"),
        # 10d: a space moderator's queue of blocked/flagged attempts.
        Index("moderation_scans_space_idx", "space_id", "created_at"),
    )


class CommunityComment(Base):
    """A comment on a post, or a reply to a top-level comment (one level)."""

    __tablename__ = "community_comments"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        nullable=False,
    )
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_comments.id", ondelete="CASCADE"),
        nullable=True,
    )
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    helpful_votes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    is_expert: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    expert_label: Mapped[str | None] = mapped_column(String(EXPERT_LABEL_MAX), nullable=True)
    status: Mapped[PostStatus] = mapped_column(
        String(16), nullable=False, default=PostStatus.published, server_default="published"
    )
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    removed_reason: Mapped[str | None] = mapped_column(String(REASON_MAX), nullable=True)
    # Python-side default too: keyset cursors on SQLite (see CommunityPost).
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint(
            f"length(trim(body)) BETWEEN 1 AND {COMMENT_MAX}", name="community_comments_body_check"
        ),
        CheckConstraint(
            "status IN ('published','hidden','removed')", name="community_comments_status_valid"
        ),
        CheckConstraint("helpful_votes >= 0", name="community_comments_helpful_votes_check"),
        CheckConstraint(
            "parent_id IS NULL OR parent_id <> id", name="community_comments_parent_check"
        ),
        # A thread page: top-level comments of a post in order (keyset).
        Index("community_comments_post_idx", "post_id", "parent_id", "created_at", "id"),
        # Replies of the comments on one page.
        Index(
            "community_comments_parent_idx",
            "parent_id",
            "created_at",
            postgresql_where=text("parent_id IS NOT NULL"),
            sqlite_where=text("parent_id IS NOT NULL"),
        ),
    )


class CommunityReaction(Base):
    """A user's helpful vote (post or comment) or bookmark (post)."""

    __tablename__ = "community_reactions"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    post_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        nullable=True,
    )
    comment_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_comments.id", ondelete="CASCADE"),
        nullable=True,
    )
    kind: Mapped[ReactionKind] = mapped_column(String(16), nullable=False)
    # Python-side default too: the bookmarks list is keyset-paginated.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "(post_id IS NULL) <> (comment_id IS NULL)", name="reaction_target_exactly_one"
        ),
        CheckConstraint("kind IN ('helpful','bookmark')", name="community_reactions_kind_valid"),
        CheckConstraint(
            "kind = 'helpful' OR comment_id IS NULL", name="community_reactions_bookmark_post_only"
        ),
        Index(
            "community_reactions_post_unique",
            "post_id",
            "user_id",
            "kind",
            unique=True,
            postgresql_where=text("post_id IS NOT NULL"),
            sqlite_where=text("post_id IS NOT NULL"),
        ),
        Index(
            "community_reactions_comment_unique",
            "comment_id",
            "user_id",
            "kind",
            unique=True,
            postgresql_where=text("comment_id IS NOT NULL"),
            sqlite_where=text("comment_id IS NOT NULL"),
        ),
        # "My bookmarks" newest first (keyset on (created_at, id)).
        Index("community_reactions_user_idx", "user_id", "kind", "created_at", "id"),
    )


class UserReport(Base):
    """A user's report of a post or comment (D13)."""

    __tablename__ = "user_reports"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    reporter_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    target_type: Mapped[ModerationTarget] = mapped_column(String(16), nullable=False)
    target_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    space_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_spaces.id", ondelete="CASCADE"),
        nullable=True,
    )
    category: Mapped[ReportCategory] = mapped_column(String(32), nullable=False)
    severity: Mapped[ReportSeverity] = mapped_column(
        String(8), nullable=False, default=ReportSeverity.medium, server_default="medium"
    )
    status: Mapped[ReportStatus] = mapped_column(
        String(16), nullable=False, default=ReportStatus.open, server_default="open"
    )
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Python-side default too: the moderation queue is keyset-paginated.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint("target_type IN ('post','comment')", name="user_reports_target_type_valid"),
        CheckConstraint(
            "category IN ('unsolicited_fundraising','pii_harvesting','upfront_fee_scam',"
            "'spam_commercial','harassment_abuse')",
            name="user_reports_category_valid",
        ),
        CheckConstraint(
            "severity IN ('info','low','medium','high','critical')",
            name="user_reports_severity_valid",
        ),
        CheckConstraint(
            "status IN ('open','actioned','dismissed')", name="user_reports_status_valid"
        ),
        # An open report has no resolution; a closed one records when.
        CheckConstraint(
            "(status = 'open') = (resolved_at IS NULL)", name="user_reports_resolution_check"
        ),
        CheckConstraint(
            f"description IS NULL OR length(description) <= {REPORT_DESCRIPTION_MAX}",
            name="user_reports_description_check",
        ),
        # D13: one report per reporter and target.
        Index(
            "user_reports_reporter_target_key",
            "reporter_id",
            "target_type",
            "target_id",
            unique=True,
        ),
        Index("user_reports_target_idx", "target_type", "target_id"),
        # A moderator's queue: their spaces, by status, newest first.
        Index("user_reports_queue_idx", "space_id", "status", "created_at", "id"),
    )


class CommunityAma(Base):
    """A scheduled "ask me anything" session (D15: platform admins manage them)."""

    __tablename__ = "community_amas"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    title: Mapped[str] = mapped_column(String(AMA_TITLE_MAX), nullable=False)
    host_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    host_title: Mapped[str | None] = mapped_column(String(HOST_TITLE_MAX), nullable=True)
    topic: Mapped[str | None] = mapped_column(Text, nullable=True)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attendee_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        CheckConstraint("ends_at > starts_at", name="community_amas_window_check"),
        CheckConstraint("attendee_count >= 0", name="community_amas_attendee_count_check"),
        CheckConstraint(
            f"length(trim(title)) BETWEEN 1 AND {AMA_TITLE_MAX}", name="community_amas_title_check"
        ),
        CheckConstraint(
            f"topic IS NULL OR length(topic) <= {AMA_TOPIC_MAX}", name="community_amas_topic_check"
        ),
        # Upcoming (ends_at > now, by starts_at) and past lists; schema.sql
        # indexes starts_at alone.
        Index("community_amas_upcoming_idx", "starts_at", "id"),
        Index("community_amas_ends_idx", "ends_at"),
    )


class CommunityRsvp(Base):
    """One user's RSVP to one AMA."""

    __tablename__ = "community_rsvps"

    ama_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_amas.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (Index("community_rsvps_user_idx", "user_id"),)
