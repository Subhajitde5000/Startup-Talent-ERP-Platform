"""Community polls (Step 10f, GAP: no table in schema.sql).

A poll is a ``community_posts`` row with ``post_type = 'poll'``: the title
is the question and ``community_posts.poll_closes_at`` the close time.

``community_poll_options``
    2-6 options per poll, fixed once the post exists. ``vote_count`` is
    written only by the service, with an atomic ``+ 1`` in the same
    transaction as the vote row (the 10d counter pattern).

``community_poll_votes``
    One vote per user and poll: unique ``(post_id, user_id)``. The vote
    cannot point at another poll's option: the foreign key is on
    ``(option_id, post_id)`` against the option's ``(id, post_id)``. Votes
    are final (plan D9) and private (who voted is never returned).
    ``user_id`` is SET NULL when an account is hard-deleted, so the vote
    and the option's ``vote_count`` stay in step.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

POLL_MIN_OPTIONS = 2
POLL_MAX_OPTIONS = 6
POLL_OPTION_MAX = 120


class CommunityPollOption(Base):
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
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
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
        UniqueConstraint("post_id", "position", name="community_poll_options_position_key"),
        # Target of the votes' composite foreign key.
        UniqueConstraint("id", "post_id", name="community_poll_options_id_post_key"),
    )


class CommunityPollVote(Base):
    __tablename__ = "community_poll_votes"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    post_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("community_posts.id", ondelete="CASCADE"),
        nullable=False,
    )
    option_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), nullable=False)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        ForeignKeyConstraint(
            ["option_id", "post_id"],
            ["community_poll_options.id", "community_poll_options.post_id"],
            ondelete="CASCADE",
            name="community_poll_votes_option_fk",
        ),
        # One vote per user and poll (also "did I vote?" for a page of posts).
        Index("community_poll_votes_user_key", "post_id", "user_id", unique=True),
        Index("community_poll_votes_option_idx", "option_id", "post_id"),
        Index("community_poll_votes_user_idx", "user_id"),
    )
