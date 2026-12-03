"""Admin AI quality (Step 15o): AI model registry and human review queue.

- Read the queue, its metrics and the models: analyst and above
  (``ai_quality.read``).
- Open a review: support and above (``ai_quality.open``). The subject must
  be a stored AI output (a completed practice session, or a resume tailoring
  run of a resume that is not deleted; 422 at ``subject_id``); one open or
  in-review review per subject (409 ``INVALID_STATE``). The server derives
  ``feature``, copies ``ai_score`` and sets ``sla_deadline`` = submission +
  5 business days (Monday to Friday, no holiday calendar).
- See the output under review, claim, decide, close: manager and above
  (``ai_quality.review``). The admin who opened a review cannot claim or
  decide it (409 ``SELF_ACTION``). Claiming takes an open review or a
  colleague's in-review one. Only the claiming reviewer decides
  (409 ``INVALID_STATE`` otherwise). Resolved and closed are final.
- Looking at the output under review is audited as sensitive access. The
  view is blinded: no user id, name or email.
- A decision is recorded only (plan O3): the user's score is not changed
  and nobody is notified.
- Models: manager and above (``ai_quality.models.manage``). Name and
  feature are fixed and unique together (409 ``KEY_TAKEN``).
- Every write takes a reason and records one ``audit_events`` row in the
  same transaction; a write that changes nothing is 409 ``INVALID_STATE``.
"""

import statistics
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.exceptions import INVALID_STATE, KEY_TAKEN, SELF_ACTION, conflict, not_found
from app.models.ai_quality import (
    AI_REVIEW_WAITING,
    SLA_BUSINESS_DAYS,
    AiFeature,
    AiModel,
    AiModelStatus,
    AiReview,
    AiReviewDecision,
    AiReviewSource,
    AiReviewStatus,
    AiReviewSubject,
)
from app.models.ai_usage import AiUsageEvent
from app.models.audit import AuditAction, AuditTargetType
from app.models.job import Job
from app.models.practice import PracticeSession, PracticeTranscriptTurn
from app.models.resume import Resume, ResumeAtsRun
from app.schemas.admin import AdminReasonRequest
from app.schemas.ai_quality import (
    AiModelCreate,
    AiModelPage,
    AiModelRead,
    AiModelUpdate,
    AiPracticeOutput,
    AiPracticeTurn,
    AiQualityOverview,
    AiReviewCounts,
    AiReviewCreate,
    AiReviewDecide,
    AiReviewDetail,
    AiReviewPage,
    AiReviewRead,
    AiReviewSubjectView,
    AiTailorOutput,
    AiUnregisteredModel,
    AiUsage,
)
from app.services import audit_service
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services.admin_staff_service import write_guard

PERM_OPEN = "ai_quality.open"
PERM_REVIEW = "ai_quality.review"
PERM_MODELS = "ai_quality.models.manage"
USAGE_WINDOW_DAYS = 30
METRICS_WINDOW_DAYS = 30

_WAITING = [s.value for s in AI_REVIEW_WAITING]
_FEATURE_OF = {
    AiReviewSubject.practice_session: AiFeature.practice_score,
    AiReviewSubject.resume_ats_run: AiFeature.resume_tailor,
}


def add_business_days(start: datetime, days: int) -> datetime:
    """``start`` moved forward by ``days`` weekdays (Monday to Friday), same
    time of day. No holiday calendar."""
    current = start
    added = 0
    while added < days:
        current += timedelta(days=1)
        if current.weekday() < 5:
            added += 1
    return current


# ------------------------------------------------------------------ models


_MODEL_FIELDS = ("provider", "status", "last_audited_at")


async def _usage(db: AsyncSession) -> dict[tuple[str, str], AiUsage]:
    since = cs._now() - timedelta(days=USAGE_WINDOW_DAYS)
    rows = await db.execute(
        select(
            AiUsageEvent.feature,
            AiUsageEvent.model,
            func.count(),
            func.coalesce(func.sum(AiUsageEvent.input_tokens), 0),
            func.coalesce(func.sum(AiUsageEvent.output_tokens), 0),
        )
        .where(AiUsageEvent.created_at >= since)
        .group_by(AiUsageEvent.feature, AiUsageEvent.model)
    )
    return {
        (feature, model): AiUsage(calls=int(calls), input_tokens=int(inp), output_tokens=int(out))
        for feature, model, calls, inp, out in rows.all()
    }


