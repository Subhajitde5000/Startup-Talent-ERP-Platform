"""Step 15g (part 1): trust policies, rules and blocklists (/admin/policies,
/admin/policy-rules, /admin/blocklists).

Covers 401 / user-token rejection, the permission level of every endpoint
(analyst none; support reads and evaluates; manager writes), create /
edit / retire with their audit rows, unique title+version and blocklist
names, rule shapes (keyword phrases normalised, blocklist needs a list,
regex / classifier / heuristic stay draft, surface within the policy),
the evaluator (whole words, case-insensitive, only active rules of active
policies, surface filter, never runs regex, rate limit), linking a
moderation case to a policy, and mass-assignment attempts.
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.moderation import ModerationCase
from app.models.policy import PolicyRule, TrustPolicy
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, make_case, make_user, user_by_email
from app.tests.verification_helpers import fresh

P = f"{ADMIN}/policies"
RULES = f"{ADMIN}/policy-rules"
B = f"{ADMIN}/blocklists"
REASON = {"reason": "Policy council decision 2026-11"}
LEVELS = ["analyst", "support", "manager", "super_admin"]


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


def _policy(**extra) -> dict:
    return {
        **REASON,
        "title": "Zero Fee & Upfront Payment Prohibition",
        "version": "v3.2",
        "category": "Fair Recruitment",
        "severity": "critical",
        "status": "active",
        "summary": "Employers may not ask candidates for fees or deposits.",
        "surfaces": ["job_posting", "message", "offer_letter"],
        "actions": ["remove", "suspend", "escalate"],
        **extra,
    }


async def _make_policy(client, auth: AdminAuth, **extra) -> dict:
    resp = await client.post(P, json=_policy(**extra), headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _keyword_rule(client, auth, policy_id: str, **extra) -> dict:
    body = {
        **REASON,
        "name": "Fee solicitation phrases",
        "rule_type": "keyword",
        "severity": "critical",
        "action": "remove",
        "state": "active",
        "pattern": "Training Fee\n  security   deposit \nrefundable fee\ntraining fee",
        **extra,
    }
    resp = await client.post(f"{P}/{policy_id}/rules", json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


# ----------------------------------------------------------------- 401 / user token

_ID = uuid.uuid4()
ROUTES = [
    ("GET", P, None),
    ("POST", P, _policy()),
    ("POST", f"{P}/evaluate", {"text": "hello"}),
    ("GET", f"{P}/{_ID}", None),
    ("PATCH", f"{P}/{_ID}", {**REASON, "status": "retired"}),
    ("GET", RULES, None),
    ("POST", f"{P}/{_ID}/rules", {**REASON, "name": "x", "rule_type": "keyword"}),
    ("PATCH", f"{RULES}/{_ID}", {**REASON, "state": "paused"}),
    ("GET", B, None),
    ("POST", B, {**REASON, "name": "Scam", "category": "Fraud", "entries": []}),
    ("GET", f"{B}/{_ID}", None),
    ("PATCH", f"{B}/{_ID}", {**REASON, "name": "Other"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels(client: AsyncClient, db_session: AsyncSession) -> None:
    admins = {level: await _admin(client, db_session, level) for level in LEVELS}
    policy = await _make_policy(client, admins["manager"])
    rule = await _keyword_rule(client, admins["manager"], policy["id"])
    for level, auth in admins.items():
        read = 403 if level == "analyst" else 200
        for path in (P, f"{P}/{policy['id']}", RULES, B):
            assert (await client.get(path, headers=auth.headers)).status_code == read, (level, path)
        resp = await client.post(f"{P}/evaluate", json={"text": "hi"}, headers=auth.headers)
        assert resp.status_code == read, level
    for level in ("analyst", "support"):
        h = admins[level].headers
        writes = [
            ("POST", P, _policy(title="Another policy")),
            ("PATCH", f"{P}/{policy['id']}", {**REASON, "status": "retired"}),
            (
                "POST",
                f"{P}/{policy['id']}/rules",
                {**REASON, "name": "Rule two", "rule_type": "keyword", "pattern": "fee"},
            ),
            ("PATCH", f"{RULES}/{rule['id']}", {**REASON, "state": "paused"}),
            ("POST", B, {**REASON, "name": "Scam words", "category": "Fraud"}),
        ]
        for method, path, body in writes:
            resp = await client.request(method, path, json=body, headers=h)
            assert resp.status_code == 403, (level, method, path)
    assert len(await events(db_session, "policy.created")) == 1


async def test_create_edit_retire_policy(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    support_id = (await user_by_email(db_session, support.email)).id
    body = await _make_policy(client, manager, owner_id=str(support_id))
    assert body["status"] == "active" and body["version"] == "v3.2"
    assert body["surfaces"] == ["job_posting", "message", "offer_letter"]
    assert body["owner"]["id"] == str(support_id)
    assert body["rule_count"] == 0 and body["active_cases"] == 0
    created = (await events(db_session, "policy.created"))[0]
    assert created.category == "configuration" and created.permission == "policies.manage"
    # Same title and version again.
    resp = await client.post(P, json=_policy(), headers=manager.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "DUPLICATE_POLICY"
    # Edit in place, then retire.
    resp = await client.patch(
        f"{P}/{body['id']}",
        json={**REASON, "version": "v3.3", "summary": "Updated text.", "effective_date": None},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["version"] == "v3.3"
    row = (await events(db_session, "policy.updated"))[0]
    assert row.before_state == {"version": "v3.2", "summary": body["summary"]}
    assert row.after_state == {"version": "v3.3", "summary": "Updated text."}
    resp = await client.patch(
        f"{P}/{body['id']}", json={**REASON, "version": "v3.3"}, headers=manager.headers
    )
    assert resp.status_code == 409
    resp = await client.patch(
        f"{P}/{body['id']}", json={**REASON, "status": "retired"}, headers=manager.headers
    )
    assert resp.json()["status"] == "retired"
    page = (await client.get(P, headers=support.headers)).json()
    assert page["counts"]["retired"] == 1 and page["counts"]["total"] == 1
    detail = (await client.get(f"{P}/{body['id']}", headers=support.headers)).json()
    assert [h["action"] for h in detail["history"]] == [
        "policy.updated",
        "policy.updated",
        "policy.created",
    ]
    assert (await client.get(f"{P}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_policy_filters(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    first = await _make_policy(client, manager)
    second = await _make_policy(
        client,
        manager,
        title="Non-Discrimination Standard",
        category="Candidate Rights",
        severity="high",
        status="draft",
        surfaces=["screening_question"],
    )

    async def ids(params: dict) -> list[str]:
        resp = await client.get(P, params=params, headers=manager.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids({"status": "draft"}) == [second["id"]]
    assert await ids({"surface": "message"}) == [first["id"]]
    assert await ids({"category": "candidate rights"}) == [second["id"]]
    assert await ids({"q": "upfront"}) == [first["id"]]
    assert await ids({"sort": "severity_desc"}) == [first["id"], second["id"]]
    assert await ids({"limit": 1, "offset": 1, "sort": "title_asc"}) == [first["id"]]
    for bad in ({"status": "live"}, {"q": "x" * 101}, {"limit": 101}, {"surface": "post"}):
        assert (await client.get(P, params=bad, headers=manager.headers)).status_code == 422


@pytest.mark.parametrize(
    "extra",
    [
        {"status": "retired"},
        {"hit_count": 5},
        {"id": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"surfaces": ["post"]},
        {"actions": ["ban"]},
        {"severity": "extreme"},
        {"title": "x" * 201},
        {"version": "v" * 21},
        {"category": "c" * 61},
        {"summary": "s" * 4001},
        {"reason": "no"},
    ],
)
async def test_policy_input_rejected(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    manager = await _admin(client, db_session, "manager")
    resp = await client.post(P, json=_policy(**extra), headers=manager.headers)
    assert resp.status_code == 422, extra
    assert (await db_session.execute(select(TrustPolicy))).scalars().first() is None


async def test_policy_owner_must_be_staff(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    plain = await make_user(db_session, "plain@example.com")
    resp = await client.post(P, json=_policy(owner_id=str(plain.id)), headers=manager.headers)
    assert resp.status_code == 422
    assert resp.json()["error"]["details"][0]["loc"] == ["body", "owner_id"]


async def test_policy_update_rejects_nulls_and_extras(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    policy = await _make_policy(client, manager)
    for bad in (
        {**REASON, "title": None},
        {**REASON, "status": None},
        {**REASON, "surfaces": None},
        REASON,
        {**REASON, "hit_count": 9},
        {**REASON, "owner": "Safety Council"},
    ):
        resp = await client.patch(f"{P}/{policy['id']}", json=bad, headers=manager.headers)
        assert resp.status_code == 422, bad


async def test_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    policy = await _make_policy(client, manager)
    rule = await _keyword_rule(client, manager, policy["id"])
    assert rule["pattern"] == "training fee\nsecurity deposit\nrefundable fee"
    assert rule["executable"] is True and rule["policy"]["id"] == policy["id"]
    created = (await events(db_session, "policy.rule.created"))[0]
    assert created.after_state is not None
    assert created.after_state["rule_type"] == "keyword"
    # Descriptive rule types stay draft.
    for rtype in ("regex", "classifier", "heuristic"):
        body = {**REASON, "name": f"{rtype} rule", "rule_type": rtype, "pattern": "(deposit|fee)"}
        resp = await client.post(
            f"{P}/{policy['id']}/rules", json={**body, "state": "active"}, headers=manager.headers
        )
        assert resp.status_code == 422 and resp.json()["error"]["code"] == "RULE_NOT_EXECUTABLE"
        resp = await client.post(f"{P}/{policy['id']}/rules", json=body, headers=manager.headers)
        assert resp.status_code == 201 and resp.json()["executable"] is False
        resp = await client.patch(
            f"{RULES}/{resp.json()['id']}",
            json={**REASON, "state": "active"},
            headers=manager.headers,
        )
        assert resp.json()["error"]["code"] == "RULE_NOT_EXECUTABLE"
    # Pause and edit.
    resp = await client.patch(
        f"{RULES}/{rule['id']}",
        json={**REASON, "state": "paused", "pattern": "Advance Payment"},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["state"] == "paused" and resp.json()["pattern"] == "advance payment"
    page = (
        await client.get(RULES, params={"policy_id": policy["id"]}, headers=manager.headers)
    ).json()
    assert page["total"] == 4
    drafts = (await client.get(RULES, params={"state": "draft"}, headers=manager.headers)).json()
    assert drafts["total"] == 3
    assert (
        await client.patch(
            f"{RULES}/{uuid.uuid4()}", json={**REASON, "state": "paused"}, headers=manager.headers
        )
    ).status_code == 404
    assert (
        await client.post(
            f"{P}/{uuid.uuid4()}/rules",
            json={**REASON, "name": "Abc", "rule_type": "keyword", "pattern": "fee"},
            headers=manager.headers,
        )
    ).status_code == 404


@pytest.mark.parametrize(
    ("extra", "field"),
    [
        ({"pattern": None}, "pattern"),
        ({"pattern": "a"}, "pattern"),
        ({"pattern": "\n".join(f"phrase {i}" for i in range(51))}, "pattern"),
        ({"surface": "review"}, "surface"),  # not one of the policy's surfaces
        ({"blocklist_id": str(uuid.uuid4())}, "blocklist_id"),
    ],
)
async def test_keyword_rule_shape(
    client: AsyncClient, db_session: AsyncSession, extra: dict, field: str
) -> None:
    manager = await _admin(client, db_session, "manager")
    policy = await _make_policy(client, manager)
    body = {**REASON, "name": "Rule", "rule_type": "keyword", "pattern": "fee", **extra}
    resp = await client.post(f"{P}/{policy['id']}/rules", json=body, headers=manager.headers)
    assert resp.status_code == 422, resp.text
    assert resp.json()["error"]["details"][0]["loc"] == ["body", field]


@pytest.mark.parametrize(
    "extra",
    [
        {"policy_id": str(uuid.uuid4())},
        {"hits_30d": 5},
        {"precision_pct": 99},
        {"id": str(uuid.uuid4())},
    ],
)
async def test_rule_mass_assignment(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    manager = await _admin(client, db_session, "manager")
    policy = await _make_policy(client, manager)
    body = {**REASON, "name": "Rule", "rule_type": "keyword", "pattern": "fee", **extra}
    resp = await client.post(f"{P}/{policy['id']}/rules", json=body, headers=manager.headers)
    assert resp.status_code == 422
    rule = await _keyword_rule(client, manager, policy["id"])
    for patch in ({**REASON, **extra}, {**REASON, "rule_type": "regex"}):
        resp = await client.patch(f"{RULES}/{rule['id']}", json=patch, headers=manager.headers)
        assert resp.status_code == 422, patch


async def test_retired_policy_takes_no_new_rules(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    policy = await _make_policy(client, manager, status="draft")
    await client.patch(
        f"{P}/{policy['id']}", json={**REASON, "status": "retired"}, headers=manager.headers
    )
    resp = await client.post(
        f"{P}/{policy['id']}/rules",
        json={**REASON, "name": "Rule", "rule_type": "keyword", "pattern": "fee"},
        headers=manager.headers,
    )
    assert resp.status_code == 409


async def test_blocklists(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    resp = await client.post(
        B,
        json={
            **REASON,
            "name": "Payment apps",
            "category": "Off-platform",
            "entries": [
                "  WhatsApp Pay ",
                "gpay",
                "GPay",
                "",
                "phonepe",
                "upi id",
                "paytm",
                "bhim",
            ],
        },
        headers=manager.headers,
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["entries"] == ["whatsapp pay", "gpay", "phonepe", "upi id", "paytm", "bhim"]
    assert body["entry_count"] == 6 and body["rule_count"] == 0
    listed = (await client.get(B, headers=support.headers)).json()["items"][0]
    assert listed["examples"] == body["entries"][:5] and "entries" not in listed
    dup = await client.post(
        B, json={**REASON, "name": "Payment apps", "category": "X1"}, headers=manager.headers
    )
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "DUPLICATE_BLOCKLIST"
    resp = await client.patch(
        f"{B}/{body['id']}",
        json={**REASON, "entries": ["gpay", "cred"]},
        headers=manager.headers,
    )
    assert resp.status_code == 200
    row = (await events(db_session, "policy.blocklist.updated"))[0]
    assert row.after_state == {"entry_count": 2, "entries_added": ["cred"]}
    assert row.before_state is not None
    assert row.before_state["entry_count"] == 6
    assert "phonepe" in row.before_state["entries_removed"]
    for bad in (
        {**REASON, "entries": ["x" * 121]},
        {**REASON, "entries": ["a"]},
        {**REASON, "entries": [f"word {i}" for i in range(1001)]},
        {**REASON, "entries": None},
        {**REASON, "entry_count": 5},
        REASON,
    ):
        resp = await client.patch(f"{B}/{body['id']}", json=bad, headers=manager.headers)
        assert resp.status_code == 422, str(bad)[:80]
    assert (await client.get(f"{B}/{uuid.uuid4()}", headers=support.headers)).status_code == 404


async def test_blocklist_rule_and_evaluate(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    fee = await _make_policy(client, manager)
    await _keyword_rule(client, manager, fee["id"])
    contact = await _make_policy(
        client,
        manager,
        title="Off-platform contact",
        severity="medium",
        surfaces=["message", "mentorship_session"],
        actions=["flag"],
    )
    resp = await client.post(
        B,
        json={
            **REASON,
            "name": "Contact apps",
            "category": "Off-platform",
            "entries": ["wa.me", "telegram"],
        },
        headers=manager.headers,
    )
    blocklist = resp.json()
    resp = await client.post(
        f"{P}/{contact['id']}/rules",
        json={
            **REASON,
            "name": "Contact app names",
            "rule_type": "blocklist",
            "blocklist_id": blocklist["id"],
            "severity": "medium",
            "action": "flag",
            "state": "active",
            "surface": "message",
        },
        headers=manager.headers,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["blocklist"]["name"] == "Contact apps"
    # A draft regex rule never runs, even if its pattern would match.
    await client.post(
        f"{P}/{fee['id']}/rules",
        json={**REASON, "name": "Regex draft", "rule_type": "regex", "pattern": "(.*)"},
        headers=manager.headers,
    )

    async def run(text: str, surface: str | None = None) -> dict:
        body = {"text": text} if surface is None else {"text": text, "surface": surface}
        resp = await client.post(f"{P}/evaluate", json=body, headers=support.headers)
        assert resp.status_code == 200, resp.text
        return resp.json()

    result = await run("Pay a TRAINING   fee and ping me on Telegram")
    assert result["matched"] is True and result["rules_checked"] == 2
    assert result["suggested_action"] == "remove" and result["max_severity"] == "critical"
    assert [m["phrases"] for m in result["matches"]] == [["training fee"], ["telegram"]]
    # Whole words only.
    assert (await run("We discuss feedback and telegrams"))["matched"] is False
    # Surface filter: the blocklist rule is message-only; the fee policy has no review surface.
    assert (await run("telegram", "job_posting"))["matched"] is False
    assert (await run("training fee", "review"))["rules_checked"] == 0
    # Retiring the policy stops its rules.
    await client.patch(
        f"{P}/{fee['id']}", json={**REASON, "status": "retired"}, headers=manager.headers
    )
    assert (await run("training fee"))["matched"] is False
    # A blocklist in use cannot be deleted (no endpoint) and shows its rule.
    detail = (await client.get(f"{B}/{blocklist['id']}", headers=support.headers)).json()
    assert detail["rule_count"] == 1
    # Blocklist rules need a known list and no pattern.
    for bad in (
        {"blocklist_id": None},
        {"blocklist_id": str(uuid.uuid4())},
        {"blocklist_id": blocklist["id"], "pattern": "x"},
    ):
        resp = await client.post(
            f"{P}/{contact['id']}/rules",
            json={**REASON, "name": "Bad rule", "rule_type": "blocklist", **bad},
            headers=manager.headers,
        )
        assert resp.status_code == 422, bad


async def test_evaluate_limits(client: AsyncClient, db_session: AsyncSession, settings) -> None:
    support = await _admin(client, db_session, "support")
    for bad in (
        {"text": ""},
        {"text": "x" * 5001},
        {"text": "a", "surface": "post"},
        {"text": "a", "policy_id": str(uuid.uuid4())},
    ):
        resp = await client.post(f"{P}/evaluate", json=bad, headers=support.headers)
        assert resp.status_code == 422
    settings.POLICY_EVALUATE_LIMIT = 2
    codes = [
        (
            await client.post(f"{P}/evaluate", json={"text": "hi"}, headers=support.headers)
        ).status_code
        for _ in range(3)
    ]
    assert codes == [200, 200, 429]


async def test_case_policy_link(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    support = await _admin(client, db_session, "support")
    policy = await _make_policy(client, manager)
    user = await make_user(db_session, "subject@example.com")
    case = await make_case(db_session, subject_type="user", subject_id=user.id)
    path = f"{ADMIN}/moderation/cases/{case.id}"
    resp = await client.patch(
        path, json={**REASON, "policy_id": str(uuid.uuid4())}, headers=support.headers
    )
    assert resp.status_code == 422
    resp = await client.patch(
        path, json={**REASON, "policy_id": policy["id"]}, headers=support.headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["policy"] == {
        "id": policy["id"],
        "title": policy["title"],
        "version": "v3.2",
    }
    assert (await fresh(db_session, ModerationCase, case.id)).policy_id == uuid.UUID(policy["id"])
    detail = (await client.get(f"{P}/{policy['id']}", headers=support.headers)).json()
    assert detail["active_cases"] == 1
    resp = await client.patch(path, json={**REASON, "policy_id": None}, headers=support.headers)
    assert resp.status_code == 200 and resp.json()["policy"] is None
    rows = await events(db_session, "moderation.case.updated")
    assert rows[-1].before_state == {"policy_id": policy["id"]}
    assert (await db_session.execute(select(PolicyRule))).scalars().first() is None
