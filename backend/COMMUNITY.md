# Steps 10a–10g — community spaces, posts, comments, reactions, feed, polls, scan and reports

- **10a–10d:** backend (plan D1–D15) and frontend wiring are done.
- **10e–10g:** backend (plan D1–D19 of the 10e–10h plan) and frontend wiring are done. The UI has all feed tabs, the "Questions to help with" rail card (Unanswered tab, 3 posts), poll compose and voting, the compose scan panel (`POST /scan`, debounced) and the report dialog for posts and comments (it shows my earlier report's status from `GET /reports/mine`). There is no trending-tags card: the old UI had none, and the API stays unused for now.

Schema: Alembic revisions `0071_step10a_community_spaces` → `0072_step10b_community_posts` → `0073_step10c_community_comments` → `0074_step10d_community_reactions` → `0075_step10e_feed_indexes` → `0076_step10f_community_polls` → `0077_step10g_moderation_scans`.

Not built yet: space moderation, mutes and the anonymous-author lookup (10h), AMAs (10i), events (10j–10k), notifications (Step 12) and search (13e).

## Setup

```bash
cd backend
alembic upgrade head
python scripts/bootstrap_community.py          # 11 spaces + 3 scan policies; idempotent; every environment
ENVIRONMENT=development python scripts/seed_dev.py   # dev only: also 4 demo threads + 1 demo poll (real votes)
```

The bootstrap never changes a space or a policy that already exists (matched by slug / title), so admin edits survive re-runs. One exception, for 10f: a space whose post types are still exactly the original default list gets `poll` added.

## How it works

- **Spaces** are reference data. `allowed_roles` empty = an **open** space for every role; otherwise a **role lounge**. A lounge you cannot enter is listed by name, audience, icon and size only (`has_access: false`). Its detail, members, posts, comments and reactions are all **404**, never 403, so they aren't confirmed to exist. Admins never post as admins; staff use the console (D15).
- **Joining is following.** You do not need to join to post (D2). Space **moderators and hosts** are set only by an admin. They can pin and lock posts, post announcements and pick the accepted answer in their space.
- **You post as a role** (D6). `author_role` must be a role you hold now (`user_roles`, not revoked; else 422 `ROLE_NOT_HELD`) and one the space accepts (else 403 `ROLE_NOT_ALLOWED`). If you leave it out, the server picks your primary role when accepted, else your first accepted role.
- **Anonymous** (D3) is allowed only where the space says so (`hiring-careers`, `talent-lounge`), else 422 `ANONYMOUS_NOT_ALLOWED`. The author is **always stored** but never returned: `author` is null, with no role, expert label or stage badge. `is_mine` tells the author which items are theirs. In anonymous spaces the member list shows staff only, so it cannot reveal who joined a job-seeker lounge.
- **Content is plain text** and is scanned before it is saved (10g, see below). Soft delete only. Statuses are `draft | published | flagged | hidden | removed`. Members see `published` and `flagged`; authors also see their own `hidden` / `removed` posts.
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

### Feed (10e)

`GET /posts?tab=&space=&tag=&post_type=&cursor=&limit=` (limit 1–50, default 20). It only ever shows `published` and `flagged` posts in spaces your roles can enter.

| `tab` | Shows | Order |
|---|---|---|
| `for_you` (default) | every space you can enter (D2; no personal ranking yet) | newest first |
| `following` | only the spaces you joined | newest first |
| `unanswered` | questions with no accepted answer, not locked (D3). The right rail uses `limit=3` (D8) | newest first |
| `top` | posts from the last 7 days (D4) | most helpful votes, then newest |

- `space` = a slug. An unknown space and a lounge you can't enter are both 404.
- With `space` on `for_you`, page 1 also returns `pinned` (≤ 3, newest pin first). Those posts are left out of `items` (D5). Otherwise `pinned` is `[]`.
- `tag` is exact and case-insensitive; a leading `#` is fine. Tags are stored lower-case (D6; migration 0075 lower-cased old ones).
- **Top's cursor** carries the vote count. It only works on `tab=top`, and the other tabs' cursors don't work there (422). Votes can change between pages, so a post can rarely repeat or be skipped. That is accepted for a weekly list.
- `GET /tags/trending?space=&limit=` (limit 1–20, default 10) → `{items: [{tag, score, post_count}], window_days: 7}`. `score` = posts + helpful votes + comments of the posts with that tag from the last 7 days that you can see (D7). It is computed live, with no cache.
- **Indexes:** `community_posts_feed_idx (space_id, created_at DESC, id DESC)`, `_recent_idx (created_at DESC, id DESC)` and `_unanswered_idx`, all partial on visible posts, plus GIN `_tags_idx (tags jsonb_path_ops)`. The visible-status and question constants are written into the SQL text, so PostgreSQL can match the partial indexes even with reused prepared statements.
- **Speed on 100k posts (PostgreSQL, through the API, this sandbox):** every tab and filter runs in about 20–35 ms. The plans use the indexes, with no sequential scan; `test_community_feed_perf.py` checks and prints this.

### Polls (10f)

- **Creating:** `POST /posts` with `post_type: poll`, `poll_options` (2–6 labels, each 1–120 characters, no case-insensitive duplicates) and an optional `poll_closes_at`. It must include a time zone and be 1 hour to 30 days away; the default is 7 days. The title is the question.
- `poll_options` and `poll_closes_at` on any other post type are a 422. Options never change. Once there are votes, the title can't change either (409 `POLL_HAS_VOTES`).
- **Voting:** `PUT /posts/{id}/poll/vote {option_id}` → `CommunityPollRead`. One vote per member, and it is final.
  - Sending the same option again is a 200 no-op. A different option → 409 `ALREADY_VOTED`.
  - Other errors: 409 `NOT_A_POLL`, `POLL_CLOSED`, `POST_LOCKED`, `SPACE_ARCHIVED`.
  - An option from another poll → 422. A post you can't read → 404.
  - Needs a verified email. Uses the helpful-vote rate limit.
- **Results:** every post has `poll` (null if it isn't a poll): `options [{id, label, position, vote_count}]`, `total_votes`, `closes_at`, `is_closed`, `results_visible`, `my_option_id`.
  - `vote_count` is null until you have voted or the poll has closed (the author too).
  - Who voted is never returned.
- **Counting:** the vote row is inserted with `ON CONFLICT DO NOTHING RETURNING` on unique `(post_id, user_id)`. Only an inserted row adds 1 to the option. A PostgreSQL race test checks this with double-clicks, one member racing different options, and many members at once.

### Pre-publication scan (10g)

Every new post or comment, and every edit that changes its text (title, content, poll options, comment body), is scanned on the server **before** anything is saved.

- **Rules (D10).** Two sources, combined:
  - The active keyword / blocklist rules of active trust policies (15g) on the `community_post` / `community_comment` surfaces. Staff edit them in /admin/policies; the matcher is shared with 15g (`policy_service.live_matches`).
  - Fixed personal-data checks in code (15g never runs staff-typed regexes): Indian mobile numbers, UPI handles (known bank suffixes only, so ordinary e-mails don't match), PAN, and Aadhaar (with its Verhoeff checksum).
  - The bootstrap creates three policies if they are missing: **public investment solicitation**, **upfront recruitment fees** (both action `remove`) and **commercial spam** (`flag`). Their phrases come from the old frontend checker.
- **Verdict (D11).** A rule action `remove` → block; `allow` → allow; anything else → flag. PAN and Aadhaar block; phone and UPI flag. The strictest result wins.
- **Block (D12):** 422 `CONTENT_BLOCKED`. The message names the rules, and `details[].msg` gives each rule with its guidance (the policy summary). Nothing is saved except a `moderation_scans` row with no text and `target_id` null for a new item. A blocked try still counts against the post / comment rate limit.
- **Flag (D13):** the item is saved with status `flagged` and stays readable. A 15e case is opened (or joined) with type `content` and source `automated_flag`; it does not count as a user report.
- **Allow:** saved as `published`.
- **Edits (D15):** an edit can flag a published item, but never clears a flag or a moderator's decision. Tag-only edits are not rescanned.
- **`POST /scan`** `{kind: post|comment, title?, content, poll_options?}` → `{verdict, matches: [{name, severity, verdict, guidance, phrases}]}` for the compose box (D14). It stores nothing; 30 per minute. The personal data found is never echoed back.

### Reports (10g; the 15e endpoints)

- `POST /api/v1/reports` now accepts `target_type: post | comment`, for content you can read. A lounge you can't enter, or a hidden, removed or deleted item → 404. Your own post or comment (anonymous too) → 409 `SELF_REPORT`.
- New category `unsolicited_fundraising` (severity high; D16). Everything else is the 15e flow: receipt only, duplicate → 409, one case per target, report rate limit.
- **Reports never hide content by themselves (D17).** Staff decide in /admin/moderation.
- **`GET /api/v1/reports/mine?target_type=&target_id=&cursor=&limit=`** (D18): your own reports, newest first, with `status`, `created_at` and `resolved_at` only. It never shows the action, the case or the staff.
- **Removal (D19):** resolving a case as `removed` sets the post or comment to `removed`.
  - A post is also unpinned and keeps the reason. A removed comment leaves the post's `comment_count`.
  - The earlier status is kept in the case's `enforcement`.
  - The author can appeal (15f, `GET /moderation/decisions` lists it). An overturned appeal restores the earlier status and the count.

## API — member side (`/api/v1/community`, 32 operations)

All routes need a signed-in user. An admin token gets 401, and suspended or deleted accounts are refused by `get_current_user`. Writes also need a verified email (403 `EMAIL_NOT_VERIFIED`), except bookmarks and views.

| # | Method | Route | Notes |
|---|---|---|---|
| 1 | GET | `/spaces` | `joined`, `limit` ≤ 100, `offset`; archived spaces are left out |
| 2 | GET | `/spaces/{slug}` | Rules + up to 20 staff (hosts first); slugs are case-insensitive |
| 3 | PUT | `/spaces/{slug}/membership` | Join (idempotent; no body fields) |
| 4 | DELETE | `/spaces/{slug}/membership` | Leave (idempotent); staff get 409 `SPACE_STAFF_CANNOT_LEAVE` |
| 5 | GET | `/spaces/{slug}/members` | Hosts, moderators, then newest; staff only in anonymous spaces |
| 6 | POST | `/posts` | 201; see "Posting rules"; scanned first (10g) |
| 7 | GET | `/posts/{id}` | Includes `accepted_answer`, `is_helpful_by_me`, `is_bookmarked_by_me`, `can_edit`, `can_moderate` |
| 8 | PATCH | `/posts/{id}` | Author; `title`, `content`, `tags`; changed text is rescanned |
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
| 28 | GET | `/posts` | The feed (10e): `tab`, `space`, `tag`, `post_type`, `cursor`, `limit` → `CommunityFeedPage {pinned, items, next_cursor}`. Like the other lists, `accepted_answer` is only filled on `GET /posts/{id}` |
| 29 | GET | `/me` | Added for the frontend wiring (phase B). `CommunityMeRead`: `user` (author card), `roles` (primary first: the roles you can post as), `email_verified`, `helpful_votes_received`, `accepted_answers` (sidebar stats) |
| 30 | GET | `/tags/trending` | 10e; `space`, `limit` ≤ 20 |
| 31 | PUT | `/posts/{id}/poll/vote` | 10f; `{option_id}` |
| 32 | POST | `/scan` | 10g; preview, stores nothing |

Also used by the community (outside this router): `POST /api/v1/reports` and `GET /api/v1/reports/mine` (10g).

### Posting rules (POST `/posts`)

- Body: `space_id`, `post_type` (default `question`), `title` 3–300, `content` 1–10,000, `tags` ≤ 5, `is_anonymous`, `author_role`.
- **Who may post**: a verified email on an account that is no longer `pending` (403 `EMAIL_NOT_VERIFIED`). A space's `can_post` and `/me.email_verified` use the same rule (`community_access.can_write`), so the UI never offers a button the server refuses.
- **The compose form checks first** what the server would refuse (title ≥ 3, tags, duplicate poll options, the question of a poll with votes), with the server's texts, and sends nothing until they pass. The server stays the authority.
- **Tags**: each is 1–30 characters `[A-Za-z0-9_+.-]` starting with a letter or digit. A leading `#` is stripped, tags are lower-cased (10e), and duplicates are dropped.
- **Post types** (D4):
  - `question | discussion | showcase | resource | looking_for | announcement | poll`, as the space allows (422 `POST_TYPE_NOT_ALLOWED`).
  - The UI's **Milestone is `showcase`**.
  - `announcement` is for space staff (403) and can't be anonymous.
  - `poll` needs `poll_options` (10f, see above); `ama` → 422 `AMA_NOT_AVAILABLE` (10i).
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
| Poll votes | share the helpful-vote limit |
| Scan previews (`POST /scan`) | 30 per min |

Over a limit → 429 `RATE_LIMITED`. The message names the limit and its window, for example `Limit reached: 5 posts per 10 minutes. Please try again later.`

Request and response schemas are all named `Community…` (for example `CommunityPostCreate`, `CommunitySpaceSummary`), because OpenAPI schema names are global.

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
  - 10e: the feed indexes above replace the old `published`-only feed index; GIN tag index; tags lower-case. Full-text is left to 13e.
  - 10f: `poll_closes_at` added, with a CHECK that a poll has a close time and other posts don't.
- `community_poll_options` / `community_poll_votes` (10f, not in schema.sql):
  - Options: `position`, `label` ≤ 120, `vote_count`, unique `(post_id, position)`.
  - Votes: unique `(post_id, user_id)`, and a composite FK `(option_id, post_id)` so a vote can't point at another poll's option.
  - `user_id` is SET NULL (not CASCADE), so `vote_count` stays equal to the vote rows when an account is deleted.
- `moderation_scans` (10g):
  - No `risk_score` (the engine is rules only).
  - `target_id` is nullable (a blocked new item has no row).
  - Added `author_id` (SET NULL) with an `(author_id, created_at)` index.
  - `target_type` is text with a CHECK (`post | comment`); `matched_rules` never holds the text itself.
- 15e / 15g tables (10g): the `user_reports.category` CHECK allows `unsolicited_fundraising`; the `policy_rules.surface` CHECK allows `community_post` / `community_comment`; a new index `user_reports_reporter_idx (reporter_id, created_at DESC)` serves "my reports". The report and case target CHECKs already allowed `post` / `comment`.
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

- 10a–10d: `app/tests/test_community_{spaces,posts,comments,reactions,list_and_me}.py`.
- 10e–10g: `test_community_{feed,feed_perf,polls,scan,reports}.py`.
- PostgreSQL only: the race tests (incl. the poll votes) and the 100k-post feed performance test (run it with `-s` to see the timings).
- Shared helpers are in `app/tests/community_helpers.py`.

```bash
pytest app/tests/test_community_*.py
FORMA_TEST_DATABASE_URL=postgresql+asyncpg://… pytest app/tests/test_community_*.py
```

## Open items

- **Space moderator** hide / remove / restore, the moderation queue and mutes are 10h. Today staff remove through a 15e case (`removed`), and authors delete their own.
- **View log retention**: the log keeps viewer ids and dates. A 90-day purge is proposed but needs legal review.
- **Report dialog categories → API:** Unsolicited securities pitch → `unsolicited_fundraising`, personal PII → `privacy`, upfront fee → `scam`, commercial spam → `spam`, harassment → `harassment` (`frontend/app/community/community-format.js`).
- **Comments have no `status` in the API.** A flagged comment looks normal to everyone (the post shows `status: flagged` to its readers). Adding a `status` field is a small API change if the UI wants a "being reviewed" note.
- **Appealing reveals the author to staff.** The author of an anonymous post or comment may appeal a removal (15f), and the appeal shows the appellant to the staff who handle it. Choosing to appeal means choosing to be identified.
- **No notice is sent** when content is flagged, removed or restored (`notify()` is Step 12).
- **Staff lookup of anonymous authors** (audited admin action) arrives with 10h.
