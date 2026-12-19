---
'@vertz/agents': patch
---

`sqliteStore()` now runs on Node with `better-sqlite3`, an optional peer dependency (`npm install better-sqlite3`). `@vertz/agents` no longer depends on `@vertz/sqlite`. `better-sqlite3` is loaded only when `sqliteStore()` is called, so bundles that only use `d1Store()` or `memoryStore()` (e.g. on Cloudflare Workers) do not pull it in.
