# Ijele Shield — Parametric Weather & Crop Micro-Insurance on Stellar/Soroban

**Ijele Shield** is a full-stack parametric micro-insurance protocol on Stellar Soroban. Liquidity providers (LPs) deposit XLM into an underwriting pool to earn policy premiums, while farmers, logistics operators, and businesses purchase 100%-collateralized **Drought**, **Flood**, and **Heatwave** policies that auto-pay out using live **Open-Meteo** weather telemetry—with zero claims paperwork.

## Architecture

- **Smart Contract ([contracts/parametric-insurance/src/lib.rs](contracts/parametric-insurance/src/lib.rs))**:
  - **LP Underwriting Pool**: `deposit_liquidity` / `withdraw_liquidity` with proportional share accounting and a solvency guard preventing withdrawal of locked collateral.
  - **100%-Collateralized Policies**: `purchase_policy` locks full coverage collateral in the pool and collects a deterministic risk-weighted premium (`quote_premium`).
  - **Oracle Settlement**: `resolve_policy` verifies the authorized oracle signature, checks weather thresholds (`Drought` < threshold after window end; `Flood` / `Heatwave` > threshold immediately or `ExpiredNoClaim` after window end), and transfers the payout directly to the policyholder.
- **Next.js Frontend (`web/`)**:
  - **Freighter Wallet Integration**: Connect wallet, view XLM/LP balances, sign Soroban transactions, and link directly to Stellar Expert.
  - **Live Open-Meteo Telemetry**: `/api/weather` fetches real-time and 7-day forecast precipitation/temperature for any region preset or custom coordinates.
  - **One-Click Testnet Oracle (`/api/oracle`)**: Resolves active policies against live Open-Meteo data (with an optional Testnet demo override for testing instant payouts).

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

```bash
cd web
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), connect Freighter on **Testnet**, and fund your wallet via Friendbot if needed.
