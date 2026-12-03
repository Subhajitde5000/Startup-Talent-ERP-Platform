"""Step 15p: content and templates (/admin/content).

Covers 401 / user-token rejection on every route; levels (analysts read;
support creates, edits drafts and items under review and adds versions;
only managers publish, archive or change a published item); create
(reference prefix per type, first version, owner default, audience order,
tags, audit row without the body); validation (template category rule,
audiences, tags, body, owner must be active support staff or above) and mass
assignment (every server-owned field is a 422); versions (server labels,
current body, newest first, unchanged body 409, another item's version is
404); status moves (publish sets published_at and is its own action,
archived is final); nothing-changed 409; 404; list filters and counts.

Content is platform-wide (no organization). The cross-references are the
owner (an admin, checked) and a version id under an item (checked to belong
to it).
"""

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin import AdminMember
from app.models.audit import AuditEvent
from app.models.content import ContentItem, ContentVersion
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    ADMIN,
    AdminAuth,
    admin_with_session,
    clock,
    create_admin,
    normal_user_headers,
)
from app.tests.moderation_helpers import events, user_by_email

CT = f"{ADMIN}/content"
REASON = {"reason": "Content library update"}
BODY = "### OFFER LETTER\n\n{{CANDIDATE_NAME}} joins {{COMPANY_NAME}} as {{ROLE_TITLE}}.\n"


async def _admin(client: AsyncClient, db: AsyncSession, level: str, n: str = "") -> AdminAuth:
    return await admin_with_session(client, db, f"{level}{n}@example.com", level)


def _item(**extra) -> dict:
    return {
        **REASON,
        "content_type": "template",
        "title": "Standard Executive Founder Offer Letter",
        "description": "Executive appointment with vesting and IP assignment.",
        "category": "offer_letters",
        "audiences": ["employer", "startup"],
        "tags": ["Executive", " ESOP "],
        "body": BODY,
        **extra,
    }


def _announcement(**extra) -> dict:
    return {
        **REASON,
        "content_type": "announcement",
        "title": "Scheduled maintenance window",
        "audiences": ["startup", "mentor", "investor", "jobseeker", "employer"],
        "body": "The platform is read-only on Sunday 02:00-03:00 IST.",
        **extra,
    }


async def _post(client, body: dict, auth: AdminAuth) -> dict:
    resp = await client.post(CT, json=body, headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _patch(client, cid: str, body: dict, auth: AdminAuth):
    return await client.patch(f"{CT}/{cid}", json={**REASON, **body}, headers=auth.headers)


async def _version(client, cid: str, body: str, auth: AdminAuth):
    return await client.post(
        f"{CT}/{cid}/versions", json={**REASON, "body": body}, headers=auth.headers
    )


async def _count(db: AsyncSession, model) -> int:
    return int(await db.scalar(select(func.count()).select_from(model)) or 0)


async def _audits(db: AsyncSession) -> int:
    return int(
        await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.target_type == "content_item")
        )
        or 0
    )


# ----------------------------------------------------------------- 401 / levels

