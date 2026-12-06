# Steps 10a–10h — community spaces, posts, comments, reactions, feed, polls, scan, moderation

10a–10d: backend per the approved plan (D1–D15), frontend wired (phase B). 10e–10h: **backend phase A only** (see the section at the end); the frontend does not call these routes yet. Schema: Alembic revisions `0071_step10a_community_spaces` → `0072_step10b_community_posts` → `0073_step10c_community_comments` → `0074_step10d_community_reactions` → `0075_step10e_community_feed` → `0076_step10f_community_polls` → `0077_step10g_content_scan` → `0078_step10h_moderation` (after `0070_step15q_notifications_read`).

Not here: AMAs (10i), events (10j–10k), notifications (Step 12) and search (13e).

## Setup

```bash
cd backend
alembic upgrade head
python scripts/bootstrap_community.py          # 11 spaces + the community scan policy (10g); idempotent; every environment
python scripts/bootstrap_community.py --enable-post-type poll   # existing installs: allow polls (10f) in every space but wins-milestones
ENVIRONMENT=development python scripts/seed_dev.py   # dev only: also 4 demo threads, space joins and bookmarks
```

The bootstrap never changes a space that already exists (matched by slug), so admin edits survive re-runs.

## How it works

- **Spaces** are reference data. `allowed_roles` empty = an **open** space for every role; otherwise a **role lounge**. A lounge you cannot enter is listed by name, audience, icon and size only (`has_access: false`). Its detail, members, posts, comments and reactions are all **404**, never 403, so they aren't confirmed to exist. Admins never post as admins; staff use the console (D15).
- **Joining is following.** You do not need to join to post (D2). Space **moderators and hosts** are set only by an admin. They can pin and lock posts, post announcements and pick the accepted answer in their space.
- **You post as a role** (D6). `author_role` must be a role you hold now (`user_roles`, not revoked; else 422 `ROLE_NOT_HELD`) and one the space accepts (else 403 `ROLE_NOT_ALLOWED`). If you leave it out, the server picks your primary role when accepted, else your first accepted role.
- **Anonymous** (D3) is allowed only where the space says so (`hiring-careers`, `talent-lounge`), else 422 `ANONYMOUS_NOT_ALLOWED`. The author is **always stored** but never returned: `author` is null, with no role, expert label or stage badge. `is_mine` tells the author which items are theirs. In anonymous spaces the member list shows staff only, so it cannot reveal who joined a job-seeker lounge.
- **Content is plain text**, scanned before it is saved (10g, below). Soft delete only. Statuses are `draft | published | flagged | hidden | removed`. Members see `published` and `flagged`; authors also see their own `hidden` / `removed` posts.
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

## API — member side (`/api/v1/community`, 10a–10d: 28 operations)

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
| 28 | GET | `/me/stats` | Mine only: `helpful_votes_received` (my non-deleted posts and comments, anonymous included) and `accepted_answers` (my non-deleted comments accepted on a non-deleted post). Feeds the sidebar stats card |

### Posting rules (POST `/posts`)

- Body: `space_id`, `post_type` (default `question`), `title` 3–300, `content` 1–10,000, `tags` ≤ 5, `is_anonymous`, `author_role`.
- **Tags**: each is 1–30 characters `[A-Za-z0-9_+.-]` starting with a letter or digit. A leading `#` is stripped, and case-insensitive duplicates are dropped.
- **Post types** (D4):
  - `question | discussion | showcase | resource | looking_for | announcement`, as the space allows (422 `POST_TYPE_NOT_ALLOWED`).
  - The UI's **Milestone is `showcase`**.
  - `announcement` is for space staff (403) and can't be anonymous.
  - `poll` needs a `poll` object (10f, below); `ama` → 422 `AMA_NOT_AVAILABLE` (10i).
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

## API — admin (`/api/v1/admin/community`, 10a–10d: 4 operations)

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

