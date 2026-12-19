---
'@vertz/cli': patch
'@vertz/db': patch
'@vertz/create-vertz-app': patch
---

`vertz dev` keeps the database schema in sync again. On Node, before every server (re)start, it compares the schema from the `db` export in `vertz.config.ts` with the live database (SQLite or Postgres) and adds the tables and columns it lacks, so a new field works without `vertz db push`. It never drops, renames, alters or rebuilds anything: a removed column stays with its data and is reported once, and a column that `vertz db migrate` will generate as a rename (judged against `migrations/_snapshot.json`) is not added under its new name, so the migration renames it with its data. A sync that times out (10 s) is never run twice at once: the next save waits for it or skips. It does not write `migrations/_snapshot.json`, so `vertz db migrate` still sees every change. In a Cloudflare project the local D1 database is not synced; `vertz dev` prints how to apply changes with wrangler.

The pipeline's unused `db-sync` stage (and `autoSyncDb`) is removed. `push()` in `@vertz/db` takes an optional `dialect`, and `vertz db push` now generates SQLite SQL for SQLite databases. The starter's `vertz.config.ts` gets a `db` export pointing at `.vertz/data/app.db`.
