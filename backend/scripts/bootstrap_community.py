"""Bootstrap platform reference data: community spaces (Step 10a) and the
community content-scan policies (Step 10g).

Run (from backend/):

    .venv/bin/python scripts/bootstrap_community.py

- Idempotent: slugs that already exist are left exactly as they are (admin
  edits, archiving and staff survive); only missing spaces are inserted, so
  it is safe to run on every deploy.
- NOT dev-gated (unlike ``scripts/seed_dev.py``): every environment needs
  spaces before anyone can post.
- The list lives in ``community_space_service.DEFAULT_SPACES`` so the
  seeder and the service can never drift apart.
- 10f: spaces still on the original general post-type list get ``poll``
  added (a space an admin edited is left alone).
- 10g: the three "Community: ..." trust policies (one keyword rule each) are
  created when missing, matched by title; existing ones (and admin edits to
  them) are never changed. The PII checks (Aadhaar, PAN, phone, UPI) live in
  code and need no data.
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

# Allow `python scripts/bootstrap_community.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from app.db.session import async_session_factory  # noqa: E402
from app.services.community_scan_service import seed_scan_rules  # noqa: E402
from app.services.community_space_service import enable_polls, seed_spaces  # noqa: E402


async def main() -> None:
    async with async_session_factory() as db:
        added = await seed_spaces(db)
        polls = await enable_polls(db)
        policies = await seed_scan_rules(db)
    print(f"community spaces: {added} row(s) inserted; polls enabled in {polls} space(s).")
    print(f"community scan policies: {policies} inserted.")


if __name__ == "__main__":
    asyncio.run(main())