_ID = uuid.uuid4()
ROUTES = [
    ("GET", CT, None),
    ("POST", CT, _item()),
    ("GET", f"{CT}/{_ID}", None),
    ("PATCH", f"{CT}/{_ID}", {**REASON, "title": "Other title"}),
    ("POST", f"{CT}/{_ID}/versions", {**REASON, "body": "New body"}),
    ("GET", f"{CT}/{_ID}/versions/{uuid.uuid4()}", None),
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

    assert (await client.post(CT, json=_item(), headers=analyst.headers)).status_code == 403
    made = await _post(client, _item(), support)
    cid = made["id"]
    v1 = made["versions"][0]["id"]
    for auth in (analyst, support, manager):
        for path in (CT, f"{CT}/{cid}", f"{CT}/{cid}/versions/{v1}"):
            assert (await client.get(path, headers=auth.headers)).status_code == 200, path
    assert (await _patch(client, cid, {"title": "Analyst edit"}, analyst)).status_code == 403
    assert (await _version(client, cid, "Analyst body", analyst)).status_code == 403

    # Support edits and versions a draft, sends it for review.
    assert (await _patch(client, cid, {"title": "Support edit"}, support)).status_code == 200
    assert (await _version(client, cid, BODY + "\nClause 2.", support)).status_code == 201
    assert (await _patch(client, cid, {"status": "under_review"}, support)).status_code == 200
    # ... but cannot publish or archive.
    for target in ("published", "archived"):
        assert (await _patch(client, cid, {"status": target}, support)).status_code == 403
    assert (await _patch(client, cid, {"status": "published"}, manager)).status_code == 200
    # A published item: support can no longer change it at all.
    assert (await _patch(client, cid, {"title": "Sneaky"}, support)).status_code == 403
    assert (await _version(client, cid, "Sneaky body", support)).status_code == 403
    assert (await _patch(client, cid, {"status": "under_review"}, support)).status_code == 403
    # The manager can.
    assert (await _version(client, cid, BODY + "\nClause 3.", manager)).status_code == 201
    detail = (await client.get(f"{CT}/{cid}", headers=analyst.headers)).json()
    assert detail["title"] == "Support edit" and detail["version"] == "v3"
    assert await _count(db_session, ContentVersion) == 3


# ----------------------------------------------------------------- create


async def test_create_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    other = await _admin(client, db_session, "support", "2")
    year = datetime.now(UTC).year
    tpl = await _post(client, _item(), support)
    assert tpl["reference"].startswith(f"TPL-{year}-")
    assert tpl["audiences"] == ["startup", "employer"]  # stored in role order
    assert tpl["tags"] == ["Executive", "ESOP"]
    assert tpl["status"] == "draft" and tpl["version"] == "v1" and tpl["published_at"] is None
    assert tpl["body"] == BODY
    assert tpl["owner"]["id"] == str((await user_by_email(db_session, support.email)).id)
    assert [v["version"] for v in tpl["versions"]] == ["v1"]
    assert tpl["versions"][0]["body_length"] == len(BODY)

    [row] = await events(db_session, "content.created")
    assert row.category == "admin_action" and row.permission == "content.edit"
    assert row.target_type == "content_item" and str(row.target_id) == tpl["id"]
    after = row.after_state or {}
    assert after["body_length"] == len(BODY) and after["version"] == "v1"
    assert "body" not in after and after["audiences"] == ["startup", "employer"]

    ann = await _post(client, _announcement(status="under_review"), support)
    assert ann["reference"].startswith(f"ANN-{year}-") and ann["category"] is None
    assert ann["status"] == "under_review" and ann["tags"] == []
    rub = await _post(
        client,
        {
            **REASON,
            "content_type": "rubric",
            "title": "Behavioral interview readiness matrix",
            "audiences": ["jobseeker"],
            "body": "Clarity 0-5, structure 0-5, empathy 0-5.",
        },
        support,
    )
    assert rub["reference"].startswith(f"RUB-{year}-")

    # Owner: another active support admin is fine.
    other_id = str((await user_by_email(db_session, other.email)).id)
    owned = await _post(client, _item(owner_id=other_id), support)
    assert owned["owner"]["id"] == other_id


async def test_create_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    support = await _admin(client, db_session, "support")
    analyst = await _admin(client, db_session, "analyst")
    revoked = await create_admin(db_session, "gone@example.com", "manager")
    await db_session.execute(
        update(AdminMember)
        .where(AdminMember.user_id == revoked.id)
        .values(revoked_at=datetime.now(UTC))
    )
    await db_session.commit()
    plain_user = await normal_user_headers(client, db_session, "plain@example.com")
    assert plain_user
    plain_id = str((await user_by_email(db_session, "plain@example.com")).id)
    analyst_id = str((await user_by_email(db_session, analyst.email)).id)

    for owner in (analyst_id, str(revoked.id), plain_id, str(uuid.uuid4())):
        resp = await client.post(CT, json=_item(owner_id=owner), headers=support.headers)
        assert resp.status_code == 422, owner
        assert resp.json()["error"]["details"][0]["loc"] == ["body", "owner_id"]

    bad: list[dict[str, Any]] = [
        {"reason": "no"},
        {"content_type": "help_article"},
        {"category": None},  # templates need one
        {"content_type": "announcement"},  # with a category
        {"category": "wills"},
        {"title": "T"},
        {"title": "t" * 201},
        {"description": "d" * 1001},
        {"audiences": []},
        {"audiences": ["admin"]},
        {"audiences": ["startup", "startup"]},
        {"tags": ["a"] * 11},
        {"tags": ["ESOP", "esop"]},
        {"tags": ["  "]},
        {"tags": ["t" * 41]},
        {"body": "   \n "},
        {"body": ""},
        {"body": "b" * 100_001},
        {"status": "published"},
        {"status": "archived"},
        {"status": "scheduled"},
        # server-owned fields
        {"id": str(uuid.uuid4())},
        {"reference": "TPL-2026-AAAAAA"},
        {"version": "v9"},
        {"published_at": "2026-01-01T00:00:00Z"},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"updated_at": "2026-01-01T00:00:00Z"},
        {"view_count": 10},
        {"feedback_score": 0.9},
    ]
    for extra in bad:
        resp = await client.post(CT, json=_item(**extra), headers=support.headers)
        assert resp.status_code == 422, (extra, resp.text)
    body = _item()
    body.pop("body")
    assert (await client.post(CT, json=body, headers=support.headers)).status_code == 422
    assert await _count(db_session, ContentItem) == 0
    assert await _count(db_session, ContentVersion) == 0
    assert await _audits(db_session) == 0
    # The largest body is fine.
    await _post(client, _item(body="b" * 100_000), support)


