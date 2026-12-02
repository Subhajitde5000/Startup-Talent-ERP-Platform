"""Step 15d: verification requests, applicant side.

``/users/me/verifications`` and ``/organizations/{org_id}/verifications``:
authentication, eligibility, document rules, cross-user / cross-org file
references, mass assignment of server-owned fields, duplicates and renewal,
org roles (non-member 404, member 403), the rate limit and the applicant
view hiding reviewer internals.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.activity import ActivityEvent
from app.models.file import File
from app.models.organization import OrgRole, OrgType
from app.models.user import ReviewState, User, UserRole
from app.models.verification import (
    CheckResult,
    Verification,
    VerificationCheck,
    VerificationStatus,
    VerificationType,
)
from app.tests.verification_helpers import (
    documents_for,
    fresh,
    make_file,
    make_org,
    make_user,
    make_verification,
    user_headers,
)

ME = "/api/v1/users/me/verifications"


def org_path(org_id: uuid.UUID) -> str:
    return f"/api/v1/organizations/{org_id}/verifications"


async def _count(db: AsyncSession) -> int:
    return len(list((await db.execute(select(Verification.id))).scalars()))


# ----------------------------------------------------------------- 401


async def test_every_route_requires_a_user_token(client: AsyncClient) -> None:
    oid = uuid.uuid4()
    body = {"verification_type": "identity", "documents": []}
    for method, path in (
        ("GET", ME),
        ("POST", ME),
        ("GET", org_path(oid)),
        ("POST", org_path(oid)),
    ):
        for headers in ({}, {"Authorization": "Bearer nonsense"}):
            resp = await client.request(method, path, json=body, headers=headers)
            assert resp.status_code == 401, (method, path, resp.text)


# ----------------------------------------------------------------- user: happy path


async def test_options_follow_roles(client: AsyncClient, db_session: AsyncSession) -> None:
    await make_user(db_session, "seeker@example.com")
    await make_user(db_session, "multi@example.com", roles=(UserRole.startup, UserRole.mentor))
    resp = await client.get(ME, headers=await user_headers(client, "seeker@example.com"))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["items"] == [] and body["total"] == 0
    assert [o["verification_type"] for o in body["options"]] == ["identity", "kyc"]
    identity = body["options"][0]
    assert identity["can_submit"] is True and identity["blocked_reason"] is None
    assert identity["checks"] == [
        {"check_name": "id_document", "requires_document": True},
        {"check_name": "name_match", "requires_document": False},
        {"check_name": "sanctions_screen", "requires_document": False},
    ]
    resp = await client.get(ME, headers=await user_headers(client, "multi@example.com"))
    assert [o["verification_type"] for o in resp.json()["options"]] == [
        "identity",
        "kyc",
        "founder",
        "mentor",
    ]


async def test_submit_identity_happy_path(client: AsyncClient, db_session: AsyncSession) -> None:
    user = await make_user(db_session, "asha@example.com")
    headers = await user_headers(client, "asha@example.com")
    docs = await documents_for(db_session, user, VerificationType.identity)
    resp = await client.post(
        ME, json={"verification_type": "identity", "documents": docs}, headers=headers
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["status"] == "pending" and body["subject_kind"] == "user"
    assert [c["check_name"] for c in body["checks"]] == [
        "id_document",
        "name_match",
        "sanctions_screen",
    ]
    assert body["checks"][0]["evidence_file_id"] == docs[0]["file_id"]
    assert body["checks"][0]["evidence_state"] == "available"
    assert body["checks"][1]["evidence_state"] is None
    assert all(c["result"] == "pending" for c in body["checks"])
    # Reviewer internals are never part of the applicant view.
    for hidden in ("risk", "decision_reason", "reviewed_by", "sla_due_at"):
        assert hidden not in body
    for hidden in ("provider", "detail", "checked_by"):
        assert hidden not in body["checks"][0]

    row = await fresh(db_session, Verification, uuid.UUID(body["id"]))
    assert row.subject_user_id == user.id and row.subject_org_id is None
    assert row.submitted_by == user.id
    assert row.applicant_name == "Asha" and row.region == "Kolkata, WB"
    assert row.risk == "low"
    due = row.sla_due_at if row.sla_due_at.tzinfo else row.sla_due_at.replace(tzinfo=UTC)
    assert abs(due - (datetime.now(UTC) + timedelta(hours=48))) < timedelta(minutes=5)
    checks = (
        await db_session.execute(
            select(VerificationCheck).where(VerificationCheck.verification_id == row.id)
        )
    ).scalars()
    assert {c.provider for c in checks} == {"manual"}
    assert (await fresh(db_session, User, user.id)).verification == ReviewState.pending
    event = (
        await db_session.execute(
            select(ActivityEvent).where(ActivityEvent.event_type == "verification_submitted")
        )
    ).scalar_one()
    assert event.entity_id == row.id and event.user_id == user.id

    listed = (await client.get(ME, headers=headers)).json()
    assert listed["total"] == 1 and listed["items"][0]["id"] == body["id"]
    identity = listed["options"][0]
    assert identity["can_submit"] is False and identity["blocked_reason"] == "PENDING"


async def test_new_account_starts_at_medium_risk(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await make_user(db_session, "newbie@example.com", created_at=None)
    docs = await documents_for(db_session, user, VerificationType.identity)
    resp = await client.post(
        ME,
        json={"verification_type": "identity", "documents": docs},
        headers=await user_headers(client, "newbie@example.com"),
    )
    assert resp.status_code == 201, resp.text
    assert (await fresh(db_session, Verification, uuid.UUID(resp.json()["id"]))).risk == "medium"


# ----------------------------------------------------------------- validation


@pytest.mark.parametrize(
    "extra",
    [
        {"status": "verified"},
        {"risk": "low"},
        {"subject_user_id": str(uuid.uuid4())},
        {"subject_org_id": str(uuid.uuid4())},
        {"expires_at": "2030-01-01T00:00:00Z"},
        {"reviewed_by": str(uuid.uuid4())},
        {"applicant_name": "Someone Else"},
        {"checks": [{"check_name": "name_match", "result": "passed"}]},
    ],
)
async def test_server_owned_fields_are_rejected(
    client: AsyncClient, db_session: AsyncSession, extra: dict
) -> None:
    user = await make_user(db_session, "mass@example.com")
    docs = await documents_for(db_session, user, VerificationType.identity)
    resp = await client.post(
        ME,
        json={"verification_type": "identity", "documents": docs, **extra},
        headers=await user_headers(client, "mass@example.com"),
    )
    assert resp.status_code == 422, resp.text
    assert await _count(db_session) == 0


async def test_document_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    user = await make_user(db_session, "docs@example.com")
    headers = await user_headers(client, "docs@example.com")
    good = await make_file(db_session, user)
    second = await make_file(db_session, user)

    async def post(body: dict) -> dict:
        resp = await client.post(ME, json=body, headers=headers)
        assert resp.status_code == 422, resp.text
        return resp.json()["error"]

    def doc(name: str, fid: uuid.UUID) -> dict:
        return {"check_name": name, "file_id": str(fid)}

    err = await post({"verification_type": "kyc", "documents": [doc("id_document", good.id)]})
    assert err["details"][0]["loc"] == ["body", "documents"]
    assert "address_proof" in err["message"]
    err = await post({"verification_type": "identity", "documents": [doc("name_match", good.id)]})
    assert err["details"][0]["loc"] == ["body", "documents", 0, "check_name"]
    err = await post({"verification_type": "identity", "documents": [doc("passport", good.id)]})
    assert err["details"][0]["loc"] == ["body", "documents", 0, "check_name"]
    err = await post(
        {
            "verification_type": "identity",
            "documents": [doc("id_document", good.id), doc("id_document", second.id)],
        }
    )
    assert err["details"][0]["loc"] == ["body", "documents", 1, "check_name"]
    await post({"verification_type": "identity", "documents": [doc("id_document", good.id)] * 11})
    await post({"verification_type": "passport", "documents": []})
    await post({"verification_type": "identity", "documents": [{"check_name": "id_document"}]})
    await post(
        {
            "verification_type": "identity",
            "documents": [{**doc("id_document", good.id), "evidence_state": "available"}],
        }
    )
    await post(
        {
            "verification_type": "identity",
            "documents": [doc("id_document", good.id) | {"check_name": "x" * 49}],
        }
    )
    assert await _count(db_session) == 0


async def test_ineligible_types_are_field_errors(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await make_user(db_session, "plain@example.com")
    headers = await user_headers(client, "plain@example.com")
    for vtype in ("mentor", "founder", "investor", "company", "dpiit"):
        docs = await documents_for(db_session, user, VerificationType(vtype))
        resp = await client.post(
            ME, json={"verification_type": vtype, "documents": docs}, headers=headers
        )
        assert resp.status_code == 422, (vtype, resp.text)
        assert resp.json()["error"]["details"][0]["loc"] == ["body", "verification_type"]
    assert await _count(db_session) == 0


@pytest.mark.parametrize(
    "state", ["foreign", "org", "scanning", "infected", "deleted", "wrong_kind", "missing"]
)
async def test_evidence_must_be_my_own_clean_file(
    client: AsyncClient, db_session: AsyncSession, state: str
) -> None:
    user = await make_user(db_session, "own@example.com")
    other = await make_user(db_session, "other@example.com")
    org = await make_org(db_session, "Own Org", members=((user, OrgRole.owner),))
    if state == "missing":
        file_id = uuid.uuid4()
    else:
        file = await make_file(
            db_session,
            other if state == "foreign" else user,
            org=org if state == "org" else None,
            scan_status={"scanning": "pending", "infected": "infected"}.get(state, "clean"),
            upload_status={"scanning": "pending", "infected": "rejected"}.get(state, "ready"),
            deleted=state == "deleted",
            kind="resume" if state == "wrong_kind" else "document",
        )
        file_id = file.id
    resp = await client.post(
        ME,
        json={
            "verification_type": "identity",
            "documents": [{"check_name": "id_document", "file_id": str(file_id)}],
        },
        headers=await user_headers(client, "own@example.com"),
    )
    assert resp.status_code == 422, resp.text
    error = resp.json()["error"]
    # One message for every case: no file-existence oracle.
    assert error["message"] == (
        "Select one of your own ready, clean document, image, legal or other files."
    )
    assert error["details"][0]["loc"] == ["body", "documents", 0, "file_id"]
    assert await _count(db_session) == 0


async def test_duplicate_pending_and_renewal_window(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    user = await make_user(db_session, "renew@example.com")
    headers = await user_headers(client, "renew@example.com")

    async def submit() -> tuple[int, dict]:
        docs = await documents_for(db_session, user, VerificationType.identity)
        resp = await client.post(
            ME, json={"verification_type": "identity", "documents": docs}, headers=headers
        )
        return resp.status_code, resp.json()

    status, first = await submit()
    assert status == 201
    status, body = await submit()
    assert status == 409 and body["error"]["code"] == "VERIFICATION_PENDING"
    # A different type is independent.
    docs = await documents_for(db_session, user, VerificationType.kyc)
    resp = await client.post(
        ME, json={"verification_type": "kyc", "documents": docs}, headers=headers
    )
    assert resp.status_code == 201, resp.text

    row = await fresh(db_session, Verification, uuid.UUID(first["id"]))
    row.status = VerificationStatus.verified
    row.reviewed_at = datetime.now(UTC)
    row.expires_at = datetime.now(UTC) + timedelta(days=200)
    await db_session.commit()
    status, body = await submit()
    assert status == 409 and body["error"]["code"] == "ALREADY_VERIFIED"
    option = (await client.get(ME, headers=headers)).json()["options"][0]
    assert option["blocked_reason"] == "VERIFIED" and option["renewal_opens_at"]

    row.expires_at = datetime.now(UTC) + timedelta(days=10)
    await db_session.commit()
    status, body = await submit()
    assert status == 201, body


async def test_submission_rate_limit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, settings
) -> None:
    monkeypatch.setattr(settings, "VERIFICATION_SUBMIT_LIMIT", 1)
    user = await make_user(db_session, "spam@example.com")
    headers = await user_headers(client, "spam@example.com")
    docs = await documents_for(db_session, user, VerificationType.identity)
    first = await client.post(
        ME, json={"verification_type": "identity", "documents": docs}, headers=headers
    )
    assert first.status_code == 201
    docs = await documents_for(db_session, user, VerificationType.kyc)
    resp = await client.post(
        ME, json={"verification_type": "kyc", "documents": docs}, headers=headers
    )
    assert resp.status_code == 429, resp.text


async def test_lists_are_per_user_and_hide_reviewer_internals(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    alice = await make_user(db_session, "alice@example.com")
    await make_user(db_session, "bob@example.com")
    v = await make_verification(
        db_session, user=alice, status=VerificationStatus.rejected, result=CheckResult.failed
    )
    v.decision_reason = "Internal: document looks edited"
    v.applicant_message = "Please upload a clearer scan."
    await db_session.commit()
    check = (
        await db_session.execute(
            select(VerificationCheck).where(
                VerificationCheck.verification_id == v.id,
                VerificationCheck.check_name == "id_document",
            )
        )
    ).scalar_one()
    file = await fresh(db_session, File, check.evidence_file_id)
    file.deleted_at = datetime.now(UTC)
    check.detail = "Internal note"
    await db_session.commit()

    body = (await client.get(ME, headers=await user_headers(client, "alice@example.com"))).json()
    item = body["items"][0]
    assert item["status"] == "rejected"
    assert item["applicant_message"] == "Please upload a clearer scan."
    assert "decision_reason" not in item and "risk" not in item
    assert "Internal" not in str(body)
    assert item["checks"][0]["evidence_state"] == "deleted"
    assert body["options"][0]["can_submit"] is True

    other = (await client.get(ME, headers=await user_headers(client, "bob@example.com"))).json()
    assert other["items"] == [] and other["total"] == 0


async def test_pagination_limits(client: AsyncClient, db_session: AsyncSession) -> None:
    user = await make_user(db_session, "pages@example.com")
    for vtype in (VerificationType.identity, VerificationType.kyc):
        await make_verification(db_session, user=user, vtype=vtype)
    headers = await user_headers(client, "pages@example.com")
    body = (await client.get(f"{ME}?limit=1&offset=1", headers=headers)).json()
    assert body["total"] == 2 and len(body["items"]) == 1
    assert (await client.get(f"{ME}?limit=51", headers=headers)).status_code == 422
    assert (await client.get(f"{ME}?offset=-1", headers=headers)).status_code == 422


# ----------------------------------------------------------------- organizations


async def _org_world(db: AsyncSession) -> dict:
    owner = await make_user(db, "owner@example.com", roles=(UserRole.employer,))
    admin = await make_user(db, "orgadmin@example.com", roles=(UserRole.employer,))
    member = await make_user(db, "member@example.com", roles=(UserRole.employer,))
    viewer = await make_user(db, "viewer@example.com", roles=(UserRole.employer,))
    outsider = await make_user(db, "outsider@example.com", roles=(UserRole.employer,))
    org = await make_org(
        db,
        "Acme Hiring",
        members=(
            (owner, OrgRole.owner),
            (admin, OrgRole.admin),
            (member, OrgRole.member),
            (viewer, OrgRole.viewer),
        ),
    )
    other_org = await make_org(db, "Other Co", members=((outsider, OrgRole.owner),))
    return {
        "owner": owner,
        "admin": admin,
        "member": member,
        "viewer": viewer,
        "outsider": outsider,
        "org": org,
        "other_org": other_org,
    }


async def test_org_submit_happy_path_and_roles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    w = await _org_world(db_session)
    org = w["org"]
    docs = await documents_for(db_session, w["owner"], VerificationType.company, org=org)
    body = {"verification_type": "company", "documents": docs}

    for who in ("member", "viewer"):
        resp = await client.post(
            org_path(org.id), json=body, headers=await user_headers(client, f"{who}@example.com")
        )
        assert resp.status_code == 403, (who, resp.text)
    resp = await client.post(
        org_path(org.id), json=body, headers=await user_headers(client, "outsider@example.com")
    )
    assert resp.status_code == 404, resp.text
    assert await _count(db_session) == 0

    resp = await client.post(
        org_path(org.id), json=body, headers=await user_headers(client, "orgadmin@example.com")
    )
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["subject_kind"] == "organization" and created["status"] == "pending"
    row = await fresh(db_session, Verification, uuid.UUID(created["id"]))
    assert row.subject_org_id == org.id and row.subject_user_id is None
    assert row.submitted_by == w["admin"].id
    assert row.applicant_name == "Acme Hiring" and row.region == "Kolkata, WB"
    event = (
        await db_session.execute(
            select(ActivityEvent).where(ActivityEvent.event_type == "verification_submitted")
        )
    ).scalar_one()
    assert event.org_id == org.id

    # Any active member can read; members see the ROLE block, not a form.
    for who in ("member", "viewer", "owner"):
        resp = await client.get(
            org_path(org.id), headers=await user_headers(client, f"{who}@example.com")
        )
        assert resp.status_code == 200, (who, resp.text)
        assert resp.json()["total"] == 1
    member_view = (
        await client.get(org_path(org.id), headers=await user_headers(client, "member@example.com"))
    ).json()
    assert [o["verification_type"] for o in member_view["options"]] == ["company"]
    assert member_view["options"][0]["blocked_reason"] == "PENDING"
    resp = await client.get(
        org_path(org.id), headers=await user_headers(client, "outsider@example.com")
    )
    assert resp.status_code == 404
    resp = await client.get(
        org_path(uuid.uuid4()), headers=await user_headers(client, "owner@example.com")
    )
    assert resp.status_code == 404


async def test_org_member_option_shows_role_block(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    w = await _org_world(db_session)
    body = (
        await client.get(
            org_path(w["org"].id), headers=await user_headers(client, "member@example.com")
        )
    ).json()
    assert body["options"][0]["can_submit"] is False
    assert body["options"][0]["blocked_reason"] == "ROLE"
    owner_view = (
        await client.get(
            org_path(w["org"].id), headers=await user_headers(client, "owner@example.com")
        )
    ).json()
    assert owner_view["options"][0]["can_submit"] is True


@pytest.mark.parametrize("state", ["other_org", "personal", "other_org_member_file"])
async def test_org_evidence_must_belong_to_the_org(
    client: AsyncClient, db_session: AsyncSession, state: str
) -> None:
    w = await _org_world(db_session)
    docs = await documents_for(db_session, w["owner"], VerificationType.company, org=w["org"])
    if state == "other_org":
        bad = await make_file(db_session, w["outsider"], org=w["other_org"])
    elif state == "personal":
        bad = await make_file(db_session, w["owner"])
    else:
        bad = await make_file(db_session, w["owner"], org=w["other_org"])
    docs[1]["file_id"] = str(bad.id)
    resp = await client.post(
        org_path(w["org"].id),
        json={"verification_type": "company", "documents": docs},
        headers=await user_headers(client, "owner@example.com"),
    )
    assert resp.status_code == 422, resp.text
    assert resp.json()["error"]["details"][0]["loc"] == ["body", "documents", 1, "file_id"]
    assert await _count(db_session) == 0


async def test_org_type_eligibility(client: AsyncClient, db_session: AsyncSession) -> None:
    founder = await make_user(db_session, "founder@example.com", roles=(UserRole.startup,))
    partner = await make_user(db_session, "partner@example.com", roles=(UserRole.investor,))
    employer = await make_user(db_session, "boss@example.com", roles=(UserRole.employer,))
    startup = await make_org(
        db_session, "Rocket", type=OrgType.startup, members=((founder, OrgRole.owner),)
    )
    fund = await make_org(
        db_session, "Fund One", type=OrgType.investor_firm, members=((partner, OrgRole.owner),)
    )
    shop = await make_org(db_session, "Shop", members=((employer, OrgRole.owner),))

    async def options(org_id: uuid.UUID, email: str) -> list[str]:
        resp = await client.get(org_path(org_id), headers=await user_headers(client, email))
        return [o["verification_type"] for o in resp.json()["options"]]

    assert await options(startup.id, "founder@example.com") == ["company", "dpiit"]
    assert await options(fund.id, "partner@example.com") == ["company", "investor"]
    assert await options(shop.id, "boss@example.com") == ["company"]

    for vtype in ("dpiit", "investor", "identity"):
        docs = await documents_for(db_session, employer, VerificationType(vtype), org=shop)
        resp = await client.post(
            org_path(shop.id),
            json={"verification_type": vtype, "documents": docs},
            headers=await user_headers(client, "boss@example.com"),
        )
        assert resp.status_code == 422, (vtype, resp.text)
        assert resp.json()["error"]["details"][0]["loc"] == ["body", "verification_type"]

    docs = await documents_for(db_session, founder, VerificationType.dpiit, org=startup)
    resp = await client.post(
        org_path(startup.id),
        json={"verification_type": "dpiit", "documents": docs},
        headers=await user_headers(client, "founder@example.com"),
    )
    assert resp.status_code == 201, resp.text


async def test_suspended_org_is_hidden(client: AsyncClient, db_session: AsyncSession) -> None:
    owner = await make_user(db_session, "susp@example.com", roles=(UserRole.employer,))
    org = await make_org(
        db_session, "Paused Co", status="suspended", members=((owner, OrgRole.owner),)
    )
    headers = await user_headers(client, "susp@example.com")
    assert (await client.get(org_path(org.id), headers=headers)).status_code == 404
    resp = await client.post(
        org_path(org.id), json={"verification_type": "company", "documents": []}, headers=headers
    )
    assert resp.status_code == 404


async def test_openapi_lists_the_routes(client: AsyncClient) -> None:
    paths = (await client.get("/openapi.json")).json()["paths"]
    assert set(paths["/api/v1/users/me/verifications"]) == {"get", "post"}
    assert set(paths["/api/v1/organizations/{org_id}/verifications"]) == {"get", "post"}
