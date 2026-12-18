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

  return {
    async fetch(request: Request, _env: unknown, _ctx: ExecutionContext): Promise<Response> {
      if (options?.apiPrefix) {
        request = stripApiPrefix(request, options.apiPrefix);
      }
      try {
        return await handler(request);
      } catch (error) {
        console.error('Unhandled error in worker:', error);
        return new Response('Internal Server Error', { status: 500 });
      }
    },
  };
}

function createConfigHandler(config: CloudflareHandlerConfig): CloudflareWorkerModule {
  const securityHeaders = config.securityHeaders !== false;
  let cachedApp: AppBuilder | null = null;
  let resolvedApiPrefix: string | null = null;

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
    async fetch(request: Request, env: unknown, _ctx: ExecutionContext): Promise<Response> {
      const app = getApp(env);
      const apiPrefix = getApiPrefix(app);
      const { pathname } = new URL(request.url);

      // No URL rewriting — the app's own apiPrefix handles prefix matching internally.
      if (!pathname.startsWith(apiPrefix)) {
        return applyHeaders(notFoundResponse());
      }

      try {
        return applyHeaders(await getApiHandler(app)(request));
      } catch (error) {
        console.error('Unhandled error in worker:', error);
        return applyHeaders(new Response('Internal Server Error', { status: 500 }));
      }
    },
  };
}
