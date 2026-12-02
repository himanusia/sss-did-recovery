#!/usr/bin/env bash
# Boots the private QBFT network, PostgreSQL, deploys the registry and runs the API + console.
#
#   scripts/stack.sh boot     # network + database + contract + api + web (docker)
#   scripts/stack.sh dev      # network + database, then run API/web from source
#   scripts/stack.sh deploy   # (re)deploy the registry on the running network
#   scripts/stack.sh demo     # run the end-to-end story against the running API
#   scripts/stack.sh test     # contract, crypto and API suites
#   scripts/stack.sh down     # stop containers, keep volumes
#   scripts/stack.sh reset    # stop containers, delete volumes and generated keys
#   scripts/stack.sh generate # new validator keys, relayer key and genesis (after reset)
#   scripts/stack.sh provision # mint tokens for guardians that have none (→ .guardian-tokens)
#   scripts/stack.sh ui       # browser run of the full story against the running stack
#   scripts/stack.sh screenshots # same run, refreshing docs/screenshots
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DELAY="${RECOVERY_DELAY_SECONDS:-20}"
WINDOW="${RECOVERY_WINDOW_SECONDS:-600}"
# Load a previous deployment (if any) so compose interpolation always resolves.
if [ -f "$ROOT/.env" ]; then set -a; . "$ROOT/.env"; set +a; fi
RPC="${RPC_URL:-http://127.0.0.1:8545}"
API="${API_URL:-http://127.0.0.1:8788}"

compose() { docker compose -f "$ROOT/docker-compose.yml" "$@"; }

# Replace (or add) KEY=VALUE in .env without touching the other lines.
set_env() {
  local key="$1" value="$2" file="$ROOT/.env"
  touch "$file"
  { grep -v "^$key=" "$file" || true; printf '%s=%s\n' "$key" "$value"; } >"$file.tmp"
  mv "$file.tmp" "$file"
  chmod 600 "$file"
}

# Machine-local secrets, all gitignored: .env holds the guardian master key
# (a pepper), the relayer key and the bootnode list; .guardian-tokens holds one
# token per guardian and is never handed to the API.
ensure_secrets() {
  touch "$ROOT/.env"
  chmod 600 "$ROOT/.env"
  grep -q '^GUARDIAN_MASTER_KEY=' "$ROOT/.env" || set_env GUARDIAN_MASTER_KEY "$(openssl rand -hex 32)"
  if [ ! -f "$ROOT/infra/besu/networkFiles/genesis.json" ]; then
    echo "no local QBFT network yet: generating validator keys, relayer key and genesis"
    bash "$ROOT/scripts/besu-network.sh"
  elif [ ! -d "$ROOT/infra/besu/networkFiles/nodes" ] || ! grep -q '^BESU_BOOTNODES=' "$ROOT/.env"; then
    echo "infra/besu/networkFiles uses the old committed layout; run scripts/stack.sh reset, then boot" >&2
    exit 1
  fi
  set -a; . "$ROOT/.env"; set +a
}

# Mint tokens for guardians that have none and merge them into .guardian-tokens.
provision() {
  local out file="$ROOT/.guardian-tokens"
  compose build api >/dev/null
  out="$(compose run --rm --no-deps -T api python -m app.provision)"
  touch "$file"
  chmod 600 "$file"
  node -e '
    const fs = require("node:fs");
    const [file, minted] = process.argv.slice(1);
    const current = fs.readFileSync(file, "utf8").trim();
    const merged = { ...(current ? JSON.parse(current) : {}), ...JSON.parse(minted) };
    fs.writeFileSync(file, JSON.stringify(merged, null, 2) + "\n");
    const added = Object.keys(JSON.parse(minted));
    console.log(added.length ? "guardian tokens minted: " + added.join(", ") + " (in .guardian-tokens)" : "guardians already provisioned");
  ' "$file" "$out"
}

rpc_up() {
  curl -sf -m 2 -X POST -H 'content-type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$RPC" >/dev/null
}

wait_rpc() {
  for _ in $(seq 1 120); do
    if rpc_up; then return 0; fi
    sleep 1
  done
  echo "QBFT network did not answer on $RPC" >&2
  compose logs --tail 40 besu1 >&2 || true
  exit 1
}

