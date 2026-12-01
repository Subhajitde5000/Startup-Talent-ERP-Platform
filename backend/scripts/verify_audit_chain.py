"""Verify the admin audit hash chain from the server shell (Step 15b, D4).

Run from backend/ (e.g. from cron):

    ../.venv/bin/python scripts/verify_audit_chain.py            # incremental
    ../.venv/bin/python scripts/verify_audit_chain.py --full     # every row

Writes an ``audit_integrity_checks`` row (``started_by`` NULL) and an
``audit.integrity.checked`` audit event with actor ``system`` and
``source_app=cli``, exactly like the console button. Exit code: 0 = ok,
1 = gaps, 2 = failed (a row or link does not match), so a cron wrapper can
alert on anything non-zero. NOT dev-gated: meant for production.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

# Allow `python scripts/verify_audit_chain.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.session import async_session_factory  # noqa: E402
from app.models.audit import IntegrityMode, IntegrityStatus  # noqa: E402
from app.services import audit_service  # noqa: E402

EXIT_CODES = {IntegrityStatus.ok: 0, IntegrityStatus.gaps: 1, IntegrityStatus.failed: 2}


async def run(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Verify the Forma admin audit hash chain.")
    parser.add_argument("--full", action="store_true", help="Re-verify every row from id 1.")
    args = parser.parse_args(argv)
    mode = IntegrityMode.full if args.full else IntegrityMode.incremental
    async with async_session_factory() as db:
        check = await audit_service.run_integrity_check(
            db, audit_service.SYSTEM_CLI, mode, started_by=None
        )
    print(
        f"{check.mode} check #{check.id}: {check.status} (rows {check.from_id}.."
        f"{check.verified_through}, gaps {check.gap_count}, mismatches {check.mismatch_count})"
    )
    return EXIT_CODES[IntegrityStatus(check.status)]


if __name__ == "__main__":
    sys.exit(asyncio.run(run(sys.argv[1:])))