_NO_USAGE = AiUsage(calls=0, input_tokens=0, output_tokens=0)


async def _model_items(
    db: AsyncSession, rows: list[AiModel], usage: dict[tuple[str, str], AiUsage]
) -> list[AiModelRead]:
    people = await ms._people(db, {r.updated_by for r in rows})
    return [
        AiModelRead(
            id=r.id,
            model_name=r.model_name,
            feature=AiFeature(r.feature),
            provider=r.provider,
            status=AiModelStatus(r.status),
            last_audited_at=ms._opt_aware(r.last_audited_at),
            usage_30d=usage.get((r.feature, r.model_name), _NO_USAGE),
            updated_by=people.get(r.updated_by) if r.updated_by else None,
            created_at=ms._aware(r.created_at),
            updated_at=ms._aware(r.updated_at),
        )
        for r in rows
    ]


async def list_models(
    db: AsyncSession,
    *,
    feature: AiFeature | None,
    status: AiModelStatus | None,
    limit: int,
    offset: int,
) -> AiModelPage:
    m = AiModel
    conds: list[ColumnElement[bool]] = []
    if feature is not None:
        conds.append(m.feature == feature)
    if status is not None:
        conds.append(m.status == status)
    rows, total = await cs._page(db, m, conds, [m.feature, m.model_name], limit, offset)
    usage = await _usage(db)
    registered = {(f, n) for f, n in (await db.execute(select(m.feature, m.model_name))).all()}
    unregistered = [
        AiUnregisteredModel(model_name=model, feature=feat, usage_30d=u)
        for (feat, model), u in sorted(usage.items())
        if (feat, model) not in registered
    ]
    return AiModelPage(
        items=await _model_items(db, rows, usage),
        total=total,
        limit=limit,
        offset=offset,
        unregistered=unregistered,
    )


async def _one_model(db: AsyncSession, model_id: uuid.UUID) -> AiModelRead:
    row = await cs._get(db, AiModel, model_id, "AI model")
    return (await _model_items(db, [row], await _usage(db)))[0]


