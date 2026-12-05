# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: the **account owner**. One person holds one decentralized identity (DID) and signs in to several apps with it, no password. Their worst day is the day the phone (and with it the authentication key) is lost: they need to get the account back without any company resetting it for them.

Secondary: the **guardians**. Three to five people or devices the owner trusts; each holds one sealed share of the owner's recovery secret, does not know which share it is, and only acts when the owner calls and reads out a verification code. Guardians use their own view, separate from the owner's.

Context: a course prototype (IF4035 Blockchain, ITB, 2026/2027, area Digital Identity) that is demonstrated live to lecturers, but it is designed as the real product for the account owner, not as a teaching panel. (Confirmed by the owner, 2026-12-05.)

## Product Purpose

Decentralized account recovery with Shamir's Secret Sharing. The owner registers a DID; a separate recovery secret is split k-of-n and sealed per guardian; if the device is lost, k guardians approve a recovery ticket, the device reconstructs the secret locally, and the authentication key is rotated on chain. Success: the owner recovers without any party ever holding the whole secret, and the old key stops working in every app immediately.

## Positioning

No company can reset the account, and no single guardian, server, or chain record can recover it alone: only k of n guardians together with the owner's own device. Shares are assigned at random, so nobody (not even the network) knows who holds which share.

## Operating Context

- Owner flow: issue identity, sign in to two simulated apps (Portal Klinik, Pasar Digital) with the same DID, lose the device, open a recovery request (timelock 20 s in the demo), read a ticket code (XXXX-XXXX) to guardians over the phone, wait for k approvals, reconstruct and rotate, see the history on chain.
- Guardian flow: sign in with a personal token, type the code the owner reads out, approve only that ticket.
- Someone else may open a recovery request for the owner's DID; the owner cancels it with the auth key, or (without the device) through the guardians with the recovery key.
- Runs locally (Docker: 4 Besu QBFT validators, PostgreSQL, FastAPI, nginx). Demonstrated on a laptop screen.

## Capabilities and Constraints

- Everything secret happens in the browser; the server only relays transactions and moves ciphertext.
- UI language: Bahasa Indonesia; technical terms (DID, share, threshold, timelock, auth key, recovery key) stay as they are.
- Existing e2e browser test (apps/web/e2e/recovery.ui.mjs) drives the UI by visible labels and must keep passing.
- nginx CSP: self-hosted assets only (no external fonts or CDNs).
- Rate limits: 6 relayed tx/min and 30/hour per IP; guardian routes 60/min.

## Evidence on Hand

Real data from the running chain: DIDs, addresses, hashes, block numbers, events, measured latencies (login ~48 ms; initiate/execute ~2 s). No users, testimonials, or deployment claims exist; none may be invented.

## Product Principles

1. The owner always knows the state of their identity: key present or lost, recovery open or not, who has approved.
2. Secrets never appear; only their consequences do (counts, states, commitments).
3. Say less: one short sentence where an explanation is needed, the rest is state and action.
4. Guardians act only on what the owner reads to them.

## Accessibility & Inclusion

No product-specific requirement established; WCAG AA contrast and keyboard operability as the baseline.
