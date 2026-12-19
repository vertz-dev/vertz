---
'@vertz/db': patch
---

SQLite migrations no longer try to add a column `ALTER TABLE ... ADD COLUMN` rejects. `migrateDev()` (`vertz db migrate`) on SQLite fails before it writes or applies anything when the schema adds a UNIQUE or primary-key column, a column with a non-constant default (`.default('now')`, `.autoUpdate()`) or a foreign-key column with a non-NULL default to an existing table. The error names each column, why SQLite can't add it and what to declare instead (for example a nullable column plus `d.index(column, { unique: true })`), and links to the SQLite limits in the migrations guide. A nullable foreign-key column is added in place with its `REFERENCES` clause. New internal helper `sqliteAddColumnLimit()`.
