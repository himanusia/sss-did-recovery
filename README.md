# SSS / DID — decentralized account recovery

Prototype for **IF4035 Blockchain, Semester 1 2026/2027 — area Digital Identity**.

> Implementasi Pemulihan Akun Terdesentralisasi pada Sistem Autentikasi Lintas Platform
> Menggunakan Shamir's Secret Sharing

A user holds one DID. Login is a signed challenge, not a password. The signing key can be
lost without losing the identity: a **separate recovery secret** is split with Shamir's
Secret Sharing across guardians, sealed per guardian, and any `k` of `n` shares reconstruct
it **on the user's device**. The chain stores only public keys, a Merkle root of the share
commitments and an audit trail — never a share or a secret.

## Stack (matches the specification)

| Layer | Specification | Implementation |
| --- | --- | --- |
| Blockchain | Hyperledger Besu, PoA, private network | **QBFT, 4 validators**, `chainId 1337`, 2 s blocks (`infra/besu`) |
| Smart contract | Solidity | `DIDRegistry.sol`, Solidity 0.8.24, no external calls |
| Backend | Go or Python (TBD) | **Python 3.12 / FastAPI**, `services/api` |
| Frontend | ReactJS | React 19 + Vite, `apps/web` |
| Ethereum wallet | MetaMask | EIP-1193 browser integration for DID signatures and relayed transactions |
| Off-chain database | PostgreSQL | sessions, challenges, sealed share mailboxes, relay locks |
| Deployment | Docker | `docker-compose.yml` (4 Besu nodes, Postgres, API, nginx console) |

## What actually works

- **Identity registration** — use an account from MetaMask or generate a demo key in the
  browser. The server relays the signed registration so the user needs no gas.
- **Cross-platform login** — the same DID authenticates against two simulated apps. Each
  challenge is single-use, expiring and bound to app id + chain + registry address
  (EIP-712), so a signature for one app fails in the other.
- **Randomised share distribution** — `k`-of-`n` split over the secp256k1 scalar field, one
  envelope per guardian, each sealed with X25519 + HKDF-SHA256 + ChaCha20-Poly1305. The
  device shuffles the assignment, sends only ciphertext, and keeps no share afterwards.
- **Recovery** — permissionless request + timelock + expiry window. The recovering device
  opens a *share ticket* bound to its ephemeral transport key and reads its verification
  code to the guardians out of band; once `k` guardians approve it in the guardian console,
  the network picks `k` of them at random and rewraps their shares to that key. The device
  verifies every share against the on-chain root, reconstructs the secret locally, proves
  possession by signing, and rotates the key on-chain. The old key stops working
  immediately, including sessions it already opened.
- **Key hygiene** — voluntary auth-key rotation (signed by the current auth key) and
  permanent deactivation (signed by the recovery key, so a stolen device cannot burn the DID).
- **Audit** — every registration, request, cancellation, execution and rotation is read
  back from contract events.

Everything above is exercised by tests and by an end-to-end script against the real Besu
network, not a Hardhat in-process chain.

## Screens

The console is built around one working figure: the Shamir polynomial. The secret is f(0),
every guardian's share is a point on the curve, and the screens drive it: with fewer than k
points many curves still fit, with k points there is exactly one.

| Start: issue an identity, pick k of n | Identity |
| --- | --- |
| ![Start](docs/screenshots/00-start.png) | ![Identity](docs/screenshots/01-identity.png) |

| Authentication at two apps | Recovery in progress: the code read to the guardians |
| --- | --- |
| ![Authentication](docs/screenshots/02-auth.png) | ![Recovery pending](docs/screenshots/07-recovery-pending.png) |

| Guardian console | Someone else's request, cleared with the recovery key |
| --- | --- |
| ![Guardian](docs/screenshots/05-guardian.png) | ![Foreign request](docs/screenshots/06-foreign-request.png) |

| Recovery result | Audit trail |
| --- | --- |
| ![Recovery](docs/screenshots/03-recovery.png) | ![Audit](docs/screenshots/04-audit.png) |

Screenshots come from the browser test (`scripts/stack.sh screenshots`), so they always show
the current build.

