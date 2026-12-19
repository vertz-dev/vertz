---
'@vertz/db': patch
---

SQLite on Node now uses `better-sqlite3` (an optional peer dependency: `npm install better-sqlite3`). `@vertz/db` no longer depends on `@vertz/sqlite`.

Local SQLite now binds `$1, $2, …` placeholders correctly. `db.query(sql\`…\`)` and the auth stores emit them; before, `better-sqlite3` rejected every such statement with "Too many parameter values were provided", so for example auth sign-up on SQLite returned 500. Each `$N` binds the Nth value, so repeated and out-of-order placeholders work. Statements that return no rows (DDL, writes without `RETURNING`) also work through `query()` now and return `[]`, instead of failing with "This statement does not return data".
