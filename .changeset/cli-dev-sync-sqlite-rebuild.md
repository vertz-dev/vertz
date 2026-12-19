---
'@vertz/cli': patch
---

The `vertz dev` schema sync and `vertz db push` on SQLite add `createdAt: d.timestamp().default('now')`, `.autoUpdate()`, UNIQUE and foreign-key columns to tables that already have rows (the table is rebuilt with its rows copied). If the table still has columns the schema no longer declares, the sync does not rebuild it (that would drop their data) and says which columns to drop first. A failure that repeats for the same schema is printed once, and failures name the hint that applies (NOT NULL, UNIQUE).
