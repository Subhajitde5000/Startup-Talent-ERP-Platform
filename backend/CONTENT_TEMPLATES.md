# Step 15p: content and templates (backend phase A)

One content library backs `/admin/content`, `/admin/templates`, `/admin/templates/new` and `/admin/templates/[id]`:
- **Announcements:** platform notices for one or more user roles.
- **Rubrics:** the written AI evaluation rubrics (for example a behavioral interview matrix).
- **Templates:** document templates such as offer letters, NDAs and contractor agreements, each in one category.

Every item has a status, an owner and a list of versions. A version is a full body. Versions are append-only: editing the text adds a version and never changes an old one.

The `/admin/content` page also has Help and Legal tabs. Those read the existing 15h help articles and 15i legal notices; they are not stored here.

Code: `app/services/content_service.py`; migration `0069_step15p_content_templates`.

## API (6 operations)

Admin side only (admin token, admin host only), under `/api/v1/admin/content`. There are no deletes; archive instead. Every write needs a `reason` (3–500 characters) and counts against the shared admin write limit.

| Method | Path | Level | Notes |
|---|---|---|---|
| GET | `""` | analyst+ | Filters: `type` (`announcement` / `rubric` / `template`), `status`, `audience` (one role; matches items that include it), `category`, `q` (title, description, reference, tags or exact id), `limit` (≤ 100) / `offset`. Recently changed first. `counts` per status within the requested `type`; `by_type` over all items; `by_category` counts all templates per category (added in phase B for the templates page). |
| POST | `""` | support+ | 201. `content_type`, `title` (2–200), `description` (≤ 1000), `category` (templates only, required for them), `audiences` (1–5 of `startup`, `mentor`, `investor`, `jobseeker`, `employer`), `tags` (≤ 10, each ≤ 40), `status` (`draft` default or `under_review`), `owner_id`, `body` (1–100,000 characters). Creates version `v1`. |
| GET | `/{id}` | analyst+ | The item, the current body, its versions newest first (label, author, `body_length`, time) and its audit history. |
| PATCH | `/{id}` | support+ | `title`, `description`, `category`, `audiences`, `tags`, `owner_id`, `status`. The type and the body cannot change here. |
| POST | `/{id}/versions` | support+ | 201. `body`. Adds the next version and makes it current. |
| GET | `/{id}/versions/{version_id}` | analyst+ | One version with its body. A version of another item gives 404. |

Capabilities: `content.read` (analyst), `content.edit` (support), `content.publish` (manager).

## Rules

**Server-set fields.** These are a 422 if sent: `id`, `reference`, `version`, `published_at`, `created_at`, `updated_at`, and on versions `content_id` and `created_by`.
- `reference`: `ANN-`, `RUB-` or `TPL-` plus the year and six characters, for example `TPL-2026-7KQ2MD`. It is unique.
- `version`: the label of the current version, `v1`, `v2`… A version's label is the number of versions so far plus one. A unique index on `(content_id, version)` turns a concurrent duplicate into 409.
- `published_at`: set to now each time the item is published. It stays set after the item leaves `published`, so it records when it last went live.
- `owner_id`: defaults to the admin creating the item. A given owner must be an active admin at support level or above, else 422 at `owner_id`.

**Values.**
- `category` is required for templates and must be absent (or null) for announcements and rubrics. PATCH checks this against the stored type. Categories: `offer_letters`, `employment_contracts`, `consulting_advisory`, `internship_trainee`, `confidentiality_nda`, `contractor_freelance`.
- `audiences` cannot repeat a role or include `admin`. They are stored and returned in the fixed role order above, whatever order they were sent in.
- `tags` are trimmed; blanks and case-insensitive duplicates are a 422.
- A body cannot be blank (whitespace only).

**Status moves.**

| From | To |
|---|---|
| `draft` | `under_review`, `published`, `archived` |
| `under_review` | `draft`, `published`, `archived` |
| `published` | `under_review`, `archived` |
| `archived` | nothing (409); no edits or versions either |

Create accepts only `draft` or `under_review`. Any other move gives 409 `INVALID_STATE`.

**Who can do what.**
- Support creates items, edits them and adds versions while they are `draft` or `under_review`, and moves them between those two.
- A manager is needed (403) to publish, to archive, and to make any change or add any version to a published item.
- The audited `permission` is `content.publish` when a manager was needed, otherwise `content.edit`.

**Nothing changed.** A PATCH that changes nothing, or a version whose body equals the current body, gives 409 `INVALID_STATE` and writes no audit row. An older body is accepted as a new version (that is how a revert works).

## Audit actions

Target type `content_item`; every write writes exactly one row.

| Action | Category | Permission |
|---|---|---|
| `content.created` | `admin_action` | `content.edit` |
| `content.updated` | `admin_action` | `content.edit`, or `content.publish` on a published item |
| `content.published` (status became `published`) | `admin_action` | `content.publish` |
| `content.archived` (status became `archived`) | `admin_action` | `content.publish` |
| `content.version.added` | `admin_action` | `content.edit`, or `content.publish` on a published item |

Bodies are never logged, only `body_length`. A description change is logged as `description_length` plus `description_changed`, not the text.

## Tables (differences from `database/schema.sql`)

`content_items`:
- **Added `reference`** (unique, `content_items_reference_key`), **`description`** (≤ 1000), **`category`** and **`tags`** (JSON list) for the templates pages.
- **`audience` became `audiences`:** NOT NULL, a comma list in role order, with a CHECK listing all 31 allowed combinations (the same pattern as other list columns).
- **`content_type`:** `announcement` / `rubric` / `template` with a CHECK (schema.sql left it free text). Help articles and legal notices already have their own tables.
- **`status`:** `draft`, `under_review`, `published`, `archived`. `scheduled` was dropped because nothing would publish at the scheduled time. `under_review` was added for the templates page. Added CHECK `content_item_published_at` (published ⇒ `published_at` is set).
- **Added CHECKs** `content_item_category_for_templates` (category set ⇔ template) and on type and category.
- **Dropped `view_count` and `feedback_score`:** nothing records views or feedback, so the numbers would be invented.
- `title` ≤ 200.

`content_versions`:
- **`body`** is NOT NULL, 1–100,000 characters (CHECK).
- **Dropped `file_id`:** templates are text with `{{PLACEHOLDERS}}`; uploading a file body is not built.
- **Added unique index `content_versions_unique`** on `(content_id, version)`. `content_versions_content_idx` is kept.

## Not in 15p

- **Announcements are not shown to users.** Publishing records the status only; no banner, feed item or notification reaches users yet.
- **Rubrics do not drive the AI.** The practice and resume prompts do not read this library; a rubric here is documentation for reviewers (15o).
- **Templates are not filled in.** There is no placeholder substitution, document generation or e-signature, and users cannot browse templates yet.
- **No scheduling, view counts or feedback scores** (see Tables).
- **No version diff or restore endpoint.** The frontend can compare two version bodies; restoring is adding an old body as a new version.
- **No file uploads** for template bodies.
