import type { AppBuilder } from '@vertz/core';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CloudflareHandlerOptions {
  /**
   * API path prefix to strip from request pathname before forwarding.
   * @default undefined (no stripping)
   */
  apiPrefix?: string;
}

/**
 * Config form for createHandler.
 *
 * Supports lazy app initialization (for D1 and other Worker bindings) and
 * automatic security headers.
 */
export interface CloudflareHandlerConfig {
  /**
   * Factory that creates the AppBuilder. Receives the Worker env bindings.
   * Called once on first request, then cached for the lifetime of the isolate.
   */
  app: (env: unknown) => AppBuilder;

  /**
   * API path prefix. Requests matching this prefix go to the app handler;
   * every other path returns a 404 JSON response.
   * When omitted, reads `app.apiPrefix` at runtime, falling back to `'/api'`.
   * An empty string routes every request to the app handler.
   *
   * @default '/api'
   */
  apiPrefix?: string;

  /** When true (default), adds standard security headers to all responses. */
  securityHeaders?: boolean;
}

/** Worker module shape returned by createHandler. */
export interface CloudflareWorkerModule {
  fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response>;
}

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function stripApiPrefix(request: Request, apiPrefix: string): Request {
  const url = new URL(request.url);
  if (url.pathname.startsWith(apiPrefix)) {
    url.pathname = url.pathname.slice(apiPrefix.length) || '/';
    return new Request(url.toString(), request);
  }
  return request;
}

/**
 * Auto-detect requestHandler on ServerInstance (includes auth routing).
 * Falls back to handler for plain AppBuilder.
 */
function getApiHandler(app: AppBuilder): (request: Request) => Promise<Response> {
  if (
    'requestHandler' in app &&
    typeof (app as Record<string, unknown>).requestHandler === 'function'
  ) {
    return (app as Record<string, unknown>).requestHandler as (req: Request) => Promise<Response>;
  }
  return app.handler;
}

/** How long a pending `app.initialize()` may run before it is abandoned and retried. */
export const INIT_TIMEOUT_MS = 30_000;

type Initializer = (app: AppBuilder, ctx?: ExecutionContext) => Promise<void>;

/**
 * Run `app.initialize()` (createServer({ auth }) creates its auth tables there) once per
 * isolate, before the first request is handled. Concurrent first requests share the
 * pending call. The request that starts it hands it to `ctx.waitUntil()`, so cancelling
 * that request does not strand the others. A call that fails, or is still pending after
 * `INIT_TIMEOUT_MS`, is not cached: its waiters get the error and the next request retries.
 */
function createInitializer(): Initializer {
  let pending: Promise<void> | null = null;
  let done = false;

  function start(initialize: () => Promise<void>, app: AppBuilder): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`app.initialize() timed out after ${INIT_TIMEOUT_MS}ms`)),
        INIT_TIMEOUT_MS,
      );
    });
    const attempt: Promise<void> = Promise.race([
      Promise.resolve().then(() => initialize.call(app)),
      timeout,
    ]).then(
      () => {
        clearTimeout(timer);
        done = true;
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (pending === attempt) pending = null;
        throw error;
      },
    );
    return attempt;
  }

  return (app, ctx) => {
    if (done) return Promise.resolve();
    const initialize = (app as { initialize?: unknown }).initialize;
    if (typeof initialize !== 'function') {
      done = true;
      return Promise.resolve();
    }
    if (!pending) {
      pending = start(initialize as () => Promise<void>, app);
      if (typeof ctx?.waitUntil === 'function') {
        ctx.waitUntil(pending.catch(() => {}));
      }
    }
    return pending;
  };
}

function internalErrorResponse(): Response {
  return new Response('Internal Server Error', { status: 500 });
}

/** Initialize the app, answering a 500 (with the cause logged) when that fails. */
async function initializeOrFail(
  initialize: Initializer,
  app: AppBuilder,
  ctx: ExecutionContext | undefined,
): Promise<Response | null> {
  try {
    await initialize(app, ctx);
    return null;
  } catch (error) {
    console.error('[vertz] Failed to initialize the app:', error);
    return internalErrorResponse();
  }
}

function notFoundResponse(): Response {
  return new Response(JSON.stringify({ error: { code: 'NotFound', message: 'Not Found' } }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  });
}

// ---------------------------------------------------------------------------
// createHandler
// ---------------------------------------------------------------------------

/**
 * Create a Cloudflare Worker handler from a Vertz app.
 *
 * Simple form — wraps an AppBuilder directly:
 * ```ts
 * export default createHandler(app, { apiPrefix: '/api' });
 * ```
 *
 * Config form — lazy init with Worker bindings and security headers:
 * ```ts
 * export default createHandler({
 *   app: (env) => createServer({ entities, db: createDb({ d1: env.DB }) }),
 *   apiPrefix: '/api',
 * });
 * ```
 */
export function createHandler(
  appOrConfig: AppBuilder | CloudflareHandlerConfig,
  options?: CloudflareHandlerOptions,
): CloudflareWorkerModule {
  if ('app' in appOrConfig && typeof appOrConfig.app === 'function') {
    return createConfigHandler(appOrConfig);
  }
  return createSimpleHandler(appOrConfig as AppBuilder, options);
}

function createSimpleHandler(
  app: AppBuilder,
  options?: CloudflareHandlerOptions,
): CloudflareWorkerModule {
  const handler = getApiHandler(app);
  const initialize = createInitializer();

  return {
    async fetch(request: Request, _env: unknown, ctx: ExecutionContext): Promise<Response> {
      const initFailure = await initializeOrFail(initialize, app, ctx);
      if (initFailure) return initFailure;
      if (options?.apiPrefix) {
        request = stripApiPrefix(request, options.apiPrefix);
      }
      try {
        return await handler(request);
      } catch (error) {
        console.error('Unhandled error in worker:', error);
        return internalErrorResponse();
      }
    },
  };
}

function createConfigHandler(config: CloudflareHandlerConfig): CloudflareWorkerModule {
  const securityHeaders = config.securityHeaders !== false;
  let cachedApp: AppBuilder | null = null;
  let resolvedApiPrefix: string | null = null;
  const initialize = createInitializer();

  function getApp(env: unknown): AppBuilder {
    if (!cachedApp) {
      cachedApp = config.app(env);
    }
    return cachedApp;
  }

  function getApiPrefix(app: AppBuilder): string {
    if (resolvedApiPrefix === null) {
      resolvedApiPrefix = config.apiPrefix ?? (app as { apiPrefix?: string }).apiPrefix ?? '/api';
    }
    return resolvedApiPrefix;
  }

  function applyHeaders(response: Response): Response {
    return securityHeaders ? withSecurityHeaders(response) : response;
  }

  return {
    async fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
      let app: AppBuilder;
      try {
        app = getApp(env);
      } catch (error) {
        console.error('[vertz] Failed to create the app:', error);
        return applyHeaders(internalErrorResponse());
      }
      const apiPrefix = getApiPrefix(app);
      const { pathname } = new URL(request.url);

      // No URL rewriting — the app's own apiPrefix handles prefix matching internally.
      if (!pathname.startsWith(apiPrefix)) {
        return applyHeaders(notFoundResponse());
      }

      const initFailure = await initializeOrFail(initialize, app, ctx);
      if (initFailure) return applyHeaders(initFailure);

      try {
        return applyHeaders(await getApiHandler(app)(request));
      } catch (error) {
        console.error('Unhandled error in worker:', error);
        return applyHeaders(internalErrorResponse());
      }
    },
  };
}
