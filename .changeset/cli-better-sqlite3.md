---
'@vertz/cli': patch
'@vertz/db': patch
---

`vertz db` commands on SQLite now run on Node with `better-sqlite3`, an optional peer dependency (`npm install better-sqlite3`). `@vertz/cli` no longer depends on `@vertz/sqlite` and no longer needs the vtz runtime for SQLite. `better-sqlite3` is loaded only when a command opens a SQLite database, so Postgres and Cloudflare projects don't need it; when it is missing, the command fails with an error that says how to install it.

Local SQLite now runs every statement of a multi-statement migration. Before, vtz's SQLite ran only the first statement of a migration file, and `better-sqlite3` rejected the file outright.
