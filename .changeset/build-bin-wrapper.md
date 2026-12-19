---
'@vertz/build': patch
---

The `vertz-build` bin is now `bin/vertz-build.js`, a checked-in entry that loads `dist/cli.js`. pnpm workspaces link a bin only if its file exists at install time, so a package that builds with `vertz-build` can now do so in a fresh clone, before `@vertz/build` itself is built.
