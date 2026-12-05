"""Bootstrap platform reference data: community spaces (Step 10a).

Run (from backend/):

    .venv/bin/python scripts/bootstrap_community.py

- Idempotent: slugs that already exist are left exactly as they are (admin
  edits, archiving and staff survive); only missing spaces are inserted, so
  it is safe to run on every deploy.
- NOT dev-gated (unlike ``scripts/seed_dev.py``): every environment needs
  spaces before anyone can post.
- The list lives in ``community_space_service.DEFAULT_SPACES`` so the
  seeder and the service can never drift apart.
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# Allow `python scripts/bootstrap_community.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from app.db.session import async_session_factory  # noqa: E402
from app.services.community_space_service import seed_spaces  # noqa: E402


async def main() -> None:
    async with async_session_factory() as db:
        added = await seed_spaces(db)
    print(f"community spaces: {added} row(s) inserted.")


if __name__ == "__main__":
    asyncio.run(main())
