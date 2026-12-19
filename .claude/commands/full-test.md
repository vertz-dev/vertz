Run the full end-to-end validation suite to ensure nothing is broken across the entire project.

Execute the following steps in order, reporting results as you go:

## 1. Quality Gates (all packages)

Run from the repository root:

```
pnpm install --frozen-lockfile
pnpm exec oxlint packages/ && pnpm exec oxfmt --check packages/
pnpm turbo run build typecheck --concurrency 2
pnpm turbo run test --concurrency 2
pnpm run test:repo && pnpm run test:codemods
```

Report: total tasks passed/total, any failures (note if pre-existing on main).

## 2. Integration Tests

Run from the repository root:

```
pnpm --filter @vertz/integration-tests test
pnpm --filter @vertz/cli test:integration
```

`@vertz/cli`'s `test:integration` runs the local-only `*.local.ts` tests (real `vertz dev` / `vertz start` processes) against the built CLI, so it needs step 1's build.

Report: tests passed/total for each.

## 3. Summary Table

After all steps, produce a summary table:

| Suite             | Result     | Notes |
| ----------------- | ---------- | ----- |
| Quality gates     | X/Y passed | ...   |
| Integration tests | X/Y passed | ...   |
| CLI local tests   | X/Y passed | ...   |

Flag any failure that is NOT pre-existing on main as a blocker that must be fixed before merging.
