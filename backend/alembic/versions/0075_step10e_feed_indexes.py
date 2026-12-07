"""Step 10e: community feed indexes and lower-case tags.

Revision ID: 0075_step10e_feed_indexes
Revises: 0074_step10d_community_reactions

No new tables. On ``community_posts``:

- ``community_posts_feed_idx`` is re-created to cover ``published`` and
  ``flagged`` posts (members see both; the old ``published``-only predicate
  could never serve the feed query), with ``id DESC`` so it matches the
  feed order ``created_at DESC, id DESC`` and the keyset cursor exactly.
- New ``community_posts_recent_idx (created_at DESC, id DESC)`` for the
  all-spaces feed and "Top this week", and
  ``community_posts_unanswered_idx`` for questions without an accepted
  answer.
- New GIN ``community_posts_tags_idx (tags jsonb_path_ops)`` for the tag
  filter (PostgreSQL only, like the rest of these migrations).
- Data fix: tags become lower-case (plan D6), keeping their order and
  dropping duplicates that only differed by case. The downgrade cannot know
  the old spelling, so it leaves the tags lower-case.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0075_step10e_feed_indexes"
down_revision: str | None = "0074_step10d_community_reactions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_VISIBLE = "status IN ('published','flagged') AND deleted_at IS NULL"
_OLD_FEED = "status = 'published' AND deleted_at IS NULL"
_UNANSWERED = f"post_type = 'question' AND accepted_comment_id IS NULL AND {_VISIBLE}"


def _where(clause: str) -> dict[str, sa.TextClause]:
    return {"postgresql_where": sa.text(clause), "sqlite_where": sa.text(clause)}


def upgrade() -> None:
    op.drop_index("community_posts_feed_idx", table_name="community_posts")
    op.create_index(
        "community_posts_feed_idx",
        "community_posts",
        ["space_id", sa.text("created_at DESC"), sa.text("id DESC")],
        **_where(_VISIBLE),
    )
    op.create_index(
        "community_posts_recent_idx",
        "community_posts",
        [sa.text("created_at DESC"), sa.text("id DESC")],
        **_where(_VISIBLE),
    )
    op.create_index(
        "community_posts_unanswered_idx",
        "community_posts",
        [sa.text("created_at DESC"), sa.text("id DESC")],
        **_where(_UNANSWERED),
    )
    op.create_index(
        "community_posts_tags_idx",
        "community_posts",
        ["tags"],
        postgresql_using="gin",
        postgresql_ops={"tags": "jsonb_path_ops"},
    )
    op.execute(
        """
        UPDATE community_posts AS p
        SET tags = sub.tags
        FROM (
            SELECT id, COALESCE(
                (SELECT jsonb_agg(t.tag ORDER BY t.first_at)
                 FROM (SELECT lower(e.value) AS tag, min(e.ord) AS first_at
                       FROM jsonb_array_elements_text(c.tags) WITH ORDINALITY AS e(value, ord)
                       GROUP BY lower(e.value)) AS t),
                '[]'::jsonb) AS tags
            FROM community_posts AS c
            WHERE c.tags::text <> lower(c.tags::text)
        ) AS sub
        WHERE p.id = sub.id
        """
    )


def downgrade() -> None:
    op.drop_index("community_posts_tags_idx", table_name="community_posts")
    op.drop_index("community_posts_unanswered_idx", table_name="community_posts")
    op.drop_index("community_posts_recent_idx", table_name="community_posts")
    op.drop_index("community_posts_feed_idx", table_name="community_posts")
    op.create_index(
        "community_posts_feed_idx",
        "community_posts",
        ["space_id", sa.text("created_at DESC"), "id"],
        **_where(_OLD_FEED),
    )
