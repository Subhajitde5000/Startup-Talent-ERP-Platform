"""Community spaces, posts, comments, reactions and views (Step 10a-10d;
schema.sql section 11 "COMMUNITY").

One shared discussion space for all six roles. Spaces are reference data
(bootstrap command + admin console); members join role-allowed spaces and
write posts and comments in them. Counters (``member_count``,
``comment_count``, ``helpful_votes``) are updated in the same transaction
as the change and never trusted from the client.

Deviations from schema.sql (approved in the 10a-10d plan):

- Enums are text + CHECK (15b-15e convention) instead of native PostgreSQL
  enums; ``citext``/``text[]`` columns are ``String``/JSON (SQLite parity).
- ``post_type`` gains two additive values ``looking_for`` and ``resource``
  (compose box "Looking For" and "Resource"; "Milestone" maps to
  ``showcase``). ``poll`` waits for 10f, ``ama`` for 10i, ``announcement``
  is reserved; creating one of those today is a 422.
- ``community_posts.author_id`` stays nullable (user deletion) but is
  ALWAYS written, including anonymous posts: ``is_anonymous`` hides the
  author from every response instead of dropping the row's accountability
  (plan decision 1; the audited moderator lookup is 10h).
- Added ``author_role`` to posts and comments: a multi-role user posts as
  their active role and schema.sql had no column for it (plan decision 4).
- ``community_space_members``: dropped ``joined_at`` (duplicate of
  ``created_at``) and added ``updated_at`` (``role_in_space`` can change).
- ``community_post_views``: dropped ``viewed_at`` (duplicate of
  ``created_at``); added a ``(post_id, viewer_id, created_at)`` index for
  the 30-minute view dedup lookup.
- ``community_reactions``: the ``COALESCE(post_id, comment_id)`` expression
  unique index became two partial unique indexes (same guarantee,
  portable, plan decision 13).
- ``accepted_comment_id``'s circular FK uses ``use_alter`` so PostgreSQL
  gets the constraint and SQLite's ``create_all`` skips it.
- The two GIN indexes (tags, full-text) are deferred to 10e/13e with the
  queries that need them (plan, table section).
"""

import enum
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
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
from app.models.user import UserRole


class SpaceCategory(enum.StrEnum):
    """schema.sql ``space_category`` (topical; open-vs-lounge is derived
    from ``allowed_roles``)."""

    discussion = "discussion"
    question = "question"
    showcase = "showcase"
    announcement = "announcement"
    ama = "ama"
    feedback = "feedback"


class PostType(enum.StrEnum):
    """schema.sql ``post_type`` + additive ``looking_for``/``resource``."""

    discussion = "discussion"
    question = "question"
    showcase = "showcase"
    announcement = "announcement"
    poll = "poll"
    ama = "ama"
    looking_for = "looking_for"
    resource = "resource"


class PostStatus(enum.StrEnum):
    draft = "draft"
    published = "published"
    flagged = "flagged"
    hidden = "hidden"
    removed = "removed"


class ReactionKind(enum.StrEnum):
    helpful = "helpful"
    bookmark = "bookmark"
    insightful = "insightful"
    celebrate = "celebrate"


class SpaceRole(enum.StrEnum):
    member = "member"
    moderator = "moderator"
    host = "host"


# Types a member can create today. ``poll`` needs the 10f tables, ``ama``
# the 10i schedule, ``announcement`` is a staff type for later.
CREATABLE_POST_TYPES: frozenset[PostType] = frozenset(
    {
        PostType.discussion,
        PostType.question,
        PostType.showcase,
        PostType.looking_for,
        PostType.resource,
        # 10f: polls are creatable (with options); ama is 10i,
        # announcement stays reserved for admin flows.
        PostType.poll,
    }
)

# Statuses a non-moderator may see (10h adds the moderator views for
# hidden/removed). ``flagged`` content is published-pending-review.
VISIBLE_STATUSES: tuple[PostStatus, ...] = (PostStatus.published, PostStatus.flagged)

