---
'@vertz/db': patch
---

Postgres: a column added to an existing table with a `d.ref.one()` relation now gets its foreign key (`ADD COLUMN … REFERENCES …`) in migrations, `vertz db push` and the `vertz dev` sync. Before, the column was added without the constraint.
