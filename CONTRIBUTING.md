# Contributing to Ijele Shield

Thank you for your interest in contributing to **Ijele Shield**!

## Prerequisites

- **Rust** `1.96.0` (pinned via `rust-toolchain.toml`) with `rustfmt`, `clippy`, and the `wasm32v1-none` target
- **Stellar CLI** (`stellar` v28+) for contract builds and Testnet deployments
- **Node.js** `24` (pinned via `.nvmrc`) and `npm`

## Local Setup

1. Clone the repository and install frontend dependencies:

   ```bash
   cd web
   npm ci
   cp .env.example .env.local
   ```

2. Run the Soroban contract tests and build:

   ```bash
   cargo test
   cargo build --target wasm32v1-none --release
   ```

3. Run the Next.js development server:

   ```bash
   cd web
   npm run dev
   ```

## Required Checks Before Opening a PR

### Smart Contract (`contracts/parametric-insurance/`)

```bash
cargo fmt --all -- --check
cargo test
cargo clippy --all-targets -- -D warnings
cargo build --target wasm32v1-none --release
```

### Frontend & API (`web/`)

```bash
cd web
npm run lint
npx next typegen && npx tsc --noEmit
npm test
npm run build
```

## Branch & Commit Conventions

- Create a descriptive branch from `main` (e.g., `fix/keeper-pagination`, `feat/drought-min-duration`).
- Use clear, scoped commit messages (Conventional Commits style preferred, e.g., `fix(contract): ...`, `feat(web): ...`, `docs: ...`).
- Keep PRs focused on a single concern and include tests for any behavioral changes.
- Complete the PR template checklist before requesting review.

## Security Issues

**Do not open a public issue or PR for security vulnerabilities.** Please follow the responsible disclosure process in [SECURITY.md](SECURITY.md).
