"""Step 10b: community posts.

Covers: 401 on every route, publishing (server-owned fields, author block,
stage badge from the author's startup), the role a member posts as (D6),
post types (D4: milestone is showcase, ama refused, announcements for
space staff), lounge isolation (404), anonymity (D3: never leaks, ``is_mine``
for the author, author stored), validation and mass assignment, link and
mention caps, duplicate detection, rate limits (with the tighter cap for new
accounts), verified email and suspended accounts, archived spaces, the edit
window, soft delete, pin (with its limit) and lock, hidden posts and the
"my posts" cursor.
"""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityPost
from app.models.organization import OrgRole, OrgType
from app.models.startup import StartupProfile, StartupStage
from app.models.user import AccountStatus, UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.community_helpers import (
    POSTS,
    C,
    age,
    make_post,
    make_staff,
    member,
    post_body,
    spaces,
)
from app.tests.verification_helpers import fresh, make_org

_ID = uuid.uuid4()
ROUTES = [
    ("POST", POSTS, {"space_id": str(_ID), "title": "Hello there", "content": "Body"}),
    ("GET", f"{POSTS}/{_ID}", None),
    ("PATCH", f"{POSTS}/{_ID}", {"title": "Hello again"}),
    ("DELETE", f"{POSTS}/{_ID}", None),
    ("PUT", f"{POSTS}/{_ID}/pin", None),
    ("DELETE", f"{POSTS}/{_ID}/pin", None),
    ("PUT", f"{POSTS}/{_ID}/lock", None),
    ("DELETE", f"{POSTS}/{_ID}/lock", None),
    ("GET", f"{C}/me/posts", None),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, path, json=body)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.request(method, path, json=body, headers=admin.headers)).status_code == 401