# ----------------------------------------------------------------- versions


async def test_versions(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    made = await _post(client, _item(), support)
    cid = made["id"]
    for n, text in ((2, BODY + "\nv2"), (3, BODY + "\nv3")):
        resp = await _version(client, cid, text, support)
        assert resp.status_code == 201, resp.text
        assert resp.json()["version"] == f"v{n}" and resp.json()["body"] == text
    detail = (await client.get(f"{CT}/{cid}", headers=support.headers)).json()
    assert [v["version"] for v in detail["versions"]] == ["v3", "v2", "v1"]
    rows = await events(db_session, "content.version.added")
    assert [(r.before_state or {})["version"] for r in rows] == ["v1", "v2"]
    # Only changed keys are kept: v2 and v3 bodies have the same length.
    assert (rows[-1].after_state or {}) == {"version": "v3"}

    # The current body again: nothing changes.
    resp = await _version(client, cid, BODY + "\nv3", support)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    # An old body is a new version (a revert).
    assert (await _version(client, cid, BODY, support)).json()["version"] == "v4"

    v1 = detail["versions"][-1]["id"]
    one = (await client.get(f"{CT}/{cid}/versions/{v1}", headers=support.headers)).json()
    assert one["body"] == BODY and one["version"] == "v1" and one["content_id"] == cid
    # Another item's version is not found under this item.
    other = await _post(client, _announcement(), support)
    other_v = other["versions"][0]["id"]
    resp = await client.get(f"{CT}/{cid}/versions/{other_v}", headers=support.headers)
    assert resp.status_code == 404
    resp = await client.get(f"{CT}/{cid}/versions/{uuid.uuid4()}", headers=support.headers)
    assert resp.status_code == 404
    resp = await client.get(f"{CT}/{uuid.uuid4()}/versions/{v1}", headers=support.headers)
    assert resp.status_code == 404

    extra: dict[str, Any]

    for extra in (
        {"body": " "},
        {"body": "b" * 100_001},
        {"version": "v99"},
        {"content_id": other["id"]},
        {"created_by": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
    ):
        resp = await client.post(
            f"{CT}/{cid}/versions",
            json={**REASON, "body": "Fresh body", **extra},
            headers=support.headers,
        )
        assert resp.status_code == 422, extra
    resp = await client.post(f"{CT}/{cid}/versions", json={"body": "x"}, headers=support.headers)
    assert resp.status_code == 422  # no reason
    resp = await _version(client, str(uuid.uuid4()), "Body", support)
    assert resp.status_code == 404
    assert await _count(db_session, ContentVersion) == 5


# ----------------------------------------------------------------- status / update


async def test_status_moves(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    cid = (await _post(client, _announcement(), manager))["id"]
    resp = await _patch(client, cid, {"status": "published"}, manager)
    assert resp.status_code == 200
    assert resp.json()["published_at"] is not None
    [pub] = await events(db_session, "content.published")
    assert pub.permission == "content.publish"
    assert pub.target_field == "published_at,status"
    # published -> draft is not a move; published -> under_review is.
    assert (await _patch(client, cid, {"status": "draft"}, manager)).status_code == 409
    resp = await _patch(client, cid, {"status": "under_review"}, manager)
    assert resp.status_code == 200 and resp.json()["published_at"] is not None
    assert (await _patch(client, cid, {"status": "archived"}, manager)).status_code == 200
    [arch] = await events(db_session, "content.archived")
    assert (arch.before_state or {})["status"] == "under_review"
    for body in ({"status": "draft"}, {"title": "Revived"}):
        resp = await _patch(client, cid, body, manager)
        assert resp.status_code == 409, body
    assert (await _version(client, cid, "Archived body", manager)).status_code == 409
    detail = (await client.get(f"{CT}/{cid}", headers=manager.headers)).json()
    assert [h["action"] for h in detail["history"]] == [
        "content.archived",
        "content.updated",
        "content.published",
        "content.created",
    ]


async def test_update_fields_and_validation(client: AsyncClient, db_session: AsyncSession) -> None:
    support = await _admin(client, db_session, "support")
    other = await _admin(client, db_session, "manager", "2")
    analyst = await _admin(client, db_session, "analyst")
    tpl = (await _post(client, _item(), support))["id"]
    ann = (await _post(client, _announcement(), support))["id"]

    other_id = str((await user_by_email(db_session, other.email)).id)
    resp = await _patch(
        client,
        tpl,
        {
            "category": "employment_contracts",
            "audiences": ["jobseeker", "employer"],
            "tags": [],
            "owner_id": other_id,
            "description": None,
        },
        support,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["audiences"] == ["jobseeker", "employer"] and body["tags"] == []
    assert body["owner"]["id"] == other_id and body["description"] is None
    [upd] = await events(db_session, "content.updated")
    after = upd.after_state or {}
    assert set(after) == {
        "audiences",
        "category",
        "description_changed",
        "description_length",
        "owner_id",
        "tags",
    }
    assert after["description_length"] == 0 and "description" not in after

    same = await _patch(client, tpl, {"category": "employment_contracts"}, support)
    assert same.status_code == 409 and same.json()["error"]["code"] == "INVALID_STATE"
    # Category rules against the stored type.
    resp = await _patch(client, tpl, {"category": None}, support)
    assert resp.status_code == 422
    resp = await _patch(client, ann, {"category": "offer_letters"}, support)
    assert resp.status_code == 422
    resp = await _patch(client, ann, {"category": None}, support)
    assert resp.status_code == 409  # already none: nothing changes
    analyst_id = str((await user_by_email(db_session, analyst.email)).id)
    resp = await _patch(client, tpl, {"owner_id": analyst_id}, support)
    assert resp.status_code == 422

    before = await _audits(db_session)
    extra: dict[str, Any]
    for extra in (
        {},
        {"title": None},
        {"audiences": None},
        {"tags": None},
        {"owner_id": None},
        {"status": None},
        {"audiences": []},
        {"content_type": "rubric"},
        {"body": "Bodies change through versions"},
        {"id": str(uuid.uuid4())},
        {"reference": "TPL-2026-ZZZZZZ"},
        {"version": "v5"},
        {"published_at": "2026-01-01T00:00:00Z"},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"updated_at": "2026-01-01T00:00:00Z"},
    ):
        resp = await _patch(client, tpl, extra, support)
        assert resp.status_code == 422, (extra, resp.text)
    resp = await client.patch(f"{CT}/{tpl}", json={"title": "No reason"}, headers=support.headers)
    assert resp.status_code == 422
    assert await _audits(db_session) == before

    missing = uuid.uuid4()
    assert (await client.get(f"{CT}/{missing}", headers=support.headers)).status_code == 404
    assert (await _patch(client, str(missing), {"title": "Ghost"}, support)).status_code == 404


# ----------------------------------------------------------------- list


async def test_list_filters_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    analyst = await _admin(client, db_session, "analyst")
    a = await _post(client, _item(title="Founder offer letter"), manager)
    b = await _post(
        client,
        _item(
            title="Engineer NDA",
            category="confidentiality_nda",
            audiences=["jobseeker"],
            description="Mutual non-disclosure",
        ),
        manager,
    )
    c = await _post(client, _announcement(), manager)
    assert (await _patch(client, a["id"], {"status": "published"}, manager)).status_code == 200

    async def ids(**params) -> list[str]:
        resp = await client.get(CT, params=params, headers=analyst.headers)
        assert resp.status_code == 200, resp.text
        return [i["id"] for i in resp.json()["items"]]

    assert await ids() == [a["id"], c["id"], b["id"]]  # recently changed first
    assert set(await ids(type="template")) == {a["id"], b["id"]}
    assert await ids(type="announcement") == [c["id"]]
    assert await ids(status="published") == [a["id"]]
    assert set(await ids(audience="jobseeker")) == {b["id"], c["id"]}
    assert await ids(category="confidentiality_nda") == [b["id"]]
    assert await ids(q="non-disclosure") == [b["id"]]
    assert await ids(q=c["reference"].lower()) == [c["id"]]
    # Tags are searched too (case-insensitive); _item() tags are Executive, ESOP.
    assert set(await ids(q="esop")) == {a["id"], b["id"]}
    assert await ids(q="no-such-tag") == []

    page = (await client.get(CT, params={"type": "template"}, headers=analyst.headers)).json()
    assert page["total"] == 2
    assert page["counts"] == {"draft": 1, "under_review": 0, "published": 1, "archived": 0}
    assert page["by_type"] == {"announcement": 1, "rubric": 0, "template": 2}
    assert page["by_category"] == {
        "offer_letters": 1,
        "employment_contracts": 0,
        "consulting_advisory": 0,
        "internship_trainee": 0,
        "confidentiality_nda": 1,
        "contractor_freelance": 0,
    }
    # by_category ignores the filters (always all templates).
    filtered = await client.get(CT, params={"status": "draft"}, headers=analyst.headers)
    assert filtered.json()["by_category"]["offer_letters"] == 1
    everything = (await client.get(CT, headers=analyst.headers)).json()
    assert everything["counts"]["draft"] == 2
    for params in ({"type": "help_article"}, {"audience": "admin"}, {"limit": 101}):
        assert (await client.get(CT, params=params, headers=analyst.headers)).status_code == 422