wait_api() {
  for _ in $(seq 1 90); do
    if curl -sf -m 2 "$API/api/health" >/dev/null; then return 0; fi
    sleep 1
  done
  echo "API did not answer on $API" >&2
  compose logs --tail 40 api >&2 || true
  exit 1
}

chain_only() {
  compose up -d --wait postgres besu1 besu2 besu3 besu4 >/dev/null
  wait_rpc
  echo "QBFT: chainId $(curl -s -X POST -H 'content-type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$RPC" | sed 's/.*"result":"//;s/".*//') (4 validators)"
}

deploy() {
  local out address
  out="$(cd "$ROOT/packages/contracts" && RECOVERY_DELAY_SECONDS="$DELAY" RECOVERY_WINDOW_SECONDS="$WINDOW" \
    npx hardhat run scripts/deploy.ts --network besu | tail -n 1)"
  address="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).address)' "$out")"
  set_env CONTRACT_ADDRESS "$address"
  set_env REGISTRY_DEPLOY_BLOCK "$(node -e 'process.stdout.write(String(JSON.parse(process.argv[1]).deployBlock))' "$out")"
  set_env RECOVERY_DELAY_SECONDS "$DELAY"
  set_env RECOVERY_WINDOW_SECONDS "$WINDOW"
  echo "registry deployed at $address (timelock ${DELAY}s, window ${WINDOW}s)"
}

case "${1:-boot}" in
  boot)
    ensure_secrets
    chain_only
    deploy
    set -a; . "$ROOT/.env"; set +a
    provision
    compose up -d --build api web >/dev/null
    wait_api
    echo "console  http://127.0.0.1:8080  (guardian tokens: .guardian-tokens, one per guardian)"
    echo "api      $API/api/health"
    ;;
  dev)
    ensure_secrets
    chain_only
    grep -q '^CONTRACT_ADDRESS=' "$ROOT/.env" || deploy
    set -a; . "$ROOT/.env"; set +a
    echo "provision once: (cd services/api && set -a && . ../../.env && set +a && DATABASE_URL=postgresql://sss:sss@127.0.0.1:5433/sss uv run python -m app.provision)"
    echo "start the API:  (cd services/api && set -a && . ../../.env && set +a && uv run python -m app.main)"
    echo "start the web:  npm run dev:web"
    ;;
  deploy)
    ensure_secrets
    wait_rpc
    deploy
    ;;
  demo)
    (cd "$ROOT/services/api" && API_URL="$API" uv run python scripts/e2e_demo.py)
    ;;
  test)
    (cd "$ROOT" && npm run test -w @sss/crypto && npm run test -w @sss/contracts)
    (cd "$ROOT/services/api" && uv run pytest)
    ;;
  down)
    BESU_BOOTNODES="${BESU_BOOTNODES:-none}" RELAYER_PRIVATE_KEY="${RELAYER_PRIVATE_KEY:-none}" \
      GUARDIAN_MASTER_KEY="${GUARDIAN_MASTER_KEY:-none}" compose down
    ;;
  reset)
    BESU_BOOTNODES="${BESU_BOOTNODES:-none}" RELAYER_PRIVATE_KEY="${RELAYER_PRIVATE_KEY:-none}" \
      GUARDIAN_MASTER_KEY="${GUARDIAN_MASTER_KEY:-none}" compose down -v
    rm -rf "$ROOT/infra/besu/networkFiles" "$ROOT/infra/besu/networkFiles-private" "$ROOT/.env" "$ROOT/.guardian-tokens"
    echo "volumes, generated network, .env and guardian tokens removed; 'scripts/stack.sh boot' starts fresh"
    ;;
  generate)
    bash "$ROOT/scripts/besu-network.sh"
    ;;
  ui|screenshots)
    (cd "$ROOT" && npx -w @sss/web playwright install chromium >/dev/null)
    if [ "$1" = screenshots ]; then
      (cd "$ROOT" && SHOTS="$ROOT/docs/screenshots" npm run -s e2e:ui -w @sss/web)
    else
      (cd "$ROOT" && npm run -s e2e:ui -w @sss/web)
    fi
    ;;
  provision)
    ensure_secrets
    compose up -d --wait postgres >/dev/null
    provision
    ;;
  *)
    echo "usage: $0 {boot|dev|deploy|demo|test|down|reset|generate|provision|ui|screenshots}" >&2
    exit 1
    ;;
esac
