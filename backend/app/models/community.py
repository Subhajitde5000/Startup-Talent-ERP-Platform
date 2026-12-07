"""Community spaces, posts, comments, reactions and views (Steps 10a-10d).

schema.sql section 11 "COMMUNITY". Six tables:

``community_spaces`` (10a)
    Open topic spaces and role lounges. Reference data: created by
    ``scripts/bootstrap_community.py`` and managed in the admin console.
    ``allowed_roles`` empty = every role (an open space); otherwise a lounge.

``community_space_members`` (10a)
    Join = follow. ``role_in_space`` makes a member a space moderator or
    host; only the admin console sets it.

``community_posts`` (10b), ``community_comments`` (10c)
    Plain text, soft delete only. Anonymous content always stores the author
    (plan D3); the API never returns it.

``community_reactions`` / ``community_post_views`` (10d)
    One reaction per user, kind and target; one counted view per viewer,
    post and UTC day.

Every counter (``member_count``, ``helpful_votes``, ``comment_count``,
``view_count``) is written only by the services, with an atomic
``UPDATE ... SET n = n + 1`` in the same transaction as the row change that
causes it (instead of schema.sql's triggers, so both dialects and the test
suite run the same code).

Deviations from schema.sql (approved in the 10a-10d plan):

``community_spaces``
- ``category`` (``space_category``) dropped: the UI only distinguishes open
  spaces from role lounges, which ``allowed_roles`` already says (D-plan).
- ``slug`` citext -> String(64), lower-case ``[a-z0-9-]`` (CHECK + API).
- ``rules`` / ``allowed_roles`` / ``allowed_post_types`` are JSON lists
  (arrays are not portable); the API validates every value. ``admin`` is
  never an allowed role: staff use the admin console (D15).

``community_space_members``
- ``joined_at`` dropped (same as ``created_at``); ``updated_at`` added (a
  role change is an update).

``community_posts``
- Added ``author_role`` (the role the author posted as, D6), ``edited_at``
  (``updated_at`` also moves with counters) and ``view_count``.
- ``author_id`` is stored even when ``is_anonymous`` (D3).
- ``post_type`` adds ``looking_for`` and ``resource`` (D4).
- ``tags`` JSON (JSONB on PostgreSQL, so Step 10e can add a GIN index
  without rewriting the column).
- Full-text search index left to 13e. schema.sql's
  ``community_posts_trending_idx (space_id, helpful_votes)`` is not built:
  "Top this week" filters on time first, which ``community_posts_recent_idx``
  serves (10e).
- 10e: ``community_posts_feed_idx`` covers ``published`` **and**
  ``flagged`` (schema.sql has ``published`` only, but members see both, so
  the feed query could never use it). Added ``community_posts_recent_idx``
  (all-spaces feed and Top), ``community_posts_unanswered_idx`` and, on
  PostgreSQL only, a GIN ``jsonb_path_ops`` index on ``tags``. Tags are
  stored lower-case from 10e on, so the tag filter is an exact match.
- 10f: ``poll_closes_at`` (set only for ``poll`` posts; a CHECK ties the
  two). Options and votes are in ``app/models/community_poll.py``.

``community_comments``
- ``is_accepted`` and its partial unique index dropped:
  ``community_posts.accepted_comment_id`` is the single source of truth.
- ``is_expert`` / ``expert_label`` dropped: the label is worked out on read
  from a current 15d verification (D7), so a revoked one stops showing.
- Added ``author_role`` and ``edited_at``.

``community_reactions``
- Two partial unique indexes instead of the ``COALESCE`` expression index.
- ``kind`` limited to ``helpful`` and ``bookmark`` (D9). No ``updated_at``:
  rows are only inserted or deleted.

``community_post_views``
- Added ``view_date`` + unique ``(post_id, viewer_id, view_date)``: the
  database enforces one counted view per viewer and day (D12).
- ``viewer_id`` NOT NULL with CASCADE (viewers are signed in; deleting a
  user removes their view log). ``viewed_at`` dropped (= ``created_at``).
"""

import enum
import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.user import UserRole


class PostType(enum.StrEnum):
    """schema.sql ``post_type`` plus ``looking_for`` and ``resource`` (D4).

    The compose box's "Milestone" is ``showcase``.
    """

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


class SpaceRole(enum.StrEnum):
    member = "member"
    moderator = "moderator"
    host = "host"


class ReactionKind(enum.StrEnum):
    helpful = "helpful"
    bookmark = "bookmark"


