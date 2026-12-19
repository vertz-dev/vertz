---
'@vertz/cli': patch
---

The `vertz dev` schema sync (and `vertz db push`) on Postgres creates tables with enum columns (it failed on every restart with `type "…" already exists`), finds camelCase enum types in the database, and adds new enum values to an existing type. On both dialects it now also creates new indexes declared on existing columns.
