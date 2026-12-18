---
'@vertz/cloudflare': patch
'@vertz/cli': patch
---

Vertz now builds and serves APIs only.

`@vertz/cloudflare`: `createHandler()` serves the API. The config form keeps `app`, `apiPrefix` and `securityHeaders`; the `ssr`, `cache` (ISR), `beforeRender` and `imageOptimizer` options are removed, and non-API paths return a 404 JSON response. The default Content-Security-Policy is now `default-src 'none'; frame-ancestors 'none'`. The `@vertz/cloudflare/tpr` and `@vertz/cloudflare/image` entry points, the ISR cache helpers (`lookupCache`, `storeCache`, `normalizeCacheKey`, `injectNonce`, `stripNonce`), `generateHTMLTemplate` and `generateNonce` are removed, along with the optional `@vertz/ui-server` peer dependency.

`@vertz/cli`: the `vertz docs` commands are removed, and the package no longer re-exports `@vertz/tui` components. `vertz build`, `vertz start` and `vertz preview` handle the API only: they use `src/server.ts` (or `src/api/server.ts`) as the entry (`src/app.ts` is not detected) and fail with a clear error when the project has UI entries (`src/app.tsx`, `src/entry-server.ts`, `src/entry-client.ts`). The UI build, SSR/AOT serving and static file serving are removed, `vertz dev` no longer runs a UI build stage, and `vertz build --target cloudflare` no longer emits `[assets]` or SSR settings.
