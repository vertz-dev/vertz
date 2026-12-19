---
'@vertz/cli': patch
---

`vertz dev` reads `.env`, `.env.development`, `.env.local` and `.env.development.local` in that order, so local files override the shared ones (the shell environment still wins), and bundles the server to `.vertz/dev/server.mjs` so a project without `"type": "module"` loads it on any Node 22.
