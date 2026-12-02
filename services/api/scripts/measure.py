"""Measures the numbers quoted in README.md and docs/evaluation.md.

Runs against the real stack (scripts/stack.sh boot): QBFT Besu, PostgreSQL, the
API, and the guardian tokens in .guardian-tokens. Timings are wall-clock from
this process (device side), so they include HTTP and, for relayed calls, block
confirmation. Gas comes from the on-chain receipts.

    uv run python scripts/measure.py            # API_URL, RPC_URL, LOGINS, RECOVERIES
"""

from __future__ import annotations

import asyncio
import json
import os
import statistics
import sys
import time

import httpx
from eth_account import Account
from eth_account.messages import encode_defunct, encode_typed_data

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from demo_client import client as demo  # noqa: E402
from demo_client.client import _full_typed_data  # noqa: E402
from demo_client.sss import combine_shares  # noqa: E402

API = os.environ.get("API_URL", "http://127.0.0.1:8788")
RPC = os.environ.get("RPC_URL", "http://127.0.0.1:8545")
LOGINS = int(os.environ.get("LOGINS", "30"))
RECOVERIES = int(os.environ.get("RECOVERIES", "3"))
TOKENS_FILE = os.environ.get(
    "GUARDIAN_TOKENS_FILE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", ".guardian-tokens"),
)


def ms(seconds: float) -> float:
    return round(seconds * 1000, 1)


def summary(values: list[float]) -> str:
    if not values:
        return "—"
    ordered = sorted(values)
    p95 = ordered[min(len(ordered) - 1, round(0.95 * (len(ordered) - 1)))]
    return f"median {statistics.median(ordered):.1f} ms · p95 {p95:.1f} ms · n={len(ordered)}"


async def gas_of(rpc: httpx.AsyncClient, tx_hash: str) -> int:
    body = {"jsonrpc": "2.0", "id": 1, "method": "eth_getTransactionReceipt", "params": [tx_hash]}
    receipt = (await rpc.post(RPC, json=body)).json()["result"]
    return int(receipt["gasUsed"], 16)


async def timed(coro):
    started = time.perf_counter()
    result = await coro
    return result, time.perf_counter() - started


async def login_once(http, identity, private_key) -> float:
    started = time.perf_counter()
    challenge = (await http.post("/api/auth/challenge", json={"did": identity.did, "appId": "klinik"})).json()
    signature = demo.normalize_signature(
        Account.sign_message(encode_typed_data(full_message=_full_typed_data(challenge["typedData"])), private_key)
    )
    verified = await http.post(
        "/api/auth/verify", json={"challengeId": challenge["challengeId"], "signature": signature}
    )
    verified.raise_for_status()
    return time.perf_counter() - started


