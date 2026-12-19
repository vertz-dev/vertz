---
'@vertz/cli': patch
---

`detectRuntime()` no longer returns `'vtz'` (the `Runtime` type is now `'bun' | 'node'`), and `vertz.config.ts` is always loaded through jiti — the vtz runtime it special-cased is gone.
