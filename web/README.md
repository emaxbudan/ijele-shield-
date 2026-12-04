# Ijele Shield Web Frontend

Next.js 16 frontend and server-side Open-Meteo oracle/keeper API routes for **Ijele Shield**.

For full architecture, contract deployment, and project setup instructions, see [the root README](../README.md).

## Environment Configuration

Copy `.env.example` to `.env.local` (or run `../scripts/deploy-testnet.sh` from the repository root to generate it automatically):

```bash
cp .env.example .env.local
```

Key variables:
- `NEXT_PUBLIC_STELLAR_NETWORK` (`TESTNET` or `PUBLIC`)
- `NEXT_PUBLIC_SOROBAN_RPC_URL`
- `NEXT_PUBLIC_CONTRACT_ID` & `NEXT_PUBLIC_TOKEN_ID`
- `ORACLE_SECRET_KEY`, `ALLOW_DEMO_ORACLE`, and `KEEPER_API_KEY` (server-only; never prefix with `NEXT_PUBLIC_`)

## Scripts

```bash
npm install
npm run dev       # Start local dev server at http://localhost:3000
npm run lint      # Run ESLint
npx tsc --noEmit  # Run TypeScript typechecking
npm test          # Run unit tests
npm run build     # Build production bundle
```
