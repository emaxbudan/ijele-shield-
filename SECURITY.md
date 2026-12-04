# Security Policy

## Project Status

Ijele Shield is currently deployed and tested on **Stellar Testnet**. Do not use this codebase in production on Stellar Mainnet without completing a formal security audit and addressing all open economic and oracle hardening items.

## In-Scope Components

- **Soroban Smart Contract**: `contracts/parametric-insurance/src/`
- **Oracle & Keeper API Routes**:
  - `web/src/app/api/oracle/route.ts`
  - `web/src/app/api/keeper/route.ts`
  - `web/src/app/api/weather/route.ts`
  - `web/src/lib/server-oracle.ts`
- **Deployment Scripts**: `scripts/deploy-testnet.sh`

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Instead, report them privately using GitHub Security Advisories:

- https://github.com/emaxbudan/ijele-shield-/security/advisories/new

Please include:
- A clear description of the vulnerability and affected files/functions
- Steps to reproduce or a proof-of-concept test
- Potential impact and any suggested remediation

We will acknowledge receipt within 72 hours and work with you on a coordinated fix before any public disclosure.
