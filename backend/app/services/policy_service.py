"""Trust policies, rules and blocklists (Step 15g, part 1).

- Support staff read everything and can test text against the live rules
  (``evaluate``, rate limited); managers create and edit. Nothing is ever
  deleted: a policy is retired, a rule paused (D8: edited in place, the
  audit log keeps every earlier state).
- Only ``keyword`` and ``blocklist`` rules run (D9), matched
  case-insensitively on whole words. The matcher is built from
  ``re.escape``-d phrases only; patterns typed by staff are never compiled
  as regular expressions. ``regex`` / ``classifier`` / ``heuristic`` rules
  are descriptions that stay ``draft`` (422 ``RULE_NOT_EXECUTABLE``; the
  database CHECK backs this up).
- ``evaluate`` (admin test, D10: nothing stored) and, since Step 10g, the
  community pre-publication scan both call ``live_matches``, the one
  matcher. Rule hits are still not counted, so there are no hit numbers.
- Every write records one ``audit_events`` row (category
  ``configuration``) in the same transaction, with the changed fields
  before and after. Blocklist entries are summarised (count and the
  phrases added / removed) instead of copying up to 1000 phrases twice.
"""

import re
import uuid
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext
from app.core.config import get_settings
from app.core.exceptions import (
    INVALID_STATE,
    AppException,
    conflict,
    not_found,
    rate_limited,
    validation_error,
)
from app.models.audit import AuditAction, AuditEvent, AuditTargetType
from app.models.moderation import ACTIVE_STATUSES, ModerationCase, SeverityLevel
from app.models.policy import (
    EXECUTABLE_RULES,
    PolicyAction,
    PolicyBlocklist,
    PolicyRule,
    PolicyStatus,
    PolicySurface,
    RuleState,
    RuleType,
    TrustPolicy,
)
from app.schemas.policy import (
    BlocklistCreate,
    BlocklistDetail,
    BlocklistListItem,
    BlocklistPage,
    BlocklistRef,
    BlocklistUpdate,
    EvaluateMatch,
    EvaluateRequest,
    EvaluateResult,
    PolicyCounts,
    PolicyCreate,
    PolicyDetail,
    PolicyListItem,
    PolicyPage,
    PolicyRef,
    PolicyUpdate,
    RuleCreate,
    RulePage,
    RuleUpdate,
    RuleView,
    keyword_phrases,
    normalise_phrase,
)
from app.services import audit_service, moderation_service
from app.services.admin_staff_service import write_guard
from app.services.rate_limiter import rate_limiter

ms = moderation_service

PERM_READ = "policies.read"
PERM_MANAGE = "policies.manage"

RULE_NOT_EXECUTABLE = "RULE_NOT_EXECUTABLE"
DUPLICATE_POLICY = "DUPLICATE_POLICY"
DUPLICATE_BLOCKLIST = "DUPLICATE_BLOCKLIST"

PolicySort = Literal["updated_desc", "title_asc", "severity_desc"]
SEVERITY_RANK = {s.value: i for i, s in enumerate(SeverityLevel)}
ACTION_RANK = {a.value: i for i, a in enumerate(PolicyAction)}
EXAMPLES = 5


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _field_error(field: str, message: str, code: str | None = None) -> AppException:
    """422 on one body field; ``code`` replaces ``VALIDATION_ERROR`` when a
    client needs to tell this refusal apart (``RULE_NOT_EXECUTABLE``)."""
    details = [{"loc": ["body", field], "msg": message, "type": "value_error"}]
    if code is None:
        return validation_error(message, details=details)
    return AppException(code, message, 422, details)


# ------------------------------------------------------------------ matching


def _matcher(phrases: Iterable[str]) -> re.Pattern[str] | None:
    """One case-insensitive whole-word matcher for literal phrases. Every
    phrase is ``re.escape``-d; internal spaces match any whitespace."""
    parts = [r"\s+".join(re.escape(w) for w in p.split(" ")) for p in phrases if p]
    if not parts:
        return None
    # Longest first so "training fee" wins over "fee".
    parts.sort(key=len, reverse=True)
    return re.compile(r"(?<!\w)(?:" + "|".join(parts) + r")(?!\w)", re.IGNORECASE)


