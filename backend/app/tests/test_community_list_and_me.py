"""Steps 10a-10d frontend support: the plain post list and my community card.

Covers: 401 (no token, admin token), the list (newest first, only published
and flagged posts in spaces I can enter, lounge isolation, space and type
filters, unknown space 404, anonymous authors never shown, cursor pages,
bad query values 422) and ``GET /me`` (roles primary first, verified-email
flag, helpful votes received and accepted answers, deleted content left
out).
"""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.community import CommunityPost
from app.models.user import AccountStatus, UserRole
from app.tests.admin_helpers import (  # noqa: F401  (clock is an autouse fixture)
    admin_with_session,
    clock,
)
from app.tests.community_helpers import (
    COMMENTS,
    POSTS,
    C,
    make_comment,
    make_post,
    member,
    spaces,
)
from app.tests.verification_helpers import fresh

ME = f"{C}/me"


@pytest.mark.parametrize("path", [POSTS, ME])
async def test_routes_need_a_user_token(
    client: AsyncClient, db_session: AsyncSession, path: str
) -> None:
    assert (await client.get(path)).status_code == 401
    admin = await admin_with_session(client, db_session, "staff@example.com", "super_admin")
    assert (await client.get(path, headers=admin.headers)).status_code == 401


async def test_list_is_newest_first_and_respects_lounges(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, founder = await member(db_session, client, "asha@example.com")
    _, seeker = await member(db_session, client, "ravi@example.com", roles=(UserRole.jobseeker,))
    first = await make_post(client, founder, sp["ask-community"])
    lounge = await make_post(client, founder, sp["founders-lounge"], post_type="discussion")
    last = await make_post(client, seeker, sp["product-tech"], post_type="discussion")

    mine = await client.get(POSTS, headers=founder)
    assert mine.status_code == 200
    assert [p["id"] for p in mine.json()["items"]] == [last["id"], lounge["id"], first["id"]]
    assert mine.json()["next_cursor"] is None

    # The jobseeker cannot enter the founders' lounge: its post is not listed.
    theirs = await client.get(POSTS, headers=seeker)
    assert [p["id"] for p in theirs.json()["items"]] == [last["id"], first["id"]]
    # Asking for that lounge by slug is a 404, the same as an unknown space.
    for slug in ("founders-lounge", "no-such-space"):
        resp = await client.get(POSTS, params={"space": slug}, headers=seeker)
        assert resp.status_code == 404


async def test_filters_hidden_deleted_and_anonymous(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    _, other = await member(db_session, client, "ravi@example.com")
    question = await make_post(client, headers, sp["ask-community"])
    discussion = await make_post(client, headers, sp["product-tech"], post_type="discussion")
    anon = await make_post(
        client, headers, sp["hiring-careers"], post_type="looking_for", is_anonymous=True
    )
    hidden = await make_post(client, headers, sp["ask-community"], post_type="discussion")
    gone = await make_post(client, headers, sp["ask-community"], post_type="discussion")
    row = await fresh(db_session, CommunityPost, uuid.UUID(hidden["id"]))
    row.status = "hidden"
    await db_session.commit()
    assert (await client.delete(f"{POSTS}/{gone['id']}", headers=headers)).status_code == 204

    listed = (await client.get(POSTS, headers=other)).json()["items"]
    assert {p["id"] for p in listed} == {question["id"], discussion["id"], anon["id"]}
    shown = next(p for p in listed if p["id"] == anon["id"])
    assert shown["author"] is None and shown["is_mine"] is False

    by_space = await client.get(POSTS, params={"space": "ask-community"}, headers=other)
    assert [p["id"] for p in by_space.json()["items"]] == [question["id"]]
    by_type = await client.get(POSTS, params={"post_type": "discussion"}, headers=other)
    assert [p["id"] for p in by_type.json()["items"]] == [discussion["id"]]


async def test_cursor_pages_and_bad_queries(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, headers = await member(db_session, client, "asha@example.com")
    made = [await make_post(client, headers, sp["ask-community"]) for _ in range(3)]

    page1 = (await client.get(POSTS, params={"limit": 2}, headers=headers)).json()
    assert [p["id"] for p in page1["items"]] == [made[2]["id"], made[1]["id"]]
    assert page1["next_cursor"]
    page2 = (
        await client.get(
            POSTS, params={"limit": 2, "cursor": page1["next_cursor"]}, headers=headers
        )
    ).json()
    assert [p["id"] for p in page2["items"]] == [made[0]["id"]]
    assert page2["next_cursor"] is None

    for params in (
        {"cursor": "not-a-cursor"},
        {"post_type": "poll-ish"},
        {"limit": 51},
        {"limit": 0},
        {"space": ""},
    ):
        assert (await client.get(POSTS, params=params, headers=headers)).status_code == 422


async def test_my_card_roles_and_counts(client: AsyncClient, db_session: AsyncSession) -> None:
    sp = await spaces(db_session)
    _, asker = await member(db_session, client, "asha@example.com")
    _, mentor = await member(
        db_session,
        client,
        "meera@example.com",
        roles=(UserRole.mentor, UserRole.startup),
    )
    _, voter = await member(db_session, client, "ravi@example.com")

    empty = await client.get(ME, headers=mentor)
    assert empty.status_code == 200
    body = empty.json()
    assert body["roles"] == ["mentor", "startup"]
    assert body["user"]["role"] == "mentor" and body["user"]["display_name"] == "Meera"
    assert body["email_verified"] is True
    assert body["helpful_votes_received"] == 0 and body["accepted_answers"] == 0

    # The mentor answers a question; the answer is accepted and gets two votes.
    question = await make_post(client, asker, sp["ask-community"])
    answer = await make_comment(client, mentor, question["id"])
    extra = await make_comment(client, mentor, question["id"], body="Also keep the FIRCs.")
    accepted = await client.put(
        f"{POSTS}/{question['id']}/accepted-answer",
        json={"comment_id": answer["id"]},
        headers=asker,
    )
    assert accepted.status_code == 200
    for headers in (asker, voter):
        url = f"{COMMENTS}/{answer['id']}/reactions/helpful"
        assert (await client.put(url, headers=headers)).status_code == 200
    # A vote on a comment that is then deleted no longer counts.
    url = f"{COMMENTS}/{extra['id']}/reactions/helpful"
    assert (await client.put(url, headers=voter)).status_code == 200
    assert (await client.delete(f"{COMMENTS}/{extra['id']}", headers=mentor)).status_code == 204
    # A post vote counts too, anonymous content included (only I see the card).
    own = await make_post(
        client, mentor, sp["hiring-careers"], post_type="looking_for", is_anonymous=True
    )
    url = f"{POSTS}/{own['id']}/reactions/helpful"
    assert (await client.put(url, headers=voter)).status_code == 200

    card = (await client.get(ME, headers=mentor)).json()
    assert card["helpful_votes_received"] == 3
    assert card["accepted_answers"] == 1
    # The asker's card does not get the mentor's numbers.
    mine = (await client.get(ME, headers=asker)).json()
    assert mine["helpful_votes_received"] == 0 and mine["accepted_answers"] == 0


async def test_my_card_email_flag(client: AsyncClient, db_session: AsyncSession) -> None:
    user, headers = await member(db_session, client, "asha@example.com")
    user.email_verified_at = None
    await db_session.commit()
    card = await client.get(ME, headers=headers)
    assert card.status_code == 200 and card.json()["email_verified"] is False

    pending, pending_headers = await member(db_session, client, "ravi@example.com")
    pending.status = AccountStatus.pending
    await db_session.commit()
    # A pending account can read but not write (the same rule as the 403).
    resp = await client.get(ME, headers=pending_headers)
    assert resp.status_code == 200 and resp.json()["email_verified"] is False