`app/tests/test_community_{spaces,posts,comments,reactions,feed,polls,scan,moderation}.py`; the PostgreSQL-only race tests skip on SQLite. Shared helpers are in `app/tests/community_helpers.py`.

```bash
pytest app/tests/test_community_*.py
FORMA_TEST_DATABASE_URL=postgresql+asyncpg://… pytest app/tests/test_community_*.py
```

## Open items

- **View log retention**: the log keeps viewer ids and dates. A 90-day purge is proposed but needs legal review.
- **Notices** to authors on hide / removal, and to reporters on outcomes, wait for notifications (Step 12); today they read the note on the item and `GET /reports`.
- **Scan rules** are keyword phrases plus four built-in PII patterns; no regex or classifier rules yet.
- **Frontend** for 10e–10h (phase B) has not started.

---

## Steps 10e–10h (backend phase A)

### 10e — feed and trending tags

| Method | Route | Notes |
|---|---|---|
| GET | `/feed` | `tab=for_you\|following\|unanswered\|top_week`, `space`, `tag`, `post_type`, `cursor`, `limit` ≤ 50. A space's first page also returns `pinned` (≤ 3) |
| GET | `/tags/trending` | `space`, `limit` ≤ 20; top tags over 7 days |

- **For you**: every post you can read, newest first. **Following**: posts in spaces you joined. **Unanswered**: questions with no comments and no accepted answer, not your own. **Top this week**: score = 2 × helpful + comments over 7 days.
- Flagged posts are listed; archived spaces are left out unless `space=` names one. A lounge you cannot enter is a 404.
- Tags match case-insensitively through `tag_keys` (lower-cased JSONB, GIN index on PostgreSQL).
- **100k-post timing** (PostgreSQL 16, in-process ASGI, 20 requests per case after warm-up): every tab, space, tag, combined filter, trending call and deep cursor page (page 51) had a median of 10–33 ms and a max of 51 ms or less.

### 10f — polls

- Create with `post_type: "poll"` and `poll: {options: [2–6 labels, 1–120 chars, no case-insensitive duplicates], closes_at?}`: 1 hour to 30 days ahead (422 `INVALID_CLOSE_TIME`); left out or null, it closes 7 days after posting. Not allowed in `wins-milestones`.
- `PUT /posts/{id}/poll/vote` `{option_id}`: votes are final (409 `ALREADY_VOTED`); 409 `POLL_CLOSED`; 404 `POLL_NOT_FOUND` / `POLL_OPTION_NOT_FOUND`.
- `POST /posts/{id}/poll/close`: the author or space staff. A staff close of someone else's poll is audited (`community.poll.closed`).
- Counts are shown only after you vote or once the poll closes. Locked posts and archived spaces refuse votes.

### 10g — pre-publication scan and reports

Every post / comment create and edit runs the scan before saving:

| Verdict | Effect |
|---|---|
| allow | saved as usual |
| flag | saved as `flagged` (still visible) and a 15e `content` case is opened or joined |
| block | 422 `CONTENT_BLOCKED` with the issues in `details`; nothing is saved |

- **Built-in rules**: Aadhaar number (checksum) and PAN → block; Indian mobile number and UPI ID → flag.
- **Policy rules** (15g, surface `community`): the bootstrap seeds solicitation and fee phrases (block). Action mapping: allow → allow; flag / escalate / restrict → flag; hide / remove / suspend → block.
- Every flag and block writes a `moderation_scans` row (rule names, trigger, actor; **never the text**). Blocked attempts have no `target_id`.
- Edits never clear a flag; dismissing the case (no removal) puts the item back to `published`.
- `POST /scan` (`title`, `content`): a dry run for the composer, `COMMUNITY_SCAN_LIMIT` (30) per minute, stores nothing.
- `POST /api/v1/reports` accepts `post` and `comment` targets (404 if you cannot see it, 409 `SELF_REPORT`, category `solicitation` added). Reports never hide anything by themselves.
- `GET /api/v1/reports`: your own reports with `outcome` `action_taken`, `no_action` or null (open).

