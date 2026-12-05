# Steps 10a–10d — community spaces, posts, comments, reactions (backend phase A)

Backend per the approved plan (D1–D15). **Frontend wiring (phase B) has not started:** `frontend/app/community/` still reads `community-data.js`. Schema: Alembic revisions `0071_step10a_community_spaces` → `0072_step10b_community_posts` → `0073_step10c_community_comments` → `0074_step10d_community_reactions` (after `0070_step15q_notifications_read`).

Not in this step: feed tabs, trending and by-tag lists (10e), polls (10f), the pre-publication scan and reports (10g), moderation and removal (10h), AMAs (10i), events (10j–10k), notifications (Step 12) and search (13e).

## Setup

```bash
cd backend
alembic upgrade head
python scripts/bootstrap_community.py          # 11 spaces; idempotent; every environment
ENVIRONMENT=development python scripts/seed_dev.py   # dev only: also 4 demo threads
```

The bootstrap never changes a space that already exists (matched by slug), so admin edits survive re-runs.

## How it works

- **Spaces** are reference data. `allowed_roles` empty = an **open** space for every role; otherwise a **role lounge**. A lounge you cannot enter is listed by name, audience, icon and size only (`has_access: false`). Its detail, members, posts, comments and reactions are all **404**, never 403, so they aren't confirmed to exist. Admins never post as admins; staff use the console (D15).
- **Joining is following.** You do not need to join to post (D2). Space **moderators and hosts** are set only by an admin. They can pin and lock posts, post announcements and pick the accepted answer in their space.
- **You post as a role** (D6). `author_role` must be a role you hold now (`user_roles`, not revoked; else 422 `ROLE_NOT_HELD`) and one the space accepts (else 403 `ROLE_NOT_ALLOWED`). If you leave it out, the server picks your primary role when accepted, else your first accepted role.
- **Anonymous** (D3) is allowed only where the space says so (`hiring-careers`, `talent-lounge`), else 422 `ANONYMOUS_NOT_ALLOWED`. The author is **always stored** but never returned: `author` is null, with no role, expert label or stage badge. `is_mine` tells the author which items are theirs. In anonymous spaces the member list shows staff only, so it cannot reveal who joined a job-seeker lounge.
- **Content is plain text**, published immediately (D14: the scan arrives in 10g). Soft delete only. Statuses are `draft | published | flagged | hidden | removed`. Members see `published` and `flagged`; authors also see their own `hidden` / `removed` posts.
- **Server-owned fields** never come from a client. Every request schema forbids extra keys (422). These are:
  - author, status, stage badge
  - `helpful_votes`, `comment_count`, `view_count`, `member_count`
  - pin, lock, accepted answer, removal reason, edit time
- **Counters** move with an atomic `UPDATE … SET n = n ± 1` in the same transaction as the row change. Reactions, joins and views insert with `ON CONFLICT DO NOTHING RETURNING` against a unique index, and deletes use `RETURNING`. Only a request that really changed a row moves a counter, so races cannot double-count. PostgreSQL tests cover this with concurrent requests.
- **Expert label** (D7) is worked out on read. A comment shows "Verified Mentor", "Verified Investor" or "Verified Founder" when the author holds a **current** 15d verification (`mentor`, `investor`, `founder`) for the role they wrote as. It is never shown on anonymous comments. An expired or revoked verification stops showing at once (one query per page).
- **Stage badge** (D8) comes from the author's startup organization (owner membership first, else the oldest active one), and only on posts written as `startup`.
- **Edit window**: authors can edit their own post or comment for `COMMUNITY_EDIT_WINDOW_MINUTES` (default 60) after posting (409 `EDIT_WINDOW_CLOSED`). Type, space and anonymity cannot change. Authors can always delete.
- **Locked post**: no new comments, helpful votes, edits or accepted-answer changes (409 `POST_LOCKED`). Bookmarks still work because they are private. **Archived space**: readable, and every write is 409 `SPACE_ARCHIVED`. Leaving and deleting your own content still work.
- **Lists** of posts, comments, replies and bookmarks use an opaque `cursor` (keyset on `created_at, id`; shared helper `app/core/cursor.py`). A bad cursor is a 422. Space and member lists use `limit` / `offset` because they are small.

