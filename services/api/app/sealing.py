"""Sealed share envelopes (X25519 + HKDF-SHA256 + ChaCha20-Poly1305).

Wire format, versioned so a future scheme can be added without ambiguity:

    b"SD1" | ephemeral_public_key (32) | nonce (12) | ciphertext+tag

The same construction is implemented in the browser (apps/web/src/sealing.ts),
so a share sealed by the device can only be opened by the guardian it was
addressed to, and a rewrapped share can only be opened by the recovering device.
Guardian private keys are sealed at rest under a key derived from that
guardian's own token plus GUARDIAN_MASTER_KEY (guardian_wrap_key). The API never
stores a token, so it can open a guardian's box only during the request in
which that guardian presents its token to approve a ticket.
"""

from __future__ import annotations

import hashlib
import os

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

PREFIX = b"SD1"
AAD_TAG = b"sss-did/sealed/v1"
INFO = b"sss-did sealed share v1"


def _derive(shared: bytes, ephemeral_public: bytes, recipient_public: bytes) -> bytes:
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=ephemeral_public + recipient_public,
        info=INFO,
    ).derive(shared)


def generate_keypair() -> tuple[bytes, bytes]:
    private = X25519PrivateKey.generate()
    return (
        private.private_bytes_raw(),
        private.public_key().public_bytes_raw(),
    )


def public_key_of(private_bytes: bytes) -> bytes:
    return X25519PrivateKey.from_private_bytes(private_bytes).public_key().public_bytes_raw()


def seal(plaintext: bytes, recipient_public: bytes) -> bytes:
    if len(recipient_public) != 32:
        raise ValueError("recipient public key must be 32 bytes")
    ephemeral = X25519PrivateKey.generate()
    ephemeral_public = ephemeral.public_key().public_bytes_raw()
    shared = ephemeral.exchange(X25519PublicKey.from_public_bytes(recipient_public))
    key = _derive(shared, ephemeral_public, recipient_public)
    nonce = os.urandom(12)
    aad = AAD_TAG + ephemeral_public + recipient_public
    ciphertext = ChaCha20Poly1305(key).encrypt(nonce, plaintext, aad)
    return PREFIX + ephemeral_public + nonce + ciphertext


VAULT_TAG = b"sss-did/guardian-key/v1"
CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"  # Crockford base32


def parse_master_key(value: str) -> bytes:
    raw = bytes.fromhex(value.removeprefix("0x"))
    if len(raw) != 32:
        raise ValueError("GUARDIAN_MASTER_KEY must be 32 bytes of hex")
    return raw


GUARDIAN_INFO = b"sss-did/guardian-key/v2|"


def guardian_wrap_key(token: str, master_key: bytes, guardian_id: str) -> bytes:
    """Key that seals one guardian's private key: needs that guardian's token
    (held only by the guardian) and the deployment master key (a pepper, so a
    leaked token alone opens nothing either)."""
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=master_key,
        info=GUARDIAN_INFO + guardian_id.encode(),
    ).derive(token.encode())


def seal_at_rest(private_bytes: bytes, master_key: bytes, guardian_id: str) -> bytes:
    """Seal a guardian private key for storage; the guardian id is bound as AAD."""
    nonce = os.urandom(12)
    return nonce + ChaCha20Poly1305(master_key).encrypt(nonce, private_bytes, VAULT_TAG + guardian_id.encode())


def open_at_rest(blob: bytes, master_key: bytes, guardian_id: str) -> bytes:
    return ChaCha20Poly1305(master_key).decrypt(blob[:12], blob[12:], VAULT_TAG + guardian_id.encode())


def ticket_code(did_hash: str, request_id: str, transport_public: bytes) -> str:
    """40-bit verification code the owner reads to each guardian (XXXX-XXXX).

    Mirrors apps/web/src/sealing.ts ticketCode. 40 bits keeps grinding a
    transport key that collides with someone else's code out of reach.
    """
    material = f"sss-did/ticket/v1|{did_hash.lower()}|{request_id}|{transport_public.hex()}".encode()
    value = int.from_bytes(hashlib.sha256(material).digest()[:5], "big")
    chars = [CODE_ALPHABET[(value >> shift) & 31] for shift in range(35, -1, -5)]
    return "".join(chars[:4]) + "-" + "".join(chars[4:])


def open_sealed(blob: bytes, private_bytes: bytes) -> bytes:
    if not blob.startswith(PREFIX):
        raise ValueError("not a sealed envelope")
    body = blob[len(PREFIX) :]
    if len(body) < 32 + 12 + 16:
        raise ValueError("sealed envelope is truncated")
    ephemeral_public = body[:32]
    nonce = body[32:44]
    ciphertext = body[44:]
    private = X25519PrivateKey.from_private_bytes(private_bytes)
    recipient_public = private.public_key().public_bytes_raw()
    shared = private.exchange(X25519PublicKey.from_public_bytes(ephemeral_public))
    key = _derive(shared, ephemeral_public, recipient_public)
    aad = AAD_TAG + ephemeral_public + recipient_public
    return ChaCha20Poly1305(key).decrypt(nonce, ciphertext, aad)
