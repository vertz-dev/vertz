---
'@vertz/core': patch
---

`app.listen()` now works on Node: it falls back to a `node:http` adapter that streams request and response bodies and sends each `Set-Cookie` header separately.