# Roles whose verified holders get the server-set expert label (plan
# decision 7). The label is never accepted from a client.
EXPERT_LABELS: dict[UserRole, str] = {
    UserRole.mentor: "Verified Mentor",
    UserRole.investor: "Verified Investor",
}

MAX_COMMENT_DEPTH = 3


def _utcnow() -> datetime:
    """Python-side default: microsecond-precision UTC timestamps on every
    dialect (SQLite's CURRENT_TIMESTAMP has only second precision, which
    would break the keyset cursors on ``(created_at, id)``)."""
    return datetime.now(UTC)


def _in(values: type[enum.StrEnum]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


_VISIBLE_SQL = ",".join(f"'{s.value}'" for s in VISIBLE_STATUSES)


class CommunitySpace(Base):
    __tablename__ = "community_spaces"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(
        String(16), nullable=False, default=SpaceCategory.discussion
    )
    description: Mapped[str | None] = mapped_column(Text)
    rules: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    audience: Mapped[str | None] = mapped_column(String(120))
    # Empty list = every role may see and post (schema.sql convention).
    allowed_roles: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    allowed_post_types: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    anonymous_allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    icon: Mapped[str | None] = mapped_column(String(40))
    member_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    display_order: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
        onupdate=_utcnow,
    )

    __table_args__ = (
        CheckConstraint(f"category IN ({_in(SpaceCategory)})", name="community_space_category"),
        CheckConstraint("member_count >= 0", name="community_space_member_count"),
        Index("community_spaces_slug_key", "slug", unique=True),
        Index(
            "community_spaces_order_idx",
            "display_order",
            sqlite_where=text("NOT is_archived"),
            postgresql_where=text("NOT is_archived"),
        ),
    )


class CommunitySpaceMember(Base):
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
    role_in_space: Mapped[str] = mapped_column(String(16), nullable=False, default=SpaceRole.member)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
        onupdate=_utcnow,
    )

    __table_args__ = (
        CheckConstraint(f"role_in_space IN ({_in(SpaceRole)})", name="space_role_valid"),
        Index("community_space_members_user_idx", "user_id"),
    )


class CommunityPost(Base):
    __tablename__ = "community_posts"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    space_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_spaces.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Always written at creation; nullable only for deleted users.
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    author_role: Mapped[str] = mapped_column(String(16), nullable=False)
    is_anonymous: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    post_type: Mapped[str] = mapped_column(String(16), nullable=False, default=PostType.discussion)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    tags: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    stage_badge: Mapped[str | None] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=PostStatus.published)
    helpful_votes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    comment_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    accepted_comment_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey(
            "community_comments.id",
            ondelete="SET NULL",
            use_alter=True,
            name="community_posts_accepted_comment_fk",
        ),
    )
    pinned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    removed_reason: Mapped[str | None] = mapped_column(Text)
    # 10f: close time for poll posts only (plan D1); NULL for other types.
    poll_closes_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
        onupdate=_utcnow,
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"author_role IN ({_in(UserRole)})", name="community_post_role_valid"),
        CheckConstraint(f"post_type IN ({_in(PostType)})", name="community_post_type_valid"),
        CheckConstraint(f"status IN ({_in(PostStatus)})", name="community_post_status_valid"),
        CheckConstraint("length(title) BETWEEN 3 AND 300", name="community_post_title_length"),
        CheckConstraint("helpful_votes >= 0", name="community_post_helpful_votes"),
        CheckConstraint("comment_count >= 0", name="community_post_comment_count"),
        Index(
            "community_posts_feed_idx",
            "space_id",
            text("created_at DESC"),
            "id",
            sqlite_where=text(f"status IN ({_VISIBLE_SQL}) AND deleted_at IS NULL"),
            postgresql_where=text(f"status IN ({_VISIBLE_SQL}) AND deleted_at IS NULL"),
        ),
        Index(
            "community_posts_author_idx",
            "author_id",
            text("created_at DESC"),
            sqlite_where=text("deleted_at IS NULL"),
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "community_posts_trending_idx",
            "space_id",
            text("helpful_votes DESC"),
            sqlite_where=text(f"status IN ({_VISIBLE_SQL}) AND deleted_at IS NULL"),
            postgresql_where=text(f"status IN ({_VISIBLE_SQL}) AND deleted_at IS NULL"),
        ),
    )


