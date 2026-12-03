"""Step 15o: AI quality (/admin/ai-quality/...).

Covers 401 / user-token rejection on every route; levels (analysts read the
queue, metrics and models; support opens reviews; only managers see the
output under review, claim, decide, close and manage models); opening a
review (feature, AI score and SLA set by the server; the subject must be a
stored AI output: completed session, tailoring run, resume not deleted; one
open review per subject); the review flow (the opener cannot claim or
decide, take over, only the claimer decides, resolved and closed are final,
the user's score is untouched); the blinded subject view (no user id, name
or email; audited as sensitive access; 404 once the user deleted it); the
overview metrics; list filters and counts; the model registry (unique name
+ feature, fixed name and feature, mark audited, 30-day usage, unregistered
models); validation and mass assignment on every server-owned field;
nothing-changed 409; 404.

There is no organization here: reviews point at users' AI outputs by id,
and those ids are checked to exist and to be reviewable (the cross-
reference cases). The user behind the output is never shown.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai_quality import AiModel, AiReview
from app.models.ai_usage import AiUsageEvent
from app.models.audit import AuditEvent
from app.models.practice import PracticeSession, PracticeTranscriptTurn
from app.models.resume import Resume, ResumeAtsRun
from app.models.user import AccountStatus, User
from app.services.ai_quality_service import add_business_days
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, user_by_email

AQ = f"{ADMIN}/ai-quality"
RV = f"{AQ}/reviews"
MO = f"{AQ}/models"
REASON = {"reason": "Candidate score appeal"}
SECRET_NAME = "Zephyrine Quillfeather"
SECRET_EMAIL = "zephyrine.q@example.com"


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


async def _user(db: AsyncSession, email: str = SECRET_EMAIL) -> User:
    user = User(
        primary_email=email,
        display_name=SECRET_NAME,
        status=AccountStatus.active,
        email_verified_at=datetime.now(UTC),
    )
    db.add(user)
    await db.flush()
    return user


async def _session(db: AsyncSession, *, status: str = "completed", score: int | None = 68) -> str:
    user = await _user(db, f"s{uuid.uuid4().hex[:6]}@example.com")
    session = PracticeSession(
        user_id=user.id,
        title="System design mock",
        target_role="Backend engineer",
        focus_area="Caching",
        status=status,
        score=score,
        clarity=70,
        structure=65,
        empathy=60,
        technical_rigor=72,
        feedback="Explain cache invalidation more clearly.",
        completed_at=datetime.now(UTC) if status == "completed" else None,
    )
    db.add(session)
    await db.flush()
    db.add_all(
        [
            PracticeTranscriptTurn(
                session_id=session.id,
                speaker="interviewer",
                content="How would you cache a feed?",
                question_index=0,
            ),
            PracticeTranscriptTurn(
                session_id=session.id,
                speaker="candidate",
                content="Write-through cache with a TTL.",
                question_index=0,
            ),
        ]
    )
    await db.commit()
    return str(session.id)


async def _run(db: AsyncSession, *, run_type: str = "tailor", deleted: bool = False) -> str:
    user = await _user(db, f"r{uuid.uuid4().hex[:6]}@example.com")
    resume = Resume(
        user_id=user.id,
        title="My resume",
        target_role="Data analyst",
        deleted_at=datetime.now(UTC) if deleted else None,
    )
    db.add(resume)
    await db.flush()
    run = ResumeAtsRun(
        resume_id=resume.id,
        run_type=run_type,
        score=None if run_type == "tailor" else 74,
        matched_keywords=["sql"],
        missing_keywords=["dbt"],
        suggestions=[{"section": "skills", "original": None, "tailored": "dbt", "rationale": "x"}],
    )
    db.add(run)
    await db.commit()
    return str(run.id)


def _open_body(subject_id: str, subject_type: str = "practice_session", **extra) -> dict:
    return {
        **REASON,
        "subject_type": subject_type,
        "subject_id": subject_id,
        "source": "user_appeal",
        "category": "System Design Mock Evaluation",
        "rubric_version": "Rubric-SysDesign-v4.1",
        "disputed_dimension": "Distributed caching explanation",
        **extra,
    }


async def _open(client, auth: AdminAuth, subject_id: str, **extra) -> dict:
    resp = await client.post(RV, json=_open_body(subject_id, **extra), headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _act(client, auth: AdminAuth, rid: str, action: str, **body):
    return await client.post(f"{RV}/{rid}/{action}", json={**REASON, **body}, headers=auth.headers)


DECISION: dict[str, Any] = {
    "decision": "overturn",
    "human_score": 80,
    "decision_notes": "Caching was correct.",
}


async def _count(db: AsyncSession, model) -> int:
    return int(await db.scalar(select(func.count()).select_from(model)) or 0)


async def _audits(db: AsyncSession, target_type: str) -> int:
    return int(
        await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.target_type == target_type)
        )
        or 0
    )


# ----------------------------------------------------------------- unit


def test_add_business_days() -> None:
    wed = datetime(2026, 12, 2, 10, 30, tzinfo=UTC)
    assert add_business_days(wed, 5) == datetime(2026, 12, 9, 10, 30, tzinfo=UTC)
    fri = datetime(2026, 12, 4, 9, 0, tzinfo=UTC)
    assert add_business_days(fri, 5) == datetime(2026, 12, 11, 9, 0, tzinfo=UTC)
    sat = datetime(2026, 12, 5, 9, 0, tzinfo=UTC)
    assert add_business_days(sat, 5) == datetime(2026, 12, 11, 9, 0, tzinfo=UTC)
    assert add_business_days(fri, 1) == datetime(2026, 12, 7, 9, 0, tzinfo=UTC)


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", f"{AQ}/overview", None),
    ("GET", RV, None),
    ("POST", RV, _open_body(str(_ID))),
    ("GET", f"{RV}/{_ID}", None),
    ("GET", f"{RV}/{_ID}/subject", None),
    ("POST", f"{RV}/{_ID}/claim", REASON),
    ("POST", f"{RV}/{_ID}/decision", {**REASON, **DECISION}),
    ("POST", f"{RV}/{_ID}/close", REASON),
    ("GET", MO, None),
    ("POST", MO, {**REASON, "model_name": "llama-3.3-70b-versatile", "feature": "practice_turn"}),
    ("PATCH", f"{MO}/{_ID}", {**REASON, "status": "degraded"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    analyst = await _admin(client, db_session, "analyst")
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    sid = await _session(db_session)

    # Analyst cannot open; support can.
    resp = await client.post(RV, json=_open_body(sid), headers=analyst.headers)
    assert resp.status_code == 403
    review = await _open(client, support, sid)
    rid = review["id"]
    model = await client.post(
        MO,
        json={**REASON, "model_name": "llama-3.3-70b-versatile", "feature": "practice_score"},
        headers=manager.headers,
    )
    assert model.status_code == 201

    for auth in (analyst, support, manager):
        for path in (f"{AQ}/overview", RV, f"{RV}/{rid}", MO):
            assert (await client.get(path, headers=auth.headers)).status_code == 200, path
    for auth in (analyst, support):
        assert (await client.get(f"{RV}/{rid}/subject", headers=auth.headers)).status_code == 403
        for action, body in (("claim", {}), ("decision", DECISION), ("close", {})):
            resp = await _act(client, auth, rid, action, **body)
            assert resp.status_code == 403, (auth.email, action)
        resp = await client.post(
            MO,
            json={**REASON, "model_name": "other-model", "feature": "practice_turn"},
            headers=auth.headers,
        )
        assert resp.status_code == 403
        resp = await client.patch(
            f"{MO}/{model.json()['id']}",
            json={**REASON, "status": "degraded"},
            headers=auth.headers,
        )
        assert resp.status_code == 403
    # Nothing moved; no subject view was logged.
    assert (await client.get(f"{RV}/{rid}", headers=analyst.headers)).json()["status"] == "open"
    assert await events(db_session, "ai.review.subject_viewed") == []
    # The manager can do it all.
    assert (await client.get(f"{RV}/{rid}/subject", headers=manager.headers)).status_code == 200
    assert (await _act(client, manager, rid, "claim")).status_code == 200
    assert (await _act(client, manager, rid, "decision", **DECISION)).status_code == 200


# ----------------------------------------------------------------- open


async def test_open_review_server_fields_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    sid = await _session(db_session, score=68)
    before = datetime.now(UTC)
    body = await _open(client, support, sid)
    assert body["feature"] == "practice_score" and body["ai_score"] == 68
    assert body["status"] == "open" and body["reviewer"] is None and body["decision"] is None
    assert body["requested_by"]["id"] == str((await user_by_email(db_session, support.email)).id)
    submitted = datetime.fromisoformat(body["submitted_at"])
    assert submitted >= before - timedelta(seconds=5)
    assert datetime.fromisoformat(body["sla_deadline"]) == add_business_days(submitted, 5)
    assert body["is_overdue"] is False and len(body["history"]) == 1
    [row] = await events(db_session, "ai.review.opened")
    assert row.category == "admin_action" and row.permission == "ai_quality.open"
    assert row.target_type == "ai_review" and str(row.target_id) == body["id"]
    assert (row.after_state or {})["subject_id"] == sid

    run = await _run(db_session)
    tailor = await _open(client, support, run, subject_type="resume_ats_run", source="qa_sample")
    assert tailor["feature"] == "resume_tailor" and tailor["ai_score"] is None


async def test_open_review_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    sid = await _session(db_session)
    in_progress = await _session(db_session, status="in_progress", score=None)
    gone = await _session(db_session)
    await db_session.execute(
        update(PracticeSession)
        .where(PracticeSession.id == uuid.UUID(gone))
        .values(deleted_at=datetime.now(UTC))
    )
    await db_session.commit()
    ats = await _run(db_session, run_type="ats")
    deleted_resume = await _run(db_session, deleted=True)

    async def status_of(body: dict) -> int:
        return (await client.post(RV, json=body, headers=support.headers)).status_code

    # Cross-references: unknown, deleted, not finished, not AI, resume deleted,
    # and a session id sent as a resume run (and vice versa).
    for body in (
        _open_body(str(uuid.uuid4())),
        _open_body(gone),
        _open_body(in_progress),
        _open_body(ats, "resume_ats_run"),
        _open_body(deleted_resume, "resume_ats_run"),
        _open_body(sid, "resume_ats_run"),
        _open_body(await _run(db_session), "practice_session"),
    ):
        resp = await client.post(RV, json=body, headers=support.headers)
        assert resp.status_code == 422, body
        assert resp.json()["error"]["details"][0]["loc"] == ["body", "subject_id"]

    bad: list[dict[str, Any]] = [
        {"reason": "x"},
        {"source": "bot"},
        {"subject_type": "user"},
        {"subject_id": "not-a-uuid"},
        {"subject_id": None},
        {"category": "c" * 121},
        {"rubric_version": "r" * 65},
        {"disputed_dimension": "d" * 201},
        # server-owned fields
        {"id": str(uuid.uuid4())},
        {"feature": "practice_turn"},
        {"ai_score": 99},
        {"requested_by": str(uuid.uuid4())},
        {"reviewer_id": str(uuid.uuid4())},
        {"status": "resolved"},
        {"submitted_at": "2026-01-01T00:00:00Z"},
        {"sla_deadline": "2030-01-01T00:00:00Z"},
        {"human_score": 100},
        {"decision": "confirm"},
        {"decided_at": "2026-01-01T00:00:00Z"},
    ]
    for extra in bad:
        assert await status_of({**_open_body(sid), **extra}) == 422, extra
    assert await _count(db_session, AiReview) == 0

    first = await _open(client, support, sid)
    resp = await client.post(RV, json=_open_body(sid), headers=support.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    # Once closed, the same output can be reviewed again.
    assert (await _act(client, manager, first["id"], "close")).status_code == 200
    await _open(client, support, sid)


# ----------------------------------------------------------------- flow


async def test_review_flow(client: AsyncClient, db_session: AsyncSession) -> None:
    opener = await _admin(client, db_session, "manager", "1")
    second = await _admin(client, db_session, "manager", "2")
    third = await _admin(client, db_session, "manager", "3")
    sid = await _session(db_session, score=68)
    rid = (await _open(client, opener, sid))["id"]

    # The opener can neither claim nor decide.
    resp = await _act(client, opener, rid, "claim")
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"
    # Deciding needs a claim first.
    resp = await _act(client, second, rid, "decision", **DECISION)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"

    resp = await _act(client, second, rid, "claim")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "in_review"
    assert body["reviewer"]["id"] == str((await user_by_email(db_session, second.email)).id)
    # Claiming again changes nothing.
    assert (await _act(client, second, rid, "claim")).status_code == 409
    # A colleague takes it over; the earlier claimer can no longer decide.
    assert (await _act(client, third, rid, "claim")).status_code == 200
    resp = await _act(client, second, rid, "decision", **DECISION)
    assert resp.status_code == 409
    resp = await _act(client, opener, rid, "decision", **DECISION)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SELF_ACTION"

    extra: dict[str, Any]

    for extra in (
        {"human_score": 101},
        {"human_score": -1},
        {"decision": "maybe"},
        {"decision_notes": " "},
        {"decision_notes": "n" * 2001},
        {"decided_at": "2026-01-01T00:00:00Z"},
        {"status": "closed"},
        {"ai_score": 10},
    ):
        resp = await _act(client, third, rid, "decision", **{**DECISION, **extra})
        assert resp.status_code == 422, extra
    resp = await _act(client, third, rid, "decision", human_score=80, decision_notes="Fine")
    assert resp.status_code == 422  # decision missing

    resp = await _act(client, third, rid, "decision", **DECISION)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "resolved" and body["decision"] == "overturn"
    assert body["human_score"] == 80 and body["decided_at"] is not None
    [dec] = await events(db_session, "ai.review.decided")
    assert dec.permission == "ai_quality.review" and dec.category == "admin_action"
    assert (dec.after_state or {})["decision_notes_length"] == len(DECISION["decision_notes"])
    assert "decision_notes" not in (dec.after_state or {})
    assert [h["action"] for h in body["history"]] == [
        "ai.review.decided",
        "ai.review.claimed",
        "ai.review.claimed",
        "ai.review.opened",
    ]
    # Resolved is final.
    for action, extra in (("claim", {}), ("decision", DECISION), ("close", {})):
        assert (await _act(client, third, rid, action, **extra)).status_code == 409, action
    # Recorded only: the user's score did not change.
    score = await db_session.scalar(
        select(PracticeSession.score)
        .where(PracticeSession.id == uuid.UUID(sid))
        .execution_options(populate_existing=True)
    )
    assert score == 68

    # Close: final too.
    rid2 = (await _open(client, opener, await _session(db_session)))["id"]
    resp = await _act(client, second, rid2, "close")
    assert resp.status_code == 200 and resp.json()["status"] == "closed"
    [closed] = await events(db_session, "ai.review.closed")
    assert (closed.before_state or {})["status"] == "open"
    for action, extra in (("claim", {}), ("decision", DECISION), ("close", {})):
        assert (await _act(client, second, rid2, action, **extra)).status_code == 409, action

    missing = uuid.uuid4()
    assert (await client.get(f"{RV}/{missing}", headers=second.headers)).status_code == 404
    for action in ("claim", "close", "subject"):
        if action == "subject":
            resp = await client.get(f"{RV}/{missing}/subject", headers=second.headers)
        else:
            resp = await _act(client, second, str(missing), action)
        assert resp.status_code == 404, action


# ----------------------------------------------------------------- subject


async def test_subject_is_blinded_and_audited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    manager = await _admin(client, db_session, "manager")
    sid = await _session(db_session)
    session_user = await db_session.scalar(
        select(PracticeSession.user_id).where(PracticeSession.id == uuid.UUID(sid))
    )
    rid = (await _open(client, support, sid))["id"]

    resp = await client.get(f"{RV}/{rid}/subject", headers=manager.headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["tailor"] is None and body["feature"] == "practice_score"
    practice = body["practice"]
    assert practice["score"] == 68 and practice["clarity"] == 70
    assert [t["speaker"] for t in practice["turns"]] == ["interviewer", "candidate"]
    text = resp.text
    assert str(session_user) not in text and SECRET_NAME not in text and "@example.com" not in text
    # The review itself does not carry the user either.
    detail = (await client.get(f"{RV}/{rid}", headers=manager.headers)).text
    assert str(session_user) not in detail and SECRET_NAME not in detail

    [seen] = await events(db_session, "ai.review.subject_viewed")
    assert seen.category == "sensitive_access" and seen.permission == "ai_quality.review"
    assert str(seen.target_id) == rid and seen.target_field == "subject"
    await client.get(f"{RV}/{rid}/subject", headers=manager.headers)
    assert len(await events(db_session, "ai.review.subject_viewed")) == 2

    # Tailoring run.
    run = await _run(db_session)
    rid2 = (await _open(client, support, run, subject_type="resume_ats_run"))["id"]
    tailor = (await client.get(f"{RV}/{rid2}/subject", headers=manager.headers)).json()["tailor"]
    assert tailor["matched_keywords"] == ["sql"] and tailor["missing_keywords"] == ["dbt"]
    assert tailor["resume_target_role"] == "Data analyst"

    # The user deletes the output after the review was opened: 404, not logged.
    await db_session.execute(
        update(PracticeSession)
        .where(PracticeSession.id == uuid.UUID(sid))
        .values(deleted_at=datetime.now(UTC))
    )
    await db_session.commit()
    assert (await client.get(f"{RV}/{rid}/subject", headers=manager.headers)).status_code == 404
    assert len(await events(db_session, "ai.review.subject_viewed")) == 3  # 2 + tailor


# ----------------------------------------------------------------- overview / list


async def test_overview_and_list(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    m1 = await _admin(client, db_session, "manager", "1")
    empty = (await client.get(f"{AQ}/overview", headers=support.headers)).json()
    assert empty == {
        "waiting": 0,
        "overdue": 0,
        "median_turnaround_hours": None,
        "decided_30d": 0,
        "overturned_30d": 0,
        "overturn_rate_30d": None,
    }

    a = await _open(client, support, await _session(db_session))
    b = await _open(client, support, await _session(db_session), source="escalation")
    c = await _open(
        client, support, await _run(db_session), subject_type="resume_ats_run", category="Facts"
    )
    d = await _open(client, support, await _session(db_session))
    # a: submitted 10 h ago, overturned. b: 30 h ago, confirmed. c: overdue. d: closed.
    now = datetime.now(UTC)
    for rid, hours in ((a["id"], 10), (b["id"], 30)):
        await db_session.execute(
            update(AiReview)
            .where(AiReview.id == uuid.UUID(rid))
            .values(submitted_at=now - timedelta(hours=hours))
        )
    await db_session.execute(
        update(AiReview)
        .where(AiReview.id == uuid.UUID(c["id"]))
        .values(submitted_at=now - timedelta(days=10), sla_deadline=now - timedelta(days=1))
    )
    await db_session.commit()
    for rid, decision in ((a["id"], "overturn"), (b["id"], "confirm")):
        assert (await _act(client, m1, rid, "claim")).status_code == 200
        resp = await _act(client, m1, rid, "decision", **{**DECISION, "decision": decision})
        assert resp.status_code == 200
    assert (await _act(client, m1, d["id"], "close")).status_code == 200

    ov = (await client.get(f"{AQ}/overview", headers=support.headers)).json()
    assert ov["waiting"] == 1 and ov["overdue"] == 1
    assert ov["decided_30d"] == 2 and ov["overturned_30d"] == 1
    assert ov["overturn_rate_30d"] == 50.0
    assert 19.9 <= ov["median_turnaround_hours"] <= 20.1

    async def ids(**params) -> list[str]:
        resp = await client.get(RV, params=params, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert (await ids())[0] == c["id"]  # earliest SLA deadline first
    assert await ids(status="open") == [c["id"]]
    assert await ids(overdue="true") == [c["id"]]
    assert c["id"] not in await ids(overdue="false")
    assert await ids(feature="resume_tailor") == [c["id"]]
    assert await ids(subject_type="resume_ats_run") == [c["id"]]
    assert await ids(source="escalation") == [b["id"]]
    assert await ids(q="facts") == [c["id"]]
    page = (await client.get(RV, headers=support.headers)).json()
    assert page["counts"] == {
        "open": 1,
        "in_review": 0,
        "resolved": 2,
        "closed": 1,
        "overdue": 1,
    }
    items = {i["id"]: i for i in page["items"]}
    assert items[c["id"]]["is_overdue"] is True and items[a["id"]]["is_overdue"] is False
    for params in ({"status": "dismissed"}, {"limit": 101}, {"feature": "chat"}):
        assert (await client.get(RV, params=params, headers=support.headers)).status_code == 422


# ----------------------------------------------------------------- models


async def test_models(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    someone = await _user(db_session, "usage@example.com")
    now = datetime.now(UTC)
    db_session.add_all(
        [
            AiUsageEvent(
                user_id=someone.id,
                feature="practice_turn",
                model="llama-3.3-70b-versatile",
                input_tokens=100,
                output_tokens=40,
                created_at=now - timedelta(days=1),
            ),
            AiUsageEvent(
                user_id=someone.id,
                feature="practice_turn",
                model="llama-3.3-70b-versatile",
                input_tokens=50,
                output_tokens=10,
                created_at=now - timedelta(days=3),
            ),
            AiUsageEvent(  # older than 30 days: not counted
                user_id=someone.id,
                feature="practice_turn",
                model="llama-3.3-70b-versatile",
                input_tokens=999,
                output_tokens=999,
                created_at=now - timedelta(days=31),
            ),
            AiUsageEvent(
                user_id=someone.id,
                feature="resume_tailor",
                model="mixtral-8x7b",
                input_tokens=7,
                output_tokens=3,
                created_at=now - timedelta(days=2),
            ),
        ]
    )
    await db_session.commit()

    body = {
        **REASON,
        "model_name": "llama-3.3-70b-versatile",
        "feature": "practice_turn",
        "provider": "Groq",
    }
    resp = await client.post(MO, json=body, headers=manager.headers)
    assert resp.status_code == 201, resp.text
    model = resp.json()
    assert model["usage_30d"] == {"calls": 2, "input_tokens": 150, "output_tokens": 50}
    assert model["status"] == "active" and model["last_audited_at"] is None
    [made] = await events(db_session, "ai.model.created")
    assert made.category == "configuration" and made.permission == "ai_quality.models.manage"

    dup = await client.post(MO, json=body, headers=manager.headers)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "KEY_TAKEN"
    other = await client.post(
        MO, json={**body, "feature": "practice_score"}, headers=manager.headers
    )
    assert other.status_code == 201
    assert other.json()["usage_30d"]["calls"] == 0

    page = (await client.get(MO, headers=analyst.headers)).json()
    assert page["total"] == 2
    assert page["unregistered"] == [
        {
            "model_name": "mixtral-8x7b",
            "feature": "resume_tailor",
            "usage_30d": {"calls": 1, "input_tokens": 7, "output_tokens": 3},
        }
    ]
    filtered = await client.get(MO, params={"feature": "practice_score"}, headers=analyst.headers)
    assert [i["id"] for i in filtered.json()["items"]] == [other.json()["id"]]

    extra: dict[str, Any]

    for extra in (
        {"model_name": "has space"},
        {"model_name": "m"},
        {"model_name": "m" * 129},
        {"feature": "chat"},
        {"status": "healthy"},
        {"provider": "p" * 101},
        {"id": str(uuid.uuid4())},
        {"last_audited_at": "2026-01-01T00:00:00Z"},
        {"updated_by": str(uuid.uuid4())},
        {"usage_30d": {"calls": 5}},
        {"created_at": "2026-01-01T00:00:00Z"},
    ):
        resp = await client.post(MO, json={**body, **extra}, headers=manager.headers)
        assert resp.status_code == 422, extra

    path = f"{MO}/{model['id']}"
    resp = await client.patch(path, json={**REASON, "mark_audited": True}, headers=manager.headers)
    assert resp.status_code == 200 and resp.json()["last_audited_at"] is not None
    [aud] = await events(db_session, "ai.model.audited")
    assert aud.target_field == "last_audited_at"
    resp = await client.patch(
        path, json={**REASON, "status": "degraded", "provider": None}, headers=manager.headers
    )
    assert resp.status_code == 200 and resp.json()["status"] == "degraded"
    [upd] = await events(db_session, "ai.model.updated")
    assert upd.target_field == "provider,status"
    same = await client.patch(path, json={**REASON, "status": "degraded"}, headers=manager.headers)
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    for extra in (
        {},
        {"status": None},
        {"mark_audited": False},
        {"model_name": "renamed"},
        {"feature": "practice_score"},
        {"last_audited_at": "2026-01-01T00:00:00Z"},
        {"updated_by": str(uuid.uuid4())},
    ):
        resp = await client.patch(path, json={**REASON, **extra}, headers=manager.headers)
        assert resp.status_code == 422, extra
    assert await _audits(db_session, "ai_model") == 4  # 2 created, audited, updated
    resp = await client.patch(
        f"{MO}/{uuid.uuid4()}", json={**REASON, "status": "retired"}, headers=manager.headers
    )
    assert resp.status_code == 404
    assert await _count(db_session, AiModel) == 2
