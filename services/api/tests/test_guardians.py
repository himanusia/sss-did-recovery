"""Randomised, encrypted share distribution — the part that replaces file downloads."""

from __future__ import annotations

import json

import httpx
import pytest
from eth_account import Account

from demo_client import client as demo
from demo_client.sss import combine_shares, recovery_address
from app.sealing import open_sealed
from tests.conftest import MASTER_KEY


@pytest.fixture
async def http(app):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def test_guardians_have_public_keys_only(http):
    body = (await http.get("/api/guardians")).json()
    assert len(body["guardians"]) == 5
    for guardian in body["guardians"]:
        assert guardian["publicKey"].startswith("0x")
        assert len(guardian["publicKey"]) == 66
        assert "privateKey" not in guardian


async def test_registration_distributes_sealed_shares(http, database):
    identity = await demo.register_identity(http, 3, 5)

    status = (await http.get(f"/api/shares/{identity.did}")).json()
    assert status["count"] == 5
    assert status["shareRoot"].lower() == identity.share_root.lower()

    with database.connection() as conn:
        rows = conn.execute(
            "SELECT ciphertext FROM guardian_envelopes WHERE did_hash = %s", (identity.did_hash,)
        ).fetchall()
    assert len(rows) == 5
    for row in rows:
        blob = bytes(row["ciphertext"])
        assert blob.startswith(b"SD1")
        assert b"sss1:" not in blob  # no plaintext share token
        assert identity.recovery_secret.to_bytes(32, "big") not in blob


async def open_request(http, identity, threshold=3, share_count=5):
    new_account = Account.create()
    new_secret, _shares, new_root = demo.create_material(threshold, share_count)
    initiated = await http.post(
        "/api/recovery/initiate",
        json={
            "did": identity.did,
            "newAuthKey": new_account.address,
            "newRecoveryKey": recovery_address(new_secret),
            "newShareRoot": new_root,
            "threshold": threshold,
            "shareCount": share_count,
        },
    )
    assert initiated.status_code == 201, initiated.text
    return initiated.json()["requestId"], new_account


async def test_recovery_collects_k_rewrapped_shares_and_reconstructs(http, tokens):
    identity = await demo.register_identity(http, 3, 5)
    request_id, _new = await open_request(http, identity)
    transport_private, ticket = await demo.open_ticket(http, identity.did, request_id)
    await demo.approve_ticket(http, ticket, tokens, 3)

    response = await http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares")
    assert response.status_code == 200, response.text
    bundle = response.json()
    assert bundle["count"] == 3
    assert len({share["guardianId"] for share in bundle["shares"]}) == 3

    shares = demo.open_bundles(bundle["shares"], transport_private, identity.share_root)
    assert recovery_address(combine_shares(shares)).lower() == identity.recovery_address.lower()


