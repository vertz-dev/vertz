---
'@vertz/db': patch
---

Local SQLite driver: `query()` runs exactly one statement again and rejects a multi-statement script with an error that points to the new `exec()`; migrations run through `sqliteMigrationQueryFn()`, which sends a param-less script to `exec()`. `$N` placeholders inside backtick or bracket identifiers are no longer treated as placeholders, and passing more params than the `$N` placeholders use is rejected like positional binding.
