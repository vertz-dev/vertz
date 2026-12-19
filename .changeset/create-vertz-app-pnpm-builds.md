---
'@vertz/create-vertz-app': patch
---

The starter's `package.json` allows the `better-sqlite3` and `esbuild` install scripts under pnpm 10 (`pnpm.onlyBuiltDependencies`), so a project installed with pnpm gets a working SQLite driver.
