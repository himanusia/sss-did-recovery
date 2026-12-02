"""Guardian share mailboxes: opaque, sealed, randomly selected, approval-gated.

The demo co-locates the guardian services with the API so the whole story runs
on one machine. What that does and does not give:

  * each envelope is sealed to a guardian's X25519 key and the API stores only
    ciphertext;
  * each guardian's private key is sealed under a key derived from *that
    guardian's* token (plus GUARDIAN_MASTER_KEY as a pepper). The API stores no
    token, so neither a database dump nor the idle API process can open a box;
  * a share leaves a mailbox only through a *ticket*: the recovering device
    binds a fresh transport key to an open on-chain recovery request and reads
    its verification code to the guardians out of band. A guardian approves by
    presenting its own token; in that request the API unseals that guardian's
    key, rewraps the guardian's share to the ticket's transport key, stores the
    ciphertext and drops the key;
  * once k guardians approved, the network releases k of those rewrapped
    shares, chosen at random. The device cannot ask for a specific guardian.

Residual risk: a compromised API process sees a guardian's key while that
guardian approves. Production runs each guardian as its own service.
"""

from __future__ import annotations

import secrets

from cryptography.exceptions import InvalidTag

from .db import Database
from .errors import HttpError
from .sealing import (
    generate_keypair,
    guardian_wrap_key,
    open_at_rest,
    open_sealed,
    seal,
    seal_at_rest,
    ticket_code,
)

DEFAULT_LABELS = [f"Guardian {index}" for index in range(1, 10)]
TOKEN_SCHEME = "token"


def new_token(guardian_id: str) -> str:
    return f"{guardian_id}.{secrets.token_urlsafe(32)}"