class CommunityComment(Base):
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
        PG_UUID(as_uuid=True), ForeignKey("community_comments.id", ondelete="CASCADE")
    )
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    author_role: Mapped[str] = mapped_column(String(16), nullable=False)
    is_anonymous: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    helpful_votes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_accepted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    expert_label: Mapped[str | None] = mapped_column(String(40))
    is_expert: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=PostStatus.published)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
        onupdate=_utcnow,
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"author_role IN ({_in(UserRole)})", name="community_comment_role_valid"),
        CheckConstraint(f"status IN ({_in(PostStatus)})", name="community_comment_status_valid"),
        CheckConstraint("length(body) > 0", name="community_comment_body_length"),
        CheckConstraint("helpful_votes >= 0", name="community_comment_helpful_votes"),
        Index(
            "community_comments_post_idx",
            "post_id",
            "created_at",
            sqlite_where=text("deleted_at IS NULL"),
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "community_comments_parent_idx",
            "parent_id",
            sqlite_where=text("deleted_at IS NULL"),
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "community_comments_one_accepted",
            "post_id",
            unique=True,
            sqlite_where=text("is_accepted"),
            postgresql_where=text("is_accepted"),
        ),
    )


class CommunityReaction(Base):
    __tablename__ = "community_reactions"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    post_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("community_posts.id", ondelete="CASCADE")
    )
    comment_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("community_comments.id", ondelete="CASCADE")
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default=ReactionKind.helpful)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"kind IN ({_in(ReactionKind)})", name="community_reaction_kind_valid"),
        CheckConstraint(
            "(post_id IS NULL) <> (comment_id IS NULL)", name="reaction_target_exactly_one"
        ),
        Index(
            "community_reactions_post_key",
            "user_id",
            "kind",
            "post_id",
            unique=True,
            sqlite_where=text("post_id IS NOT NULL"),
            postgresql_where=text("post_id IS NOT NULL"),
        ),
        Index(
            "community_reactions_comment_key",
            "user_id",
            "kind",
            "comment_id",
            unique=True,
            sqlite_where=text("comment_id IS NOT NULL"),
            postgresql_where=text("comment_id IS NOT NULL"),
        ),
        Index("community_reactions_post_idx", "post_id", "kind"),
        # The bookmarks page: one user's bookmarks, newest first.
        Index("community_reactions_user_idx", "user_id", "kind", "created_at"),
    )


class CommunityPollOption(Base):
    """10f (plan D1): one answer option of a poll post. ``vote_count`` is a
    server-owned counter moved in the same transaction as the vote row."""

    __tablename__ = "community_poll_options"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        nullable=False,
    )
    label: Mapped[str] = mapped_column(String(140), nullable=False)
    display_order: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    vote_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint("length(label) >= 1", name="poll_option_label_length"),
        CheckConstraint("vote_count >= 0", name="poll_option_vote_count"),
        Index("community_poll_options_post_key", "post_id", "display_order", unique=True),
    )


class CommunityPollVote(Base):
    """10f (plan D1): one vote per user per poll, final — enforced by the
    ``(post_id, user_id)`` primary key, never by client state."""

    __tablename__ = "community_poll_votes"

    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    option_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_poll_options.id", ondelete="CASCADE"),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (Index("community_poll_votes_option_idx", "option_id"),)


