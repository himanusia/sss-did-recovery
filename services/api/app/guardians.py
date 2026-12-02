"""Guardian share mailboxes: opaque, sealed, randomly selected, approval-gated.

The demo co-locates the guardian services with the API so the whole story runs
on one machine. What that does and does not give:

  * each envelope is sealed to a guardian's X25519 key and the API stores only
    ciphertext; guardian private keys are themselves sealed at rest with
    GUARDIAN_MASTER_KEY, so a database dump alone exposes no share;
  * a share leaves a mailbox only through a *ticket*: the recovering device
    binds a fresh transport key to an open on-chain recovery request, and at
    least k guardians must approve that ticket after the owner reads them its
    verification code out of band. Nobody can pull shares for someone else's
    DID by calling the API;
  * the device cannot ask for "the share held by my laptop": the network picks
    k of the approving guardians at random;
  * residual risk: the running API process holds the guardian keys (one
    operator plays every guardian). A production deployment runs each guardian
    as its own service with its own key.
"""

from __future__ import annotations

import secrets

from .db import Database
from .errors import HttpError
from .sealing import (
    generate_keypair,
    open_at_rest,
    open_sealed,
    seal,
    seal_at_rest,
    ticket_code,
)

DEFAULT_LABELS = [
    "Guardian 1",
    "Guardian 2",
    "Guardian 3",
    "Guardian 4",
    "Guardian 5",
    "Guardian 6",
    "Guardian 7",
]


