"""Step 15i: data requests (authority types, assignee FK) and consent.

Revision ID: 0062_step15i_data_req_consent
Revises: 0061_step15h_support

``data_requests`` (exists since Step 3a):
- ``request_type`` widened from varchar(13) to varchar(32) and the CHECK
  re-created with three request types from an authority
  (``law_enforcement``, ``regulatory_inquiry``, ``legal_process``).
- New CHECK ``data_requests_authority_check``: those types must name the
  ``authority``. Existing rows are all rights requests, so they pass
  (self-service rows already carry ``authority = 'self_service'``).
- ``assigned_to`` gets the FK to ``admin_members.user_id`` (ON DELETE SET
  NULL) that Step 3a left for Step 15. Values that are not an admin
  member are cleared first so the FK can be added.
- New index ``data_requests_assignee_idx (assigned_to, status)``.

Two new tables: ``consent_records`` (notice versions) and
``user_consents`` (append-only decisions). Deviations from schema.sql are
approved in the 15i plan and documented on the models
(``app/models/consent.py``, ``app/models/profile.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.

Downgrade refuses to run while authority requests exist (narrowing the
column and the CHECK would otherwise fail or lose them); close and remove
them by hand first.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0062_step15i_data_req_consent"
down_revision: str | None = "0061_step15h_support"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_RIGHTS = "'access','erasure','rectification','portability','restriction','objection'"
_AUTHORITY = "'law_enforcement','regulatory_inquiry','legal_process'"
_TYPE_CHECK = "data_requests_request_type_check"
_ASSIGNEE_FK = "data_requests_assigned_to_fkey"


def upgrade() -> None:
    # ---------------------------------------------------------- data_requests
    op.drop_constraint(_TYPE_CHECK, "data_requests", type_="check")
    op.alter_column(
        "data_requests",
        "request_type",
        existing_type=sa.String(13),
        type_=sa.String(32),
        existing_nullable=False,
    )
    op.create_check_constraint(
        _TYPE_CHECK, "data_requests", f"request_type IN ({_RIGHTS},{_AUTHORITY})"
    )
    op.create_check_constraint(
        "data_requests_authority_check",
        "data_requests",
        f"request_type NOT IN ({_AUTHORITY}) OR authority IS NOT NULL",
    )
    op.execute(
        "UPDATE data_requests SET assigned_to = NULL WHERE assigned_to IS NOT NULL"
        " AND assigned_to NOT IN (SELECT user_id FROM admin_members)"
    )
    op.create_foreign_key(
        _ASSIGNEE_FK,
        "data_requests",
        "admin_members",
        ["assigned_to"],
        ["user_id"],
        ondelete="SET NULL",
    )
    op.create_index("data_requests_assignee_idx", "data_requests", ["assigned_to", "status"])

    # ---------------------------------------------------------- consent
    op.create_table(
        "consent_records",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("version", sa.String(32), nullable=False),
        sa.Column("language", sa.String(8), nullable=False),
        sa.Column("body", sa.Text()),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("published_at", _DT),
        sa.Column("last_audited_at", _DT),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("status IN ('draft','active','retired')", name="consent_status_valid"),
        sa.CheckConstraint(
            "status <> 'active' OR (body IS NOT NULL AND published_at IS NOT NULL)",
            name="consent_published_body",
        ),
    )
    op.create_index(
        "consent_records_version_key",
        "consent_records",
        ["key", "version", "language"],
        unique=True,
    )
    op.create_index(
        "consent_records_active_key",
        "consent_records",
        ["key", "language"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
        sqlite_where=sa.text("status = 'active'"),
    )

    op.create_table(
        "user_consents",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "consent_id",
            sa.Uuid(),
            sa.ForeignKey("consent_records.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("accepted", sa.Boolean(), nullable=False),
        sa.Column("ip", sa.String(45)),
        sa.Column("user_agent", sa.String(255)),
        sa.Column("accepted_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "user_consents_user_idx",
        "user_consents",
        ["user_id", sa.text("accepted_at DESC")],
    )
    op.create_index(
        "user_consents_consent_idx",
        "user_consents",
        ["consent_id", "user_id", sa.text("accepted_at DESC")],
    )


def downgrade() -> None:
    bind = op.get_bind()
    authority_rows = bind.execute(
        sa.text(f"SELECT count(*) FROM data_requests WHERE request_type IN ({_AUTHORITY})")
    ).scalar()
    if authority_rows:
        raise RuntimeError(
            f"{authority_rows} authority data request(s) exist; remove them before "
            "downgrading past 0062."
        )

    op.drop_index("user_consents_consent_idx", table_name="user_consents")
    op.drop_index("user_consents_user_idx", table_name="user_consents")
    op.drop_table("user_consents")
    op.drop_index("consent_records_active_key", table_name="consent_records")
    op.drop_index("consent_records_version_key", table_name="consent_records")
    op.drop_table("consent_records")

    op.drop_index("data_requests_assignee_idx", table_name="data_requests")
    op.drop_constraint(_ASSIGNEE_FK, "data_requests", type_="foreignkey")
    op.drop_constraint("data_requests_authority_check", "data_requests", type_="check")
    op.drop_constraint(_TYPE_CHECK, "data_requests", type_="check")
    op.alter_column(
        "data_requests",
        "request_type",
        existing_type=sa.String(32),
        type_=sa.String(13),
        existing_nullable=False,
    )
    op.create_check_constraint(_TYPE_CHECK, "data_requests", f"request_type IN ({_RIGHTS})")