# Roles that can take part in the community (admin staff use the console).
COMMUNITY_ROLES: tuple[UserRole, ...] = (
    UserRole.startup,
    UserRole.mentor,
    UserRole.investor,
    UserRole.jobseeker,
    UserRole.employer,
)
SPACE_STAFF: frozenset[str] = frozenset({SpaceRole.moderator, SpaceRole.host})
# Statuses everyone with access to the space can read (``flagged`` is
# published and waiting for review, plan section 5).
VISIBLE_STATUSES: tuple[str, ...] = (PostStatus.published, PostStatus.flagged)
# The same rule as SQL, for partial indexes.
_VISIBLE_SQL = "status IN ('published','flagged') AND deleted_at IS NULL"
_UNANSWERED_SQL = f"post_type = 'question' AND accepted_comment_id IS NULL AND {_VISIBLE_SQL}"

TITLE_MIN = 3
TITLE_MAX = 300
CONTENT_MAX = 10_000
COMMENT_MAX = 5_000

_JSON = JSON().with_variant(JSONB(), "postgresql")
_BIGINT = BigInteger().with_variant(Integer, "sqlite")


def _in(values: type[enum.StrEnum] | tuple[enum.StrEnum, ...]) -> str:
    return ",".join(f"'{v.value}'" for v in values)


