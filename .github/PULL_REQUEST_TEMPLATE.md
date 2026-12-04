## Summary

<!-- Describe what this PR changes and why. -->

## Related Issue

<!-- Link any related issue, e.g. Closes #123 -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Smart contract change
- [ ] Frontend / API change
- [ ] Documentation / CI

## Verification Checklist

### Smart Contract (`contracts/parametric-insurance/`)
- [ ] `cargo fmt --all -- --check` passes
- [ ] `cargo test` passes
- [ ] `cargo clippy --all-targets -- -D warnings` passes
- [ ] `cargo build --target wasm32v1-none --release` succeeds

### Frontend & API (`web/`)
- [ ] `npm run lint` passes
- [ ] `npx tsc --noEmit` passes
- [ ] `npm test` passes
- [ ] `npm run build` succeeds

### Security Impact
- [ ] Checked for auth, solvency, oracle, or secret-exposure implications (or N/A)
