"""Step 15h: help centre and support tickets.

Revision ID: 0061_step15h_support
Revises: 0060_step15g_fraud_alerts

Four new tables: ``help_articles`` (public articles and internal staff
runbooks), ``support_ticket_categories`` (reference data, inserted by
``scripts/bootstrap_support_categories.py``, never here),
``support_tickets`` and ``support_ticket_messages``. Deviations from
schema.sql are approved in the 15h plan and documented on the models
(``app/models/support.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0061_step15h_support"
down_revision: str | None = "0060_step15g_fraud_alerts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_ROLES = "'startup','mentor','investor','jobseeker','employer','admin'"
_TICKET_STATUSES = "'new','open','pending','on_hold','escalated','resolved','closed'"


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table(
        "help_articles",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slug", sa.String(120), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("topic", sa.String(40)),
        sa.Column("audience", sa.String(16)),
        sa.Column("summary", sa.String(300)),
        sa.Column("body", sa.Text()),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("updated_by", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        *_timestamps(),
        sa.CheckConstraint(
            "status IN ('draft','published','archived')", name="help_article_status_valid"
        ),
        sa.CheckConstraint(
            f"audience IS NULL OR audience IN ({_ROLES})", name="help_article_audience_valid"
        ),
        sa.CheckConstraint(
            "status <> 'published' OR body IS NOT NULL", name="help_article_published_body"
        ),
    )
    op.create_index("help_articles_slug_key", "help_articles", ["slug"], unique=True)
    op.create_index("help_articles_list_idx", "help_articles", ["status", "audience", "topic"])

    op.create_table(
        "support_ticket_categories",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("label", sa.String(100), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        *_timestamps(),
    )
    op.create_index(
        "support_ticket_categories_key_key", "support_ticket_categories", ["key"], unique=True
    )

    op.create_table(
        "support_tickets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("ticket_number", sa.String(20), nullable=False),
        sa.Column("requester_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column(
            "requester_org", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="SET NULL")
        ),
        sa.Column("requester_role", sa.String(16)),
        sa.Column("channel", sa.String(16), nullable=False),
        sa.Column("subject", sa.String(200), nullable=False),
        sa.Column(
            "category_id",
            sa.Uuid(),
            sa.ForeignKey("support_ticket_categories.id", ondelete="SET NULL"),
        ),
        sa.Column("priority", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("assigned_to", sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL")),
        sa.Column("sla_target_at", _DT),
        sa.Column("first_response_at", _DT),
        sa.Column("resolved_at", _DT),
        *_timestamps(),
        sa.CheckConstraint(f"status IN ({_TICKET_STATUSES})", name="support_ticket_status_valid"),
        sa.CheckConstraint(
            "priority IN ('low','normal','high','urgent')", name="support_ticket_priority_valid"
        ),
        sa.CheckConstraint(
            "channel IN ('email','chat','phone','in_app','social')",
            name="support_ticket_channel_valid",
        ),
        sa.CheckConstraint(
            f"requester_role IS NULL OR requester_role IN ({_ROLES})",
            name="support_ticket_role_valid",
        ),
    )
    op.create_index("support_tickets_number_key", "support_tickets", ["ticket_number"], unique=True)
    op.create_index(
        "support_tickets_queue_idx", "support_tickets", ["status", "priority", "sla_target_at"]
    )
    op.create_index(
        "support_tickets_requester_idx",
        "support_tickets",
        ["requester_id", sa.text("created_at DESC")],
    )
    op.create_index("support_tickets_assignee_idx", "support_tickets", ["assigned_to", "status"])

    op.create_table(
        "support_ticket_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "ticket_id",
            sa.Uuid(),
            sa.ForeignKey("support_tickets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("author_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("from_staff", sa.Boolean(), nullable=False),
        sa.Column("is_internal", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("NOT is_internal OR from_staff", name="support_message_internal_staff"),
    )
    op.create_index(
        "support_ticket_messages_ticket_idx",
        "support_ticket_messages",
        ["ticket_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("support_ticket_messages_ticket_idx", table_name="support_ticket_messages")
    op.drop_table("support_ticket_messages")
    op.drop_index("support_tickets_assignee_idx", table_name="support_tickets")
    op.drop_index("support_tickets_requester_idx", table_name="support_tickets")
    op.drop_index("support_tickets_queue_idx", table_name="support_tickets")
    op.drop_index("support_tickets_number_key", table_name="support_tickets")
    op.drop_table("support_tickets")
    op.drop_index("support_ticket_categories_key_key", table_name="support_ticket_categories")
    op.drop_table("support_ticket_categories")
    op.drop_index("help_articles_list_idx", table_name="help_articles")
    op.drop_index("help_articles_slug_key", table_name="help_articles")
    op.drop_table("help_articles")