async def main() -> int:
    with open(TOKENS_FILE) as handle:
        tokens = json.load(handle)
    gas: dict[str, list[int]] = {}
    steps: dict[str, list[float]] = {}

    def note(name: str, seconds: float) -> None:
        steps.setdefault(name, []).append(ms(seconds))

    async with httpx.AsyncClient(base_url=API, timeout=120) as http, httpx.AsyncClient(timeout=30) as rpc:
        health = (await http.get("/api/health")).json()

        identity, took = await timed(demo.register_identity(http, 3, 5))
        note("register + seal + deposit (3-of-5)", took)
        gas.setdefault("register", []).append(await gas_of(rpc, identity.register_tx))

        logins = [ms(await login_once(http, identity, identity.auth_private_key)) for _ in range(LOGINS)]

        # voluntary rotation and a cancellation, for their gas
        next_key = Account.create()
        prepared = (await http.post("/api/identity/rotate/prepare", json={"did": identity.did, "newAuthKey": next_key.address})).json()
        signature = demo.normalize_signature(Account.sign_message(encode_defunct(hexstr=prepared["digest"]), identity.auth_private_key))
        rotated = (await http.post("/api/identity/rotate", json={"did": identity.did, "newAuthKey": next_key.address, "signature": signature})).json()
        gas.setdefault("rotateAuthKey", []).append(await gas_of(rpc, rotated["txHash"]))
        identity.auth_private_key = next_key.key.hex()

        junk = {
            "did": identity.did,
            "newAuthKey": Account.create().address,
            "newRecoveryKey": Account.create().address,
            "newShareRoot": "0x" + "44" * 32,
            "threshold": 2,
            "shareCount": 3,
        }
        opened = (await http.post("/api/recovery/initiate", json=junk)).json()
        cancel = (await http.post("/api/recovery/cancel/prepare", json={"did": identity.did})).json()
        signature = demo.normalize_signature(Account.sign_message(encode_defunct(hexstr=cancel["digest"]), identity.auth_private_key))
        cancelled = (await http.post("/api/recovery/cancel", json={"did": identity.did, "requestId": opened["requestId"], "signature": signature})).json()
        gas.setdefault("cancelRecovery", []).append(await gas_of(rpc, cancelled["txHash"]))

        for _ in range(RECOVERIES):
            owner = await demo.register_identity(http, 3, 5)
            new_account = Account.create()
            new_secret, _shares, new_root = demo.create_material(3, 5)
            initiated, took = await timed(
                http.post(
                    "/api/recovery/initiate",
                    json={
                        "did": owner.did,
                        "newAuthKey": new_account.address,
                        "newRecoveryKey": demo.recovery_address(new_secret),
                        "newShareRoot": new_root,
                        "threshold": 3,
                        "shareCount": 5,
                    },
                )
            )
            initiated.raise_for_status()
            note("initiateRecovery (relayed, confirmed)", took)
            gas.setdefault("initiateRecovery", []).append(await gas_of(rpc, initiated.json()["txHash"]))

            (transport_private, ticket), took = await timed(demo.open_ticket(http, owner.did, initiated.json()["requestId"]))
            note("open share ticket", took)
            for guardian_id in [g for g in ticket["holders"] if g in tokens][:3]:
                _response, took = await timed(
                    http.post(
                        f"/api/guardian/tickets/{ticket['ticketId']}/approve",
                        headers={"X-Guardian-Token": tokens[guardian_id]},
                    )
                )
                note("guardian approval (unseal + rewrap)", took)
            released, took = await timed(http.post(f"/api/recovery/tickets/{ticket['ticketId']}/shares"))
            note("release k shares", took)

            started = time.perf_counter()
            pieces = demo.open_bundles(released.json()["shares"], transport_private, owner.share_root)
            secret = combine_shares(pieces)
            note("open + verify + reconstruct on device", time.perf_counter() - started)

            prepared = (await http.post("/api/recovery/prepare", json={"did": owner.did})).json()
            wait = prepared["request"]["executeAfter"] - time.time() + 2
            if wait > 0:
                await asyncio.sleep(wait)
            signature = demo.normalize_signature(
                Account.sign_message(encode_defunct(hexstr=prepared["digest"]), secret.to_bytes(32, "big"))
            )
            executed, took = await timed(
                http.post(
                    "/api/recovery/execute",
                    json={"did": owner.did, "requestId": prepared["request"]["requestId"], "signature": signature},
                )
            )
            executed.raise_for_status()
            note("executeRecovery (relayed, confirmed)", took)
            gas.setdefault("executeRecovery", []).append(await gas_of(rpc, executed.json()["txHash"]))

        audit, took = await timed(http.get(f"/api/audit/{identity.did}"))
        note("audit trail read", took)

    print(f"chain {health['chainId']} · timelock {health['recoveryDelay']}s · window {health['recoveryWindow']}s\n")
    print("| Step | Time |\n| --- | --- |")
    print(f"| login round trip (challenge + EIP-712 verify) | {summary(logins)} |")
    for name, values in steps.items():
        print(f"| {name} | {summary(values)} |")
    print("\n| Transaction | Gas used |\n| --- | --- |")
    for name, values in gas.items():
        print(f"| {name} | {statistics.median(values):,.0f} |")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