### 10h — moderation

**Space staff** (moderators and hosts of that space; member token):

| Method | Route | Notes |
|---|---|---|
| PUT / DELETE | `/posts/{id}/hidden` | PUT body `{reason}` 3–500. Hide unpins the post; idempotent |
| PUT / DELETE | `/comments/{id}/hidden` | Same; the post's `comment_count` moves |
| GET | `/reported?space=` | The Reported tab: flagged or reported items with report counts by category, scan rule names and severity. Never shows reporters or report text. Cursor |

- Your own content → 409 `SELF_ACTION`; an admin or 15e action → 409 `ADMIN_HIDDEN` (space staff cannot undo it); removed → 409 `INVALID_STATE`; other space → 403; a hidden item you cannot see → 404.
- Audited as the member (`actor_role` `member`, `source_app` `app`, permission `community.space_staff`); pin and lock by space staff are audited too.
- The author sees the item with its `moderation_note` (the hide reason, the 15e resolve note or a default); everyone else gets 404. Staff of the space still see it.

**Admin** (`/api/v1/admin/community`):

| Method | Route | Level | Notes |
|---|---|---|---|
| GET | `/reported` | support+ | `space`, `target_type`, `limit`, `offset`; adds `case_ids`, `moderated_via` |
| POST | `/posts/{id}/moderation` | support+ (`community.moderate`) | `{reason, action}`: `hide`, `unhide`, `pin`, `unpin`, `lock`, `unlock`. `changed: false` (no audit row) when already in that state; `PIN_LIMIT` applies |
| POST | `/comments/{id}/moderation` | support+ | `hide`, `unhide` |
| POST | `/author-lookups` | manager+ (`community.authors.reveal`) | `{reason, target_type, target_id}` → the real author of an (anonymous) item. Audited `community.author.revealed`; `COMMUNITY_AUTHOR_LOOKUP_LIMIT` (20) per hour |
| GET | `/mutes` | analyst+ (`community.mutes.read`) | `active`, `user_id`, `limit`, `offset` |
| POST | `/mutes` | support+ | 201; `{reason, user_id, muted_until}` 1 hour–30 days; one active mute per user (409 `ALREADY_MUTED`) |
| POST | `/mutes/{id}/lift` | support+ | `{reason}`; already lifted → 409 `INVALID_STATE` |

- **Muted** members get 403 `COMMUNITY_MUTED` on posts, comments, edits, reactions, poll votes / closes, joins and space-staff moderation. Reading, bookmarks, leaving and deleting their own content still work. A ban is the 15c account suspension.
- **Removal** is a 15e case resolved with `removed` (the status before is stored); an overturned 15f appeal restores it. The author's appeal works on content cases.

New error codes: `CONTENT_BLOCKED`, `COMMUNITY_MUTED`, `ADMIN_HIDDEN`, `ALREADY_MUTED`, `POLL_NOT_FOUND`, `POLL_OPTION_NOT_FOUND`, `POLL_CLOSED`, `ALREADY_VOTED`, `INVALID_CLOSE_TIME` (`POLL_NOT_AVAILABLE` is gone).

### Differences from `database/schema.sql` (10e–10h)

- `community_posts`: `tag_keys` added (case-insensitive tag filter); `poll_closes_at`; `moderated_by`, `moderated_at`, `moderated_via` (`space` / `admin` / `case`, so space staff cannot undo admin actions). No `helpful_votes` index.
- `community_comments`: `removed_reason`, `moderated_*` added.
- `community_poll_options`, `community_poll_votes`, `community_mutes`: not in schema.sql (approved gap tables).
- `moderation_scans`: flag / block rows only, no stored text; `target_id` NULL for blocked attempts; `actor_id` and `trigger` added.
- CHECK lists widened: report category `solicitation`, report / case targets `post` / `comment`, policy surface `community`, audit role `member`, source `app`, 12 `community.*` actions.
