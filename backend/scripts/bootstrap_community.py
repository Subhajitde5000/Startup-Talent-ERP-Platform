"""Bootstrap platform reference data: community spaces and the default
community content policy (Steps 10a, 10g).

Run (from backend/):

    .venv/bin/python scripts/bootstrap_community.py
    .venv/bin/python scripts/bootstrap_community.py --enable-post-type poll

- Idempotent: slugs that already exist are left exactly as they are (admin
  edits, archiving and staff survive); only missing spaces are inserted, so
  it is safe to run on every deploy.
- NOT dev-gated (unlike ``scripts/seed_dev.py``): every environment needs
  spaces before anyone can post.
- The list lives in ``community_space_service.DEFAULT_SPACES`` so the
  seeder and the service can never drift apart.
- ``--enable-post-type TYPE`` (Step 10f) adds a post type that shipped after
  the spaces were created to the default spaces whose default list has it
  (e.g. ``poll``). Opt-in because it changes existing spaces; each change is
  written to the audit log as the CLI. Admin-created spaces are untouched.
- Step 10g: installs the "Community content" policy (fundraising
  solicitation and upfront recruitment fee phrases, both block) unless a
  policy with that title and version 1.0 exists, so admin edits survive.
  Audited as the CLI.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

# Allow `python scripts/bootstrap_community.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


from app.db.session import async_session_factory  # noqa: E402
from app.models.community import PostType  # noqa: E402
from app.services.community_scan_service import seed_policy  # noqa: E402
from app.services.community_space_service import enable_post_type, seed_spaces  # noqa: E402


async def main(enable: list[PostType]) -> None:
    async with async_session_factory() as db:
        added = await seed_spaces(db)
        print(f"community spaces: {added} row(s) inserted.")
        created = await seed_policy(db)
        print(f"community content policy: {'created' if created else 'already present'}.")
        for post_type in enable:
            changed = await enable_post_type(db, post_type)
            names = ", ".join(changed) if changed else "none"
            print(f"post type {post_type}: enabled in {len(changed)} space(s): {names}.")


def _args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0] if __doc__ else None)
    parser.add_argument(
        "--enable-post-type",
        action="append",
        default=[],
        choices=[PostType.poll.value],
        metavar="TYPE",
        help="add a newly shipped post type to existing default spaces (choices: poll)",
    )
    return parser.parse_args(argv)


if __name__ == "__main__":
    asyncio.run(main([PostType(t) for t in _args().enable_post_type]))