## Quickstart

Requirements: Docker, Node 20+, [uv](https://docs.astral.sh/uv/).

```bash
scripts/stack.sh boot        # generate network (first run) + Postgres + deploy + guardian tokens + API + console
open http://127.0.0.1:8080   # console (nginx, proxies /api to the API container)
scripts/stack.sh demo        # 10-step end-to-end story against the running API
```

The first `boot` creates three machine-local secrets, all gitignored: `infra/besu/networkFiles/`
(validator keys + genesis), `.env` (relayer key, bootnodes, `GUARDIAN_MASTER_KEY`, contract
address) and `.guardian-tokens` (one token per guardian, mode 600). To play the guardians in the
console, sign in on the **Guardian** tab with each guardian's token from `.guardian-tokens`.

```bash
# upgrading a machine that ran an older build (committed network files, shared keys):
scripts/stack.sh reset && scripts/stack.sh boot   # wipes chain + database volumes
```

`stack.sh` is the only entry point you need:

| Command | Effect |
| --- | --- |
| `boot` | start 4 Besu validators + Postgres, deploy the registry, run API and console in Docker |
| `dev` | start network + database only, then run API/web from source |
| `deploy` | (re)deploy the registry on the running network and write `.env` |
| `demo` | run `services/api/scripts/e2e_demo.py` against `API_URL` (default `:8788`) |
| `test` | 13 crypto tests, 18 contract tests, 52 API tests |
| `down` / `reset` | stop containers / wipe volumes, generated network, `.env` and guardian tokens |
| `generate` | new validator keys, relayer key and genesis (after `reset`; `boot` does it on first run) |
| `provision` | mint tokens for guardians that have none, merged into `.guardian-tokens` |
| `ui` | browser test of the whole story against the running stack (Playwright, ~2 min) |
| `screenshots` | the same run, rewriting `docs/screenshots/` |

Running from source instead of Docker:

```bash
scripts/stack.sh dev
cd services/api && uv sync && set -a && . ../../.env && set +a
DATABASE_URL=postgresql://sss:sss@127.0.0.1:5433/sss uv run python -m app.provision > ../../.guardian-tokens  # once
uv run python -m app.main
npm run dev:web              # http://127.0.0.1:5173, proxies /api to :8788
```

### MetaMask on the local Besu network

1. In the MetaMask browser extension, add a custom network with RPC URL
   `http://127.0.0.1:8545`, chain ID `1337`, and currency symbol `ETH`.
2. In **Identitas**, choose **MetaMask** as the authentication signer and create the
   DID. Connect the account and approve the registration and share-deposit signatures.
   The relayer sends the registry transaction and pays gas.
3. In **Aplikasi**, select either application and approve its EIP-712 login request.
   Keep the DID's registered account selected in MetaMask when signing.
4. To rotate voluntarily, select a different account in MetaMask and choose
   **Pilih akun MetaMask baru**. Switch back to the registered account in MetaMask
   and confirm **Rotasi auth key**. Afterward, select the new account to log in.
5. To recover through guardians, select **MetaMask** and a different account before
   opening the recovery request. At execution, approve the new account's share
   deposit signature. The reconstructed recovery key independently authorizes the
   on-chain rotation. If deposit fails after confirmation, retry from **Identitas**.

The browser-local demo signer is also available. The wallet variant of the browser
test uses a simulated EIP-1193 provider with real signatures. Set
`SSS_UI_SIGNER=metamask` when running `scripts/stack.sh ui`.

## The chain

`infra/besu/config/qbft-config.json` is the input for Besu's own
`operator generate-blockchain-config`, so the genesis (including the QBFT `extraData`
validator list) is produced by the client rather than hand-assembled. `scripts/besu-network.sh`
runs it per machine and the output (`infra/besu/networkFiles/`) is never committed.

| Property | Value |
| --- | --- |
| Consensus | QBFT, 4 validators, tolerates 1 faulty node |
| chainId / networkId | 1337 |
| Block period | 2 s |
| Timelock (`recoveryDelay`) | 20 s in the demo, constructor argument |
| Relayer | fresh key per machine (in `.env`), the only account funded in the genesis |
| Keys | generated locally; no key in the repository |

Regenerating the network (`scripts/stack.sh generate`) changes the validator set, the
genesis, the bootnode list and the relayer key together; existing volumes become unreadable,
so run `scripts/stack.sh reset` first.

## Tests

```bash
scripts/stack.sh test
```

| Suite | Tests | What it covers |
| --- | --- | --- |
| `@sss/crypto` (vitest) | 13 | split/combine, k−1 insufficiency, tampered shares, commitments, DID helpers |
| `@sss/contracts` (hardhat) | 18 | signed registration, rotation, timelock, replay, wrong signer, cancellation |
| `services/api` (pytest + PostgreSQL) | 52 | SSS, sealing, HTTP contract, challenge/app binding, expiry, replay, recovery wiring, guardian deposit/collect rules |
| e2e (`scripts/stack.sh demo`) | 10 steps | register → distribute → 2 logins → cross-app rejection → loss → 3-of-5 rewrap → rotate → old key dead → audit |

The API suite needs the database: `docker compose up -d postgres` (part of `stack.sh boot`).

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | chain, registry, relayer, apps, TTLs |
| `GET` | `/api/guardians` | guardian ids, labels and X25519 public keys |
| `POST` | `/api/identity/prepare` | digest the device must sign to register |
| `POST` | `/api/identity/register` | relay a signed registration |
| `GET` | `/api/did/:did` | resolve document + pending recovery |
| `POST` | `/api/shares/deposit` | store one sealed envelope per guardian (signed by the current auth key) |
| `GET` | `/api/shares/:did` | how many sealed envelopes are stored for a DID |
| `POST` | `/api/recovery/tickets` | bind a transport key to the open request; returns the verification code |
| `GET` | `/api/recovery/tickets/:id` | approvals so far, ready or not |
| `POST` | `/api/recovery/tickets/:id/shares` | after k approvals: k random approving guardians rewrap to the ticket key |
| `GET` | `/api/guardian/tickets` | a guardian's open tickets (its own `X-Guardian-Token`) |
| `POST` | `/api/guardian/tickets/:id/approve` | the guardian unseals its key with its token and rewraps its share to the ticket |
| `POST` | `/api/identity/rotate/prepare`, `/api/identity/rotate` | voluntary auth-key rotation |
| `POST` | `/api/identity/deactivate/prepare`, `/api/identity/deactivate` | revoke the DID (recovery key) |
| `POST` | `/api/auth/challenge` | issue a one-shot EIP-712 challenge |
| `POST` | `/api/auth/verify` | verify signature, issue session |
| `GET` | `/api/auth/session` | check a session against the current key |
| `POST` | `/api/auth/logout` | drop the session |
| `POST` | `/api/recovery/initiate` | open a recovery request |
| `POST` | `/api/recovery/prepare` | digest for the rotation signature |
| `POST` | `/api/recovery/execute` | relay the rotation |
| `POST` | `/api/recovery/cancel/prepare` | digest for cancellation (auth key or recovery key may sign) |
| `POST` | `/api/recovery/cancel` | relay the cancellation |
| `GET` | `/api/audit/:did` | decoded on-chain events |

Errors are always `{error, code}`; contract rejections surface as `400 contract_rejected`.

## Data model

On chain (`DIDRegistry.sol`):

| Field | Size | Why |
| --- | --- | --- |
| `authKey` | 20 B | verifies logins on every app |
| `recoveryKey` | 20 B | address derived from the recovery secret |
| `shareRoot` | 32 B | Merkle root of share commitments |
| `threshold`, `shareCount` | 2 B | committed share policy |
| `version`, timestamps, active | ~13 B | rotation and lifecycle |

Off chain (PostgreSQL, `services/api/migrations/`):

| Table | Purpose |
| --- | --- |
| `guardians` | demo guardian services: label, X25519 public key, private key sealed under the guardian's own token (+ `GUARDIAN_MASTER_KEY` pepper) |
| `guardian_envelopes` | sealed share ciphertext per (DID, guardian) — opaque to the server |
| `challenges` | single-use EIP-712 challenges with expiry |
| `sessions` | bearer sessions, so a second API instance agrees |
| `share_tickets`, `share_ticket_approvals` | transport key + code per recovery ticket; each approval holds that guardian's share rewrapped to the ticket key |
| `relay_locks` | one relayer transaction per DID across API instances |

## Measured (local machine, Besu QBFT + PostgreSQL, 2026-12-02)

Client crypto, 500 iterations (`npm run bench -w @sss/crypto`):

| Operation | 2-of-3 | 3-of-5 | 4-of-7 |
| --- | --- | --- | --- |
| split | 0.012 ms | 0.017 ms | 0.017 ms |
| reconstruct (combine) | 0.047 ms | 0.287 ms | 0.548 ms |
| commitment root | 0.076 ms | 0.116 ms | 0.160 ms |
| proof verify / share | 0.032 ms | 0.044 ms | 0.045 ms |

Against the running stack (`cd services/api && uv run python scripts/measure.py`):

| Step | Median |
| --- | --- |
| login round trip (30 runs, p95 64 ms) | 48 ms |
| guardian approval (unseal key + rewrap share) | 24 ms |
| release k shares / reconstruct on device | 26 ms / 1.1 ms |
| `initiateRecovery` / `executeRecovery`, relayed and confirmed | 1.96 s / 2.06 s |

Gas: register 123,745 · initiateRecovery 142,834 · executeRecovery 69,371 ·
cancelRecovery 39,616 · rotateAuthKey 44,154. Authentication never waits for a transaction
(target 3 s); full numbers and method in [`docs/evaluation.md`](docs/evaluation.md#3-experiment-e2--timing).

## Mapping to the specification

Full FR/NFR matrix with implementation evidence: [`docs/evaluation.md`](docs/evaluation.md).
Design rationale: [`docs/decisions.md`](docs/decisions.md). Architecture and threat model:
[`docs/architecture.md`](docs/architecture.md).

- **FR-01..FR-10** identity, keys, DID resolution, login, signature verification,
  cross-platform use, rejection of invalid/expired/replayed auth, logout.
- **FR-11..FR-20** separate recovery secret, SSS split, sealed distribution to guardians,
  recovery request, local reconstruction, proof of possession, rotation, revocation of the
  old key, cross-app consistency, on-chain audit.
- **NFR-01..NFR-20** no plaintext secrets server-side or on-chain, client-side operations,
  one-shot nonces, domain binding, threshold enforcement, sub-second client crypto,
  minimal on-chain data, single-execution guard, clear errors, audit trail.

## Not in this prototype

- **Guardian transport is simulated in-process.** Guardians run next to the API so the whole
  story is reproducible on one machine. Envelopes are genuinely sealed (the server cannot
  open them), but real deployment needs a guardian service per holder with its own key store
  and delivery channel.
- **No independent smart-contract audit.** The contract is small and unaudited; OWASP
  mitigations applied are listed in `docs/evaluation.md`.
- **TLS is not terminated by the API.** The nginx container can front it; the demo runs HTTP
  on localhost, so NFR-05 stays partial.
- **W3C DID document serialisation and a universal resolver** — `did:sss` is a prototype
  method; resolution is a single `eth_call`.
- **Rate limiting, monitoring, share refresh, guardian revocation, social consensus** — out of
  scope for one semester prototype.
- **No retry queue for relayer outages** (NFR-15 partial): the client can retry, and the
  `relay_locks` table prevents duplicate recovery transactions.

## Repository layout

```
infra/besu/               QBFT genesis config (network files are generated locally, gitignored)
packages/crypto           Shamir, commitments, DID helpers, share envelopes (+ bench)
packages/contracts        DIDRegistry.sol, Hardhat tests, deploy script (network: besu)
services/api              Python FastAPI backend, PostgreSQL migrations, pytest suite
services/api/demo_client  device-side reference client used by tests and the e2e demo
apps/web                  React console (identity, auth, recovery, audit) + nginx image
scripts/stack.sh          the only entry point: boot, dev, deploy, demo, test, reset
docs/                     architecture, decisions, evaluation, report, screenshots
```

## License

Course prototype. Contract and code are MIT-licensed for review purposes.