async def test_shares_are_useless_to_a_different_transport_key(http, tokens):
    identity = await demo.register_identity(http, 3, 5)
    request_id, _new = await open_request(http, identity)
    _private_a, ticket = await demo.open_ticket(http, identity.did, request_id)
    private_b, _public_b = demo.generate_keypair()
    await demo.approve_ticket(http, ticket, tokens, 3)
    bundle = (await http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares")).json()

    with pytest.raises(Exception):
        open_sealed(bytes.fromhex(bundle["shares"][0]["ciphertext"][2:]), private_b)


async def test_deposit_requires_one_envelope_per_share(http):
    identity = await demo.register_identity(http, 3, 5)
    guardians = (await http.get("/api/guardians")).json()["guardians"]
    _secret, shares, _root = demo.create_material(2, 3)
    sealed = demo.seal_local_shares(shares, guardians, identity.share_root)

    short = await http.post(
        "/api/shares/deposit",
        json=await demo.signed_deposit(
            http, identity.auth_private_key, identity.did, identity.did_hash, identity.share_root, sealed[:2]
        ),
    )
    assert short.status_code == 400
    assert short.json()["code"] == "envelope_count"


async def test_deposit_rejects_an_unregistered_guardian(http):
    identity = await demo.register_identity(http, 3, 5)
    _secret, shares, _root = demo.create_material(3, 5)
    guardians = (await http.get("/api/guardians")).json()["guardians"]
    sealed = demo.seal_local_shares(shares, guardians, identity.share_root)
    sealed[0]["guardianId"] = "g99"

    response = await http.post(
        "/api/shares/deposit",
        json=await demo.signed_deposit(
            http, identity.auth_private_key, identity.did, identity.did_hash, identity.share_root, sealed
        ),
    )
    assert response.status_code == 400
    assert response.json()["code"] == "unknown_guardian"


async def test_deposit_rejects_two_envelopes_for_the_same_guardian(http):
    identity = await demo.register_identity(http, 3, 5)
    _secret, shares, _root = demo.create_material(3, 5)
    guardians = (await http.get("/api/guardians")).json()["guardians"]
    sealed = demo.seal_local_shares(shares, guardians, identity.share_root)
    sealed[1]["guardianId"] = sealed[0]["guardianId"]

    response = await http.post(
        "/api/shares/deposit",
        json=await demo.signed_deposit(
            http, identity.auth_private_key, identity.did, identity.did_hash, identity.share_root, sealed
        ),
    )
    assert response.status_code == 400
    assert response.json()["code"] == "duplicate_guardian"


async def test_deposit_rejects_a_root_that_is_not_the_registered_one(http):
    identity = await demo.register_identity(http, 3, 5)
    secret, shares, root = demo.create_material(3, 5)
    guardians = (await http.get("/api/guardians")).json()["guardians"]
    sealed = demo.seal_local_shares(shares, guardians, root)

    response = await http.post(
        "/api/shares/deposit",
        json=await demo.signed_deposit(
            http, identity.auth_private_key, identity.did, identity.did_hash, "0x" + "99" * 32, sealed
        ),
    )
    assert response.status_code == 400
    assert response.json()["code"] == "root_mismatch"


async def test_release_waits_for_k_guardian_approvals(http, tokens):
    identity = await demo.register_identity(http, 3, 5)
    request_id, _new = await open_request(http, identity)
    _private, ticket = await demo.open_ticket(http, identity.did, request_id)
    await demo.approve_ticket(http, ticket, tokens, 2)

    status = (await http.get(f"/api/recovery/tickets/{ticket['ticketId']}")).json()
    assert status["approvals"] and len(status["approvals"]) == 2 and status["ready"] is False
    response = await http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares")
    assert response.status_code == 403
    assert response.json()["code"] == "awaiting_approval"


async def test_full_recovery_over_the_real_distribution(http, registry, tokens):
    identity = await demo.register_identity(http, 3, 5)
    new_account = Account.create()
    new_secret, _new_shares, new_root = demo.create_material(3, 5)

    initiated = await http.post(
        "/api/recovery/initiate",
        json={
            "did": identity.did,
            "newAuthKey": new_account.address,
            "newRecoveryKey": recovery_address(new_secret),
            "newShareRoot": new_root,
            "threshold": 3,
            "shareCount": 5,
        },
    )
    assert initiated.status_code == 201, initiated.text

    executed = await demo.complete_recovery(
        http, identity, identity.auth_private_key, new_account.key.hex(), tokens
    )
    assert executed["document"]["version"] == 2
    assert executed["document"]["authKey"].lower() == new_account.address.lower()


# ---------------------------------------------------------------- audit fixes


async def test_nobody_can_pull_shares_without_guardian_approval(http):
    """Finding 1: shares used to be released to any caller for any DID."""
    victim = await demo.register_identity(http, 3, 5)
    # the old open endpoint is gone
    _private, public = demo.generate_keypair()
    gone = await http.post(
        "/api/recovery/shares",
        json={"did": victim.did, "transportPublicKey": "0x" + public.hex(), "count": 3},
    )
    assert gone.status_code in (404, 405)

    # no ticket without an open on-chain request
    no_request = await http.post(
        "/api/recovery/tickets",
        json={"did": victim.did, "requestId": "1", "transportPublicKey": "0x" + public.hex()},
    )
    assert no_request.status_code == 409

    # an attacker may open a request and a ticket, but without approvals gets nothing
    request_id, _new = await open_request(http, victim)
    _attacker_private, ticket = await demo.open_ticket(http, victim.did, request_id)
    response = await http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares")
    assert response.status_code == 403


async def test_each_guardian_needs_its_own_token(http, tokens):
    victim = await demo.register_identity(http, 3, 5)
    request_id, _new = await open_request(http, victim)
    _private, ticket = await demo.open_ticket(http, victim.did, request_id)
    url = f"/api/guardian/tickets/{ticket['ticketId']}/approve"

    g1, g2 = ticket["holders"][0], ticket["holders"][1]
    forged = g1 + "." + tokens[g2].split(".", 1)[1]  # g2's secret presented as g1
    for headers in ({}, {"X-Guardian-Token": "wrong"}, {"X-Guardian-Token": forged}):
        assert (await http.get("/api/guardian/tickets", headers=headers)).status_code == 401
        assert (await http.post(url, headers=headers)).status_code == 401

    listed = await http.get("/api/guardian/tickets", headers={"X-Guardian-Token": tokens[g1]})
    assert listed.status_code == 200
    assert listed.json()["guardian"]["id"] == g1
    assert [item["code"] for item in listed.json()["tickets"]] == [ticket["code"]]

    approved = await http.post(url, headers={"X-Guardian-Token": tokens[g1]})
    assert approved.status_code == 200
    assert approved.json()["approvals"] == [g1]
    # approving twice does not count twice
    again = await http.post(url, headers={"X-Guardian-Token": tokens[g1]})
    assert again.json()["approvals"] == [g1]


async def test_ticket_code_matches_the_bound_transport_key(http, tokens):
    from app.sealing import ticket_code

    victim = await demo.register_identity(http, 3, 5)
    request_id, _new = await open_request(http, victim)
    _private, ticket = await demo.open_ticket(http, victim.did, request_id)
    status = (await http.get(f"/api/recovery/tickets/{ticket['ticketId']}")).json()
    assert status["code"] == ticket["code"]
    assert len(ticket["code"]) == 9 and ticket["code"][4] == "-"
    assert ticket_code(victim.did_hash, request_id, b"\x00" * 32) != ticket["code"]


async def test_a_ticket_dies_with_its_request(http, registry, tokens):
    victim = await demo.register_identity(http, 3, 5)
    request_id, _new = await open_request(http, victim)
    _private, ticket = await demo.open_ticket(http, victim.did, request_id)
    registry.recoveries[victim.did_hash.lower()]["cancelled"] = True
    assert (await http.get(f"/api/recovery/tickets/{ticket['ticketId']}")).status_code == 410
    assert (await http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares")).status_code == 410


async def test_a_holder_must_hold_a_share(http, tokens):
    victim = await demo.register_identity(http, 2, 3)
    request_id, _new = await open_request(http, victim, 2, 3)
    _private, ticket = await demo.open_ticket(http, victim.did, request_id)
    outsider = next(g for g in tokens if g not in ticket["holders"])
    response = await http.post(
        f"/api/guardian/tickets/{ticket['ticketId']}/approve",
        headers={"X-Guardian-Token": tokens[outsider]},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "not_a_holder"


async def test_guardian_keys_are_sealed_under_each_guardians_token(http, database, guardians, tokens):
    """Neither a database dump nor the master key alone opens a guardian key."""
    from app.sealing import generate_keypair as fresh, guardian_wrap_key, open_at_rest

    with database.connection() as conn:
        rows = conn.execute("SELECT id, private_key, private_key_sealed, key_scheme FROM guardians").fetchall()
    assert rows and all(row["private_key"] is None and row["key_scheme"] == "token" for row in rows)
    sealed = {row["id"]: bytes(row["private_key_sealed"]) for row in rows}
    with pytest.raises(Exception):
        open_at_rest(sealed["g1"], MASTER_KEY, "g1")
    with pytest.raises(Exception):
        open_at_rest(sealed["g1"], guardian_wrap_key(tokens["g2"], MASTER_KEY, "g1"), "g1")
    assert len(open_at_rest(sealed["g1"], guardian_wrap_key(tokens["g1"], MASTER_KEY, "g1"), "g1")) == 32

    # a plaintext key from an older build: master-sealed at boot, then given a token
    private, public = fresh()
    with database.connection() as conn:
        conn.execute(
            "INSERT INTO guardians (id, label, public_key, private_key) VALUES ('g9', 'Legacy', %s, %s)",
            (public, private),
        )
    assert guardians.seal_legacy_keys() == 1
    assert guardians.unprovisioned() == ["g9"]
    minted = guardians.provision()
    assert list(minted) == ["g9"] and guardians.unprovisioned() == []
    assert guardians.authenticate(minted["g9"]) == ("g9", private)


async def test_release_needs_no_guardian_key(http, guardians, tokens, database):
    """Approval rewraps immediately; release only hands out stored ciphertext."""
    identity = await demo.register_identity(http, 2, 3)
    request_id, _new = await open_request(http, identity, 2, 3)
    transport_private, ticket = await demo.open_ticket(http, identity.did, request_id)
    await demo.approve_ticket(http, ticket, tokens, 2)
    with database.connection() as conn:
        rewrapped = conn.execute(
            "SELECT count(*) AS n FROM share_ticket_approvals WHERE ticket_id = %s AND rewrapped IS NOT NULL",
            (ticket["ticketId"],),
        ).fetchone()["n"]
    assert rewrapped == 2
    guardians.master_key = bytes(32)  # release must not touch any guardian key
    bundle = (await http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares")).json()
    shares = demo.open_bundles(bundle["shares"], transport_private, identity.share_root)
    assert recovery_address(combine_shares(shares)).lower() == identity.recovery_address.lower()


async def test_deposit_must_be_signed_by_the_current_auth_key(http):
    """Finding 3: anyone could overwrite a victim's mailboxes with junk."""
    victim = await demo.register_identity(http, 3, 5)
    guardians_list = (await http.get("/api/guardians")).json()["guardians"]
    _secret, shares, _root = demo.create_material(3, 5)
    junk = demo.seal_local_shares(shares, guardians_list, victim.share_root)

    unsigned = await http.post(
        "/api/shares/deposit", json={"did": victim.did, "shareRoot": victim.share_root, "envelopes": junk}
    )
    assert unsigned.status_code == 400

    stranger = Account.create()
    forged = await http.post(
        "/api/shares/deposit",
        json=await demo.signed_deposit(http, stranger.key.hex(), victim.did, victim.did_hash, victim.share_root, junk),
    )
    assert forged.status_code == 401
    assert forged.json()["code"] == "bad_signature"

    # a genuine signature does not cover different envelopes
    body = await demo.signed_deposit(
        http, victim.auth_private_key, victim.did, victim.did_hash, victim.share_root, junk
    )
    body["envelopes"] = list(reversed(body["envelopes"]))
    swapped = await http.post("/api/shares/deposit", json=body)
    assert swapped.status_code == 401


async def test_owner_clears_a_junk_request_through_the_guardians(http, registry, tokens):
    """Lost device + attacker's request: the owner gets shares on *that* request,
    rebuilds the recovery key and cancels it, then opens their own."""
    from eth_account.messages import encode_defunct

    victim = await demo.register_identity(http, 3, 5)
    junk_request, _attacker = await open_request(http, victim)

    transport_private, ticket = await demo.open_ticket(http, victim.did, junk_request)
    await demo.approve_ticket(http, ticket, tokens, 3)
    bundle = (await http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares")).json()
    secret = combine_shares(demo.open_bundles(bundle["shares"], transport_private, victim.share_root))
    assert recovery_address(secret).lower() == victim.recovery_address.lower()

    prepared = (await http.post("/api/recovery/cancel/prepare", json={"did": victim.did})).json()
    assert prepared["requestId"] == junk_request
    signature = demo.normalize_signature(
        Account.sign_message(encode_defunct(hexstr=prepared["digest"]), secret.to_bytes(32, "big"))
    )
    cancelled = await http.post(
        "/api/recovery/cancel", json={"did": victim.did, "requestId": junk_request, "signature": signature}
    )
    assert cancelled.status_code == 200, cancelled.text
    own_request, _new = await open_request(http, victim)
    assert own_request != junk_request
