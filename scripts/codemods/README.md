# Codemods

## `vertz-test-to-vitest.mjs`

Moves test files from `@vertz/test` (the vtz runner) to Vitest. Run it on one package at a time:

```bash
node scripts/codemods/vertz-test-to-vitest.mjs packages/<pkg> --dry-run   # report only
node scripts/codemods/vertz-test-to-vitest.mjs packages/<pkg>             # write
```

It parses each file with the TypeScript compiler API (`typescript` must resolve from the repo
root) and edits by text offset, so formatting and comments outside the edits stay as they were.
Running it again on a migrated package changes nothing. Run `oxfmt` on the package afterwards.

**Rewrites:** `'@vertz/test'` → `'vitest'`; `mock(…)` / `mock<T>(…)` → `vi.fn(…)`;
`mock.module` / `mock.restore()` → `vi.mock` / `vi.restoreAllMocks()`; `spyOn(` → `vi.spyOn(`;
`type MockFunction<F>` → `type Mock<F>` (`MockFunction<A, R>` → `Mock<(...args: A) => R>`);
test globals vtz injected without an import (`vi`, `spyOn`, `describe`, …) get imported, but
only where the name is not a local binding; consts that a `vi.mock` factory reads get wrapped in
`vi.hoisted(() => …)` when their initializer needs nothing but Vitest; `expect(x).toBeFunction()`
/ `toBeString()` (and similar jest-extended matchers) → `toBeTypeOf('function')` etc.;
`import.meta.dir` / `import.meta.path` → `import.meta.dirname` / `import.meta.filename`.

**Flags** (printed as `path:line: [kind] reason`, exit code still 0): `Bun.*`, `bun:*` imports,
`__vtz_*`, `skipIf`/`runIf` gated on Bun/vtz detection, arrow-function mock implementations
that look like they are called with `new` (Vitest 4 rejects them), `vi.mock` factories that read
imports or non-hoistable module state, `vi.mock` inside a block, `import.meta.file`/`main`,
`mock.restore()` (vtz also cleared call history; `vi.restoreAllMocks()` does not, so add
`vi.clearAllMocks()` in `beforeEach` where assertions read mock calls),
matchers it cannot rewrite, and `@vertz/test` imports it cannot map. With `--dry-run` the line
numbers refer to the file on disk; after a write they refer to the rewritten file.

**Not handled:** `toEqual` on arrays that carry extra properties (Vitest compares them, Bun did
not), vtz-only tests such as `vertz/__tests__/node-http.test.ts`, timing differences, and the
per-package `vitest.config.ts` / `package.json` / tsconfig `types` changes.

Tests: `node --test 'scripts/codemods/__tests__/*.test.mjs'`