def _found(matcher: re.Pattern[str] | None, text: str) -> list[str]:
    if matcher is None:
        return []
    return list(dict.fromkeys(normalise_phrase(m.group(0)) for m in matcher.finditer(text)))


# ------------------------------------------------------------------ views


def _policy_ref(p: TrustPolicy) -> PolicyRef:
    return PolicyRef(id=p.id, title=p.title, version=p.version, status=PolicyStatus(p.status))


def _rule_view(r: PolicyRule, p: TrustPolicy, blocklist: PolicyBlocklist | None) -> RuleView:
    return RuleView(
        id=r.id,
        policy=_policy_ref(p),
        name=r.name,
        rule_type=RuleType(r.rule_type),
        surface=PolicySurface(r.surface) if r.surface else None,
        severity=SeverityLevel(r.severity),
        action=PolicyAction(r.action),
        state=RuleState(r.state),
        pattern=r.pattern,
        blocklist=BlocklistRef(id=blocklist.id, name=blocklist.name) if blocklist else None,
        executable=RuleType(r.rule_type) in EXECUTABLE_RULES,
        created_at=_aware(r.created_at),
        updated_at=_aware(r.updated_at),
    )


async def _rule_counts(
    db: AsyncSession, policy_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, tuple[int, int]]:
    if not policy_ids:
        return {}
    rows = await db.execute(
        select(
            PolicyRule.policy_id,
            func.count(),
            func.count().filter(PolicyRule.state == RuleState.active),
        )
        .where(PolicyRule.policy_id.in_(policy_ids))
        .group_by(PolicyRule.policy_id)
    )
    return {pid: (int(total), int(active)) for pid, total, active in rows.all()}


def _policy_item(
    p: TrustPolicy, counts: dict[uuid.UUID, tuple[int, int]], people: dict[uuid.UUID, Any]
) -> dict[str, Any]:
    total, active = counts.get(p.id, (0, 0))
    return {
        "id": p.id,
        "title": p.title,
        "version": p.version,
        "category": p.category,
        "effective_date": p.effective_date,
        "severity": SeverityLevel(p.severity),
        "status": PolicyStatus(p.status),
        "summary": p.summary,
        "surfaces": [PolicySurface(s) for s in p.surfaces or []],
        "actions": [PolicyAction(a) for a in p.actions or []],
        "owner": people.get(p.owner_id) if p.owner_id else None,
        "rule_count": total,
        "active_rule_count": active,
        "created_at": _aware(p.created_at),
        "updated_at": _aware(p.updated_at),
    }


async def _counts(db: AsyncSession) -> PolicyCounts:
    rows = dict(
        (
            await db.execute(select(TrustPolicy.status, func.count()).group_by(TrustPolicy.status))
        ).all()
    )
    live_rules = await db.scalar(
        select(func.count())
        .select_from(PolicyRule)
        .join(TrustPolicy, TrustPolicy.id == PolicyRule.policy_id)
        .where(PolicyRule.state == RuleState.active, TrustPolicy.status == PolicyStatus.active)
    )
    return PolicyCounts(
        total=sum(int(v) for v in rows.values()),
        active=int(rows.get(PolicyStatus.active.value, 0)),
        draft=int(rows.get(PolicyStatus.draft.value, 0)),
        retired=int(rows.get(PolicyStatus.retired.value, 0)),
        active_rules=int(live_rules or 0),
    )


async def list_policies(
    db: AsyncSession,
    *,
    status: PolicyStatus | None,
    severity: SeverityLevel | None,
    category: str | None,
    surface: PolicySurface | None,
    q: str | None,
    sort: PolicySort,
    limit: int,
    offset: int,
) -> PolicyPage:
    conds: list[ColumnElement[bool]] = []
    if status is not None:
        conds.append(TrustPolicy.status == status)
    if severity is not None:
        conds.append(TrustPolicy.severity == severity)
    if category:
        conds.append(func.lower(TrustPolicy.category) == category.strip().lower())
    if q:
        like = ms._like(q)
        conds.append(
            or_(
                func.lower(TrustPolicy.title).like(like, escape="\\"),
                func.lower(TrustPolicy.summary).like(like, escape="\\"),
            )
        )
    query = select(TrustPolicy).where(*conds)
    policies = list((await db.execute(query)).scalars())
    # ``surfaces`` is a JSON list: filtered here (a few hundred policies at
    # most) so SQLite and PostgreSQL behave the same.
    if surface is not None:
        policies = [p for p in policies if surface.value in (p.surfaces or [])]
    if sort == "title_asc":
        policies.sort(key=lambda p: (p.title.lower(), p.version))
    elif sort == "severity_desc":
        policies.sort(key=lambda p: (-SEVERITY_RANK[p.severity], p.title.lower()))
    else:
        policies.sort(key=lambda p: (_aware(p.updated_at), str(p.id)), reverse=True)
    page = policies[offset : offset + limit]
    counts = await _rule_counts(db, [p.id for p in page])
    people = await ms._people(db, {p.owner_id for p in page})
    return PolicyPage(
        items=[PolicyListItem(**_policy_item(p, counts, people)) for p in page],
        total=len(policies),
        limit=limit,
        offset=offset,
        counts=await _counts(db),
    )


