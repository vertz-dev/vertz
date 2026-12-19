---
'@vertz/core': patch
---

`app.listen()` no longer has a vtz server adapter: the vtz runtime is gone, so a `__vtz_runtime` global is ignored and `listen()` serves with Bun's adapter on Bun and the `node:http` adapter everywhere else. The `__vtz_runtime` / `__vtz_http` global type declarations are removed.
