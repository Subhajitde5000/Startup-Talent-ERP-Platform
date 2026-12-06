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
- Full-text, trending and tag indexes are left to 10e / 13e (no query uses
  them yet).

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

``community_posts`` (10e, 10f)
- ``tag_keys`` (10e, plan E1): lower-cased copy of ``tags`` written by the
  service, so tag filters ignore case and use a GIN index (PostgreSQL).
- Feed indexes cover ``status IN ('published','flagged')`` (plan E2: flagged
  posts are published and waiting for review): the per-space feed, a
  cross-space recent index and a partial index for unanswered questions.
  schema.sql's ``helpful_votes`` trending index is not added: "Top this
  week" is limited to seven days, so the time index serves it (plan E4).
- ``poll_closes_at`` (10f, plan F2): set exactly when ``post_type = 'poll'``.

``community_poll_options`` / ``community_poll_votes`` (10f, GAP; plan F1)
- Not in schema.sql. Two to six options per poll; one vote per user and
  poll (composite primary key); a composite foreign key makes the database
  refuse a vote for an option of another poll. Votes are final (F3).

``community_posts`` / ``community_comments`` (10h)
- ``moderated_by`` / ``moderated_at`` (who last hid, restored or removed
  it) and ``moderated_via`` (``space`` = a space moderator or host, ``admin``
  = admin staff in the console, ``case`` = a 15e removal decision), so space
  staff cannot undo what admin staff did. Comments gain ``removed_reason``
  like posts. The reason is what the author sees.

``moderation_scans`` (10g; schema.sql section 13)
- Only ``flag`` and ``block`` verdicts are stored (plan G1): an ``allow``
  row per post would be noise. ``target_type`` is limited to ``post`` and
  ``comment``. ``target_id`` is NULL when a new post or comment was blocked
  (nothing was created). Added ``actor_id`` (who wrote it) and ``trigger``
  (``create`` / ``edit``). ``risk_score`` is dropped: the rules engine has
  no score, and a made-up number would mislead (same call as 15g D10).
  ``matched_rules`` holds rule names and ids, never the scanned text or the
  matched phrases (they can be PII). No ``updated_at``: rows never change.

``community_mutes`` (10h, GAP; plan H3)
- Not in schema.sql. A platform-wide community mute set by admin staff:
  reason, ``muted_until`` (1 hour to 30 days), who set and who lifted it.
  One active (not lifted) mute per user; an expired one is closed when the
  next is set.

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
    ForeignKeyConstraint,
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


class ModeratedVia(enum.StrEnum):
    """10h: who last hid, restored or removed a post or comment."""

    space = "space"  # a space moderator or host (member app)
    admin = "admin"  # admin staff (console)
    case = "case"  # a 15e moderation decision (removed)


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

# Literal SQL for the partial feed indexes. Queries use the same literal
# text (not bound parameters) so PostgreSQL can match the index predicate
# under any plan.
VISIBLE_POST_SQL = "status IN ('published','flagged') AND deleted_at IS NULL"
UNANSWERED_SQL = "post_type = 'question' AND comment_count = 0 AND accepted_comment_id IS NULL"

REASON_MIN = 3
REASON_MAX = 500

POLL_MIN_OPTIONS = 2
POLL_MAX_OPTIONS = 6
POLL_OPTION_MAX = 120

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
    # 10e: lower-cased ``tags`` for case-insensitive tag filters (server only).
    tag_keys: Mapped[list[str]] = mapped_column(
        _JSON, nullable=False, default=list, server_default=text("'[]'")
    )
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
    # 10h: who last hid, restored or removed it, and when.
    moderated_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    moderated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    moderated_via: Mapped[str | None] = mapped_column(String(8))
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # 10f: when a poll stops taking votes (closing early moves it to now).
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
            f"moderated_via IS NULL OR moderated_via IN ({_in(ModeratedVia)})",
            name="community_posts_moderated_via_valid",
        ),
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
        # 10e keyset feeds (created_at, id). Per space: a space view.
        Index(
            "community_posts_feed_idx",
            "space_id",
            text("created_at DESC"),
            "id",
            postgresql_where=text(VISIBLE_POST_SQL),
            sqlite_where=text(VISIBLE_POST_SQL),
        ),
        # Across spaces (For You, Following, tags, the 7-day Top and
        # trending windows): most callers can enter most spaces, so one
        # time-ordered scan filtered by space beats one scan per space.
        Index(
            "community_posts_recent_idx",
            text("created_at DESC"),
            "id",
            postgresql_where=text(VISIBLE_POST_SQL),
            sqlite_where=text(VISIBLE_POST_SQL),
        ),
        # Unanswered questions (tab and right-rail card): a small slice.
        Index(
            "community_posts_unanswered_idx",
            text("created_at DESC"),
            "id",
            postgresql_where=text(f"{UNANSWERED_SQL} AND {VISIBLE_POST_SQL}"),
            sqlite_where=text(f"{UNANSWERED_SQL} AND {VISIBLE_POST_SQL}"),
        ),
        # "My posts" (keyset on created_at, id) and the duplicate-post check.
        Index(
            "community_posts_author_idx",
            "author_id",
            text("created_at DESC"),
            postgresql_where=text("deleted_at IS NULL"),
            sqlite_where=text("deleted_at IS NULL"),
        ),
        # 10e tag filter: ``tag_keys @> '["gst"]'`` (PostgreSQL only; SQLite
        # test databases scan json_each instead).
        Index(
            "community_posts_tag_keys_idx",
            "tag_keys",
            postgresql_using="gin",
            postgresql_ops={"tag_keys": "jsonb_path_ops"},
        ).ddl_if(dialect="postgresql"),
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
    # 10h: hide / removal reason (shown to the author) and who acted.
    removed_reason: Mapped[str | None] = mapped_column(String(REASON_MAX))
    moderated_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    moderated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    moderated_via: Mapped[str | None] = mapped_column(String(8))
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"status IN ({_in(PostStatus)})", name="community_comments_status_valid"),
        CheckConstraint(
            f"moderated_via IS NULL OR moderated_via IN ({_in(ModeratedVia)})",
            name="community_comments_moderated_via_valid",
        ),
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


