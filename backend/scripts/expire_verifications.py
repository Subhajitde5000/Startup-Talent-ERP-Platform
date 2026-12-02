"""Expire verifications past ``expires_at`` (Step 15d, plan D9).

Run from backend/ (e.g. daily from cron):

    ../.venv/bin/python scripts/expire_verifications.py

Idempotent: a request already marked ``expired`` is never touched again.
Each expiry writes one ``verification.expired`` audit event with actor
``system`` and ``source_app=cli``, updates ``users.verification`` /
``organizations.verified_at``, and emails the applicant (the user, or the
organization's owners and admins). Prints the number of expired requests.
NOT dev-gated: meant for production.
"""

from __future__ import annotations

import asyncio
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

# Allow `python scripts/expire_verifications.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.session import async_session_factory  # noqa: E402
from app.services import verification_service  # noqa: E402


async def run(session_factory: Callable[[], Any] = async_session_factory) -> int:
    async with session_factory() as db:
        result = await verification_service.expire_due(db)
    # Emails go out only after the expiry is committed.
    await verification_service.send_notices(result.notices)
    return result.expired


if __name__ == "__main__":
    print(f"expired verifications: {asyncio.run(run())}")