class GuardianService:
    def __init__(self, db: Database, master_key: bytes, count: int = 5) -> None:
        self.db = db
        self.master_key = master_key
        self.count = count

    # ------------------------------------------------------------ custody
    def seed(self) -> None:
        with self.db.connection() as conn:
            existing = conn.execute("SELECT count(*) AS n FROM guardians").fetchone()["n"]
            if existing >= self.count:
                return
            for index in range(existing, self.count):
                guardian_id = f"g{index + 1}"
                private, public = generate_keypair()
                conn.execute(
                    """
                    INSERT INTO guardians (id, label, public_key, private_key, private_key_sealed)
                    VALUES (%s, %s, %s, NULL, %s)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (guardian_id, DEFAULT_LABELS[index], public, seal_at_rest(private, self.master_key, guardian_id)),
                )

    def seal_legacy_keys(self) -> int:
        """Seal guardian keys stored in plaintext by an older build, then erase them."""
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT id, private_key FROM guardians WHERE private_key IS NOT NULL"
            ).fetchall()
            for row in rows:
                conn.execute(
                    "UPDATE guardians SET private_key_sealed = %s, private_key = NULL WHERE id = %s",
                    (seal_at_rest(bytes(row["private_key"]), self.master_key, row["id"]), row["id"]),
                )
        return len(rows)

    def _private_key(self, row: dict) -> bytes:
        return open_at_rest(bytes(row["private_key_sealed"]), self.master_key, row["guardian_id"])

    def list_public(self) -> list[dict]:
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT id, label, public_key FROM guardians WHERE active ORDER BY id"
            ).fetchall()
        if len(rows) < self.count:
            # Self-heal: a truncated/cleaned database must not leave the
            # network unable to accept shares until the next restart.
            self.seed()
            with self.db.connection() as conn:
                rows = conn.execute(
                    "SELECT id, label, public_key FROM guardians WHERE active ORDER BY id"
                ).fetchall()
        return [
            {"id": row["id"], "label": row["label"], "publicKey": "0x" + row["public_key"].hex()}
            for row in rows
        ]

    # ------------------------------------------------------------ mailbox
    def deposit(self, did_hash: str, share_root: str, envelopes: list[dict], expected: int) -> dict:
        if len(envelopes) != expected:
            raise HttpError(
                400,
                f"expected {expected} sealed envelopes, received {len(envelopes)}",
                "envelope_count",
            )
        ids = [item["guardianId"] for item in envelopes]
        if len(set(ids)) != len(ids):
            raise HttpError(400, "a guardian received more than one envelope", "duplicate_guardian")

        with self.db.connection() as conn:
            known = {
                row["id"]
                for row in conn.execute(
                    "SELECT id FROM guardians WHERE id = ANY(%s)", (ids,)
                ).fetchall()
            }
            unknown = set(ids) - known
            if unknown:
                raise HttpError(400, f"unknown guardian: {sorted(unknown)[0]}", "unknown_guardian")

            with conn.transaction():
                conn.execute("DELETE FROM guardian_envelopes WHERE did_hash = %s", (did_hash,))
                for item in envelopes:
                    conn.execute(
                        """
                        INSERT INTO guardian_envelopes (did_hash, guardian_id, ciphertext, share_root)
                        VALUES (%s, %s, %s, %s)
                        """,
                        (did_hash, item["guardianId"], bytes.fromhex(item["ciphertext"][2:]), share_root),
                    )
        return {"did": did_hash, "deposited": len(envelopes)}

    def status(self, did_hash: str) -> dict:
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT guardian_id, share_root, deposited_at FROM guardian_envelopes WHERE did_hash = %s",
                (did_hash,),
            ).fetchall()
        return {
            "count": len(rows),
            "guardians": sorted(row["guardian_id"] for row in rows),
            "shareRoot": rows[0]["share_root"] if rows else None,
            "depositedAt": rows[0]["deposited_at"].isoformat() if rows else None,
        }

    # ------------------------------------------------------------ tickets
    def open_ticket(self, did_hash: str, request_id: str, transport_public: bytes) -> dict:
        ticket_id = secrets.token_hex(16)
        code = ticket_code(did_hash, request_id, transport_public)
        with self.db.connection() as conn:
            conn.execute(
                """
                INSERT INTO share_tickets (id, did_hash, request_id, transport_public_key, code)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (ticket_id, did_hash, request_id, transport_public, code),
            )
        return {"ticketId": ticket_id, "code": code}

    def ticket(self, ticket_id: str) -> dict:
        with self.db.connection() as conn:
            row = conn.execute("SELECT * FROM share_tickets WHERE id = %s", (ticket_id,)).fetchone()
            if row is None:
                raise HttpError(404, "unknown ticket", "unknown_ticket")
            approvals = conn.execute(
                "SELECT guardian_id FROM share_ticket_approvals WHERE ticket_id = %s ORDER BY guardian_id",
                (ticket_id,),
            ).fetchall()
        return {**row, "approvals": [item["guardian_id"] for item in approvals]}

    def open_tickets(self, did_hashes_with_requests: dict[str, str]) -> list[dict]:
        """Tickets whose (did, request) pair is still open on chain."""
        if not did_hashes_with_requests:
            return []
        with self.db.connection() as conn:
            rows = conn.execute(
                """
                SELECT t.*, coalesce(array_agg(a.guardian_id ORDER BY a.guardian_id)
                                     FILTER (WHERE a.guardian_id IS NOT NULL), '{}') AS approvals
                FROM share_tickets t
                LEFT JOIN share_ticket_approvals a ON a.ticket_id = t.id
                WHERE t.did_hash = ANY(%s)
                GROUP BY t.id
                ORDER BY t.created_at DESC
                """,
                (list(did_hashes_with_requests),),
            ).fetchall()
        return [row for row in rows if did_hashes_with_requests.get(row["did_hash"]) == row["request_id"]]

    def recent_ticket_dids(self, limit: int = 100) -> list[str]:
        with self.db.connection() as conn:
            rows = conn.execute(
                """
                SELECT did_hash FROM share_tickets
                WHERE released_at IS NULL
                GROUP BY did_hash ORDER BY max(created_at) DESC LIMIT %s
                """,
                (limit,),
            ).fetchall()
        return [row["did_hash"] for row in rows]

    def holders(self, did_hash: str) -> list[str]:
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT guardian_id FROM guardian_envelopes WHERE did_hash = %s ORDER BY guardian_id",
                (did_hash,),
            ).fetchall()
        return [row["guardian_id"] for row in rows]

    def approve(self, ticket_id: str, guardian_id: str) -> list[str]:
        ticket = self.ticket(ticket_id)
        if guardian_id not in self.holders(ticket["did_hash"]):
            raise HttpError(400, f"{guardian_id} holds no share for this identity", "not_a_holder")
        with self.db.connection() as conn:
            conn.execute(
                """
                INSERT INTO share_ticket_approvals (ticket_id, guardian_id)
                VALUES (%s, %s) ON CONFLICT DO NOTHING
                """,
                (ticket_id, guardian_id),
            )
        return self.ticket(ticket_id)["approvals"]

    def release(self, ticket_id: str, threshold: int) -> dict:
        """Rewrap k shares, chosen at random among the approving guardians, to the ticket's key."""
        ticket = self.ticket(ticket_id)
        approved = ticket["approvals"]
        if len(approved) < threshold:
            raise HttpError(
                403,
                f"{len(approved)} of {threshold} guardians have approved this ticket",
                "awaiting_approval",
            )
        with self.db.connection() as conn:
            rows = conn.execute(
                """
                SELECT e.guardian_id, e.ciphertext, g.label, g.private_key_sealed
                FROM guardian_envelopes e
                JOIN guardians g ON g.id = e.guardian_id
                WHERE e.did_hash = %s AND g.active AND e.guardian_id = ANY(%s)
                """,
                (ticket["did_hash"], approved),
            ).fetchall()
            if len(rows) < threshold:
                raise HttpError(
                    409,
                    f"only {len(rows)} approving guardians still hold a share, threshold is {threshold}",
                    "not_enough_shares",
                )
            chosen = secrets.SystemRandom().sample(rows, threshold)
            transport = bytes(ticket["transport_public_key"])
            wrapped = []
            for row in chosen:
                plaintext = open_sealed(bytes(row["ciphertext"]), self._private_key(row))
                wrapped.append(
                    {
                        "guardianId": row["guardian_id"],
                        "label": row["label"],
                        "ciphertext": "0x" + seal(plaintext, transport).hex(),
                    }
                )
            conn.execute(
                "UPDATE share_tickets SET released_at = now(), released_guardians = %s WHERE id = %s",
                ([item["guardianId"] for item in wrapped], ticket_id),
            )
        return {"ticketId": ticket_id, "count": len(wrapped), "shares": wrapped}


def transport_public_of(key: str) -> bytes:
    raw = key[2:] if key.startswith("0x") else key
    value = bytes.fromhex(raw)
    if len(value) != 32:
        raise HttpError(400, "transportPublicKey must be 32 bytes", "validation")
    return value
