"""Admin AI quality router (Step 15o): thin HTTP layer.

Under ``/api/v1/admin/ai-quality`` with the same host enforcement as
15a-15n.

Permission levels (plan 15o, approved): the overview, the queue, one review
and the model list analyst and above (``ai_quality.read``); opening a review
support and above (``ai_quality.open``); the output under review (blinded,
audited as sensitive access), claim, decision and close manager and above
(``ai_quality.review``); adding and changing models manager and above
(``ai_quality.models.manage``). No deletes. Every write needs a reason and
is audited.
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.ai_quality import (
    AiFeature,
    AiModelStatus,
    AiReviewSource,
    AiReviewStatus,
    AiReviewSubject,
)
from app.schemas.admin import AdminReasonRequest
from app.schemas.ai_quality import (
    AiModelCreate,
    AiModelPage,
    AiModelRead,
    AiModelUpdate,
    AiQualityOverview,
    AiReviewCreate,
    AiReviewDecide,
    AiReviewDetail,
    AiReviewPage,
    AiReviewSubjectView,
)
from app.services import ai_quality_service as svc

router = APIRouter(prefix="/admin/ai-quality", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Analyst = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.analyst))]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Manager = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.manager))]
RowId = Annotated[uuid.UUID, Path()]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_ONE: dict[int | str, dict[str, str]] = {**_ERRORS, 404: {"description": "Not found"}}
_CREATE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    409: {"description": "KEY_TAKEN / INVALID_STATE (already registered / already open)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ONE,
    409: {"description": "INVALID_STATE / SELF_ACTION (not allowed in this state / your own)"},
    422: {"description": "Validation error (reason 3-500 characters, no extra fields)"},
}

TAG: list[str | Enum] = ["admin-ai-quality"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


@router.get(
    "/overview",
    response_model=AiQualityOverview,
    tags=TAG,
    summary="Queue and decision metrics (analyst and above)",
    description="Waiting and overdue now; median turnaround and overturn rate over reviews "
    "decided in the last 30 days.",
    responses=_ERRORS,
)
async def overview(ctx: Analyst, db: DB) -> AiQualityOverview:
    return await svc.overview(db)


# ------------------------------------------------------------ reviews


@router.get(
    "/reviews",
    response_model=AiReviewPage,
    tags=TAG,
    summary="AI review queue (analyst and above)",
    description="By SLA deadline. `q` matches category, disputed dimension, rubric version "
    "or an exact id. `counts` are per status over all reviews, plus `overdue`.",
    responses=_ERRORS,
)
async def list_reviews(
    ctx: Analyst,
    db: DB,
    status: AiReviewStatus | None = None,
    feature: AiFeature | None = None,
    source: AiReviewSource | None = None,
    subject_type: AiReviewSubject | None = None,
    overdue: bool | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> AiReviewPage:
    return await svc.list_reviews(
        db,
        status=status,
        feature=feature,
        source=source,
        subject_type=subject_type,
        overdue=overdue,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/reviews",
    response_model=AiReviewDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Open a review of an AI output (support and above)",
    description="A completed practice session or a resume tailoring run. The server sets "
    "the feature, the AI score and the SLA deadline (5 business days).",
    responses=_CREATE,
)
async def open_review(payload: AiReviewCreate, ctx: Support, db: DB) -> AiReviewDetail:
    return await svc.open_review(db, ctx, payload)


@router.get(
    "/reviews/{review_id}",
    response_model=AiReviewDetail,
    tags=TAG,
    summary="One review with history (analyst and above)",
    responses=_ONE,
)
async def get_review(review_id: RowId, ctx: Analyst, db: DB) -> AiReviewDetail:
    return await svc.get_review(db, review_id)


@router.get(
    "/reviews/{review_id}/subject",
    response_model=AiReviewSubjectView,
    tags=TAG,
    summary="The AI output under review, blinded (manager and above, audited)",
    description="No user id, name or email. Every call is audited as sensitive access. "
    "404 if the user has deleted the output.",
    responses=_ONE,
)
async def review_subject(review_id: RowId, ctx: Manager, db: DB) -> AiReviewSubjectView:
    return await svc.review_subject(db, ctx, review_id)


@router.post(
    "/reviews/{review_id}/claim",
    response_model=AiReviewDetail,
    tags=TAG,
    summary="Claim a review (manager and above)",
    description="Open, or a colleague's in-review one. Not a review you opened.",
    responses=_WRITE,
)
async def claim_review(
    review_id: RowId, payload: AdminReasonRequest, ctx: Manager, db: DB
) -> AiReviewDetail:
    return await svc.claim_review(db, ctx, review_id, payload)


@router.post(
    "/reviews/{review_id}/decision",
    response_model=AiReviewDetail,
    tags=TAG,
    summary="Record the decision (manager and above, the claiming reviewer)",
    description="Recorded only: the user's score is not changed and nobody is notified.",
    responses=_WRITE,
)
async def decide_review(
    review_id: RowId, payload: AiReviewDecide, ctx: Manager, db: DB
) -> AiReviewDetail:
    return await svc.decide_review(db, ctx, review_id, payload)


@router.post(
    "/reviews/{review_id}/close",
    response_model=AiReviewDetail,
    tags=TAG,
    summary="Close a review without a decision (manager and above)",
    responses=_WRITE,
)
async def close_review(
    review_id: RowId, payload: AdminReasonRequest, ctx: Manager, db: DB
) -> AiReviewDetail:
    return await svc.close_review(db, ctx, review_id, payload)


# ------------------------------------------------------------ models


@router.get(
    "/models",
    response_model=AiModelPage,
    tags=TAG,
    summary="AI model registry with 30-day usage (analyst and above)",
    description="By feature, then name. `unregistered` lists models the code used in the "
    "last 30 days that are not in the registry.",
    responses=_ERRORS,
)
async def list_models(
    ctx: Analyst,
    db: DB,
    feature: AiFeature | None = None,
    status: AiModelStatus | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> AiModelPage:
    return await svc.list_models(db, feature=feature, status=status, limit=limit, offset=offset)


@router.post(
    "/models",
    response_model=AiModelRead,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Register an AI model (manager and above)",
    responses=_CREATE,
)
async def create_model(payload: AiModelCreate, ctx: Manager, db: DB) -> AiModelRead:
    return await svc.create_model(db, ctx, payload)


@router.patch(
    "/models/{model_id}",
    response_model=AiModelRead,
    tags=TAG,
    summary="Change an AI model or mark it audited (manager and above)",
    description="Name and feature cannot change. `mark_audited: true` sets "
    "`last_audited_at` to now.",
    responses=_WRITE,
)
async def update_model(
    model_id: RowId, payload: AiModelUpdate, ctx: Manager, db: DB
) -> AiModelRead:
    return await svc.update_model(db, ctx, model_id, payload)
