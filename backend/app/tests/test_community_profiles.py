"""Community user profiles: posts, followers and following.

Covers: the profile card (counts, is_me, follow state), follow and
unfollow with idempotency and the self-follow 409, removing one of your
own followers, follower/following lists with cursor pagination and
deleted-account filtering, the member post list (owner sees anonymous
and hidden posts, others never do; lounge posts stay invisible to
outside roles), 404s for unknown or deleted members, 401s, and the
verified-email requirement on writes.
"""

import uuid
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityFollow
from app.models.user import User, UserRole
from app.tests.community_helpers import make_post, make_space
from app.tests.verification_helpers import make_user, user_headers

pytestmark = pytest.mark.asyncio

USERS = "/api/v1/community/users"


def _url(user_id: object, suffix: str = "") -> str:
    return f"{USERS}/{user_id}{suffix}"


async def _two_members(db: AsyncSession) -> tuple[User, User]:
    alice = await make_user(db, "alice@test.in", roles=(UserRole.startup,))
    bob = await make_user(db, "bob@test.in", roles=(UserRole.jobseeker,))
    return alice, bob


async def _edge(db: AsyncSession, follower: User, followee: User) -> None:
    db.add(CommunityFollow(follower_id=follower.id, followee_id=followee.id))
    await db.commit()


# ----------------------------------------------------------------- profile


