"""Bootstrap platform reference data: community spaces (Step 10a).

Run (from backend/):

    .venv/bin/python scripts/bootstrap_community_spaces.py

- Idempotent: slugs that already exist keep their values (admin edits and
  archive flags survive a re-run); only missing rows are inserted, so it
  is safe to run on every deploy.
- NOT dev-gated (unlike ``scripts/seed_dev.py``): every environment needs
  the open topic spaces and the role lounges before anyone can post.
- The vocabulary lives in ``community_space_service.DEFAULT_SPACES`` so
  the seeder and the service can never drift apart. Member counts start
  at 0 (the demo numbers in the frontend were decoration).
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# Allow `python scripts/bootstrap_community_spaces.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from app.db.session import async_session_factory  # noqa: E402
from app.services.community_space_service import seed_spaces  # noqa: E402


async def main() -> None:
    async with async_session_factory() as db:
        added = await seed_spaces(db)
    print(f"community spaces: {added} row(s) inserted.")


if __name__ == "__main__":
    asyncio.run(main())