async def create_model(db: AsyncSession, ctx: AdminContext, payload: AiModelCreate) -> AiModelRead:
    await write_guard(ctx)
    taken = await db.scalar(
        select(AiModel.id).where(
            AiModel.model_name == payload.model_name, AiModel.feature == payload.feature
        )
    )
    message = "This model is already registered for this feature."
    if taken is not None:
        raise conflict(message, KEY_TAKEN)
    now = cs._now()
    row = AiModel(
        id=uuid.uuid4(),
        model_name=payload.model_name,
        feature=payload.feature,
        provider=payload.provider,
        status=payload.status,
        updated_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    try:
        async with db.begin_nested():
            db.add(row)
            await db.flush()
    except IntegrityError:
        raise conflict(message, KEY_TAKEN) from None
    await cs._write(
        db,
        ctx,
        AuditAction.ai_model_created,
        AuditTargetType.ai_model,
        row,
        reason=payload.reason,
        before=None,
        after={
            **cs._state(row, _MODEL_FIELDS),
            "model_name": row.model_name,
            "feature": row.feature,
        },
        permission=PERM_MODELS,
    )
    return await _one_model(db, row.id)


async def update_model(
    db: AsyncSession, ctx: AdminContext, model_id: uuid.UUID, payload: AiModelUpdate
) -> AiModelRead:
    await write_guard(ctx)
    row = await cs._locked(db, AiModel, model_id, "AI model")
    before = cs._state(row, _MODEL_FIELDS)
    for name in payload.model_fields_set & {"provider", "status"}:
        setattr(row, name, getattr(payload, name))
    if payload.mark_audited:
        row.last_audited_at = cs._now()
    row.updated_by = ctx.user.id
    await cs._write(
        db,
        ctx,
        AuditAction.ai_model_audited if payload.mark_audited else AuditAction.ai_model_updated,
        AuditTargetType.ai_model,
        row,
        reason=payload.reason,
        before=before,
        after=cs._state(row, _MODEL_FIELDS),
        permission=PERM_MODELS,
    )
    return await _one_model(db, row.id)


# ------------------------------------------------------------------ reviews


_REVIEW_FIELDS = ("status", "reviewer_id", "decision", "human_score", "decided_at")


def _review_state(row: AiReview) -> dict[str, Any]:
    state = cs._state(row, _REVIEW_FIELDS)
    # Free text: the audit row keeps its length, not the body.
    state["decision_notes_length"] = len(row.decision_notes) if row.decision_notes else 0
    return state


def _overdue(row: AiReview, now: datetime) -> bool:
    return row.status in _WAITING and ms._aware(row.sla_deadline) < now


async def _review_items(db: AsyncSession, rows: list[AiReview]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.requested_by for r in rows} | {r.reviewer_id for r in rows})
    now = cs._now()
    return [
        {
            "id": r.id,
            "feature": r.feature,
            "category": r.category,
            "source": r.source,
            "subject_type": r.subject_type,
            "subject_id": r.subject_id,
            "submitted_at": ms._aware(r.submitted_at),
            "sla_deadline": ms._aware(r.sla_deadline),
            "is_overdue": _overdue(r, now),
            "status": r.status,
            "rubric_version": r.rubric_version,
            "ai_score": r.ai_score,
            "disputed_dimension": r.disputed_dimension,
            "requested_by": people.get(r.requested_by) if r.requested_by else None,
            "reviewer": people.get(r.reviewer_id) if r.reviewer_id else None,
            "human_score": r.human_score,
            "decision": r.decision,
            "decision_notes": r.decision_notes,
            "decided_at": ms._opt_aware(r.decided_at),
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


async def overview(db: AsyncSession) -> AiQualityOverview:
    m = AiReview
    now = cs._now()
    waiting = await db.scalar(select(func.count()).select_from(m).where(m.status.in_(_WAITING)))
    overdue = await db.scalar(
        select(func.count()).select_from(m).where(m.status.in_(_WAITING), m.sla_deadline < now)
    )
    since = now - timedelta(days=METRICS_WINDOW_DAYS)
    decided = (
        await db.execute(
            select(m.submitted_at, m.decided_at, m.decision).where(
                m.status == AiReviewStatus.resolved, m.decided_at >= since
            )
        )
    ).all()
    hours = [
        (ms._aware(done) - ms._aware(sent)).total_seconds() / 3600
        for sent, done, _ in decided
        if done is not None  # always set when resolved (CHECK ai_review_decided)
    ]
    overturned = sum(1 for *_, d in decided if d == AiReviewDecision.overturn)
    return AiQualityOverview(
        waiting=int(waiting or 0),
        overdue=int(overdue or 0),
        median_turnaround_hours=round(statistics.median(hours), 1) if hours else None,
        decided_30d=len(decided),
        overturned_30d=overturned,
        overturn_rate_30d=round(100 * overturned / len(decided), 1) if decided else None,
    )


async def list_reviews(
    db: AsyncSession,
    *,
    status: AiReviewStatus | None,
    feature: AiFeature | None,
    source: AiReviewSource | None,
    subject_type: AiReviewSubject | None,
    overdue: bool | None,
    q: str | None,
    limit: int,
    offset: int,
) -> AiReviewPage:
    m = AiReview
    now = cs._now()
    late = and_(m.status.in_(_WAITING), m.sla_deadline < now)
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if feature is not None:
        conds.append(m.feature == feature)
    if source is not None:
        conds.append(m.source == source)
    if subject_type is not None:
        conds.append(m.subject_type == subject_type)
    if overdue is True:
        conds.append(late)
    elif overdue is False:
        conds.append(~late)
    match = cs._search(q, m.category, m.disputed_dimension, m.rubric_version)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.sla_deadline, m.id], limit, offset)
    by_status = await cs._status_counts(db, m)
    n_late = await db.scalar(select(func.count()).select_from(m).where(late))
    return AiReviewPage(
        items=[AiReviewRead(**i) for i in await _review_items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=AiReviewCounts(
            **{s.value: by_status.get(s.value, 0) for s in AiReviewStatus},
            overdue=int(n_late or 0),
        ),
    )


async def get_review(db: AsyncSession, review_id: uuid.UUID) -> AiReviewDetail:
    row = await cs._get(db, AiReview, review_id, "AI review")
    item = (await _review_items(db, [row]))[0]
    return AiReviewDetail(
        **item, history=await ms.target_history(db, AuditTargetType.ai_review, row.id)
    )


async def _subject_score(
    db: AsyncSession, subject_type: AiReviewSubject, subject_id: uuid.UUID
) -> int | None:
    """The AI score of a reviewable subject; 422 at ``subject_id`` if the
    subject does not exist or is not a stored AI output."""
    if subject_type == AiReviewSubject.practice_session:
        session = await db.get(PracticeSession, subject_id)
        if session is None or session.deleted_at is not None:
            raise cs._field_error(["subject_id"], "No practice session has this id.")
        if session.status != "completed":
            raise cs._field_error(
                ["subject_id"], "Only a completed practice session can be reviewed."
            )
        return session.score
    run = await db.get(ResumeAtsRun, subject_id)
    if run is None:
        raise cs._field_error(["subject_id"], "No resume run has this id.")
    if run.run_type != "tailor":
        raise cs._field_error(
            ["subject_id"],
            "Only AI tailoring runs can be reviewed; the ATS check is rule-based.",
        )
    resume = await db.get(Resume, run.resume_id)
    if resume is None or resume.deleted_at is not None:
        raise cs._field_error(["subject_id"], "The user deleted this resume.")
    return run.score


async def open_review(
    db: AsyncSession, ctx: AdminContext, payload: AiReviewCreate
) -> AiReviewDetail:
    await write_guard(ctx)
    ai_score = await _subject_score(db, payload.subject_type, payload.subject_id)
    busy = "This output already has an open review."
    waiting = await db.scalar(
        select(AiReview.id).where(
            AiReview.subject_type == payload.subject_type,
            AiReview.subject_id == payload.subject_id,
            AiReview.status.in_(_WAITING),
        )
    )
    if waiting is not None:
        raise conflict(busy, INVALID_STATE)
    now = cs._now()
    row = AiReview(
        id=uuid.uuid4(),
        feature=_FEATURE_OF[payload.subject_type],
        category=payload.category,
        source=payload.source,
        requested_by=ctx.user.id,
        subject_type=payload.subject_type,
        subject_id=payload.subject_id,
        submitted_at=now,
        sla_deadline=add_business_days(now, SLA_BUSINESS_DAYS),
        status=AiReviewStatus.open,
        rubric_version=payload.rubric_version,
        ai_score=ai_score,
        disputed_dimension=payload.disputed_dimension,
        created_at=now,
        updated_at=now,
    )
    try:
        async with db.begin_nested():
            db.add(row)
            await db.flush()
    except IntegrityError:
        # A concurrent request opened one first (partial unique index).
        raise conflict(busy, INVALID_STATE) from None
    await cs._write(
        db,
        ctx,
        AuditAction.ai_review_opened,
        AuditTargetType.ai_review,
        row,
        reason=payload.reason,
        before=None,
        after={
            "status": row.status,
            "feature": row.feature,
            "source": row.source,
            "subject_type": row.subject_type,
            "subject_id": row.subject_id,
            "ai_score": row.ai_score,
            "sla_deadline": ms._aware(row.sla_deadline),
        },
        permission=PERM_OPEN,
    )
    return await get_review(db, row.id)


def _not_own(row: AiReview, ctx: AdminContext) -> None:
    if row.requested_by == ctx.user.id:
        raise conflict("You opened this review; another manager must review it.", SELF_ACTION)


async def claim_review(
    db: AsyncSession, ctx: AdminContext, review_id: uuid.UUID, payload: AdminReasonRequest
) -> AiReviewDetail:
    await write_guard(ctx)
    row = await cs._locked(db, AiReview, review_id, "AI review")
    if row.status not in _WAITING:
        raise conflict("Only an open or in-review review can be claimed.", INVALID_STATE)
    _not_own(row, ctx)
    before = _review_state(row)
    row.reviewer_id = ctx.user.id
    row.status = AiReviewStatus.in_review
    await cs._write(
        db,
        ctx,
        AuditAction.ai_review_claimed,
        AuditTargetType.ai_review,
        row,
        reason=payload.reason,
        before=before,
        after=_review_state(row),
        permission=PERM_REVIEW,
    )
    return await get_review(db, row.id)


async def decide_review(
    db: AsyncSession, ctx: AdminContext, review_id: uuid.UUID, payload: AiReviewDecide
) -> AiReviewDetail:
    await write_guard(ctx)
    row = await cs._locked(db, AiReview, review_id, "AI review")
    if row.status != AiReviewStatus.in_review:
        raise conflict("Claim the review before deciding it.", INVALID_STATE)
    _not_own(row, ctx)
    if row.reviewer_id != ctx.user.id:
        raise conflict("Only the reviewer who claimed it can decide.", INVALID_STATE)
    before = _review_state(row)
    row.decision = payload.decision
    row.human_score = payload.human_score
    row.decision_notes = payload.decision_notes
    row.decided_at = cs._now()
    row.status = AiReviewStatus.resolved
    await cs._write(
        db,
        ctx,
        AuditAction.ai_review_decided,
        AuditTargetType.ai_review,
        row,
        reason=payload.reason,
        before=before,
        after=_review_state(row),
        permission=PERM_REVIEW,
    )
    return await get_review(db, row.id)


async def close_review(
    db: AsyncSession, ctx: AdminContext, review_id: uuid.UUID, payload: AdminReasonRequest
) -> AiReviewDetail:
    await write_guard(ctx)
    row = await cs._locked(db, AiReview, review_id, "AI review")
    if row.status not in _WAITING:
        raise conflict("Only an open or in-review review can be closed.", INVALID_STATE)
    before = _review_state(row)
    row.status = AiReviewStatus.closed
    await cs._write(
        db,
        ctx,
        AuditAction.ai_review_closed,
        AuditTargetType.ai_review,
        row,
        reason=payload.reason,
        before=before,
        after=_review_state(row),
        permission=PERM_REVIEW,
    )
    return await get_review(db, row.id)


_GONE = "The AI output under review no longer exists (the user deleted it)."


async def _practice_output(db: AsyncSession, subject_id: uuid.UUID) -> AiPracticeOutput:
    session = await db.get(PracticeSession, subject_id)
    if session is None or session.deleted_at is not None:
        raise not_found(_GONE)
    turns = (
        await db.execute(
            select(PracticeTranscriptTurn)
            .where(PracticeTranscriptTurn.session_id == session.id)
            .order_by(PracticeTranscriptTurn.id)
        )
    ).scalars()
    return AiPracticeOutput(
        title=session.title,
        target_role=session.target_role,
        focus_area=session.focus_area,
        difficulty=session.difficulty,
        score=session.score,
        clarity=session.clarity,
        structure=session.structure,
        empathy=session.empathy,
        technical_rigor=session.technical_rigor,
        feedback=session.feedback,
        duration_sec=session.duration_sec,
        completed_at=ms._opt_aware(session.completed_at),
        turns=[
            AiPracticeTurn(speaker=t.speaker, content=t.content, question_index=t.question_index)
            for t in turns
        ],
    )


async def _tailor_output(db: AsyncSession, subject_id: uuid.UUID) -> AiTailorOutput:
    run = await db.get(ResumeAtsRun, subject_id)
    resume = await db.get(Resume, run.resume_id) if run is not None else None
    if run is None or resume is None or resume.deleted_at is not None:
        raise not_found(_GONE)
    job_title = (
        await db.scalar(select(Job.title).where(Job.id == run.job_id)) if run.job_id else None
    )
    return AiTailorOutput(
        job_title=job_title,
        resume_target_role=resume.target_role,
        matched_keywords=list(run.matched_keywords or []),
        missing_keywords=list(run.missing_keywords or []),
        suggestions=list(run.suggestions or []),
        created_at=ms._aware(run.created_at),
    )


async def review_subject(
    db: AsyncSession, ctx: AdminContext, review_id: uuid.UUID
) -> AiReviewSubjectView:
    """The AI output under review, blinded (audited as sensitive access)."""
    row = await cs._get(db, AiReview, review_id, "AI review")
    subject_type = AiReviewSubject(row.subject_type)
    practice = tailor = None
    if subject_type == AiReviewSubject.practice_session:
        practice = await _practice_output(db, row.subject_id)
    else:
        tailor = await _tailor_output(db, row.subject_id)
    await audit_service.record_admin(
        db,
        ctx,
        AuditAction.ai_review_subject_viewed,
        permission=PERM_REVIEW,
        target_type=AuditTargetType.ai_review,
        target_id=row.id,
        target_field="subject",
        after={"subject_type": row.subject_type, "subject_id": str(row.subject_id)},
    )
    await db.commit()
    return AiReviewSubjectView(
        review_id=row.id,
        subject_type=subject_type,
        feature=AiFeature(row.feature),
        practice=practice,
        tailor=tailor,
    )
