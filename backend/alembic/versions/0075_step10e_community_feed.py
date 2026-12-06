"""Step 10e: community feed indexes and case-insensitive tag keys.

Revision ID: 0075_step10e_community_feed
Revises: 0074_step10d_community_reactions

- ``community_posts.tag_keys`` (plan E1): a lower-cased copy of ``tags``,
  written by the service, backfilled here for existing posts.
- ``community_posts_feed_idx`` is rebuilt to cover flagged posts too
  (plan E2: flagged posts are published and waiting for review).
- New ``community_posts_recent_idx`` (cross-space tabs), partial
  ``community_posts_unanswered_idx`` and, on PostgreSQL only, a GIN index on
  ``tag_keys`` for the tag filter.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0075_step10e_community_feed"
down_revision: str | None = "0074_step10d_community_reactions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_VISIBLE = "status IN ('published','flagged') AND deleted_at IS NULL"
_UNANSWERED = "post_type = 'question' AND comment_count = 0 AND accepted_comment_id IS NULL"
_OLD_FEED = "status = 'published' AND deleted_at IS NULL"


def _where(sql: str) -> dict[str, sa.TextClause]:
    return {"postgresql_where": sa.text(sql), "sqlite_where": sa.text(sql)}


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    op.add_column(
        "community_posts",
        sa.Column(
            "tag_keys",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
    )
    if is_pg:
        op.execute(
            "UPDATE community_posts SET tag_keys = COALESCE("
            "(SELECT jsonb_agg(lower(t)) FROM jsonb_array_elements_text(tags) AS t), "
            "'[]'::jsonb) WHERE jsonb_array_length(tags) > 0"
        )
    else:
        posts = sa.table(
            "community_posts", sa.column("id", sa.Uuid()), sa.column("tags", sa.JSON())
        )
        keys = sa.table(
            "community_posts", sa.column("id", sa.Uuid()), sa.column("tag_keys", sa.JSON())
        )
        for row_id, tags in bind.execute(sa.select(posts.c.id, posts.c.tags)).all():
            if tags:
                bind.execute(
                    sa.update(keys)
                    .where(keys.c.id == row_id)
                    .values(tag_keys=[str(t).lower() for t in tags])
                )

    op.drop_index("community_posts_feed_idx", table_name="community_posts")
    op.create_index(
        "community_posts_feed_idx",
        "community_posts",
        ["space_id", sa.text("created_at DESC"), "id"],
        **_where(_VISIBLE),
    )
    op.create_index(
        "community_posts_recent_idx",
        "community_posts",
        [sa.text("created_at DESC"), "id"],
        **_where(_VISIBLE),
    )
    op.create_index(
        "community_posts_unanswered_idx",
        "community_posts",
        [sa.text("created_at DESC"), "id"],
        **_where(f"{_UNANSWERED} AND {_VISIBLE}"),
    )
    if is_pg:
        op.create_index(
            "community_posts_tag_keys_idx",
            "community_posts",
            ["tag_keys"],
            postgresql_using="gin",
            postgresql_ops={"tag_keys": "jsonb_path_ops"},
        )


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.drop_index("community_posts_tag_keys_idx", table_name="community_posts")
    op.drop_index("community_posts_unanswered_idx", table_name="community_posts")
    op.drop_index("community_posts_recent_idx", table_name="community_posts")
    op.drop_index("community_posts_feed_idx", table_name="community_posts")
    op.create_index(
        "community_posts_feed_idx",
        "community_posts",
        ["space_id", sa.text("created_at DESC"), "id"],
        **_where(_OLD_FEED),
    )
    op.drop_column("community_posts", "tag_keys")
