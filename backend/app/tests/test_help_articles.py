"""Step 15h: help articles (/help/articles public, /admin/help/articles).

Covers the public routes (no sign-in; only published, non-internal
articles; drafts, archived and internal runbooks are 404 by slug; audience
and search filters), admin 401 / user-token rejection, permission levels
(analyst reads everything, manager writes), slug rules, the published-needs-
a-body rule, nothing changed -> 409, mass assignment and the audit row (the
body's length, never its text).
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.support import HelpArticle
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    AdminAuth,
    admin_with_session,
    clock,
    normal_user_headers,
)
from app.tests.moderation_helpers import events
from app.tests.support_helpers import A_HELP, HELP

LEVELS = ["analyst", "support", "manager", "super_admin"]
REASON = {"reason": "Help centre refresh"}


async def _admin(client: AsyncClient, db: AsyncSession, level: str) -> AdminAuth:
    return await admin_with_session(client, db, f"{level}@example.com", level)


def _article(slug: str = "reset-password", **extra) -> dict:
    return {
        **REASON,
        "slug": slug,
        "title": "Reset your password",
        "topic": "account",
        "summary": "Use the forgot-password link on the sign-in page.",
        "body": "1. Open the sign-in page.\n2. Choose Forgot password.",
        "status": "published",
        **extra,
    }


async def _create(client: AsyncClient, auth: AdminAuth, **extra) -> dict:
    resp = await client.post(A_HELP, json=_article(**extra), headers=auth.headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_public_reads_only_published_articles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    manager = await _admin(client, db_session, "manager")
    await _create(client, manager)
    await _create(
        client,
        manager,
        slug="post-a-job",
        title="Post a job",
        audience="employer",
        topic="jobs",
        summary="Create a job listing for your organization.",
    )
    await _create(client, manager, slug="draft-one", title="Draft article", status="draft")
    await _create(client, manager, slug="refund-runbook", title="Refund runbook", audience="admin")
    archived = await _create(client, manager, slug="old-faq", title="Old FAQ")
    resp = await client.patch(
        f"{A_HELP}/{archived['id']}", json={**REASON, "status": "archived"}, headers=manager.headers
    )
    assert resp.status_code == 200
    page = (await client.get(HELP)).json()
    assert [i["slug"] for i in page["items"]] == ["post-a-job", "reset-password"]
    assert "body" not in page["items"][0]
    one = await client.get(f"{HELP}/reset-password")
    assert one.status_code == 200 and one.json()["body"].startswith("1. Open")
    for hidden in ("draft-one", "refund-runbook", "old-faq", "nope"):
        assert (await client.get(f"{HELP}/{hidden}")).status_code == 404, hidden
    jobseeker = (await client.get(HELP, params={"audience": "jobseeker"})).json()
    assert [i["slug"] for i in jobseeker["items"]] == ["reset-password"]
    employer = (await client.get(HELP, params={"audience": "employer"})).json()
    assert employer["total"] == 2
    assert (await client.get(HELP, params={"audience": "admin"})).json()["total"] == 0
    assert (await client.get(HELP, params={"q": "forgot"})).json()["total"] == 1
    assert (await client.get(HELP, params={"topic": "jobs"})).json()["total"] == 1
    for bad in ({"topic": "Bad Topic"}, {"q": "x" * 101}, {"audience": "visitor"}):
        assert (await client.get(HELP, params=bad)).status_code == 422


_ID = uuid.uuid4()
ROUTES = [
    ("GET", A_HELP, None),
    ("GET", f"{A_HELP}/{_ID}", None),
    ("POST", A_HELP, _article()),
    ("PATCH", f"{A_HELP}/{_ID}", {**REASON, "title": "New title"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_admin_routes_need_an_admin_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    user = await normal_user_headers(client, db_session, f"u{uuid.uuid4().hex[:6]}@example.com")
    assert (await client.request(method, path, json=body, headers=user)).status_code == 401


async def test_levels_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    admins = {level: await _admin(client, db_session, level) for level in LEVELS}
    article = await _create(client, admins["manager"], audience="admin")
    assert article["internal"] is True and article["updated_by"]["display_name"]
    for level, auth in admins.items():
        assert (await client.get(A_HELP, headers=auth.headers)).status_code == 200
        got = await client.get(f"{A_HELP}/{article['id']}", headers=auth.headers)
        assert got.status_code == 200 and got.json()["body"]
        writable = level in ("manager", "super_admin")
        resp = await client.post(
            A_HELP, json=_article(slug=f"by-{level.replace('_', '-')}"), headers=auth.headers
        )
        assert resp.status_code == (201 if writable else 403), level
        resp = await client.patch(
            f"{A_HELP}/{article['id']}",
            json={**REASON, "title": f"Edited by {level}"},
            headers=auth.headers,
        )
        assert resp.status_code == (200 if writable else 403), level
    created = await events(db_session, "help.article.created")
    assert len(created) == 3 and created[0].category == "admin_action"
    assert created[0].permission == "help.manage" and created[0].reason == REASON["reason"]
    assert (created[0].after_state or {})["body_length"] > 0
    assert "Forgot password" not in str(created[0].after_state)
    page = (await client.get(A_HELP, headers=admins["analyst"].headers)).json()
    assert page["counts"] == {
        "total": 3,
        "published": 3,
        "draft": 0,
        "archived": 0,
        "internal": 1,
        "by_topic": {"account": 3},
    }
    internal = (
        await client.get(A_HELP, params={"internal": "true"}, headers=admins["analyst"].headers)
    ).json()
    assert [i["id"] for i in internal["items"]] == [article["id"]]


async def test_update_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    manager = await _admin(client, db_session, "manager")
    article = await _create(client, manager)
    other = await _create(client, manager, slug="taken-slug", title="Another article")
    path = f"{A_HELP}/{article['id']}"
    resp = await client.patch(path, json={**REASON, "slug": "taken-slug"}, headers=manager.headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SLUG_TAKEN"
    resp = await client.post(A_HELP, json=_article(slug="taken-slug"), headers=manager.headers)
    assert resp.status_code == 409
    resp = await client.patch(path, json={**REASON, "body": None}, headers=manager.headers)
    assert resp.status_code == 422
    resp = await client.patch(
        path, json={**REASON, "title": "Reset your password"}, headers=manager.headers
    )
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "INVALID_STATE"
    resp = await client.patch(
        path,
        json={**REASON, "body": "New steps.", "summary": None, "topic": None},
        headers=manager.headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["summary"] is None and body["topic"] is None and body["body"] == "New steps."
    row = (await events(db_session, "help.article.updated"))[0]
    assert row.target_field == "body_length,summary,topic"
    assert "New steps." not in str(row.after_state)
    resp = await client.patch(
        f"{A_HELP}/{other['id']}", json={**REASON, "status": "draft"}, headers=manager.headers
    )
    assert resp.status_code == 200 and resp.json()["status"] == "draft"
    assert (await client.get(f"{HELP}/taken-slug")).status_code == 404
    assert (
        await client.patch(
            f"{A_HELP}/{_ID}", json=REASON | {"title": "abc"}, headers=manager.headers
        )
    ).status_code == 404


@pytest.mark.parametrize(
    "extra",
    [
        {"slug": "Bad Slug"},
        {"slug": "trailing-"},
        {"slug": "ab"},
        {"title": "  "},
        {"title": "x" * 201},
        {"summary": "x" * 301},
        {"body": "x" * 50001},
        {"topic": "Billing & Pay"},
        {"audience": "visitor"},
        {"status": "archived"},
        {"body": None},
        {"updated_by": str(uuid.uuid4())},
        {"id": str(uuid.uuid4())},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"view_count": 100},
        {"reason": ""},
    ],
)
async def test_create_rejects_server_fields_and_bad_input(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    manager = await _admin(client, db_session, "manager")
    resp = await client.post(A_HELP, json=_article(**extra), headers=manager.headers)
    assert resp.status_code == 422, extra
    assert (await db_session.execute(select(HelpArticle))).scalars().first() is None


async def test_counts_by_topic(client: AsyncClient, db_session: AsyncSession) -> None:
    """Per-topic counts for the admin topic cards: drafts count, archived and
    topic-less articles do not, and the list filters never change them."""
    manager = await _admin(client, db_session, "manager")
    await _create(client, manager, slug="a-1", topic="runbooks", audience="admin")
    await _create(client, manager, slug="a-2", topic="runbooks", status="draft")
    archived = await _create(client, manager, slug="a-3", topic="runbooks")
    resp = await client.patch(
        f"{A_HELP}/{archived['id']}", json={**REASON, "status": "archived"}, headers=manager.headers
    )
    assert resp.status_code == 200, resp.text
    await _create(client, manager, slug="a-4", topic="money")
    await _create(client, manager, slug="a-5", topic=None)
    for params in ({}, {"topic": "money"}, {"status": "draft"}):
        page = (await client.get(A_HELP, params=params, headers=manager.headers)).json()
        assert page["counts"]["by_topic"] == {"runbooks": 2, "money": 1}, params
