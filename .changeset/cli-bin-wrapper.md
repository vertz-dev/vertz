---
'@vertz/cli': patch
---

The `vertz` bin is now a checked-in wrapper (`bin/vertz.js`) that loads `dist/vertz.js`, so package managers can link it on a fresh workspace install before the CLI is built.
