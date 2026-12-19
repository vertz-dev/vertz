---
'@vertz/cli': patch
---

`vertz db push` compares the schema with the live database instead of `migrations/_snapshot.json`, so it no longer fails with "table already exists" on a database the app or `vertz dev` created. Like the `vertz dev` sync, it adds missing tables and columns, never drops anything, and warns about columns the schema no longer declares.
