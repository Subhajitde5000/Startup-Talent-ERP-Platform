"""Human-readable references such as ``TCK-2026-7KQ2MX``.

One generator for every admin record that shows a reference instead of a
UUID (15h support tickets, 15k compliance incidents and legal holds):
``PREFIX-YYYY-`` + 6 random characters from an alphabet without look-alike
characters (no 0/O, 1/I). The column must carry a unique index; the lookup
here only avoids the rare collision before the insert.
"""

import secrets
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import conflict

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
SUFFIX_LENGTH = 6


def reference(prefix: str, now: datetime) -> str:
    suffix = "".join(secrets.choice(ALPHABET) for _ in range(SUFFIX_LENGTH))
    return f"{prefix}-{now.year}-{suffix}"


async def new_reference(db: AsyncSession, column: Any, prefix: str, now: datetime) -> str:
    """A reference not yet used in ``column`` (8 tries, then 409)."""
    for _ in range(8):
        candidate = reference(prefix, now)
        if await db.scalar(select(column).where(column == candidate)) is None:
            return candidate
    raise conflict("Could not allocate a reference. Please try again.")  # pragma: no cover
