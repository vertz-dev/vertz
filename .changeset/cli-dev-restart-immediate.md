---
'@vertz/cli': patch
---

`vertz dev` restarts the server at once even while a response is still streaming (an SSE stream or a long poll no longer holds the old server for 10 seconds). `vertz start` keeps its graceful shutdown, and a second Ctrl-C while it drains now exits immediately.
