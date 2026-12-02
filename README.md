# Ijele Shield — Parametric Weather & Crop Micro-Insurance on Stellar/Soroban

**Ijele Shield** is a full-stack parametric micro-insurance protocol on Stellar Soroban. Liquidity providers (LPs) deposit XLM into an underwriting pool to earn policy premiums, while farmers, logistics operators, and businesses purchase 100%-collateralized **Drought**, **Flood**, and **Heatwave** policies that auto-pay out using live **Open-Meteo** weather telemetry—with zero claims paperwork.

## Architecture

- **Smart Contract ([contracts/parametric-insurance/src/lib.rs](contracts/parametric-insurance/src/lib.rs))**:
  - **LP Underwriting Pool**: `deposit_liquidity` / `withdraw_liquidity` with proportional share accounting, `pending_premiums` isolation until policy resolution, and a solvency guard preventing withdrawal of locked collateral.
  - **100%-Collateralized Policies**: `purchase_policy` validates coordinates/thresholds, locks full coverage collateral in the pool, and collects a deterministic risk-weighted premium (`quote_premium`).
  - **Oracle Settlement**: `resolve_policy` verifies the authorized oracle signature and start/end window bounds, checks weather thresholds (`Drought` < threshold after window end; `Flood` / `Heatwave` > threshold immediately or `ExpiredNoClaim` after window end), releases pending premiums, and transfers the payout directly to the policyholder.
  - **Admin & Operational Controls**: `set_admin`, `set_oracle`, `set_paused`, `set_lead_time`, `upgrade`, and `get_active_policies` pagination.
- **Next.js Frontend (`web/`)**:
  - **Freighter Wallet Integration**: Connect wallet, detect network mismatches, view XLM/LP balances, sign Soroban transactions (including Freighter oracle settlement fallback), and link directly to Stellar Expert.
  - **Live & Historical Open-Meteo Telemetry**: `/api/weather` fetches live 7-day forecast previews for policy configuration and historical/observed weather strictly within `[start_ts, min(now, end_ts)]` for settlement.
  - **Verified Oracle Settlement (`/api/oracle`)**: Reads authoritative policy coordinates/triggers directly from Soroban (ignoring client-supplied values) and gates demo overrides behind `ALLOW_DEMO_ORACLE=true` on non-Mainnet networks.
  - **Automated Keeper (`/api/keeper`)**: Cron-friendly `GET`/`POST` endpoint (protected by `KEEPER_API_KEY`) that scans `get_active_policies` and settles expired or triggered policies automatically.

## Prerequisites

- Rust + `wasm32v1-none` target (`rustc 1.96+`)
- Stellar CLI (`stellar 28+`)
- Node.js 20+ & npm
- [Freighter Wallet](https://www.freighter.app/) browser extension (switched to **Testnet**)

## 1. Test & Build the Smart Contract

```bash
cargo test
stellar contract build
```

## 2. Deploy to Stellar Testnet (One Command)

```bash
chmod +x scripts/deploy-testnet.sh
./scripts/deploy-testnet.sh
```

This script generates & funds `ijele-admin` and `ijele-oracle` on Testnet, deploys the contract, initializes it with the native XLM Stellar Asset Contract, seeds 2,000 XLM of underwriting liquidity, and writes `web/.env.local`.

## 3. Run the Frontend

Copy [web/.env.example](web/.env.example) to `web/.env.local` if deploying manually, or let `./scripts/deploy-testnet.sh` generate it automatically.

```bash
cd web
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), connect Freighter on **Testnet**, and fund your wallet via Friendbot if needed.

## 4. Automated Keeper (Optional Cron)

Trigger `/api/keeper` periodically to settle expired or breached active policies on-chain:

```bash
curl -X POST http://localhost:3000/api/keeper \
  -H "Authorization: Bearer $KEEPER_API_KEY"
```
