---
'@vertz/db': patch
---

`migrateDev()` (`vertz db migrate`) no longer reports success when the migration fails: it throws `MigrationApplyError` when the history table or the statements fail, and writes the migration file, journal and snapshot only after the migration was applied and recorded. When `vertz dev` or `vertz db push` already added some of the changes to the development database, it runs only what the database still lacks and records the new file, so `vertz db status` and `vertz db deploy` agree afterwards.

`migrateDev()`, `migrateDeploy()` and `migrateStatus()` take the database dialect: on SQLite, migration files use SQLite types and defaults and the `_vertz_migrations` history is created and recorded (it used Postgres DDL before and was never written). `detectSchemaDrift()` matches tables and columns by their snake_case database names and compares types by what the migration generator creates for the dialect, so a database created from the schema no longer reports drift.
