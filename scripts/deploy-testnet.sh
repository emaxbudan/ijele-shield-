#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v stellar >/dev/null 2>&1; then
  echo "Error: stellar CLI is not installed." >&2
  exit 1
fi

echo "==> Ensuring Testnet identities (ijele-admin, ijele-oracle)..."
if ! stellar keys address ijele-admin >/dev/null 2>&1; then
  stellar keys generate ijele-admin --network testnet --fund
else
  stellar keys fund ijele-admin --network testnet || true
fi

if ! stellar keys address ijele-oracle >/dev/null 2>&1; then
  stellar keys generate ijele-oracle --network testnet --fund
else
  stellar keys fund ijele-oracle --network testnet || true
fi

ADMIN_ADDR="$(stellar keys address ijele-admin)"
ORACLE_ADDR="$(stellar keys address ijele-oracle)"
ORACLE_SECRET="$(stellar keys secret ijele-oracle)"

echo "Admin:  $ADMIN_ADDR"
echo "Oracle: $ORACLE_ADDR"

echo "==> Building Soroban contract WASM..."
stellar contract build

WASM_PATH="$ROOT_DIR/target/wasm32v1-none/release/parametric_insurance.wasm"
if [ ! -f "$WASM_PATH" ]; then
  echo "Error: WASM not found at $WASM_PATH" >&2
  exit 1
fi

echo "==> Resolving Testnet native XLM Stellar Asset Contract..."
TOKEN_ID="$(stellar contract id asset --asset native --network testnet)"
echo "Token ID (XLM SAC): $TOKEN_ID"

echo "==> Deploying parametric-insurance contract to Testnet..."
CONTRACT_ID="$(stellar contract deploy \
  --wasm "$WASM_PATH" \
  --source ijele-admin \
  --network testnet)"
echo "Contract ID: $CONTRACT_ID"

echo "==> Initializing contract..."
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source ijele-admin \
  --network testnet \
  -- \
  initialize \
  --admin "$ADMIN_ADDR" \
  --oracle "$ORACLE_ADDR" \
  --token "$TOKEN_ID"

echo "==> Seeding initial underwriting liquidity (2,000 XLM = 20000000000 stroops)..."
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source ijele-admin \
  --network testnet \
  -- \
  deposit_liquidity \
  --provider "$ADMIN_ADDR" \
  --amount 20000000000

KEEPER_KEY="$(openssl rand -hex 24 2>/dev/null || echo "ijele-testnet-keeper-key")"
ENV_FILE="$ROOT_DIR/web/.env.local"
cat > "$ENV_FILE" <<EOF
NEXT_PUBLIC_STELLAR_NETWORK=TESTNET
NEXT_PUBLIC_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_CONTRACT_ID=$CONTRACT_ID
NEXT_PUBLIC_TOKEN_ID=$TOKEN_ID
NEXT_PUBLIC_TOKEN_SYMBOL=XLM
ORACLE_SECRET_KEY=$ORACLE_SECRET
ALLOW_DEMO_ORACLE=true
KEEPER_API_KEY=$KEEPER_KEY
EOF

echo ""
echo "✅ Deployment complete! Wrote $ENV_FILE"
echo "   Contract ID: $CONTRACT_ID"
echo "   Token ID:    $TOKEN_ID"
echo "   Run 'cd web && npm run dev' to launch the UI."