## API — member side (`/api/v1/community`, 27 operations)

All routes need a signed-in user. An admin token gets 401, and suspended or deleted accounts are refused by `get_current_user`. Writes also need a verified email (403 `EMAIL_NOT_VERIFIED`), except bookmarks and views.

| # | Method | Route | Notes |
|---|---|---|---|
| 1 | GET | `/spaces` | `joined`, `limit` ≤ 100, `offset`; archived spaces are left out |
| 2 | GET | `/spaces/{slug}` | Rules + up to 20 staff (hosts first); slugs are case-insensitive |
| 3 | PUT | `/spaces/{slug}/membership` | Join (idempotent; no body fields) |
| 4 | DELETE | `/spaces/{slug}/membership` | Leave (idempotent); staff get 409 `SPACE_STAFF_CANNOT_LEAVE` |
| 5 | GET | `/spaces/{slug}/members` | Hosts, moderators, then newest; staff only in anonymous spaces |
| 6 | POST | `/posts` | 201; see "Posting rules" |
| 7 | GET | `/posts/{id}` | Includes `accepted_answer`, `is_helpful_by_me`, `is_bookmarked_by_me`, `can_edit`, `can_moderate` |
| 8 | PATCH | `/posts/{id}` | Author; `title`, `content`, `tags` |
| 9 | DELETE | `/posts/{id}` | Author; 204; soft delete (also unpins) |
| 10–11 | PUT / DELETE | `/posts/{id}/pin` | Space staff; at most `COMMUNITY_PIN_LIMIT` (3) per space → 409 `PIN_LIMIT` |
| 12–13 | PUT / DELETE | `/posts/{id}/lock` | Space staff |
| 14 | GET | `/me/posts` | Mine, newest first, incl. anonymous and hidden; cursor |
| 15 | GET | `/posts/{id}/comments` | Top-level, oldest first, each with `reply_count`, first 3 `replies`, `replies_next_cursor` |
| 16 | POST | `/posts/{id}/comments` | 201; `body` 1–5,000; `parent_id` for a reply; reply to a reply → 422 `MAX_DEPTH` |
| 17 | PATCH | `/comments/{id}` | Author, within the edit window; `body` only |
| 18 | DELETE | `/comments/{id}` | Author; 204; keeps its place as `is_deleted` if it has replies |
| 19 | GET | `/comments/{id}/replies` | Oldest first; cursor |
| 20 | PUT | `/posts/{id}/accepted-answer` | `{comment_id}`; post author or space staff; questions only (409 `NOT_A_QUESTION`) |
| 21 | DELETE | `/posts/{id}/accepted-answer` | Same permission |
| 22–23 | PUT / DELETE | `/posts/{id}/reactions/{helpful\|bookmark}` | Idempotent; helpful on your own post → 409 `OWN_CONTENT` |
| 24–25 | PUT / DELETE | `/comments/{id}/reactions/helpful` | Idempotent; own comment → 409 `OWN_CONTENT` |
| 26 | GET | `/me/bookmarks` | Most recently saved first; posts you can no longer read drop out |
| 27 | POST | `/posts/{id}/views` | 204; once per viewer, post and UTC day; author's own views not counted |

### Posting rules (POST `/posts`)

- Body: `space_id`, `post_type` (default `question`), `title` 3–300, `content` 1–10,000, `tags` ≤ 5, `is_anonymous`, `author_role`.
- **Tags**: each is 1–30 characters `[A-Za-z0-9_+.-]` starting with a letter or digit. A leading `#` is stripped, and case-insensitive duplicates are dropped.
- **Post types** (D4):
  - `question | discussion | showcase | resource | looking_for | announcement`, as the space allows (422 `POST_TYPE_NOT_ALLOWED`).
  - The UI's **Milestone is `showcase`**.
  - `announcement` is for space staff (403) and can't be anonymous.
  - `poll` → 422 `POLL_NOT_AVAILABLE` (10f); `ama` → 422 `AMA_NOT_AVAILABLE` (10i).
