---
'@vertz/server': patch
---

`@vertz/server`: the SSR session resolver is removed. `auth.resolveSessionForSSR()` is gone from `AuthInstance` (self-hosted and cloud mode), and the standalone `resolveSessionForSSR()` export with its `ResolveSessionForSSRConfig` / `SSRSessionResult` types is removed. Cloud mode no longer builds a JWKS client at startup; `auth.middleware()` in cloud mode still throws, now pointing at the cloud proxy's `/api/auth/*` routes. `createCloudJWTVerifier()` and `createJWKSClient()` stay exported.
