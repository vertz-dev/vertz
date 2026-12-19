---
'@vertz/db': patch
---

SQLite migrations are atomic: the migration runner (`vertz db migrate`, `vertz db deploy`, `vertz db reset`) applies each migration file and its `_vertz_migrations` record in one transaction. A failing statement leaves nothing of the file behind and the migration unrecorded, so the fixed file deploys afterwards (before, statements before the failure stayed committed and every later deploy failed). `createMigrationRunner({ transaction })` turns this off for connections that reject `BEGIN` (Cloudflare D1); `autoMigrate()` runs without it.