class CommunityPollOption(Base):
    """One choice of a poll post (10f). Created with the post and never
    edited (plan F6); ``vote_count`` is written only by the poll service."""

    __tablename__ = "community_poll_options"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        nullable=False,
    )
    position: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    label: Mapped[str] = mapped_column(String(POLL_OPTION_MAX), nullable=False)
    vote_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            f"position >= 0 AND position < {POLL_MAX_OPTIONS}",
            name="community_poll_options_position_check",
        ),
        CheckConstraint(
            f"length(trim(label)) BETWEEN 1 AND {POLL_OPTION_MAX}",
            name="community_poll_options_label_check",
        ),
        CheckConstraint("vote_count >= 0", name="community_poll_options_votes_check"),
        Index("community_poll_options_position_key", "post_id", "position", unique=True),
        # Target of the votes' composite foreign key (option belongs to post).
        Index("community_poll_options_post_key", "id", "post_id", unique=True),
    )


class CommunityPollVote(Base):
    """One final vote per user and poll (10f, plan F3)."""

    __tablename__ = "community_poll_votes"

    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    option_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    created_at: Mapped[datetime] = _now_col()

    __table_args__ = (
        ForeignKeyConstraint(
            ["option_id", "post_id"],
            ["community_poll_options.id", "community_poll_options.post_id"],
            ondelete="CASCADE",
            name="community_poll_votes_option_fk",
        ),
        Index("community_poll_votes_option_idx", "option_id"),
        # Account deletion cascades by user.
        Index("community_poll_votes_user_idx", "user_id"),
    )


class ScanTarget(enum.StrEnum):
    post = "post"
    comment = "comment"


class ScanTrigger(enum.StrEnum):
    create = "create"
    edit = "edit"


class ScanVerdict(enum.StrEnum):
    allow = "allow"  # never stored
    flag = "flag"
    block = "block"


STORED_VERDICTS: tuple[ScanVerdict, ...] = (ScanVerdict.flag, ScanVerdict.block)


class ModerationScan(Base):
    """One flag or block decision of the community content scan (10g).
    Written by ``community_scan_service`` only; rows never change."""

    __tablename__ = "moderation_scans"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    target_type: Mapped[str] = mapped_column(String(16), nullable=False)
    # NULL when a new post or comment was blocked (nothing was created).
    target_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    trigger: Mapped[str] = mapped_column(String(8), nullable=False)
    engine: Mapped[str] = mapped_column(
        String(16), nullable=False, default="rules", server_default=text("'rules'")
    )
    verdict: Mapped[str] = mapped_column(String(8), nullable=False)
    # [{"kind": "builtin"|"policy", "code", "name", "rule_id", "policy_id",
    #   "severity", "action"}]: rule identities only, never text or phrases.
    matched_rules: Mapped[list[dict]] = mapped_column(
        _JSON, nullable=False, default=list, server_default=text("'[]'")
    )
    created_at: Mapped[datetime] = _now_col()

    __table_args__ = (
        CheckConstraint(f"target_type IN ({_in(ScanTarget)})", name="moderation_scan_target_valid"),
        CheckConstraint(
            f"verdict IN ({_in(STORED_VERDICTS)})", name="moderation_scan_verdict_valid"
        ),
        CheckConstraint(f"trigger IN ({_in(ScanTrigger)})", name="moderation_scan_trigger_valid"),
        Index("moderation_scans_target_idx", "target_type", "target_id", text("created_at DESC")),
        Index("moderation_scans_actor_idx", "actor_id", text("created_at DESC")),
    )


class CommunityMute(Base):
    """A platform-wide community mute set by admin staff (10h, GAP)."""

    __tablename__ = "community_mutes"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    reason: Mapped[str] = mapped_column(String(REASON_MAX), nullable=False)
    muted_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = _now_col()
    lifted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # NULL with lifted_at set: it expired and was closed by the next mute.
    lifted_by: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )

    __table_args__ = (
        CheckConstraint(
            f"length(trim(reason)) BETWEEN {REASON_MIN} AND {REASON_MAX}",
            name="community_mutes_reason_check",
        ),
        CheckConstraint("muted_until > created_at", name="community_mutes_until_check"),
        # One active mute per user.
        Index(
            "community_mutes_active_key",
            "user_id",
            unique=True,
            postgresql_where=text("lifted_at IS NULL"),
            sqlite_where=text("lifted_at IS NULL"),
        ),
        Index("community_mutes_user_idx", "user_id", text("created_at DESC")),
    )
