-- Guardian custody hardening (audit 2026-12).
--  * guardian private keys are sealed at rest with GUARDIAN_MASTER_KEY; the
--    plaintext column is emptied at startup and kept only for migration.
--  * shares leave a mailbox only through a ticket: a recovering device binds a
--    transport key to an open on-chain request, and at least k guardians must
--    approve that ticket after checking its verification code with the owner.

ALTER TABLE guardians ADD COLUMN IF NOT EXISTS private_key_sealed bytea;
ALTER TABLE guardians ALTER COLUMN private_key DROP NOT NULL;

DROP TABLE IF EXISTS share_requests;

CREATE TABLE IF NOT EXISTS share_tickets (
    id                    text PRIMARY KEY,          -- 32 hex chars
    did_hash              text NOT NULL,
    request_id            text NOT NULL,             -- on-chain recovery request
    transport_public_key  bytea NOT NULL,            -- X25519, 32 bytes
    code                  text NOT NULL,             -- read aloud to guardians
    created_at            timestamptz NOT NULL DEFAULT now(),
    released_at           timestamptz,
    released_guardians    text[]
);
CREATE INDEX IF NOT EXISTS share_tickets_request_idx ON share_tickets (did_hash, request_id);

CREATE TABLE IF NOT EXISTS share_ticket_approvals (
    ticket_id     text NOT NULL REFERENCES share_tickets (id) ON DELETE CASCADE,
    guardian_id   text NOT NULL REFERENCES guardians (id),
    approved_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ticket_id, guardian_id)
);
