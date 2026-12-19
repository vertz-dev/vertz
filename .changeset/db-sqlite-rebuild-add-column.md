---
'@vertz/db': patch
---

SQLite migrations can add the columns `ALTER TABLE ... ADD COLUMN` rejects: a column with a non-constant default (`.default('now')`, `.autoUpdate()`), a UNIQUE or primary-key column, a NOT NULL column without a default, or a column with a foreign key. The generated SQL rebuilds the table the standard SQLite way inside one transaction with foreign keys off: create the table with its full definition, copy the rows (new columns get their defaults), check that the row count matches and `foreign_key_check` is clean, drop the old table, rename, recreate the indexes. Any failure rolls the whole rebuild back. The local SQLite driver's `exec()` rolls back a transaction a failed script left open and turns foreign keys back on.
