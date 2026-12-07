"""Step 10h: audit chain accepts community moderators acting on the web app.

Revision ID: 0077_step10h_audit_web_actors
Revises: 0076_step10g_moderation_scans

Widens two CHECK constraints on ``audit_events`` (plan D4):

- ``actor_role``: + ``moderator`` (a space moderator/host hiding, removing
  or restoring community content);
- ``source_app``: + ``web`` (those actions come from the member-facing
  app, not the admin console).

PostgreSQL-only, like the jsonb conversion in 0075: the SQLite test
database is built from the models (which already carry the widened
lists), and SQLite cannot drop a table CHECK in place.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0077_step10h_audit_web_actors"
down_revision: str | None = "0076_step10g_moderation_scans"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ROLES_OLD = "'analyst','support','manager','super_admin','system'"
_ROLES_NEW = _ROLES_OLD + ",'moderator'"
_APPS_OLD = "'admin','cli'"
_APPS_NEW = _APPS_OLD + ",'web'"


def _swap(constraint: str, column: str, values: str) -> None:
    op.execute(f"ALTER TABLE audit_events DROP CONSTRAINT {constraint}")
    op.execute(
        f"ALTER TABLE audit_events ADD CONSTRAINT {constraint} CHECK ({column} IN ({values}))"
    )


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    _swap("audit_actor_role_valid", "actor_role", _ROLES_NEW)
    _swap("audit_source_app_valid", "source_app", _APPS_NEW)


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    # Rows written with the new values would violate the old CHECKs.
    op.execute(
        "DELETE FROM audit_events WHERE actor_role = 'moderator' OR source_app = 'web'"
    )
    _swap("audit_actor_role_valid", "actor_role", _ROLES_OLD)
    _swap("audit_source_app_valid", "source_app", _APPS_OLD)