def _now_col() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class CommunitySpace(Base):
    __tablename__ = "community_spaces"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    slug: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(String(1000))
    rules: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    audience: Mapped[str | None] = mapped_column(String(120))
    allowed_roles: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    allowed_post_types: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    anonymous_allowed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    icon: Mapped[str | None] = mapped_column(String(40))
    member_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    display_order: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default=text("0")
    )
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint("member_count >= 0", name="community_spaces_member_count_check"),
        CheckConstraint("slug = lower(slug)", name="community_spaces_slug_lower_check"),
        CheckConstraint("length(trim(name)) >= 2", name="community_spaces_name_check"),
        Index("community_spaces_slug_key", "slug", unique=True),
        # The sidebar lists live spaces in display order.
        Index(
            "community_spaces_order_idx",
            "display_order",
            postgresql_where=text("NOT is_archived"),
            sqlite_where=text("NOT is_archived"),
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
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    role_in_space: Mapped[str] = mapped_column(
        String(16), nullable=False, default=SpaceRole.member, server_default=SpaceRole.member.value
    )
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(f"role_in_space IN ({_in(SpaceRole)})", name="space_role_valid"),
        # "Spaces I joined" and the user FK.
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
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    author_role: Mapped[str] = mapped_column(String(16), nullable=False)
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    post_type: Mapped[str] = mapped_column(String(16), nullable=False, default=PostType.discussion)
    title: Mapped[str] = mapped_column(String(TITLE_MAX), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    tags: Mapped[list[str]] = mapped_column(_JSON, nullable=False, default=list)
    stage_badge: Mapped[str | None] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=PostStatus.published)
    helpful_votes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    comment_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    view_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    # Circular with community_comments: the constraint is created after both
    # tables (migration 0073; ``use_alter`` for create_all).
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
    removed_reason: Mapped[str | None] = mapped_column(String(500))
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # 10f: when a poll stops taking votes (poll posts only).
    poll_closes_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"post_type IN ({_in(PostType)})", name="community_posts_type_valid"),
        CheckConstraint(
            "(post_type = 'poll') = (poll_closes_at IS NOT NULL)",
            name="community_posts_poll_close_check",
        ),
        CheckConstraint(f"status IN ({_in(PostStatus)})", name="community_posts_status_valid"),
        CheckConstraint(
            f"author_role IN ({_in(COMMUNITY_ROLES)})", name="community_posts_author_role_valid"
        ),
        CheckConstraint(
            f"length(trim(title)) BETWEEN {TITLE_MIN} AND {TITLE_MAX}",
            name="community_posts_title_check",
        ),
        CheckConstraint(
            f"length(trim(content)) BETWEEN 1 AND {CONTENT_MAX}",
            name="community_posts_content_check",
        ),
        CheckConstraint(
            "helpful_votes >= 0 AND comment_count >= 0 AND view_count >= 0",
            name="community_posts_counters_check",
        ),
        # Keyset feed per space ("Following", one space) - 10e.
        Index(
            "community_posts_feed_idx",
            "space_id",
            text("created_at DESC"),
            text("id DESC"),
            postgresql_where=text(_VISIBLE_SQL),
            sqlite_where=text(_VISIBLE_SQL),
        ),
        # The all-spaces feed ("For You") and "Top this week" (time window).
        Index(
            "community_posts_recent_idx",
            text("created_at DESC"),
            text("id DESC"),
            postgresql_where=text(_VISIBLE_SQL),
            sqlite_where=text(_VISIBLE_SQL),
        ),
        # "Unanswered": questions without an accepted answer.
        Index(
            "community_posts_unanswered_idx",
            text("created_at DESC"),
            text("id DESC"),
            postgresql_where=text(_UNANSWERED_SQL),
            sqlite_where=text(_UNANSWERED_SQL),
        ),
        # Tag filter (``tags @> '["x"]'``); PostgreSQL only.
        Index(
            "community_posts_tags_idx",
            "tags",
            postgresql_using="gin",
            postgresql_ops={"tags": "jsonb_path_ops"},
        ).ddl_if(dialect="postgresql"),
        # "My posts" (keyset on created_at, id) and the duplicate-post check.
        Index(
            "community_posts_author_idx",
            "author_id",
            text("created_at DESC"),
            postgresql_where=text("deleted_at IS NULL"),
            sqlite_where=text("deleted_at IS NULL"),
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
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    helpful_votes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=PostStatus.published)
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(PostStatus)})", name="community_comments_status_valid"),
        CheckConstraint(
            f"author_role IN ({_in(COMMUNITY_ROLES)})",
            name="community_comments_author_role_valid",
        ),
        CheckConstraint(
            f"length(trim(body)) BETWEEN 1 AND {COMMENT_MAX}", name="community_comments_body_check"
        ),
        CheckConstraint("helpful_votes >= 0", name="community_comments_helpful_check"),
        CheckConstraint(
            "parent_id IS NULL OR parent_id <> id", name="community_comments_parent_check"
        ),
        # Top-level comments of a post in keyset order (and the post FK).
        Index("community_comments_post_idx", "post_id", "created_at", "id"),
        # Replies of a comment in keyset order (and the parent FK).
        Index("community_comments_parent_idx", "parent_id", "created_at", "id"),
        Index("community_comments_author_idx", "author_id"),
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
    created_at: Mapped[datetime] = _now_col()

    __table_args__ = (
        CheckConstraint(
            "(post_id IS NULL) <> (comment_id IS NULL)", name="reaction_target_exactly_one"
        ),
        CheckConstraint(f"kind IN ({_in(ReactionKind)})", name="community_reactions_kind_valid"),
        # Bookmarks only exist on posts (D9).
        CheckConstraint(
            "kind = 'helpful' OR post_id IS NOT NULL", name="community_reactions_bookmark_post"
        ),
        Index(
            "community_reactions_post_unique",
            "user_id",
            "kind",
            "post_id",
            unique=True,
            postgresql_where=text("post_id IS NOT NULL"),
            sqlite_where=text("post_id IS NOT NULL"),
        ),
        Index(
            "community_reactions_comment_unique",
            "user_id",
            "kind",
            "comment_id",
            unique=True,
            postgresql_where=text("comment_id IS NOT NULL"),
            sqlite_where=text("comment_id IS NOT NULL"),
        ),
        # "My bookmarks", newest first.
        Index("community_reactions_user_list_idx", "user_id", "kind", text("created_at DESC")),
        # Target FKs (cascading deletes).
        Index(
            "community_reactions_post_idx",
            "post_id",
            postgresql_where=text("post_id IS NOT NULL"),
            sqlite_where=text("post_id IS NOT NULL"),
        ),
        Index(
            "community_reactions_comment_idx",
            "comment_id",
            postgresql_where=text("comment_id IS NOT NULL"),
            sqlite_where=text("comment_id IS NOT NULL"),
        ),
    )


class CommunityPostView(Base):
    """Append-only view log (bigint identity, like the other log tables)."""

    __tablename__ = "community_post_views"

    id: Mapped[int] = mapped_column(_BIGINT, Identity(always=True), primary_key=True)
    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        nullable=False,
    )
    viewer_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    view_date: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[datetime] = _now_col()

    __table_args__ = (
        # One counted view per viewer, post and day; also the post FK index.
        Index("community_post_views_daily_key", "post_id", "viewer_id", "view_date", unique=True),
        Index("community_post_views_viewer_idx", "viewer_id"),
    )
