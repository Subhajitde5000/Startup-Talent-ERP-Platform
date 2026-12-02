"""Admin trust policies router (Step 15g, part 1): thin HTTP layer.

Under ``/api/v1/admin`` with the same host enforcement as 15a-15f.

Permission levels (plan 15g, approved):
- read policies, rules and blocklists, and test text against the live
  rules (``POST /policies/evaluate``, rate limited): support and above;
- create and edit policies, rules and blocklists: manager and above
  (checked in the service, 403 below that).

There are no delete endpoints: retire a policy, pause a rule. Every write
needs a reason and is audited (category ``configuration``).
"""

import uuid
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_dependencies import AdminContext, enforce_admin_host, require_admin_level
from app.db.session import get_db
from app.models.admin import AdminPermissionLevel
from app.models.moderation import SeverityLevel
from app.models.policy import PolicyStatus, PolicySurface, RuleState, RuleType
from app.schemas.policy import (
    BlocklistCreate,
    BlocklistDetail,
    BlocklistPage,
    BlocklistUpdate,
    EvaluateRequest,
    EvaluateResult,
    PolicyCreate,
    PolicyDetail,
    PolicyPage,
    PolicyUpdate,
    RuleCreate,
    RulePage,
    RuleUpdate,
    RuleView,
)
from app.services import policy_service
from app.services.policy_service import PolicySort

router = APIRouter(prefix="/admin", dependencies=[Depends(enforce_admin_host)])

DB = Annotated[AsyncSession, Depends(get_db)]
Support = Annotated[AdminContext, Depends(require_admin_level(AdminPermissionLevel.support))]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str | None, Query(max_length=100)]
Category = Annotated[str | None, Query(max_length=60)]

_ERRORS: dict[int | str, dict[str, str]] = {
    401: {"description": "Not an admin token, or the admin session has ended"},
    403: {"description": "Permission level too low, or IP not allowed"},
    429: {"description": "Rate limited"},
}
_WRITE: dict[int | str, dict[str, str]] = {
    **_ERRORS,
    404: {"description": "Not found"},
    409: {"description": "INVALID_STATE (nothing would change), DUPLICATE_POLICY/BLOCKLIST"},
    422: {"description": "Validation error or RULE_NOT_EXECUTABLE"},
}

TAG: list[str | Enum] = ["admin-policies"]


def _q(q: str | None) -> str | None:
    return (q.strip() or None) if q else None


@router.get(
    "/policies",
    response_model=PolicyPage,
    tags=TAG,
    summary="Trust policies (support and above)",
    description="Filters combine with AND. `q` matches the title or summary. `counts` are "
    "registry-wide.",
    responses=_ERRORS,
)
async def list_policies(
    ctx: Support,
    db: DB,
    status: PolicyStatus | None = None,
    severity: SeverityLevel | None = None,
    category: Category = None,
    surface: PolicySurface | None = None,
    q: Search = None,
    sort: PolicySort = "updated_desc",
    limit: Limit = 20,
    offset: Offset = 0,
) -> PolicyPage:
    return await policy_service.list_policies(
        db,
        status=status,
        severity=severity,
        category=_q(category),
        surface=surface,
        q=_q(q),
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/policies",
    response_model=PolicyDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create a policy (manager and above)",
    responses=_WRITE,
)
async def create_policy(payload: PolicyCreate, ctx: Support, db: DB) -> PolicyDetail:
    return await policy_service.create_policy(db, ctx, payload)


@router.post(
    "/policies/evaluate",
    response_model=EvaluateResult,
    tags=TAG,
    summary="Test text against the live rules (support and above)",
    description=(
        "Runs the active keyword and blocklist rules of active policies (whole words, "
        "case-insensitive). With `surface`, only rules covering it. Nothing is stored or "
        "enforced. Rate limited per admin."
    ),
    responses={**_ERRORS, 422: {"description": "Validation error (text 1-5000 characters)"}},
)
async def evaluate(payload: EvaluateRequest, ctx: Support, db: DB) -> EvaluateResult:
    return await policy_service.evaluate(db, ctx, payload)


