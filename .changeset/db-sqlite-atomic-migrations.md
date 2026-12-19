---
'@vertz/db': patch
---

SQLite migrations are atomic: the migration runner (`vertz db migrate`, `vertz db deploy`, `vertz db reset`) applies each migration file and its `_vertz_migrations` record in one transaction. A failing statement leaves nothing of the file behind and the migration unrecorded, so the fixed file deploys afterwards (before, statements before the failure stayed committed and every later deploy failed). Foreign keys are turned off around that transaction (SQLite ignores `PRAGMA foreign_keys` inside one), so a table rebuild doesn't delete or null the children of a dropped parent, and `PRAGMA foreign_key_check` must pass before the commit; the previous setting is restored afterwards. A SQLite migration file with its own `BEGIN`, `COMMIT`, `END` or `ROLLBACK` is rejected before anything runs. `createMigrationRunner({ transaction })` turns this off for connections that reject `BEGIN` (Cloudflare D1); `autoMigrate()` runs without it.