async def test_publish_sets_server_fields(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    founder, headers = await member(db_session, client, "asha@example.com", (UserRole.startup,))
    org = await make_org(
        db_session, "Chai Labs", type=OrgType.startup, members=((founder, OrgRole.owner),)
    )
    db_session.add(StartupProfile(org_id=org.id, stage=StartupStage.early_revenue))
    await db_session.commit()

    body = await make_post(client, headers, sp["ask-community"], tags=["#GST", "gst", "SaaS"])
    assert body["status"] == "published"
    assert body["space"]["slug"] == "ask-community"
    assert body["tags"] == ["gst", "saas"]  # '#' stripped, lower-cased (10e), deduped
    assert body["stage_badge"] == "early_revenue"
    assert body["author"]["display_name"] == "Asha"
    assert body["author"]["role"] == "startup"
    assert "primary_email" not in body["author"] and "email" not in body["author"]
    assert body["is_mine"] is True and body["can_edit"] is True and body["can_moderate"] is False
    assert body["helpful_votes"] == body["comment_count"] == body["view_count"] == 0
    assert body["pinned_at"] is None and body["locked_at"] is None
    assert body["accepted_comment_id"] is None

    # Another member reads it the same way, but it is not theirs.
    _, other = await member(db_session, client, "ravi@example.com", (UserRole.mentor,))
    seen = (await client.get(f"{POSTS}/{body['id']}", headers=other)).json()
    assert seen["is_mine"] is False and seen["can_edit"] is False
    assert seen["author"]["id"] == str(founder.id)


async def test_author_role_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(
        db_session, client, "dual@example.com", (UserRole.jobseeker, UserRole.startup)
    )
    # Left out: the primary role (jobseeker) where accepted ...
    open_post = await make_post(client, headers, sp["ask-community"])
    assert open_post["author"]["role"] == "jobseeker"
    assert open_post["stage_badge"] is None  # badges are for founders only
    # ... else the first held role the lounge accepts.
    lounge_post = await make_post(client, headers, sp["founders-lounge"])
    assert lounge_post["author"]["role"] == "startup"
    # Explicit role.
    chosen = await make_post(client, headers, sp["ask-community"], author_role="startup")
    assert chosen["author"]["role"] == "startup"

    not_held = await client.post(
        POSTS, json=post_body(sp["ask-community"], author_role="investor"), headers=headers
    )
    assert not_held.status_code == 422
    assert not_held.json()["error"]["code"] == "ROLE_NOT_HELD"
    not_allowed = await client.post(
        POSTS, json=post_body(sp["founders-lounge"], author_role="jobseeker"), headers=headers
    )
    assert not_allowed.status_code == 403
    assert not_allowed.json()["error"]["code"] == "ROLE_NOT_ALLOWED"
    admin_role = await client.post(
        POSTS, json=post_body(sp["ask-community"], author_role="admin"), headers=headers
    )
    assert admin_role.status_code == 422


async def test_lounges_are_closed_to_other_roles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, investor = await member(db_session, client, "inv@example.com", (UserRole.investor,))
    _, seeker = await member(db_session, client, "seek@example.com", (UserRole.jobseeker,))
    post = await make_post(client, investor, sp["investors-forum"], post_type="discussion")

    assert (await client.get(f"{POSTS}/{post['id']}", headers=seeker)).status_code == 404
    resp = await client.post(POSTS, json=post_body(sp["investors-forum"]), headers=seeker)
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "SPACE_NOT_FOUND"
    unknown = await client.post(
        POSTS,
        json={**post_body(sp["ask-community"]), "space_id": str(uuid.uuid4())},
        headers=seeker,
    )
    assert unknown.status_code == 404


async def test_post_types(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    mod, headers = await member(db_session, client, "mod@example.com")
    _, plain = await member(db_session, client, "plain@example.com")

    showcase = await make_post(client, headers, sp["wins-milestones"], post_type="showcase")
    assert showcase["post_type"] == "showcase"
    ama = await client.post(
        POSTS, json=post_body(sp["ask-community"], post_type="ama"), headers=headers
    )
    assert ama.status_code == 422 and ama.json()["error"]["code"] == "AMA_NOT_AVAILABLE"
    # Polls exist since 10f (test_community_polls.py); one without options is a 422.
    no_options = await client.post(
        POSTS, json=post_body(sp["ask-community"], post_type="poll"), headers=headers
    )
    assert no_options.status_code == 422
    milestone = await client.post(
        POSTS, json=post_body(sp["wins-milestones"], post_type="milestone"), headers=headers
    )
    assert milestone.status_code == 422  # the UI's Milestone is sent as showcase
    wrong = await client.post(
        POSTS, json=post_body(sp["wins-milestones"], post_type="question"), headers=headers
    )
    assert wrong.status_code == 422
    assert wrong.json()["error"]["code"] == "POST_TYPE_NOT_ALLOWED"

    announce = post_body(sp["ask-community"], post_type="announcement")
    refused = await client.post(POSTS, json=announce, headers=plain)
    assert refused.status_code == 403
    await make_staff(db_session, sp["ask-community"], mod)
    assert (await client.post(POSTS, json=announce, headers=headers)).status_code == 201


async def test_anonymous_posts_never_leak_the_author(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    founder, headers = await member(db_session, client, "secret.founder@example.com")
    org = await make_org(
        db_session, "Stealth Co", type=OrgType.startup, members=((founder, OrgRole.owner),)
    )
    db_session.add(StartupProfile(org_id=org.id, stage=StartupStage.growth))
    await db_session.commit()
    _, other = await member(db_session, client, "reader@example.com", (UserRole.jobseeker,))

    mine = await make_post(client, headers, sp["hiring-careers"], is_anonymous=True)
    assert mine["is_anonymous"] is True and mine["author"] is None
    assert mine["is_mine"] is True and mine["stage_badge"] is None

    resp = await client.get(f"{POSTS}/{mine['id']}", headers=other)
    text = resp.text
    assert resp.json()["author"] is None and resp.json()["is_mine"] is False
    for secret in (str(founder.id), "Secret.Founder", "secret.founder", "growth", "Stealth"):
        assert secret not in text

    # The author is still stored (for moderation, D3).
    row = await fresh(db_session, CommunityPost, uuid.UUID(mine["id"]))
    assert row.author_id == founder.id and row.stage_badge is None

    refused = await client.post(
        POSTS, json=post_body(sp["ask-community"], is_anonymous=True), headers=headers
    )
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "ANONYMOUS_NOT_ALLOWED"


async def test_validation_and_mass_assignment(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    space = sp["ask-community"]
    bad = [
        post_body(space, title="Hi"),
        post_body(space, title="   " + "a" * 2),
        post_body(space, title="x" * 301),
        post_body(space, content=" "),
        post_body(space, content="x" * 10_001),
        post_body(space, tags=["a", "b", "c", "d", "e", "f"]),
        post_body(space, tags=["has space"]),
        post_body(space, tags=["x" * 31]),
        post_body(space, post_type="meme"),
        post_body(space, space_id="not-a-uuid"),
    ]
    server_owned = {
        "status": "hidden",
        "author_id": str(uuid.uuid4()),
        "helpful_votes": 99,
        "comment_count": 5,
        "view_count": 1000,
        "pinned_at": datetime.now(UTC).isoformat(),
        "locked_at": datetime.now(UTC).isoformat(),
        "accepted_comment_id": str(uuid.uuid4()),
        "stage_badge": "mature",
        "removed_reason": "x",
        "id": str(uuid.uuid4()),
        "created_at": "2020-01-01T00:00:00Z",
    }
    bad += [post_body(space, **{k: v}) for k, v in server_owned.items()]
    for payload in bad:
        resp = await client.post(POSTS, json=payload, headers=headers)
        assert resp.status_code == 422, (payload, resp.text)
    assert (await db_session.scalar(select(CommunityPost.id))) is None


async def test_link_and_mention_caps(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    links = " ".join(f"https://example.com/{i}" for i in range(6))
    resp = await client.post(
        POSTS, json=post_body(sp["ask-community"], content=links), headers=headers
    )
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "TOO_MANY_LINKS"
    mentions = " ".join(f"@user{i}" for i in range(11))
    resp = await client.post(
        POSTS, json=post_body(sp["ask-community"], content=mentions), headers=headers
    )
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "TOO_MANY_MENTIONS"
    ok = " ".join(f"https://example.com/{i}" for i in range(5)) + " mail me at a@b.co"
    await make_post(client, headers, sp["ask-community"], content=ok)


async def test_duplicate_post_is_refused(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    body = post_body(sp["ask-community"], title="Same question twice")
    assert (await client.post(POSTS, json=body, headers=headers)).status_code == 201
    again = await client.post(
        POSTS,
        json={**body, "title": "SAME question TWICE", "space_id": str(sp["product-tech"].id)},
        headers=headers,
    )
    assert again.status_code == 409 and again.json()["error"]["code"] == "DUPLICATE_POST"
    # Someone else may ask the same thing.
    _, other = await member(db_session, client, "ravi@example.com")
    assert (await client.post(POSTS, json=body, headers=other)).status_code == 201


async def test_rate_limits(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    sp = await spaces(db_session)
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 2)
    _, headers = await member(db_session, client, "asha@example.com")
    for _ in range(2):
        await make_post(client, headers, sp["ask-community"])
    resp = await client.post(POSTS, json=post_body(sp["ask-community"]), headers=headers)
    assert resp.status_code == 429
    err = resp.json()["error"]
    # The message names the limit and its window, not a bare "too many".
    assert err["code"] == "RATE_LIMITED"
    assert err["message"].startswith("Limit reached: 2 posts per 10 minutes.")

    # New accounts have a tighter daily cap.
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 50)
    monkeypatch.setattr(settings, "COMMUNITY_NEW_ACCOUNT_POST_DAILY_LIMIT", 1)
    _, newbie = await member(db_session, client, "new@example.com", created_at=datetime.now(UTC))
    await make_post(client, newbie, sp["ask-community"])
    resp = await client.post(POSTS, json=post_body(sp["ask-community"]), headers=newbie)
    assert resp.status_code == 429
    assert resp.json()["error"]["message"].startswith("Limit reached: 1 post per day.")
    # An older account is not on the new-account cap.
    _, old = await member(db_session, client, "old@example.com")
    await make_post(client, old, sp["ask-community"])
    await make_post(client, old, sp["ask-community"])


async def test_unverified_suspended_and_archived(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    user, headers = await member(db_session, client, "asha@example.com")
    user.email_verified_at = None
    await db_session.commit()
    resp = await client.post(POSTS, json=post_body(sp["ask-community"]), headers=headers)
    assert resp.status_code == 403 and resp.json()["error"]["code"] == "EMAIL_NOT_VERIFIED"

    sus, sus_headers = await member(db_session, client, "sus@example.com")
    sus.status = AccountStatus.suspended
    await db_session.commit()
    resp = await client.post(POSTS, json=post_body(sp["ask-community"]), headers=sus_headers)
    assert resp.status_code in (401, 403)

    _, ok = await member(db_session, client, "ok@example.com")
    sp["product-tech"].is_archived = True
    await db_session.commit()
    resp = await client.post(POSTS, json=post_body(sp["product-tech"]), headers=ok)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "SPACE_ARCHIVED"


async def test_edit_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    post = await make_post(client, headers, sp["ask-community"])
    url = f"{POSTS}/{post['id']}"

    resp = await client.patch(url, json={"title": "A clearer title", "tags": []}, headers=headers)
    assert resp.status_code == 200
    assert resp.json()["title"] == "A clearer title" and resp.json()["tags"] == []
    assert resp.json()["edited_at"] is not None

    assert (await client.patch(url, json={"title": "Not mine"}, headers=other)).status_code == 403
    for payload in (
        {},
        {"title": None},
        {"post_type": "discussion"},
        {"space_id": str(sp["product-tech"].id)},
        {"is_anonymous": True},
        {"status": "removed"},
        {"helpful_votes": 4},
        {"author_role": "mentor"},
    ):
        assert (await client.patch(url, json=payload, headers=headers)).status_code == 422, payload
    links = " ".join(f"http://x.io/{i}" for i in range(6))
    assert (await client.patch(url, json={"content": links}, headers=headers)).status_code == 422

    await age(db_session, CommunityPost, post["id"], 61)
    late = await client.patch(url, json={"title": "Too late now"}, headers=headers)
    assert late.status_code == 409 and late.json()["error"]["code"] == "EDIT_WINDOW_CLOSED"
    assert (await client.get(url, headers=headers)).json()["can_edit"] is False


async def test_delete_is_soft_and_author_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    post = await make_post(client, headers, sp["ask-community"])
    url = f"{POSTS}/{post['id']}"

    assert (await client.delete(url, headers=other)).status_code == 403
    assert (await client.delete(url, headers=headers)).status_code == 204
    assert (await client.get(url, headers=headers)).status_code == 404
    assert (await client.delete(url, headers=headers)).status_code == 404
    row = await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))
    assert row.deleted_at is not None and row.content  # kept, not erased
    assert (await client.get(f"{C}/me/posts", headers=headers)).json()["items"] == []


async def test_pin_and_lock(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    sp = await spaces(db_session)
    space = sp["ask-community"]
    mod, mod_headers = await member(db_session, client, "mod@example.com")
    await make_staff(db_session, space, mod)
    _, author = await member(db_session, client, "asha@example.com")
    posts = [await make_post(client, author, space) for _ in range(4)]

    assert (await client.put(f"{POSTS}/{posts[0]['id']}/pin", headers=author)).status_code == 403
    for p in posts[:3]:
        resp = await client.put(f"{POSTS}/{p['id']}/pin", headers=mod_headers)
        assert resp.status_code == 200 and resp.json()["pinned_at"] is not None
        assert resp.json()["can_moderate"] is True
    again = await client.put(f"{POSTS}/{posts[0]['id']}/pin", headers=mod_headers)
    assert again.status_code == 200  # idempotent, does not count twice
    full = await client.put(f"{POSTS}/{posts[3]['id']}/pin", headers=mod_headers)
    assert full.status_code == 409 and full.json()["error"]["code"] == "PIN_LIMIT"
    unpin = await client.delete(f"{POSTS}/{posts[0]['id']}/pin", headers=mod_headers)
    assert unpin.json()["pinned_at"] is None
    assert (
        await client.put(f"{POSTS}/{posts[3]['id']}/pin", headers=mod_headers)
    ).status_code == 200

    # A moderator of another space has no say here.
    other_mod, other_headers = await member(db_session, client, "othermod@example.com")
    await make_staff(db_session, sp["product-tech"], other_mod)
    assert (
        await client.put(f"{POSTS}/{posts[1]['id']}/lock", headers=other_headers)
    ).status_code == 403

    lock = await client.put(f"{POSTS}/{posts[1]['id']}/lock", headers=mod_headers)
    assert lock.status_code == 200 and lock.json()["locked_at"] is not None
    edit = await client.patch(f"{POSTS}/{posts[1]['id']}", json={"title": "Edited"}, headers=author)
    assert edit.status_code == 409 and edit.json()["error"]["code"] == "POST_LOCKED"
    unlock = await client.delete(f"{POSTS}/{posts[1]['id']}/lock", headers=mod_headers)
    assert unlock.json()["locked_at"] is None
    assert (
        await client.patch(f"{POSTS}/{posts[1]['id']}", json={"title": "Edited"}, headers=author)
    ).status_code == 200


async def test_hidden_post_is_404_for_others(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    post = await make_post(client, headers, sp["ask-community"])
    row = await fresh(db_session, CommunityPost, uuid.UUID(post["id"]))
    row.status = "hidden"
    await db_session.commit()
    assert (await client.get(f"{POSTS}/{post['id']}", headers=other)).status_code == 404
    mine = await client.get(f"{POSTS}/{post['id']}", headers=headers)
    assert mine.status_code == 200 and mine.json()["status"] == "hidden"
    assert mine.json()["can_edit"] is False


async def test_my_posts_cursor(
    client: AsyncClient, db_session: AsyncSession, monkeypatch, settings
) -> None:
    monkeypatch.setattr(settings, "COMMUNITY_POST_LIMIT", 50)
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    made = [await make_post(client, headers, sp["ask-community"]) for _ in range(5)]
    await make_post(client, other, sp["ask-community"])
    anon = await make_post(client, headers, sp["hiring-careers"], is_anonymous=True)

    seen: list[str] = []
    cursor = None
    while True:
        params = {"limit": 2, **({"cursor": cursor} if cursor else {})}
        page = (await client.get(f"{C}/me/posts", params=params, headers=headers)).json()
        seen += [p["id"] for p in page["items"]]
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert seen == [anon["id"]] + [p["id"] for p in reversed(made)]
    bad = await client.get(f"{C}/me/posts", params={"cursor": "garbage!"}, headers=headers)
    assert bad.status_code == 422
    assert (
        await client.get(f"{C}/me/posts", params={"limit": 51}, headers=headers)
    ).status_code == 422
