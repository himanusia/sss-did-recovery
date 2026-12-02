-- Per-guardian credentials (audit follow-up, 2026-12).
-- key_scheme 'token': private_key_sealed is sealed under a key derived from the
-- guardian's own token (never stored) and GUARDIAN_MASTER_KEY. 'master' marks
-- keys from older builds that still wait for scripts/stack.sh to provision.
-- An approval stores the guardian's share already rewrapped to the ticket key,
-- so releasing shares needs no guardian key at all.

ALTER TABLE guardians ADD COLUMN IF NOT EXISTS key_scheme text NOT NULL DEFAULT 'master';
ALTER TABLE share_ticket_approvals ADD COLUMN IF NOT EXISTS rewrapped bytea;