async def test_own_profile_card(client: AsyncClient, db_session: AsyncSession):
    alice, _ = await _two_members(db_session)
    headers = await user_headers(client, "alice@test.in")

    resp = await client.get(_url(alice.id), headers=headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["is_me"] is True
    assert body["is_following"] is False
    assert body["follows_me"] is False
    assert body["post_count"] == 0
    assert body["follower_count"] == 0
    assert body["following_count"] == 0
    assert body["user"]["display_name"] == "Alice"


async def test_profile_shows_mutual_follow_state(client: AsyncClient, db_session: AsyncSession):
    alice, bob = await _two_members(db_session)
    await _edge(db_session, alice, bob)  # alice follows bob
    await _edge(db_session, bob, alice)  # bob follows alice

    headers = await user_headers(client, "alice@test.in")
    resp = await client.get(_url(bob.id), headers=headers)
    body = resp.json()
    assert body["is_me"] is False
    assert body["is_following"] is True
    assert body["follows_me"] is True
    assert body["follower_count"] == 1
    assert body["following_count"] == 1


async def test_profile_404_for_unknown_and_deleted(client: AsyncClient, db_session: AsyncSession):
    alice, bob = await _two_members(db_session)
    bob.deleted_at = datetime.now(UTC)
    await db_session.commit()
    headers = await user_headers(client, "alice@test.in")

    assert (await client.get(_url(uuid.uuid4()), headers=headers)).status_code == 404
    assert (await client.get(_url(bob.id), headers=headers)).status_code == 404


async def test_profile_requires_auth(client: AsyncClient, db_session: AsyncSession):
    alice, _ = await _two_members(db_session)
    assert (await client.get(_url(alice.id))).status_code == 401


# ------------------------------------------------------------------ follow


async def test_follow_and_unfollow_are_idempotent(client: AsyncClient, db_session: AsyncSession):
    alice, bob = await _two_members(db_session)
    headers = await user_headers(client, "alice@test.in")

    first = await client.put(_url(bob.id, "/follow"), headers=headers)
    assert first.status_code == 200, first.text
    assert first.json()["is_following"] is True
    assert first.json()["follower_count"] == 1

    second = await client.put(_url(bob.id, "/follow"), headers=headers)
    assert second.status_code == 200
    assert second.json()["follower_count"] == 1  # no duplicate edge

    gone = await client.delete(_url(bob.id, "/follow"), headers=headers)
    assert gone.status_code == 200
    assert gone.json()["is_following"] is False
    assert gone.json()["follower_count"] == 0

    again = await client.delete(_url(bob.id, "/follow"), headers=headers)
    assert again.status_code == 200  # idempotent

    rows = (await db_session.execute(select(CommunityFollow))).scalars().all()
    assert rows == []


async def test_self_follow_is_409(client: AsyncClient, db_session: AsyncSession):
    alice, _ = await _two_members(db_session)
    headers = await user_headers(client, "alice@test.in")
    resp = await client.put(_url(alice.id, "/follow"), headers=headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "SELF_ACTION"


async def test_follow_unknown_member_is_404(client: AsyncClient, db_session: AsyncSession):
    await _two_members(db_session)
    headers = await user_headers(client, "alice@test.in")
    assert (await client.put(_url(uuid.uuid4(), "/follow"), headers=headers)).status_code == 404


async def test_follow_needs_verified_email(client: AsyncClient, db_session: AsyncSession):
    alice, bob = await _two_members(db_session)
    alice.email_verified_at = None
    await db_session.commit()
    headers = await user_headers(client, "alice@test.in")
    assert (await client.put(_url(bob.id, "/follow"), headers=headers)).status_code == 403


# --------------------------------------------------------- remove follower


async def test_remove_follower(client: AsyncClient, db_session: AsyncSession):
    alice, bob = await _two_members(db_session)
    await _edge(db_session, bob, alice)  # bob follows alice
    headers = await user_headers(client, "alice@test.in")

    resp = await client.delete(f"{USERS}/me/followers/{bob.id}", headers=headers)
    assert resp.status_code == 204

    rows = (await db_session.execute(select(CommunityFollow))).scalars().all()
    assert rows == []

    # Idempotent: removing again still succeeds.
    resp = await client.delete(f"{USERS}/me/followers/{bob.id}", headers=headers)
    assert resp.status_code == 204


async def test_remove_follower_only_touches_own_edge(client: AsyncClient, db_session: AsyncSession):
    alice, bob = await _two_members(db_session)
    carol = await make_user(db_session, "carol@test.in")
    await _edge(db_session, bob, carol)  # bob follows carol — not alice's edge
    headers = await user_headers(client, "alice@test.in")

    resp = await client.delete(f"{USERS}/me/followers/{bob.id}", headers=headers)
    assert resp.status_code == 204
    rows = (await db_session.execute(select(CommunityFollow))).scalars().all()
    assert len(rows) == 1  # bob -> carol survives


# ------------------------------------------------------------------- lists


async def test_followers_list_pagination_and_follow_back_state(
    client: AsyncClient, db_session: AsyncSession
):
    alice, bob = await _two_members(db_session)
    carol = await make_user(db_session, "carol@test.in")
    dave = await make_user(db_session, "dave@test.in")
    for follower in (bob, carol, dave):
        await _edge(db_session, follower, alice)
    await _edge(db_session, alice, carol)  # alice follows carol back

    headers = await user_headers(client, "alice@test.in")
    first = await client.get(_url(alice.id, "/followers?limit=2"), headers=headers)
    assert first.status_code == 200, first.text
    page = first.json()
    assert len(page["items"]) == 2
    assert page["has_more"] is True

    second = await client.get(
        _url(alice.id, f"/followers?limit=2&cursor={page['next_cursor']}"), headers=headers
    )
    page2 = second.json()
    assert len(page2["items"]) == 1
    assert page2["has_more"] is False

    names = {i["user"]["display_name"] for i in page["items"] + page2["items"]}
    assert names == {"Bob", "Carol", "Dave"}
    by_name = {i["user"]["display_name"]: i for i in page["items"] + page2["items"]}
    assert by_name["Carol"]["is_following"] is True  # follow-back state
    assert by_name["Bob"]["is_following"] is False


async def test_following_list_and_deleted_accounts_drop_out(
    client: AsyncClient, db_session: AsyncSession
):
    alice, bob = await _two_members(db_session)
    carol = await make_user(db_session, "carol@test.in")
    await _edge(db_session, alice, bob)
    await _edge(db_session, alice, carol)
    carol.deleted_at = datetime.now(UTC)
    await db_session.commit()

    headers = await user_headers(client, "bob@test.in")
    resp = await client.get(_url(alice.id, "/following"), headers=headers)
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert [i["user"]["display_name"] for i in items] == ["Bob"]
    assert items[0]["is_me"] is True


async def test_bad_cursor_is_422(client: AsyncClient, db_session: AsyncSession):
    alice, _ = await _two_members(db_session)
    headers = await user_headers(client, "alice@test.in")
    resp = await client.get(_url(alice.id, "/followers?cursor=not-a-cursor"), headers=headers)
    assert resp.status_code == 422


# ------------------------------------------------------------------- posts


async def test_owner_sees_anonymous_posts_others_do_not(
    client: AsyncClient, db_session: AsyncSession
):
    alice, bob = await _two_members(db_session)
    space = await make_space(db_session, "general-startup-talk", anonymous_allowed=True)
    await make_post(db_session, space, alice, title="Public question about GST invoices")
    await make_post(
        db_session,
        space,
        alice,
        title="Anonymous question about a co-founder exit",
        is_anonymous=True,
    )

    own = await user_headers(client, "alice@test.in")
    mine = await client.get(_url(alice.id, "/posts"), headers=own)
    assert mine.status_code == 200, mine.text
    body = mine.json()
    assert len(body["items"]) == 2
    anon = [i for i in body["items"] if i["is_anonymous"]]
    assert len(anon) == 1
    assert anon[0]["author"] is None  # the card never leaks, even to the owner's list

    other = await user_headers(client, "bob@test.in")
    theirs = await client.get(_url(alice.id, "/posts"), headers=other)
    titles = [i["title"] for i in theirs.json()["items"]]
    assert titles == ["Public question about GST invoices"]


async def test_owner_sees_hidden_post_others_do_not(client: AsyncClient, db_session: AsyncSession):
    alice, bob = await _two_members(db_session)
    space = await make_space(db_session, "general-startup-talk")
    await make_post(db_session, space, alice, title="Hidden by moderation", status="hidden")

    own = await user_headers(client, "alice@test.in")
    assert len((await client.get(_url(alice.id, "/posts"), headers=own)).json()["items"]) == 1

    other = await user_headers(client, "bob@test.in")
    assert (await client.get(_url(alice.id, "/posts"), headers=other)).json()["items"] == []


async def test_deleted_posts_never_listed(client: AsyncClient, db_session: AsyncSession):
    alice, _ = await _two_members(db_session)
    space = await make_space(db_session, "general-startup-talk")
    await make_post(db_session, space, alice, title="Deleted post stays gone", deleted=True)

    own = await user_headers(client, "alice@test.in")
    assert (await client.get(_url(alice.id, "/posts"), headers=own)).json()["items"] == []


async def test_lounge_posts_hidden_from_outside_roles(
    client: AsyncClient, db_session: AsyncSession
):
    alice, bob = await _two_members(db_session)
    lounge = await make_space(db_session, "founder-lounge", allowed_roles=(UserRole.startup,))
    await make_post(db_session, lounge, alice, title="Founders-only revenue talk")

    # bob is a jobseeker — the lounge is invisible to him.
    other = await user_headers(client, "bob@test.in")
    resp = await client.get(_url(alice.id, "/posts"), headers=other)
    assert resp.json()["items"] == []

    # The profile post_count agrees with the list.
    profile = await client.get(_url(alice.id), headers=other)
    assert profile.json()["post_count"] == 0

    # alice herself sees and counts it.
    own = await user_headers(client, "alice@test.in")
    assert len((await client.get(_url(alice.id, "/posts"), headers=own)).json()["items"]) == 1
    assert (await client.get(_url(alice.id), headers=own)).json()["post_count"] == 1


async def test_posts_pagination(client: AsyncClient, db_session: AsyncSession):
    alice, _ = await _two_members(db_session)
    space = await make_space(db_session, "general-startup-talk")
    for n in range(3):
        await make_post(db_session, space, alice, title=f"Post number {n} about hiring")

    own = await user_headers(client, "alice@test.in")
    first = await client.get(_url(alice.id, "/posts?limit=2"), headers=own)
    page = first.json()
    assert len(page["items"]) == 2
    assert page["has_more"] is True

    second = await client.get(
        _url(alice.id, f"/posts?limit=2&cursor={page['next_cursor']}"), headers=own
    )
    page2 = second.json()
    assert len(page2["items"]) == 1
    assert page2["has_more"] is False
    seen = {i["title"] for i in page["items"] + page2["items"]}
    assert seen == {f"Post number {n} about hiring" for n in range(3)}
