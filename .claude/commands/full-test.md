Run the full end-to-end validation suite to ensure nothing is broken across the entire project.

Execute the following steps in order, reporting results as you go:

## 1. Quality Gates (all packages)

Run from the repository root:
```
vtz install --frozen
node_modules/.bin/vtzx oxlint packages/ && node_modules/.bin/vtzx oxfmt --check packages/
node_modules/.bin/vtz ci build-typecheck --concurrency 2
node_modules/.bin/vtz ci test --concurrency 2
vtz test scripts/__tests__
```

Report: total tasks passed/total, any failures (note if pre-existing on main).

## 2. Integration Tests

Run from `packages/integration-tests`:
```
vtz test
```

Report: tests passed/total.

## 3. Rust Gates (if `native/` changed)

Run from `native/`:
```
cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test --all
```

Report: passed/failed.

## 4. Summary Table

After all steps, produce a summary table:

| Suite | Result | Notes |
|-------|--------|-------|
| Quality gates | X/Y passed | ... |
| Integration tests | X/Y passed | ... |
| Rust gates | pass/fail/skipped | ... |

Flag any failure that is NOT pre-existing on main as a blocker that must be fixed before merging.
