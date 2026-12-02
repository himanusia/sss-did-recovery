"""The message a DID's auth key signs to (re)place its sealed share envelopes.

Mirrored byte for byte in apps/web/src/identity.ts (depositMessage). Signed as an
EIP-191 personal message, so any wallet can produce it.
"""

from __future__ import annotations

from eth_utils import keccak


def envelopes_hash(envelopes: list[dict]) -> str:
    lines = "\n".join(f"{item['guardianId']}:{item['ciphertext'].lower()}" for item in envelopes)
    return "0x" + keccak(text=lines).hex()


def deposit_message(chain_id: int, registry: str, did_hash: str, share_root: str, envelopes: list[dict]) -> str:
    return (
        "sss-did deposit v1\n"
        f"chain: {chain_id}\n"
        f"registry: {registry.lower()}\n"
        f"did: {did_hash.lower()}\n"
        f"root: {share_root.lower()}\n"
        f"envelopes: {envelopes_hash(envelopes)}"
    )
