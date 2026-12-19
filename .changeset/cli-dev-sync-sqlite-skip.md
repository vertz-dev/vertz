---
'@vertz/cli': patch
---

The `vertz dev` schema sync and `vertz db push` on SQLite skip a new column SQLite can't add to an existing table (UNIQUE, a non-constant default such as `.default('now')` or `.autoUpdate()`, a foreign key with a non-NULL default, or NOT NULL without a default when the table has rows). They never rebuild a table or touch its rows: the rest of the schema change is synced, and the skipped column is reported once with the reason, what to declare instead and a link to the docs. A failure that repeats for the same schema is printed once, with the NOT NULL or UNIQUE hint that applies.