@router.get(
    "/policies/{policy_id}",
    response_model=PolicyDetail,
    tags=TAG,
    summary="One policy with its rules and history (support and above)",
    responses={**_ERRORS, 404: {"description": "Policy not found"}},
)
async def get_policy(policy_id: uuid.UUID, ctx: Support, db: DB) -> PolicyDetail:
    return await policy_service.get_policy(db, policy_id)


@router.patch(
    "/policies/{policy_id}",
    response_model=PolicyDetail,
    tags=TAG,
    summary="Edit a policy in place (manager and above)",
    description="`status: retired` stops all of its rules from matching. The audit log keeps "
    "the earlier values.",
    responses=_WRITE,
)
async def update_policy(
    policy_id: uuid.UUID, payload: PolicyUpdate, ctx: Support, db: DB
) -> PolicyDetail:
    return await policy_service.update_policy(db, ctx, policy_id, payload)


@router.get(
    "/policy-rules",
    response_model=RulePage,
    tags=TAG,
    summary="Rules across policies (support and above)",
    responses=_ERRORS,
)
async def list_rules(
    ctx: Support,
    db: DB,
    policy_id: uuid.UUID | None = None,
    state: RuleState | None = None,
    rule_type: RuleType | None = None,
    surface: PolicySurface | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> RulePage:
    return await policy_service.list_rules(
        db,
        policy_id=policy_id,
        state=state,
        rule_type=rule_type,
        surface=surface,
        q=_q(q),
        limit=limit,
        offset=offset,
    )


@router.post(
    "/policies/{policy_id}/rules",
    response_model=RuleView,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Add a rule to a policy (manager and above)",
    description=(
        "`keyword`: phrases in `pattern`, one per line. `blocklist`: `blocklist_id`. "
        "`regex`/`classifier`/`heuristic` stay draft (422 `RULE_NOT_EXECUTABLE`)."
    ),
    responses=_WRITE,
)
async def create_rule(policy_id: uuid.UUID, payload: RuleCreate, ctx: Support, db: DB) -> RuleView:
    return await policy_service.create_rule(db, ctx, policy_id, payload)


@router.patch(
    "/policy-rules/{rule_id}",
    response_model=RuleView,
    tags=TAG,
    summary="Edit, pause or activate a rule (manager and above)",
    responses=_WRITE,
)
async def update_rule(rule_id: uuid.UUID, payload: RuleUpdate, ctx: Support, db: DB) -> RuleView:
    return await policy_service.update_rule(db, ctx, rule_id, payload)


@router.get(
    "/blocklists",
    response_model=BlocklistPage,
    tags=TAG,
    summary="Blocklists with a few example entries (support and above)",
    responses=_ERRORS,
)
async def list_blocklists(
    ctx: Support,
    db: DB,
    category: Category = None,
    q: Search = None,
    limit: Limit = 20,
    offset: Offset = 0,
) -> BlocklistPage:
    return await policy_service.list_blocklists(
        db, category=_q(category), q=_q(q), limit=limit, offset=offset
    )


@router.post(
    "/blocklists",
    response_model=BlocklistDetail,
    status_code=status.HTTP_201_CREATED,
    tags=TAG,
    summary="Create a blocklist (manager and above)",
    responses=_WRITE,
)
async def create_blocklist(payload: BlocklistCreate, ctx: Support, db: DB) -> BlocklistDetail:
    return await policy_service.create_blocklist(db, ctx, payload)


@router.get(
    "/blocklists/{blocklist_id}",
    response_model=BlocklistDetail,
    tags=TAG,
    summary="One blocklist with all entries (support and above)",
    responses={**_ERRORS, 404: {"description": "Blocklist not found"}},
)
async def get_blocklist(blocklist_id: uuid.UUID, ctx: Support, db: DB) -> BlocklistDetail:
    return await policy_service.get_blocklist(db, blocklist_id)


@router.patch(
    "/blocklists/{blocklist_id}",
    response_model=BlocklistDetail,
    tags=TAG,
    summary="Rename a blocklist or replace its entries (manager and above)",
    responses=_WRITE,
)
async def update_blocklist(
    blocklist_id: uuid.UUID, payload: BlocklistUpdate, ctx: Support, db: DB
) -> BlocklistDetail:
    return await policy_service.update_blocklist(db, ctx, blocklist_id, payload)