class GuardianService:
    def __init__(self, db: Database, master_key: bytes, count: int = 5) -> None:
        self.db = db
        self.master_key = master_key
        self.count = count

    # ------------------------------------------------------------ custody
    def provision(self) -> dict[str, str]:
        """Create missing guardians and give every unprovisioned one a token.

        Returns {guardian_id: token} for the tokens minted now. They are shown
        once; the database only keeps keys sealed under them.
        """
        minted: dict[str, str] = {}
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT id, private_key, private_key_sealed, key_scheme FROM guardians ORDER BY id"
            ).fetchall()
            known = {row["id"] for row in rows}
            for index in range(1, self.count + 1):
                guardian_id = f"g{index}"
                if guardian_id in known:
                    continue
                private, public = generate_keypair()
                token = new_token(guardian_id)
                conn.execute(
                    """
                    INSERT INTO guardians (id, label, public_key, private_key, private_key_sealed, key_scheme)
                    VALUES (%s, %s, %s, NULL, %s, %s)
                    """,
                    (
                        guardian_id,
                        DEFAULT_LABELS[index - 1],
                        public,
                        seal_at_rest(private, guardian_wrap_key(token, self.master_key, guardian_id), guardian_id),
                        TOKEN_SCHEME,
                    ),
                )
                minted[guardian_id] = token
            for row in rows:
                if row["key_scheme"] == TOKEN_SCHEME:
                    continue
                private = (
                    bytes(row["private_key"])
                    if row["private_key"] is not None
                    else open_at_rest(bytes(row["private_key_sealed"]), self.master_key, row["id"])
                )
                token = new_token(row["id"])
                conn.execute(
                    """
                    UPDATE guardians
                    SET private_key = NULL, private_key_sealed = %s, key_scheme = %s
                    WHERE id = %s
                    """,
                    (
                        seal_at_rest(private, guardian_wrap_key(token, self.master_key, row["id"]), row["id"]),
                        TOKEN_SCHEME,
                        row["id"],
                    ),
                )
                minted[row["id"]] = token
        return minted

    def seal_legacy_keys(self) -> int:
        """Seal plaintext guardian keys left by an older build under the master key
        until provision() gives them a token; erase the plaintext."""
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT id, private_key FROM guardians WHERE private_key IS NOT NULL"
            ).fetchall()
            for row in rows:
                conn.execute(
                    """
                    UPDATE guardians SET private_key_sealed = %s, private_key = NULL, key_scheme = 'master'
                    WHERE id = %s
                    """,
                    (seal_at_rest(bytes(row["private_key"]), self.master_key, row["id"]), row["id"]),
                )
        return len(rows)

    def unprovisioned(self) -> list[str]:
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT id FROM guardians WHERE key_scheme <> %s ORDER BY id", (TOKEN_SCHEME,)
            ).fetchall()
        return [row["id"] for row in rows]

    def authenticate(self, token: str) -> tuple[str, bytes]:
        """Resolve a guardian token to (guardian id, private key). The AEAD tag is the check."""
        guardian_id, _, secret = (token or "").partition(".")
        if not guardian_id or not secret:
            raise HttpError(401, "guardian token required", "guardian_auth")
        with self.db.connection() as conn:
            row = conn.execute(
                "SELECT private_key_sealed, key_scheme FROM guardians WHERE id = %s AND active", (guardian_id,)
            ).fetchone()
        if row is None or row["key_scheme"] != TOKEN_SCHEME:
            raise HttpError(401, "unknown or unprovisioned guardian", "guardian_auth")
        try:
            key = open_at_rest(
                bytes(row["private_key_sealed"]),
                guardian_wrap_key(token, self.master_key, guardian_id),
                guardian_id,
            )
        except InvalidTag as error:
            raise HttpError(401, "guardian token rejected", "guardian_auth") from error
        return guardian_id, key

    def list_public(self) -> list[dict]:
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

    def tickets_for_holder(self, guardian_id: str, open_requests: dict[str, str]) -> list[dict]:
        """Unreleased tickets on still-open requests for DIDs this guardian holds a share of."""
        if not open_requests:
            return []
        with self.db.connection() as conn:
            rows = conn.execute(
                """
                SELECT t.*, coalesce(array_agg(a.guardian_id ORDER BY a.guardian_id)
                                     FILTER (WHERE a.guardian_id IS NOT NULL), '{}') AS approvals
                FROM share_tickets t
                JOIN guardian_envelopes e ON e.did_hash = t.did_hash AND e.guardian_id = %s
                LEFT JOIN share_ticket_approvals a ON a.ticket_id = t.id
                WHERE t.did_hash = ANY(%s) AND t.released_at IS NULL
                GROUP BY t.id
                ORDER BY t.created_at DESC
                """,
                (guardian_id, list(open_requests)),
            ).fetchall()
        return [row for row in rows if open_requests.get(row["did_hash"]) == row["request_id"]]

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

    def approve(self, ticket_id: str, guardian_id: str, private_key: bytes) -> list[str]:
        """The guardian's own key opens its box and rewraps it to the ticket key, now."""
        ticket = self.ticket(ticket_id)
        with self.db.connection() as conn:
            envelope = conn.execute(
                "SELECT ciphertext FROM guardian_envelopes WHERE did_hash = %s AND guardian_id = %s",
                (ticket["did_hash"], guardian_id),
            ).fetchone()
            if envelope is None:
                raise HttpError(400, f"{guardian_id} holds no share for this identity", "not_a_holder")
            plaintext = open_sealed(bytes(envelope["ciphertext"]), private_key)
            rewrapped = seal(plaintext, bytes(ticket["transport_public_key"]))
            conn.execute(
                """
                INSERT INTO share_ticket_approvals (ticket_id, guardian_id, rewrapped)
                VALUES (%s, %s, %s) ON CONFLICT (ticket_id, guardian_id) DO NOTHING
                """,
                (ticket_id, guardian_id, rewrapped),
            )
        return self.ticket(ticket_id)["approvals"]

    def release(self, ticket_id: str, threshold: int) -> dict:
        """Hand out k of the already-rewrapped shares, picked at random. No key is needed here."""
        ticket = self.ticket(ticket_id)
        with self.db.connection() as conn:
            rows = conn.execute(
                """
                SELECT a.guardian_id, a.rewrapped, g.label
                FROM share_ticket_approvals a
                JOIN guardians g ON g.id = a.guardian_id
                JOIN guardian_envelopes e ON e.did_hash = %s AND e.guardian_id = a.guardian_id
                WHERE a.ticket_id = %s AND a.rewrapped IS NOT NULL AND g.active
                """,
                (ticket["did_hash"], ticket_id),
            ).fetchall()
            if len(rows) < threshold:
                raise HttpError(
                    403,
                    f"{len(rows)} of {threshold} guardians have approved this ticket",
                    "awaiting_approval",
                )
            chosen = secrets.SystemRandom().sample(rows, threshold)
            wrapped = [
                {"guardianId": row["guardian_id"], "label": row["label"], "ciphertext": "0x" + bytes(row["rewrapped"]).hex()}
                for row in chosen
            ]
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
