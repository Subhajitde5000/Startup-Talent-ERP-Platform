"""Bootstrap platform reference data: support ticket categories (15h, plan H10).

Run (from backend/):

    .venv/bin/python scripts/bootstrap_support_categories.py

- Idempotent: keys that already exist keep their values (and their
  ``is_active`` flag); only missing rows are inserted, so it is safe to run
  on every deploy.
- NOT dev-gated (unlike ``scripts/seed_dev.py``): every environment needs
  categories before a user can file a categorised ticket (a ticket without
  a category still works).
- The vocabulary lives in ``support_service.DEFAULT_CATEGORIES`` so the
  seeder and the service can never drift apart.
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# Allow `python scripts/bootstrap_support_categories.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from app.db.session import async_session_factory  # noqa: E402
from app.services.support_service import seed_categories  # noqa: E402


async def main() -> None:
    async with async_session_factory() as db:
        added = await seed_categories(db)
    print(f"support ticket categories: {added} row(s) inserted.")


if __name__ == "__main__":
    asyncio.run(main())
