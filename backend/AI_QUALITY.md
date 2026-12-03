# Step 15o: AI quality (backend phase A)

Two records back `/admin/ai-quality` and `/admin/ai-quality/reviews/[id]`:
- **AI models:** a registry of the models behind each AI feature, with provider, status and when a person last audited them. Every read adds the last 30 days of calls and tokens from `ai_usage_events` (Step 7o).
- **AI reviews:** the human review queue for stored AI outputs. Today those are practice-session scores and resume tailoring runs. Staff open a review (from a user's appeal, an escalation or a QA sample). A different manager claims it, looks at the blinded output and records a decision with a human score.

**A decision is recorded only (plan O3).** The user's score is not changed and nobody is notified. There is no user-facing "request a review" button yet, so staff open reviews on the user's behalf.

Code: `app/services/ai_quality_service.py`; migration `0068_step15o_ai_quality`.

## API (11 operations)

Admin side only (admin token, admin host only), under `/api/v1/admin/ai-quality`. There are no deletes. Every write needs a `reason` (3–500 characters) and counts against the shared admin write limit.

| Method | Path | Level | Notes |
|---|---|---|---|
| GET | `/overview` | analyst+ | `waiting` and `overdue` now. For reviews decided in the last 30 days: `median_turnaround_hours` (submission to decision), `decided_30d`, `overturned_30d`, `overturn_rate_30d` (percent). These are `null` when nothing was decided. |
| GET | `/reviews` | analyst+ | Filters: `status`, `feature`, `source`, `subject_type`, `overdue`, `q` (category, disputed dimension, rubric version or exact id), `limit` / `offset`. Sorted by SLA deadline. `counts` by status over all reviews, plus `overdue`. |
| POST | `/reviews` | support+ | `subject_type` (`practice_session` / `resume_ats_run`), `subject_id`, `source` (`user_appeal` / `escalation` / `qa_sample`), `category` (≤ 120), `rubric_version` (≤ 64), `disputed_dimension` (≤ 200). |
| GET | `/reviews/{id}` | analyst+ | The review plus its audit history. It contains no user details. |
| GET | `/reviews/{id}/subject` | manager+ | The AI output under review, blinded. **Audited as sensitive access** on every call. |
| POST | `/reviews/{id}/claim` | manager+ | `{reason}`. |
| POST | `/reviews/{id}/decision` | manager+ | `decision` (`confirm` / `overturn` / `recalibrate`), `human_score` (0–100), `decision_notes` (2–2000). |
| POST | `/reviews/{id}/close` | manager+ | `{reason}`. Closes the review without a decision. |
| GET | `/models` | analyst+ | Filters: `feature`, `status`, `limit` / `offset`. Sorted by feature, then name. Each model has `usage_30d` (`calls`, `input_tokens`, `output_tokens`). `unregistered` lists models the code used in the last 30 days that are not in the registry. |
| POST | `/models` | manager+ | `model_name` (2–128, no spaces), `feature`, `provider` (≤ 100), `status` (`active` default, `degraded`, `disabled`, `retired`). |
| PATCH | `/models/{id}` | manager+ | `provider`, `status`, `mark_audited: true` (sets `last_audited_at` to now). Name and feature cannot change. |

Capabilities: `ai_quality.read` (analyst), `ai_quality.open` (support), `ai_quality.review` (manager), `ai_quality.models.manage` (manager).

## Rules

**What can be reviewed.** A failed check gives 422 at `subject_id`:
- `practice_session`: the session exists, is not deleted and is `completed`. Its feature is `practice_score` and its `ai_score` is the session score.
- `resume_ats_run`: the run is an AI tailoring run (`run_type = tailor`) and its resume is not deleted. The rule-based ATS check is not AI, so it cannot be reviewed. The feature is `resume_tailor`. `ai_score` is null because a tailoring run has no score.
- An id of the other subject type, or an unknown id, gives the same 422.

**One waiting review per output.** While a review of an output is `open` or `in_review`, opening another gives 409 `INVALID_STATE`. A partial unique index also blocks a concurrent duplicate. Once that review is resolved or closed, the output can be reviewed again.

**Server-set on open:**
- `feature` and `ai_score`, from the subject.
- `requested_by`: the admin opening the review.
- `submitted_at`: now.
- `sla_deadline`: 5 business days later, Monday to Friday at the same time of day (UTC weekdays, no holiday calendar).

**The flow.**

| Status | Claim | Decide | Close |
|---|---|---|---|
| `open` | → `in_review`, you are the reviewer | 409 (claim first) | → `closed` |
| `in_review` | take over from a colleague | only the reviewer → `resolved` | → `closed` |
| `resolved`, `closed` | 409 (final) | 409 | 409 |

- **Independence:** the admin who opened a review cannot claim or decide it (409 `SELF_ACTION`). They can still close it, for example if it was opened by mistake.
- Claiming a review you already hold gives 409 (nothing changes).
- A resolved review always has `decision`, `human_score` and `decided_at`. No other status has them, and a CHECK enforces this.
- `is_overdue` (read) and the `overdue` filter and count mean `open` or `in_review` past `sla_deadline`.

**The subject view is blinded.**
- It contains the AI output and the context needed to judge it, and never the user's id, name or email.
- For a practice session: title, target role, focus area, difficulty, the score and sub-scores, feedback, duration, completion time and the transcript turns (speaker, text, question number).
- For a tailoring run: the job title (if any), the resume's target role, matched and missing keywords, the suggestions, and when the run was made.
- The transcript and the suggestions are what the user typed or what the AI wrote about it, so they can still contain personal details that the user wrote themselves. That is why only managers can see them and every look is logged.
- If the user deleted the output after the review was opened, the view returns 404 and nothing is logged. The review itself stays.

**Models.**
- `model_name` + `feature` are unique (409 `KEY_TAKEN`) and fixed after creation. `model_name` is the name the code reports in `ai_usage_events.model` (for example `llama-3.3-70b-versatile`, the default `GROQ_MODEL`).
- `mark_audited` only accepts `true`. The status is a label: nothing in the AI code reads it (a `disabled` model is still called).

**Common.**
- Server-set fields cannot be sent; any of them gives 422:
  - on models: `last_audited_at`, `updated_by`, `usage_30d`;
  - on reviews: `feature`, `ai_score`, `requested_by`, `reviewer_id`, `submitted_at`, `sla_deadline`, `status`, `decided_at`;
  - on both: ids and timestamps.
- A write that changes nothing gives 409 `INVALID_STATE`.

## Audit actions

| Action | Category | Permission |
|---|---|---|
| `ai.review.opened` | `admin_action` | `ai_quality.open` |
| `ai.review.claimed`, `ai.review.decided`, `ai.review.closed` | `admin_action` | `ai_quality.review` |
| `ai.review.subject_viewed` | `sensitive_access` | `ai_quality.review` |
| `ai.model.created`, `ai.model.updated`, `ai.model.audited` | `configuration` | `ai_quality.models.manage` |

Decision notes are logged as their length (`decision_notes_length`), not their text. The subject view logs the subject type and id, never the content.

## Tables (differences from `database/schema.sql`)

`ai_models`:
- **`surface` became `feature`:** one of `practice_turn`, `practice_score`, `resume_tailor`, the same names `ai_usage_events.feature` uses, so usage can be joined. It is still unique on `(model_name, feature)` (`ai_models_key`).
- **`last_audited_at`** is set by the server (`mark_audited`), never sent.
- **Added `updated_by`.** `model_name` is capped at 128 (as `ai_usage_events.model`) and `provider` at 100. Added CHECKs on `feature` and the name length.

`ai_reviews`:
- **`subject_type moderation_target` became `practice_session` / `resume_ats_run`:** these are the only stored AI outputs. The moderation targets (users, jobs, messages…) are not AI outputs. `subject_id` is now NOT NULL. There is no foreign key because it points at one of two tables, which the API checks.
- **`feature`** is derived from the subject, with a CHECK. **`source`:** `user_appeal` / `escalation` / `qa_sample`, NOT NULL, with a CHECK.
- **`status`:** `open`, `in_review`, `resolved`, `closed`. This is the `case_status` set without `dismissed`; closing without a decision is `closed`. It uses String + CHECK as everywhere.
- **`sla_deadline`** is NOT NULL and set by the server, with a CHECK that it is after `submitted_at`.
- **`decision`:** `confirm` / `overturn` / `recalibrate` (schema.sql left it free text). **Added `human_score`** (0–100) and **`decision_notes`** (≤ 2000), with CHECK `ai_review_decided` (resolved ⇔ decision, human score and decided-at are all set).
- **`ai_score`:** `smallint` 0–100 with a CHECK, instead of the `score_100` domain.
- **Added indexes:** the partial unique `ai_reviews_one_waiting` on `(subject_type, subject_id) WHERE status IN ('open','in_review')`, and `decided_at` for the 30-day metrics. `ai_reviews_queue_idx (status, sla_deadline)` is kept.
- `category` ≤ 120, `rubric_version` ≤ 64, `disputed_dimension` ≤ 200.

## Not in 15o

- **No user-facing review request:** users cannot ask for a review of their score yet. Staff open reviews when a user writes in (support ticket) or when they sample outputs.
- **QA sampling needs a privacy-notice line:** opening `qa_sample` reviews means staff read users' practice transcripts without the user asking. The privacy notice should say so before this is used. This needs legal review and is not done here.
- **Decisions change nothing:** an overturned score is not corrected for the user, the user is not told, and nothing feeds back into the prompts or the model ("recalibrate" is a label).
- **Model status is not enforced:** the AI code does not read the registry. A `disabled` model is still used.
- **No incidents:** the page's "open incidents" figure has no source (system incidents are 15m and are not AI-specific).
- **Readiness scores** (the page's sample "Readiness Score" feature) are not AI outputs in this codebase, so they cannot be reviewed.
