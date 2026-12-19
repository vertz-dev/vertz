---
'@vertz/cli': patch
---

`vertz db` commands on Postgres no longer print server notices (such as `relation "_vertz_migrations" already exists, skipping`) as raw objects.
