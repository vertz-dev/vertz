---
'@vertz/cli': patch
---

`vertz db migrate` exits non-zero with the database error when the migration cannot be applied, instead of printing "Migration applied". After `vertz dev` (or `vertz db push`) added a column, `vertz db migrate` records the new migration without re-running it, and `vertz db status` / `vertz db deploy` agree. On SQLite, `vertz db migrate`, `status` and `deploy` now use SQLite SQL and record the migration history. `vertz db deploy`, `status`, `reset` and `baseline` errors now include the database's own message (e.g. `Failed to apply migration: 0002_x.sql: no such table: nope`). `vertz db migrate` and `vertz db deploy` print the warnings of an applied migration (a column whose development-database default differs from the file's, SQLite rows that already lacked their parent row) as `Warning: ...` lines.
