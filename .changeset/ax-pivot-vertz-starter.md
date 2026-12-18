---
'vertz': patch
'@vertz/create-vertz-app': patch
'create-vertz': patch
'@vertz/openapi': patch
'@vertz/cli': patch
---

Vertz now focuses on backends: the meta-package, the starter and the bins no longer depend on the UI framework or Bun.

- **`vertz`** — removed the UI, TUI and client subpaths: `vertz/ui`, `vertz/ui/components`, `vertz/ui-auth`, `vertz/ui-compiler`, `vertz/ui-primitives`, `vertz/ui-server`, `vertz/ui-server/build-plugin`, `vertz/tui` and `vertz/client`. The remaining subpaths are `vertz/server`, `vertz/db`, `vertz/schema`, `vertz/errors`, `vertz/fetch`, `vertz/cloudflare` and `vertz/testing`. Remove `"vertz/client"` from `compilerOptions.types` in your `tsconfig.json`.
- **`@vertz/create-vertz-app` / `create-vertz`** — the `todo-app`, `hello-world` and `landing-page` templates are replaced by a single API-only starter (`--template api`, the default). It scaffolds `src/server.ts` (default-exports `createServer({ entities, db })`), `src/main.ts` (a custom host that calls `listen()`), `src/schema.ts`, `src/db.ts`, `src/env.ts` and `src/entities/tasks.entity.ts` — no `.tsx`, no UI dependencies. Its dependencies are `vertz`, plus `@vertz/fetch` and `@vertz/schema`, which the generated SDK imports.
- **Bins run on Node** — `create-vertz-app`, `create-vertz` and `@vertz/openapi` are plain ESM with a `#!/usr/bin/env node` shebang; Bun is no longer required. `create-vertz --help`/`--version` and `@vertz/openapi --help` now print usage and exit 0. `create-vertz` declares `engines.node >= 22` like `create-vertz-app`, and the next steps printed by both bins and `vertz create` (and the scaffolded `CLAUDE.md` and API rules) use the package scripts — `npm install`, `npm run dev`, `npm run build`, `npm start`, `npm run codegen` — since `@vertz/cli` is a devDependency and a bare `vertz` is not on the PATH.
