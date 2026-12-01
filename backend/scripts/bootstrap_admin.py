"""Admin console bootstrap and break-glass commands (Step 15a, plan A12).

Run from backend/:

    # Create the FIRST super admin (refused once any active admin exists).
    ../.venv/bin/python scripts/bootstrap_admin.py create --email ops@forma.app --name "Ops Lead"

    # Lost authenticator AND recovery codes: wipe MFA, end admin sessions.
    ../.venv/bin/python scripts/bootstrap_admin.py reset-mfa --email ops@forma.app

- There is no public admin sign-up: this command (with shell access to the
  server) is the only way the first admin can exist. Further admins are
  created by a super admin in the console (POST /api/v1/admin/staff).
- The password is read with a hidden prompt (asked twice), or from the
  ``FORMA_ADMIN_PASSWORD`` environment variable for non-interactive deploys.
  It is never accepted as a command-line argument (shell history, ``ps``).
- MFA is enrolled at the first admin sign-in (the console shows the QR code).
- NOT dev-gated: it is meant for production. Both commands are audited in
  ``audit_events`` (Step 15b) with ``source_app=cli`` and actor ``system``.
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import os
import sys
from pathlib import Path

# Allow `python scripts/bootstrap_admin.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from app.db.session import async_session_factory  # noqa: E402
from app.services.admin_staff_service import (  # noqa: E402
    BootstrapError,
    bootstrap_first_admin,
    break_glass_reset_mfa,
)

PASSWORD_ENV = "FORMA_ADMIN_PASSWORD"


def _read_password() -> str:
    from_env = os.environ.get(PASSWORD_ENV)
    if from_env:
        return from_env
    if not sys.stdin.isatty():
        raise BootstrapError(f"No terminal for the password prompt: set {PASSWORD_ENV} instead.")
    first = getpass.getpass("Password (min 12 characters): ")
    if getpass.getpass("Repeat password: ") != first:
        raise BootstrapError("The passwords do not match.")
    return first


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Forma admin console bootstrap.")
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("create", help="Create the first super admin.")
    create.add_argument("--email", required=True)
    create.add_argument("--name", required=True, help="Display name.")
    reset = sub.add_parser("reset-mfa", help="Break-glass MFA reset for an admin.")
    reset.add_argument("--email", required=True)
    return parser


async def run(argv: list[str]) -> int:
    args = _parser().parse_args(argv)
    try:
        async with async_session_factory() as db:
            if args.command == "create":
                password = _read_password()
                user = await bootstrap_first_admin(
                    db, email=args.email, display_name=args.name, password=password
                )
                print(
                    f"Super admin {user.primary_email} created. Sign in to the admin console "
                    "to set up the authenticator app."
                )
            else:
                ended = await break_glass_reset_mfa(db, email=args.email)
                print(
                    f"MFA reset for {args.email}; {ended} admin session(s) ended. The next "
                    "sign-in will ask for a new authenticator."
                )
    except BootstrapError as exc:
        print(f"Refused: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(run(sys.argv[1:])))
