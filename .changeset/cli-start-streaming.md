---
'@vertz/cli': patch
---

`vertz start` serves the app through the `@vertz/core` Node adapter: request and response bodies stream instead of being buffered, and every `Set-Cookie` header reaches the client. `x-forwarded-host` / `x-forwarded-proto` still set the URL the app sees behind a proxy.
