---
'@vertz/core': patch
---

The Node adapter behind `app.listen()` and `vertz start`:

- answers a response whose body fails before its first byte with a clean 500, without the failed response's headers;
- keeps a keep-alive connection usable when the handler ignores the request body (a small remainder is drained, a large or unknown-length one closes the connection after the response);
- gives a request without body headers a `null` body, and aborts `request.signal` when the client disconnects;
- logs server errors after `listen()` instead of crashing;
- closes gracefully: `close()` stops accepting connections, lets in-flight responses finish and cuts what is left after 10 seconds (`createNodeAdapter({ closeTimeout })`).
