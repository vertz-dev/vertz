/**
 * Type-level tests for createHandler config.
 * Checked by `tsc --noEmit`, not by runtime tests.
 */

import { createHandler } from '../src/handler.js';

declare const app: (env: unknown) => import('@vertz/core').AppBuilder;

// ─── Valid usage ─────────────────────────────────────────────

// Minimal config — apiPrefix defaults to the app's prefix or '/api', securityHeaders to true
createHandler({ app });

// Config with explicit apiPrefix and securityHeaders
createHandler({ app, apiPrefix: '/api', securityHeaders: false });

// ─── Invalid usage ───────────────────────────────────────────

// @ts-expect-error — SSR was removed; `ssr` is not a config option
createHandler({ app, ssr: (request: Request) => Promise.resolve(new Response(request.url)) });

// @ts-expect-error — apiPrefix must be a string
createHandler({ app, apiPrefix: 42 });
