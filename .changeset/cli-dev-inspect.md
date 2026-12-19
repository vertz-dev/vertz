---
'@vertz/cli': patch
---

`vertz dev --inspect[=[host:]port]` runs the Node server process under the inspector (default `127.0.0.1:9229`). Each restarted server process reopens it on the same address. In a Cloudflare project, `vertz dev` says to use wrangler's own inspector instead.
