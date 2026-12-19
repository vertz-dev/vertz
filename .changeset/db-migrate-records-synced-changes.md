---
'@vertz/db': patch
---

`migrateDev()` (`vertz db migrate`) no longer reports success when the migration fails: it throws `MigrationApplyError` when the history table or the statements fail, and writes the migration file, journal and snapshot only after the migration was applied and recorded. When `vertz dev` or `vertz db push` already added some of the changes to the development database, it runs the migration file's own statements, skipping only those that add a table, column, index or enum value the database already has, and records the file, so `vertz db status` and `vertz db deploy` agree afterwards. It never runs a statement the file doesn't contain, and it stops before running anything when the file renames a column whose new name already exists in the development database. New `generateMigrationStatements()` (internal) returns the file's statements with what each one creates.

`migrateDev()`, `migrateDeploy()` and `migrateStatus()` take the database dialect: on SQLite, migration files use SQLite types and defaults and the `_vertz_migrations` history is created and recorded (it used Postgres DDL before and was never written). `detectSchemaDrift()` matches tables and columns by their snake_case database names and compares types by what the migration generator creates for the dialect, so a database created from the schema no longer reports drift.
