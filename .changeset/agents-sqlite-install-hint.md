---
'@vertz/agents': patch
---

`sqliteStore()` throws `SqliteDriverUnavailableError`, with an `npm install better-sqlite3` hint, when better-sqlite3 is not installed, instead of a bare "Cannot find module".