async def _policy_or_404(
    db: AsyncSession, policy_id: uuid.UUID, *, lock: bool = False
) -> TrustPolicy:
    query = (
        select(TrustPolicy)
        .where(TrustPolicy.id == policy_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Policy not found.")
    return found


async def _rules_of(
    db: AsyncSession,
    conds: Sequence[ColumnElement[bool]],
    *,
    limit: int | None = None,
    offset: int = 0,
) -> list[RuleView]:
    query = (
        select(PolicyRule, TrustPolicy, PolicyBlocklist)
        .join(TrustPolicy, TrustPolicy.id == PolicyRule.policy_id)
        .outerjoin(PolicyBlocklist, PolicyBlocklist.id == PolicyRule.blocklist_id)
        .where(*conds)
        .order_by(PolicyRule.created_at, PolicyRule.id)
        .execution_options(populate_existing=True)
    )
    if limit is not None:
        query = query.limit(limit).offset(offset)
    return [_rule_view(r, p, b) for r, p, b in (await db.execute(query)).all()]


async def get_policy(db: AsyncSession, policy_id: uuid.UUID) -> PolicyDetail:
    p = await _policy_or_404(db, policy_id)
    counts = await _rule_counts(db, [p.id])
    people = await ms._people(db, {p.owner_id})
    active_cases = await db.scalar(
        select(func.count())
        .select_from(ModerationCase)
        .where(
            ModerationCase.policy_id == p.id,
            ModerationCase.status.in_([s.value for s in ACTIVE_STATUSES]),
        )
    )
    rule_ids = select(PolicyRule.id).where(PolicyRule.policy_id == p.id)
    history = await ms.target_history(db, AuditTargetType.trust_policy, p.id)
    rule_history = await _history_in(db, AuditTargetType.policy_rule, rule_ids)
    merged = sorted([*history, *rule_history], key=lambda h: h.id, reverse=True)
    return PolicyDetail(
        **_policy_item(p, counts, people),
        rules=await _rules_of(db, [PolicyRule.policy_id == p.id]),
        active_cases=int(active_cases or 0),
        history=merged[: ms.HISTORY_PREVIEW],
    )


async def _history_in(db: AsyncSession, target_type: AuditTargetType, ids: Any) -> list[Any]:
    events = list(
        (
            await db.execute(
                select(AuditEvent)
                .where(AuditEvent.target_type == target_type, AuditEvent.target_id.in_(ids))
                .order_by(AuditEvent.id.desc())
                .limit(ms.HISTORY_PREVIEW)
            )
        ).scalars()
    )
    return await ms._history_items(db, events)


async def list_rules(
    db: AsyncSession,
    *,
    policy_id: uuid.UUID | None,
    state: RuleState | None,
    rule_type: RuleType | None,
    surface: PolicySurface | None,
    q: str | None,
    limit: int,
    offset: int,
) -> RulePage:
    conds: list[ColumnElement[bool]] = []
    if policy_id is not None:
        conds.append(PolicyRule.policy_id == policy_id)
    if state is not None:
        conds.append(PolicyRule.state == state)
    if rule_type is not None:
        conds.append(PolicyRule.rule_type == rule_type)
    if surface is not None:
        conds.append(PolicyRule.surface == surface)
    if q:
        conds.append(func.lower(PolicyRule.name).like(ms._like(q), escape="\\"))
    total = await db.scalar(select(func.count()).select_from(PolicyRule).where(*conds))
    return RulePage(
        items=await _rules_of(db, conds, limit=limit, offset=offset),
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


# ------------------------------------------------------------------ blocklists (read)


async def _blocklist_rule_counts(
    db: AsyncSession, ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, int]:
    if not ids:
        return {}
    rows = await db.execute(
        select(PolicyRule.blocklist_id, func.count())
        .where(PolicyRule.blocklist_id.in_(ids))
        .group_by(PolicyRule.blocklist_id)
    )
    return {bid: int(n) for bid, n in rows.all() if bid is not None}


def _blocklist_item(b: PolicyBlocklist, rule_counts: dict[uuid.UUID, int]) -> dict[str, Any]:
    entries = list(b.entries or [])
    return {
        "id": b.id,
        "name": b.name,
        "category": b.category,
        "entry_count": len(entries),
        "examples": entries[:EXAMPLES],
        "rule_count": rule_counts.get(b.id, 0),
        "created_at": _aware(b.created_at),
        "updated_at": _aware(b.updated_at),
    }


async def list_blocklists(
    db: AsyncSession, *, category: str | None, q: str | None, limit: int, offset: int
) -> BlocklistPage:
    conds: list[ColumnElement[bool]] = []
    if category:
        conds.append(func.lower(PolicyBlocklist.category) == category.strip().lower())
    if q:
        conds.append(func.lower(PolicyBlocklist.name).like(ms._like(q), escape="\\"))
    total = await db.scalar(select(func.count()).select_from(PolicyBlocklist).where(*conds))
    rows = list(
        (
            await db.execute(
                select(PolicyBlocklist)
                .where(*conds)
                .order_by(func.lower(PolicyBlocklist.name), PolicyBlocklist.id)
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
    )
    counts = await _blocklist_rule_counts(db, [b.id for b in rows])
    return BlocklistPage(
        items=[BlocklistListItem(**_blocklist_item(b, counts)) for b in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


async def _blocklist_or_404(
    db: AsyncSession, blocklist_id: uuid.UUID, *, lock: bool = False
) -> PolicyBlocklist:
    query = (
        select(PolicyBlocklist)
        .where(PolicyBlocklist.id == blocklist_id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update()
    found = (await db.execute(query)).scalar_one_or_none()
    if found is None:
        raise not_found("Blocklist not found.")
    return found


async def get_blocklist(db: AsyncSession, blocklist_id: uuid.UUID) -> BlocklistDetail:
    b = await _blocklist_or_404(db, blocklist_id)
    counts = await _blocklist_rule_counts(db, [b.id])
    return BlocklistDetail(
        **_blocklist_item(b, counts),
        entries=list(b.entries or []),
        history=await ms.target_history(db, AuditTargetType.policy_blocklist, b.id),
    )


# ------------------------------------------------------------------ writes


async def _audit(
    db: AsyncSession,
    ctx: AdminContext,
    action: AuditAction,
    target_type: AuditTargetType,
    target_id: uuid.UUID,
    *,
    reason: str,
    before: dict[str, Any] | None,
    after: dict[str, Any],
) -> None:
    await audit_service.record_admin(
        db,
        ctx,
        action,
        permission=PERM_MANAGE,
        target_type=target_type,
        target_id=target_id,
        target_field=",".join(sorted(after)) if before is not None else None,
        reason=reason,
        before=audit_service.snapshot(before) if before is not None else None,
        after=audit_service.snapshot(after),
    )


def _diff(before: dict[str, Any], after: dict[str, Any]) -> tuple[dict, dict]:
    changed = {
        k for k in after if audit_service.snapshot(after[k]) != audit_service.snapshot(before[k])
    }
    if not changed:
        raise conflict("Nothing would change.", INVALID_STATE)
    return {k: before[k] for k in changed}, {k: after[k] for k in changed}


async def _check_owner(db: AsyncSession, owner_id: uuid.UUID | None) -> None:
    if owner_id is not None:
        await ms.check_assignee(db, owner_id, "Policies", field="owner_id")


def _policy_state(p: TrustPolicy) -> dict[str, Any]:
    return {
        "title": p.title,
        "version": p.version,
        "category": p.category,
        "effective_date": p.effective_date,
        "severity": p.severity,
        "status": p.status,
        "summary": p.summary,
        "surfaces": list(p.surfaces or []),
        "actions": list(p.actions or []),
        "owner_id": p.owner_id,
    }


async def _flush_unique(db: AsyncSession, message: str, code: str) -> None:
    try:
        async with db.begin_nested():
            await db.flush()
    except IntegrityError:
        raise conflict(message, code) from None


async def create_policy(db: AsyncSession, ctx: AdminContext, payload: PolicyCreate) -> PolicyDetail:
    ms._require_manager(ctx, "Only managers can create policies.")
    await write_guard(ctx)
    await _check_owner(db, payload.owner_id)
    now = _now()
    p = TrustPolicy(
        id=uuid.uuid4(),
        title=payload.title,
        version=payload.version,
        category=payload.category,
        effective_date=payload.effective_date,
        severity=payload.severity,
        status=payload.status,
        summary=payload.summary,
        surfaces=[s.value for s in payload.surfaces],
        actions=[a.value for a in payload.actions],
        owner_id=payload.owner_id,
        created_at=now,
        updated_at=now,
    )
    db.add(p)
    await _flush_unique(db, "A policy with this title and version exists.", DUPLICATE_POLICY)
    await _audit(
        db,
        ctx,
        AuditAction.policy_created,
        AuditTargetType.trust_policy,
        p.id,
        reason=payload.reason,
        before=None,
        after=_policy_state(p),
    )
    await db.commit()
    return await get_policy(db, p.id)


async def update_policy(
    db: AsyncSession, ctx: AdminContext, policy_id: uuid.UUID, payload: PolicyUpdate
) -> PolicyDetail:
    ms._require_manager(ctx, "Only managers can edit policies.")
    await write_guard(ctx)
    p = await _policy_or_404(db, policy_id, lock=True)
    given = payload.model_fields_set - {"reason"}
    if "owner_id" in given:
        await _check_owner(db, payload.owner_id)
    before = _policy_state(p)
    for name in given:
        value = getattr(payload, name)
        if name in ("surfaces", "actions"):
            value = [v.value for v in value]
        setattr(p, name, value)
    if "surfaces" in given:
        bad = (
            (
                await db.execute(
                    select(PolicyRule.name).where(
                        PolicyRule.policy_id == p.id,
                        PolicyRule.surface.is_not(None),
                        PolicyRule.surface.not_in(p.surfaces or [""]),
                    )
                )
            )
            .scalars()
            .first()
        )
        if p.surfaces and bad is not None:
            raise _field_error("surfaces", f"Rule '{bad}' uses a surface you are removing.")
    old, new = _diff(before, _policy_state(p))
    p.updated_at = _now()
    await _flush_unique(db, "A policy with this title and version exists.", DUPLICATE_POLICY)
    await _audit(
        db,
        ctx,
        AuditAction.policy_updated,
        AuditTargetType.trust_policy,
        p.id,
        reason=payload.reason,
        before=old,
        after=new,
    )
    await db.commit()
    return await get_policy(db, p.id)


def _rule_state(r: PolicyRule) -> dict[str, Any]:
    return {
        "name": r.name,
        "surface": r.surface,
        "severity": r.severity,
        "action": r.action,
        "state": r.state,
        "pattern": r.pattern,
        "blocklist_id": r.blocklist_id,
    }


async def _validate_rule(db: AsyncSession, r: PolicyRule, p: TrustPolicy) -> None:
    """Shape rules that depend on the type (also re-checked on update)."""
    rtype = RuleType(r.rule_type)
    if rtype not in EXECUTABLE_RULES and r.state != RuleState.draft:
        raise _field_error(
            "state",
            f"{rtype.value} rules cannot run yet; they stay draft.",
            RULE_NOT_EXECUTABLE,
        )
    if rtype == RuleType.blocklist:
        if r.blocklist_id is None:
            raise _field_error("blocklist_id", "A blocklist rule needs blocklist_id.")
        if await db.get(PolicyBlocklist, r.blocklist_id) is None:
            raise _field_error("blocklist_id", "Unknown blocklist.")
        if r.pattern is not None:
            raise _field_error("pattern", "A blocklist rule has no pattern.")
    elif r.blocklist_id is not None:
        raise _field_error("blocklist_id", "Only blocklist rules use a blocklist.")
    if rtype == RuleType.keyword:
        try:
            phrases = keyword_phrases(r.pattern or "")
        except ValueError as exc:
            raise _field_error("pattern", str(exc)) from None
        if not phrases:
            raise _field_error("pattern", "Give at least one phrase, one per line.")
        r.pattern = "\n".join(phrases)
    elif rtype != RuleType.blocklist:
        r.pattern = ms._clip(r.pattern.strip(), 4000) if r.pattern and r.pattern.strip() else None
    if r.surface is not None and p.surfaces and r.surface not in p.surfaces:
        raise _field_error("surface", "The policy does not cover this surface.")


async def create_rule(
    db: AsyncSession, ctx: AdminContext, policy_id: uuid.UUID, payload: RuleCreate
) -> RuleView:
    ms._require_manager(ctx, "Only managers can create rules.")
    await write_guard(ctx)
    p = await _policy_or_404(db, policy_id, lock=True)
    if p.status == PolicyStatus.retired:
        raise conflict("The policy is retired.", INVALID_STATE)
    now = _now()
    r = PolicyRule(
        id=uuid.uuid4(),
        policy_id=p.id,
        name=payload.name,
        rule_type=payload.rule_type,
        surface=payload.surface,
        severity=payload.severity,
        action=payload.action,
        state=payload.state,
        pattern=payload.pattern,
        blocklist_id=payload.blocklist_id,
        created_at=now,
        updated_at=now,
    )
    await _validate_rule(db, r, p)
    db.add(r)
    await db.flush()
    await _audit(
        db,
        ctx,
        AuditAction.policy_rule_created,
        AuditTargetType.policy_rule,
        r.id,
        reason=payload.reason,
        before=None,
        after={"policy_id": p.id, "rule_type": r.rule_type, **_rule_state(r)},
    )
    await db.commit()
    return (await _rules_of(db, [PolicyRule.id == r.id]))[0]


async def update_rule(
    db: AsyncSession, ctx: AdminContext, rule_id: uuid.UUID, payload: RuleUpdate
) -> RuleView:
    ms._require_manager(ctx, "Only managers can edit rules.")
    await write_guard(ctx)
    r = (
        await db.execute(
            select(PolicyRule)
            .where(PolicyRule.id == rule_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if r is None:
        raise not_found("Rule not found.")
    p = await _policy_or_404(db, r.policy_id)
    before = _rule_state(r)
    for name in payload.model_fields_set - {"reason"}:
        setattr(r, name, getattr(payload, name))
    await _validate_rule(db, r, p)
    old, new = _diff(before, _rule_state(r))
    r.updated_at = _now()
    await _audit(
        db,
        ctx,
        AuditAction.policy_rule_updated,
        AuditTargetType.policy_rule,
        r.id,
        reason=payload.reason,
        before=old,
        after=new,
    )
    await db.commit()
    return (await _rules_of(db, [PolicyRule.id == r.id]))[0]


def _entries_change(before: list[str], after: list[str]) -> tuple[dict, dict]:
    old, new = set(before), set(after)
    added = sorted(new - old)
    removed = sorted(old - new)
    return (
        {"entry_count": len(before), "entries_removed": removed[:50]},
        {"entry_count": len(after), "entries_added": added[:50]},
    )


async def create_blocklist(
    db: AsyncSession, ctx: AdminContext, payload: BlocklistCreate
) -> BlocklistDetail:
    ms._require_manager(ctx, "Only managers can create blocklists.")
    await write_guard(ctx)
    now = _now()
    b = PolicyBlocklist(
        id=uuid.uuid4(),
        name=payload.name,
        category=payload.category,
        entries=payload.entries,
        created_at=now,
        updated_at=now,
    )
    db.add(b)
    await _flush_unique(db, "A blocklist with this name exists.", DUPLICATE_BLOCKLIST)
    await _audit(
        db,
        ctx,
        AuditAction.policy_blocklist_created,
        AuditTargetType.policy_blocklist,
        b.id,
        reason=payload.reason,
        before=None,
        after={"name": b.name, "category": b.category, "entry_count": len(b.entries)},
    )
    await db.commit()
    return await get_blocklist(db, b.id)


async def update_blocklist(
    db: AsyncSession, ctx: AdminContext, blocklist_id: uuid.UUID, payload: BlocklistUpdate
) -> BlocklistDetail:
    ms._require_manager(ctx, "Only managers can edit blocklists.")
    await write_guard(ctx)
    b = await _blocklist_or_404(db, blocklist_id, lock=True)
    before: dict[str, Any] = {}
    after: dict[str, Any] = {}
    for name in ("name", "category"):
        value = getattr(payload, name)
        if name in payload.model_fields_set and value != getattr(b, name):
            before[name], after[name] = getattr(b, name), value
            setattr(b, name, value)
    if "entries" in payload.model_fields_set and payload.entries is not None:
        current = list(b.entries or [])
        if payload.entries != current:
            old, new = _entries_change(current, payload.entries)
            before.update(old)
            after.update(new)
            b.entries = payload.entries
    if not after:
        raise conflict("Nothing would change.", INVALID_STATE)
    b.updated_at = _now()
    await _flush_unique(db, "A blocklist with this name exists.", DUPLICATE_BLOCKLIST)
    await _audit(
        db,
        ctx,
        AuditAction.policy_blocklist_updated,
        AuditTargetType.policy_blocklist,
        b.id,
        reason=payload.reason,
        before=before,
        after=after,
    )
    await db.commit()
    return await get_blocklist(db, b.id)


# ------------------------------------------------------------------ evaluate


async def evaluate(db: AsyncSession, ctx: AdminContext, payload: EvaluateRequest) -> EvaluateResult:
    """Run the live rules over ``text``. Read-only: nothing is stored,
    enforced, counted or audited (D10)."""
    settings = get_settings()
    if not await rate_limiter.check(
        f"policy_evaluate:{ctx.user.id}",
        settings.POLICY_EVALUATE_LIMIT,
        settings.POLICY_EVALUATE_WINDOW_SECONDS,
    ):
        raise rate_limited("Too many policy tests. Please try again later.")
    checked, matches, _ = await live_matches(db, payload.text, payload.surface)
    top = max(
        matches,
        key=lambda m: (SEVERITY_RANK[m.severity.value], ACTION_RANK[m.action.value]),
        default=None,
    )
    matches.sort(key=lambda m: (-SEVERITY_RANK[m.severity.value], -ACTION_RANK[m.action.value]))
    return EvaluateResult(
        matched=bool(matches),
        rules_checked=checked,
        suggested_action=top.action if top else None,
        max_severity=top.severity if top else None,
        matches=matches,
    )


async def live_matches(
    db: AsyncSession, text: str, surface: PolicySurface | None
) -> tuple[int, list[EvaluateMatch], dict[uuid.UUID, str | None]]:
    """The active keyword and blocklist rules of active policies that match
    ``text``: ``(rules checked, matches, {policy id: policy summary})``.

    A rule applies to ``surface`` when its own surface, else its policy's
    surfaces, include it; a rule with neither applies everywhere. With
    ``surface=None`` every rule runs. Read-only."""
    rows = (
        await db.execute(
            select(PolicyRule, TrustPolicy, PolicyBlocklist)
            .join(TrustPolicy, TrustPolicy.id == PolicyRule.policy_id)
            .outerjoin(PolicyBlocklist, PolicyBlocklist.id == PolicyRule.blocklist_id)
            .where(
                PolicyRule.state == RuleState.active,
                TrustPolicy.status == PolicyStatus.active,
                PolicyRule.rule_type.in_([t.value for t in EXECUTABLE_RULES]),
            )
            .order_by(PolicyRule.created_at, PolicyRule.id)
        )
    ).all()
    matches: list[EvaluateMatch] = []
    summaries: dict[uuid.UUID, str | None] = {}
    checked = 0
    for r, p, b in rows:
        if surface is not None:
            rule_surfaces = [r.surface] if r.surface else list(p.surfaces or [])
            if rule_surfaces and surface.value not in rule_surfaces:
                continue
        checked += 1
        if r.rule_type == RuleType.blocklist:
            phrases = list(b.entries or []) if b is not None else []
        else:
            phrases = (r.pattern or "").split("\n")
        found = _found(_matcher(phrases), text)
        if found:
            summaries[p.id] = p.summary
            matches.append(
                EvaluateMatch(
                    policy_id=p.id,
                    policy_title=p.title,
                    rule_id=r.id,
                    rule_name=r.name,
                    rule_type=RuleType(r.rule_type),
                    severity=SeverityLevel(r.severity),
                    action=PolicyAction(r.action),
                    phrases=found,
                )
            )
    return checked, matches, summaries
