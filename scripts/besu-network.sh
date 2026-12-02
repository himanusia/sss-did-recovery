#!/usr/bin/env bash
# Generates a private QBFT network for this machine: validator node keys, a
# relayer key, and a genesis that funds only that relayer. Nothing here is
# committed: infra/besu/networkFiles/ is gitignored and the relayer key and
# bootnode list go to .env (also gitignored).
#
# Regenerating rotates every validator identity and the genesis, so existing
# chain volumes become unusable: run scripts/stack.sh reset first.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="$ROOT/infra/besu/networkFiles"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ -d "$TARGET" ]; then
  echo "$TARGET already exists; delete it (scripts/stack.sh reset) before regenerating" >&2
  exit 1
fi

# Relayer: a fresh key that only this machine knows, funded in genesis. The
# contract never trusts msg.sender, so the relayer pays gas and nothing more.
RELAYER="$(cd "$ROOT" && node -e '
const { Wallet } = require("ethers");
const w = Wallet.createRandom();
process.stdout.write(JSON.stringify({ key: w.privateKey, address: w.address }));
')"
RELAYER_KEY="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).key)' "$RELAYER")"
RELAYER_ADDRESS="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).address)' "$RELAYER")"

node - "$ROOT/infra/besu/config/qbft-config.json" "$WORK/qbft-config.json" "$RELAYER_ADDRESS" <<'NODE'
const fs = require('node:fs');
const [source, target, relayer] = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(source, 'utf8'));
config.genesis.alloc = { [relayer]: { balance: '0x200000000000000000000000000000000' } };
fs.writeFileSync(target, JSON.stringify(config, null, 2));
NODE

TAG="${BESU_TAG:-25.9.0}"
docker run --rm \
  -v "$WORK:/work" \
  "hyperledger/besu:$TAG" \
  operator generate-blockchain-config \
  --config-file=/work/qbft-config.json \
  --to=/work/out \
  --private-key-file-name=key >"$WORK/generate.log" 2>&1 || true
# Besu 25.x writes the files and then exits 1 with "Output directory already
# exists"; success is judged by what it wrote.
if [ ! -f "$WORK/out/genesis.json" ] || [ "$(ls "$WORK/out/keys" | wc -l | tr -d ' ')" -lt 4 ]; then
  cat "$WORK/generate.log" >&2
  exit 1
fi

# Stable layout for docker-compose: nodes/1..4/key in validator-address order,
# node N listens on 172.28.0.(10+N).
mkdir -p "$TARGET/nodes"
cp "$WORK/out/genesis.json" "$TARGET/genesis.json"
BOOTNODES=""
INDEX=0
for dir in $(ls "$WORK/out/keys" | sort); do
  INDEX=$((INDEX + 1))
  mkdir -p "$TARGET/nodes/$INDEX"
  cp "$WORK/out/keys/$dir/key" "$WORK/out/keys/$dir/key.pub" "$TARGET/nodes/$INDEX/"
  PUB="$(tr -d '\n' <"$WORK/out/keys/$dir/key.pub" | sed 's/^0x//')"
  BOOTNODES="${BOOTNODES:+$BOOTNODES,}enode://$PUB@172.28.0.$((10 + INDEX)):30303"
done

set_env() {
  local key="$1" value="$2" file="$ROOT/.env"
  touch "$file"
  { grep -v "^$key=" "$file" || true; printf '%s=%s\n' "$key" "$value"; } >"$file.tmp"
  mv "$file.tmp" "$file"
  chmod 600 "$file"
}
set_env RELAYER_PRIVATE_KEY "$RELAYER_KEY"
set_env BESU_BOOTNODES "$BOOTNODES"

echo "generated $INDEX validators and a genesis funding relayer $RELAYER_ADDRESS"