- **Spam caps**:
  - at most 5 links per post (title + content) and 3 per comment (422 `TOO_MANY_LINKS`)
  - at most 10 `@mentions` (422 `TOO_MANY_MENTIONS`)
  - the same title (case-insensitive) and content from the same author within 24 hours → 409 `DUPLICATE_POST`

### Rate limits (per user; settings in `.env.example`)

| Action | Default |
|---|---|
| Posts | 5 per 10 min and 20 per day; **5 per day** for accounts younger than 7 days |
| Comments | 10 per min and 200 per day; **50 per day** for new accounts |
| Helpful votes / bookmarks | 60 per min |
| View pings | 120 per min |
| Join / leave | 30 per min |

## API — admin (`/api/v1/admin/community`, 4 operations)

| # | Method | Route | Level | Notes |
|---|---|---|---|---|
| 1 | GET | `/spaces` | analyst+ (`community.spaces.read`) | All spaces incl. archived; `archived`, `q`, `limit`, `offset`; `staff_count` |
| 2 | POST | `/spaces` | manager+ (`community.spaces.manage`) | 201; `reason` required; 409 `KEY_TAKEN` for a used slug |
| 3 | PATCH | `/spaces/{id}` | manager+ | Send only what changes; `is_archived` archives / restores |
| 4 | PUT | `/spaces/{id}/members/{user_id}` | manager+ | `role_in_space` `moderator`/`host` (joins them if needed) or `member` (removes the staff role); 422 `NO_SPACE_ACCESS` if the user cannot enter the space |

Every admin write is audited with before / after values: `community.space.created`, `community.space.updated` (only the changed fields; a no-op writes nothing) and `community.space.role_set`.

## Spaces created by the bootstrap

| Slug | Who | Anonymous |
|---|---|---|
| `ask-community`, `product-tech`, `fundraising-basics`, `wins-milestones`, `tools-stack` | everyone | no |
| `hiring-careers` | everyone | **yes** |
| `founders-lounge` | startup | no |
| `mentors-circle` | mentor | no |
| `investors-forum` | investor | no |
| `talent-lounge` | jobseeker | **yes** |
| `employers-guild` | employer | no |

## Differences from `database/schema.sql`

- `community_spaces`:
  - `category` dropped; `allowed_roles` already says open vs lounge.
  - `slug` is String(64), lower-case (CHECK).
  - `rules` / `allowed_roles` / `allowed_post_types` are JSON lists, validated by the API.
  - Added `icon`, `member_count`, `is_archived`, `display_order`.
- `community_space_members`: `joined_at` dropped (it equals `created_at`); `updated_at` added.
- `community_posts`:
  - Added `author_role`, `edited_at`, `view_count`.
  - `post_type` adds `looking_for`, `resource`.
  - `tags` is JSONB on PostgreSQL.
  - Counters are kept by the services, not triggers.
  - Full-text, trending and tag indexes are left to 10e / 13e.
- `community_comments`:
  - `is_accepted` dropped: `community_posts.accepted_comment_id` is the single source of truth (one per post by construction).
  - `is_expert` / `expert_label` dropped: computed on read (D7).
  - Added `author_role`, `edited_at`.
- `community_reactions`:
  - `kind` is `helpful | bookmark` only.
  - Two partial unique indexes instead of a `COALESCE` expression index.
  - A CHECK limits bookmarks to posts.
- `community_post_views`:
  - Added `view_date` with unique `(post_id, viewer_id, view_date)`.
  - `viewer_id` is NOT NULL with CASCADE.
  - `viewed_at` dropped (it equals `created_at`).

## Tests

`app/tests/test_community_{spaces,posts,comments,reactions}.py` (81 tests; 3 are PostgreSQL-only race tests). Shared helpers are in `app/tests/community_helpers.py`.

```bash
pytest app/tests/test_community_*.py
FORMA_TEST_DATABASE_URL=postgresql+asyncpg://… pytest app/tests/test_community_*.py
```

## Open items

- **Moderator removal** of others' posts and comments (with a reason, audit and a notice) is 10h. Today only authors delete.
- **View log retention**: the log keeps viewer ids and dates. A 90-day purge is proposed but needs legal review.
- **Content publishes before any scan** (D14) until 10g.
- **Staff lookup of anonymous authors** (audited admin action) arrives with 10h.
