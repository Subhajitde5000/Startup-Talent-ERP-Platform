"""Step 10b: community posts, post tags and moderation scans.

Revision ID: 0055_step10b_community_posts
Revises: 0054_step10a_community_spaces

Three new tables, ``community_posts``, ``community_post_tags`` and
``moderation_scans``; ``downgrade`` drops all three. Deviations from
schema.sql are approved in the Step 10 plan (D3, D7–D9) and documented on
the model (``app/models/community.py``, points 6–12): post status without
draft/flagged, tags in their own table, no stage badge or 10d moderation
columns yet, ``edited_at`` added, ``accepted_comment_id`` without its
foreign key until the comments table exists (10c), and ``moderation_scans``
with a nullable target, ``actor_id`` / ``space_id`` and no ``risk_score``.

No data is inserted (AGENTS.md section 6).
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0055_step10b_community_posts"
down_revision: str | None = "0054_step10a_community_spaces"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_LIVE_POST = sa.text("status = 'published' AND deleted_at IS NULL")


def upgrade() -> None:
    op.create_table(
        "community_posts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "space_id",
            sa.Uuid(),
            sa.ForeignKey("community_spaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("is_anonymous", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("post_type", sa.String(16), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="published"),
        sa.Column("helpful_votes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("comment_count", sa.Integer(), nullable=False, server_default="0"),
        # Foreign key to community_comments is added in 10c.
        sa.Column("accepted_comment_id", sa.Uuid()),
        sa.Column("edited_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("deleted_at", _DT),
        sa.CheckConstraint(
            "post_type IN ('question','discussion','poll','milestone','looking_for',"
            "'resource','announcement','ama')",
            name="community_posts_type_valid",
        ),
        sa.CheckConstraint(
            "status IN ('published','hidden','removed')", name="community_posts_status_valid"
        ),
        sa.CheckConstraint(
            "length(trim(title)) BETWEEN 3 AND 300", name="community_posts_title_check"
        ),
        sa.CheckConstraint(
            "length(trim(content)) BETWEEN 1 AND 20000", name="community_posts_content_check"
        ),
        sa.CheckConstraint("helpful_votes >= 0", name="community_posts_helpful_votes_check"),
        sa.CheckConstraint("comment_count >= 0", name="community_posts_comment_count_check"),
    )
    # Feed in one space (newest first, keyset on (created_at, id)).
    op.create_index(
        "community_posts_feed_idx",
        "community_posts",
        ["space_id", "created_at", "id"],
        postgresql_where=_LIVE_POST,
        sqlite_where=_LIVE_POST,
    )
    # Feeds across spaces (for-you, following, trending/top windows).
    op.create_index(
        "community_posts_latest_idx",
        "community_posts",
        ["created_at", "id"],
        postgresql_where=_LIVE_POST,
        sqlite_where=_LIVE_POST,
    )

    op.create_table(
        "community_post_tags",
        sa.Column(
            "post_id",
            sa.Uuid(),
            sa.ForeignKey("community_posts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("tag", sa.String(40), primary_key=True),
        sa.Column("position", sa.SmallInteger(), nullable=False, server_default="0"),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("length(tag) BETWEEN 1 AND 40", name="community_post_tags_tag_check"),
        sa.CheckConstraint("tag = lower(tag)", name="community_post_tags_lower_check"),
        sa.CheckConstraint("position BETWEEN 0 AND 4", name="community_post_tags_position_check"),
    )
    # The tag feed starts from the tag.
    op.create_index("community_post_tags_tag_idx", "community_post_tags", ["tag", "post_id"])

    op.create_table(
        "moderation_scans",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("target_type", sa.String(16), nullable=False),
        sa.Column("target_id", sa.Uuid()),
        sa.Column("space_id", sa.Uuid(), sa.ForeignKey("community_spaces.id", ondelete="CASCADE")),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("engine", sa.String(32), nullable=False, server_default="rules"),
        sa.Column("verdict", sa.String(8), nullable=False),
        sa.Column("matched_rules", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "verdict IN ('allow','flag','block')", name="moderation_scan_verdict_valid"
        ),
        sa.CheckConstraint(
            "target_type IN ('post','comment')", name="moderation_scans_target_type_valid"
        ),
    )
    op.create_index(
        "moderation_scans_target_idx",
        "moderation_scans",
        ["target_type", "target_id", "created_at"],
    )
    # 10d: a space moderator's queue of blocked/flagged attempts.
    op.create_index("moderation_scans_space_idx", "moderation_scans", ["space_id", "created_at"])


def downgrade() -> None:
    op.drop_index("moderation_scans_space_idx", table_name="moderation_scans")
    op.drop_index("moderation_scans_target_idx", table_name="moderation_scans")
    op.drop_table("moderation_scans")
    op.drop_index("community_post_tags_tag_idx", table_name="community_post_tags")
    op.drop_table("community_post_tags")
    op.drop_index("community_posts_latest_idx", table_name="community_posts")
    op.drop_index("community_posts_feed_idx", table_name="community_posts")
    op.drop_table("community_posts")
