"""Admin opportunities (Step 15n): grants, accelerators and incubators.

- Read: analyst and above (``opportunities.read``).
- Create: support and above (``opportunities.edit``), as a draft or under
  review only.
- Change: support and above while the listing is a draft or under review.
  Moving it to active / paused / archived, or changing a listing that is
  active or paused, needs a manager (``opportunities.publish``; 403
  otherwise). Archived is final (409 ``INVALID_STATE``); archiving is its
  own audit action. No deletes.
- Status moves: draft -> under_review / active / archived; under_review ->
  draft / active / archived; active -> paused / archived; paused -> active /
  under_review / archived. Anything else is 409 ``INVALID_STATE``.
- A deadline that is set must not be in the past, and a listing cannot be
  made live while its deadline has passed (422 at ``deadline``). "Expired"
  is computed from the deadline on read, never stored.
- Every write takes a reason and records one ``audit_events`` row
  (category ``admin_action``) in the same transaction; a write that changes
  nothing is 409 ``INVALID_STATE``.
"""

import uuid
from datetime import date
from typing import Any

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, has_level
from app.core.exceptions import INVALID_STATE, conflict, forbidden
from app.models.admin import AdminPermissionLevel
from app.models.audit import AuditAction, AuditTargetType
from app.models.opportunities import (
    OPPORTUNITY_PUBLISHED,
    Opportunity,
    OpportunityCategory,
    OpportunityStatus,
    VerificationSource,
    stages_list,
    stages_value,
)
from app.models.startup import StartupStage
from app.schemas.opportunities import (
    OpportunityCounts,
    OpportunityCreate,
    OpportunityDetail,
    OpportunityPage,
    OpportunityRead,
    OpportunityUpdate,
)
from app.services import compliance_service as cs
from app.services import moderation_service as ms
from app.services.admin_staff_service import write_guard
from app.services.reference_numbers import new_reference

PERM_EDIT = "opportunities.edit"
PERM_PUBLISH = "opportunities.publish"

S = OpportunityStatus
_MOVES: dict[str, set[str]] = {
    S.draft: {S.under_review, S.active, S.archived},
    S.under_review: {S.draft, S.active, S.archived},
    S.active: {S.paused, S.archived},
    S.paused: {S.active, S.under_review, S.archived},
    S.archived: set(),
}
# Listings in these statuses are shown to startups: only managers change them.
_LIVE = frozenset({S.active, S.paused})

_FIELDS = (
    "name",
    "category",
    "provider",
    "support_summary",
    "grant_amount",
    "currency",
    "stages",
    "deadline",
    "verification_source",
    "url",
    "status",
)


def _state(row: Opportunity) -> dict[str, Any]:
    state = cs._state(row, _FIELDS)
    state["stages"] = [s.value for s in stages_list(row.stages)]
    # Long text: the audit row keeps its length, not the body.
    state["description_length"] = len(row.description) if row.description else 0
    return state


def _past(deadline: date | None, today: date) -> bool:
    return deadline is not None and deadline < today


async def _items(db: AsyncSession, rows: list[Opportunity]) -> list[dict[str, Any]]:
    people = await ms._people(db, {r.created_by for r in rows})
    today = cs._today()
    return [
        {
            "id": r.id,
            "reference": r.reference,
            "name": r.name,
            "category": r.category,
            "provider": r.provider,
            "support_summary": r.support_summary,
            "grant_amount": r.grant_amount,
            "currency": r.currency,
            "stages": stages_list(r.stages),
            "deadline": r.deadline,
            "verification_source": r.verification_source,
            "url": r.url,
            "description": r.description,
            "status": r.status,
            "is_expired": _past(r.deadline, today),
            "created_by": people.get(r.created_by) if r.created_by else None,
            "created_at": ms._aware(r.created_at),
            "updated_at": ms._aware(r.updated_at),
        }
        for r in rows
    ]


def _deadline_ok(deadline: date | None) -> None:
    if _past(deadline, cs._today()):
        raise cs._field_error(["deadline"], "The deadline cannot be in the past.")


