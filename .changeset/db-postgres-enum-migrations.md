---
'@vertz/db': patch
---

Postgres enum migrations: a new table with a new enum column no longer emits `CREATE TYPE` twice (the migration failed with `type "…" already exists`). Enum types and added values are emitted before the tables and columns that use them, `CREATE TYPE` is skipped when the type already exists, and new values use `ALTER TYPE … ADD VALUE IF NOT EXISTS`. A camelCase enum name (`d.enum('taskStatus', …)`) gets its column typed as `"task_status"` instead of `TEXT`.
