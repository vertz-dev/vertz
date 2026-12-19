---
'@vertz/db': patch
---

SQLite: timestamps written by a `.default('now')` or `.autoUpdate()` default (`datetime('now')`, UTC text without a zone) are read as UTC. Before, they were read as local time and came back shifted by the process time zone's offset.