async def list_opportunities(
    db: AsyncSession,
    *,
    status: OpportunityStatus | None,
    category: OpportunityCategory | None,
    verification_source: VerificationSource | None,
    stage: StartupStage | None,
    expired: bool | None,
    q: str | None,
    limit: int,
    offset: int,
) -> OpportunityPage:
    m = Opportunity
    today = cs._today()
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(m.status == status)
    if category is not None:
        conds.append(m.category == category)
    if verification_source is not None:
        conds.append(m.verification_source == verification_source)
    if stage is not None:
        # Stage names never contain one another, so a substring match on the
        # stored list is exact.
        conds.append(m.stages.contains(stage.value))
    if expired is True:
        conds.append(m.deadline < today)
    elif expired is False:
        conds.append(or_(m.deadline.is_(None), m.deadline >= today))
    match = cs._search(q, m.name, m.provider, m.reference)
    if match is not None:
        conds.append(match)
    rows, total = await cs._page(db, m, conds, [m.created_at.desc(), m.id], limit, offset)
    by_status = await cs._status_counts(db, m)
    expired_live = await db.scalar(
        select(func.count())
        .select_from(m)
        .where(m.status == OpportunityStatus.active, m.deadline < today)
    )
    return OpportunityPage(
        items=[OpportunityRead(**i) for i in await _items(db, rows)],
        total=total,
        limit=limit,
        offset=offset,
        counts=OpportunityCounts(
            **{s.value: by_status.get(s.value, 0) for s in OpportunityStatus},
            expired=int(expired_live or 0),
        ),
    )


async def get_opportunity(db: AsyncSession, opportunity_id: uuid.UUID) -> OpportunityDetail:
    row = await cs._get(db, Opportunity, opportunity_id, "Opportunity")
    item = (await _items(db, [row]))[0]
    return OpportunityDetail(
        **item, history=await ms.target_history(db, AuditTargetType.opportunity, row.id)
    )


async def create_opportunity(
    db: AsyncSession, ctx: AdminContext, payload: OpportunityCreate
) -> OpportunityDetail:
    await write_guard(ctx)
    _deadline_ok(payload.deadline)
    now = cs._now()
    row = Opportunity(
        id=uuid.uuid4(),
        reference=await new_reference(db, Opportunity.reference, "OPP", now),
        name=payload.name,
        category=payload.category,
        provider=payload.provider,
        support_summary=payload.support_summary,
        grant_amount=payload.grant_amount,
        currency=payload.currency,
        stages=stages_value(payload.stages),
        deadline=payload.deadline,
        verification_source=payload.verification_source,
        url=payload.url,
        description=payload.description,
        status=payload.status,
        created_by=ctx.user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    await cs._write(
        db,
        ctx,
        AuditAction.opportunity_created,
        AuditTargetType.opportunity,
        row,
        reason=payload.reason,
        before=None,
        after={**_state(row), "reference": row.reference},
        permission=PERM_EDIT,
    )
    return await get_opportunity(db, row.id)


async def update_opportunity(
    db: AsyncSession, ctx: AdminContext, opportunity_id: uuid.UUID, payload: OpportunityUpdate
) -> OpportunityDetail:
    await write_guard(ctx)
    row = await cs._locked(db, Opportunity, opportunity_id, "Opportunity")
    current = OpportunityStatus(row.status)
    if current == OpportunityStatus.archived:
        raise conflict("An archived opportunity cannot be changed.", INVALID_STATE)
    given = payload.model_fields_set - {"reason"}
    # NOT_NULL: a given status is never None.
    target = payload.status if payload.status is not None else current
    if target != current and target not in _MOVES[current]:
        raise conflict(
            f"An opportunity cannot move from {current.value} to {target.value}.", INVALID_STATE
        )
    needs_manager = current in _LIVE or (target != current and target in OPPORTUNITY_PUBLISHED)
    if needs_manager and not has_level(ctx.member, AdminPermissionLevel.manager):
        raise forbidden(
            "Only managers can make an opportunity live, pause or archive it, "
            "or change a live listing."
        )
    if "deadline" in given:
        _deadline_ok(payload.deadline)
    deadline = payload.deadline if "deadline" in given else row.deadline
    if target == OpportunityStatus.active and current != target and _past(deadline, cs._today()):
        raise cs._field_error(
            ["deadline"], "The deadline has passed; set a new one before making it live."
        )

    before = _state(row)
    old_description = row.description
    for name in given - {"stages"}:
        setattr(row, name, getattr(payload, name))
    if "stages" in given and payload.stages is not None:
        row.stages = stages_value(payload.stages)
    after = _state(row)
    if row.description != old_description:
        # Same length, new text is still a change.
        after["description_changed"] = True
    archiving = row.status == OpportunityStatus.archived
    await cs._write(
        db,
        ctx,
        AuditAction.opportunity_archived if archiving else AuditAction.opportunity_updated,
        AuditTargetType.opportunity,
        row,
        reason=payload.reason,
        before=before,
        after=after,
        permission=PERM_PUBLISH if needs_manager else PERM_EDIT,
    )
    return await get_opportunity(db, row.id)