class CommunityPostView(Base):
    """Append-only view log (bigint identity, like the other log tables).
    One row per viewer per post per dedup window, written by the server."""

    __tablename__ = "community_post_views"

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True
    )
    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        nullable=False,
    )
    viewer_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (
        Index("community_post_views_idx", "post_id", text("created_at DESC")),
        # Dedup lookup: the viewer's latest view of this post.
        Index("community_post_views_viewer_idx", "post_id", "viewer_id", "created_at"),
    )


# --------------------------------------------------------------- 10i AMAs


class AmaStatus(enum.StrEnum):
    """Additive vs schema.sql (approved 10i plan): the schema had no way
    to cancel an AMA short of deleting it and its RSVPs."""

    scheduled = "scheduled"
    cancelled = "cancelled"
    completed = "completed"


class CommunityAma(Base):
    """schema.sql ``community_amas`` + ``status`` (approved 10i plan).

    ``host_user_id`` is the verified mentor/investor (or platform admin)
    who scheduled it; ``attendee_count`` moves in the same transaction as
    the RSVP row, under a row lock, and is never trusted from a client.
    """

    __tablename__ = "community_amas"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    host_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    topic: Mapped[str | None] = mapped_column(String(2000))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attendee_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=AmaStatus.scheduled)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        server_default=func.now(),
        onupdate=_utcnow,
    )

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(AmaStatus)})", name="community_ama_status_valid"),
        CheckConstraint("length(title) BETWEEN 3 AND 200", name="community_ama_title_length"),
        CheckConstraint("attendee_count >= 0", name="community_ama_attendee_count"),
        CheckConstraint("ends_at IS NULL OR ends_at > starts_at", name="community_ama_time_order"),
        # schema.sql community_amas_upcoming_idx, with the id tiebreaker the
        # keyset cursor needs.
        Index("community_amas_upcoming_idx", "starts_at", "id"),
    )


class CommunityRsvp(Base):
    """schema.sql ``community_rsvps`` verbatim: one RSVP per member per AMA
    is the primary key."""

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
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (Index("community_rsvps_user_idx", "user_id"),)


class CommunityFollow(Base):
    """Member-to-member follow edge for the community profile page.

    One row per (follower, followee) pair is the primary key — the edge
    is idempotent by construction. Counts are computed with ``COUNT``
    over the two indexes below; there is no denormalized counter to
    drift. Self-follows are rejected in the service AND by the CHECK.
    """

    __tablename__ = "community_follows"

    follower_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    followee_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint("follower_id <> followee_id", name="community_follow_not_self"),
        # Followers of a user, newest first (keyset on created_at, follower_id).
        Index("community_follows_followee_idx", "followee_id", "created_at", "follower_id"),
        # Who a user follows, newest first (keyset on created_at, followee_id).
        Index("community_follows_follower_idx", "follower_id", "created_at", "followee_id"),
    )


class CommunityPostParticipant(Base):
    """Topic-room membership for discussion posts.

    One row per (post_id, user_id) pair — idempotent by PK. Supports
    joining/leaving a discussion topic and listing joined discussions.
    """

    __tablename__ = "community_post_participants"

    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (
        Index("community_post_participants_post_idx", "post_id", "created_at", "user_id"),
        Index("community_post_participants_user_idx", "user_id", "created_at", "post_id"),
    )


class CommunityNotification(Base):
    """In-app notifications for community replies, accepted answers, and topic rooms."""

    __tablename__ = "community_notifications"

    id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("community_posts.id", ondelete="CASCADE"), nullable=False
    )
    comment_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("community_comments.id", ondelete="CASCADE"), nullable=True
    )
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    body: Mapped[str] = mapped_column(String(300), nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, server_default=func.now()
    )

    __table_args__ = (
        Index("community_notifications_user_idx", "user_id", "created_at", "id"),
        Index(
            "community_notifications_unread_idx",
            "user_id",
            postgresql_where=text("read_at IS NULL"),
        ),
    )
