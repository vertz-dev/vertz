---
'@vertz/create-vertz-app': patch
---

The starter's `package.json` now lists `better-sqlite3`, the SQLite driver `src/db.ts` needs on Node (`@vertz/db` only declares it as an optional peer dependency), so `npm run dev` works right after `npm install`. Its `test` script runs Vitest (`vitest run --passWithNoTests`, with `vitest` as a devDependency) instead of the removed `vertz test` command and `@vertz/test` package, and the scaffolded `CLAUDE.md` names Node.js 22+ as the runtime.
