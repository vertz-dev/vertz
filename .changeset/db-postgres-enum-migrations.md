---
'@vertz/db': patch
---

Postgres enum migrations: a new table with a new enum column no longer emits `CREATE TYPE` twice (the migration failed with `type "…" already exists`). Enum types and added values are emitted before the tables and columns that use them, `CREATE TYPE` is skipped when the type already exists, and new values use `ALTER TYPE … ADD VALUE IF NOT EXISTS`. A camelCase enum name (`d.enum('taskStatus', …)`) gets its column typed as `"task_status"` instead of `TEXT`. A value added to an existing type can be used in the same migration (for example as a new column's default): `ADD VALUE` statements come first in the file, and the runner and `push()` send each one on its own, so it is committed before the rest of the migration uses it (it failed with `unsafe use of new value`).
