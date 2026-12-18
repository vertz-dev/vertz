---
'@vertz/cloudflare': patch
'@vertz/cli': patch
'@vertz/server': patch
'@vertz/core': patch
---

Vertz now builds and serves APIs only.

`@vertz/cloudflare`: `createHandler()` serves the API. The config form keeps `app`, `apiPrefix` and `securityHeaders`; the `ssr`, `cache` (ISR), `beforeRender` and `imageOptimizer` options are removed, and non-API paths return a 404 JSON response. Both forms use the app's `requestHandler` when it has one, so a `createServer({ auth })` app served with `createHandler(app)` answers `/api/auth/*`. The default Content-Security-Policy is now `default-src 'none'; frame-ancestors 'none'`. The `@vertz/cloudflare/tpr` and `@vertz/cloudflare/image` entry points, the ISR cache helpers (`lookupCache`, `storeCache`, `normalizeCacheKey`, `injectNonce`, `stripNonce`), `generateHTMLTemplate` and `generateNonce` are removed, along with the optional `@vertz/ui-server` peer dependency.

`@vertz/cli`: the `vertz docs` commands are removed, and the package no longer re-exports `@vertz/tui` components. `vertz build`, `vertz start` and `vertz preview` handle the API only: they use `src/server.ts` (or `src/api/server.ts`) as the entry (`src/app.ts` is not detected) and fail with a clear error when the project has UI entries (`src/app.tsx`, `src/entry-server.ts`, `src/entry-client.ts`). The UI build, SSR/AOT serving and static file serving are removed, `vertz dev` no longer runs a UI build stage, and `vertz build --target cloudflare` no longer emits `[assets]` or SSR settings. `vertz start` and `vertz preview` serve the app's `requestHandler` when present (auth routes included) and call the app's `initialize()` (which creates the auth tables) once before serving; a failing `initialize()` stops the server with the cause. They build the request URL from the `Host` header (and the first `x-forwarded-proto` value) instead of the bind address, so auth's CSRF Origin check accepts same-origin requests, keep every `Set-Cookie` header of a response, stream response bodies, and drop the connection when a body fails after the headers were sent. The generated Cloudflare worker entry imports from `vertz/cloudflare` (or `@vertz/cloudflare` when the project depends on the scoped packages but not on `vertz`), the bundle keeps Node built-ins external, and the generated `wrangler.toml` sets `compatibility_flags = ["nodejs_compat"]`.

`@vertz/server`: entity, service and agent routes now log unexpected errors with their real cause (`[vertz] Unexpected error ...`), including non-Error values such as a `{ code, message }` database error; in dev mode the response carries that message instead of "non-Error value thrown". `vertz start` and `vertz preview` log handler errors and answer a generic `Internal Server Error` instead of echoing the error message.

`@vertz/core` / `@vertz/server`: the `basePath` option is removed from `createApp()` / `createServer()` config (`AppConfig`). It was never read — routes are always served under `apiPrefix` (default `/api`). Remove `basePath` from your config; use `apiPrefix` to change the prefix.
