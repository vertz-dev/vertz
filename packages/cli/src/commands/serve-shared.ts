/**
 * Shared Serving Functions
 *
 * Pure serving functions used by both `vertz start` and `vertz preview`.
 * Both serve the API build (`.vertz/build/index.js`, `default.requestHandler` or
 * `default.handler`) through the `@vertz/core` Node adapter, which streams request and
 * response bodies and sends every `Set-Cookie` header. These functions return server
 * instances without side effects (no signal handlers, no console logging, no process.exit).
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ServerAdapter } from '@vertz/core';
import { loadNodeAdapter } from '@vertz/core/internals';
import { err, ok, type Result } from '@vertz/errors';

export interface ServeOptions {
  projectRoot: string;
  port: number;
  host: string;
  verbose: boolean;
  /** Defaults to the `@vertz/core` Node adapter. */
  loadAdapter?: () => Promise<ServerAdapter>;
}

export interface ServeResult {
  server: { port: number; stop(): Promise<void> };
  url: string;
}

type FetchHandler = (req: Request) => Response | Promise<Response>;

/**
 * Validate that the API build output exists.
 */
export function validateBuildOutputs(projectRoot: string): Result<void, Error> {
  if (!existsSync(join(projectRoot, '.vertz', 'build', 'index.js'))) {
    return err(
      new Error('Missing build outputs:\n  - .vertz/build/index.js\n\nRun "vertz build" first.'),
    );
  }
  return ok(undefined);
}

const VALID_HOST = /^[A-Za-z0-9.\-_~]+(?::\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](?::\d{1,5})?$/;

function firstHeaderValue(value: string | null): string | undefined {
  return value?.split(',')[0]?.trim() || undefined;
}

function validHost(value: string | undefined): string | undefined {
  return value && VALID_HOST.test(value) ? value : undefined;
}

/**
 * The URL the client sees: host from the first `x-forwarded-host` value, scheme from
 * the first `x-forwarded-proto` value (http or https only), the request URL otherwise
 * (the Node adapter builds it from the `Host` header, or the bound address without
 * one). Auth's CSRF Origin check compares against this origin, so it must be the one
 * the client sees — also behind a reverse proxy that rewrites `Host` or terminates TLS.
 */
export function publicUrl(request: Request): string {
  const url = new URL(request.url);
  const host = validHost(firstHeaderValue(request.headers.get('x-forwarded-host'))) ?? url.host;
  const forwardedProto = firstHeaderValue(request.headers.get('x-forwarded-proto'))?.toLowerCase();
  const scheme =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : url.protocol.slice(0, -1);
  // Concatenate: the URL `host` setter would keep the internal port when the
  // forwarded host has none.
  return `${scheme}://${host}${url.pathname}${url.search}`;
}

/** Wrap a fetch handler so the app receives requests at their public URL (see `publicUrl`). */
export function withPublicUrl(handler: FetchHandler): (req: Request) => Promise<Response> {
  return async (request) => {
    const url = publicUrl(request);
    return handler(url === request.url ? request : new Request(url, request));
  };
}

/**
 * Wrap a fetch handler so a thrown value (Error or not) is logged with its real cause
 * and answered with a generic 500 that never leaks internals.
 */
export function withErrorLogging(handler: FetchHandler): FetchHandler {
  return async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      console.error('[vertz] Unhandled error in request handler:', error);
      return new Response('Internal Server Error', {
        status: 500,
        headers: { 'Content-Type': 'text/plain' },
      });
    }
  };
}

/**
 * Pick the fetch handler of the built API module.
 *
 * `createServer({ auth })` exposes `requestHandler`, which serves `/api/auth/*` as well
 * as the entity routes; `handler` alone answers 404 for auth routes. Plain apps only
 * expose `handler`.
 */
export function resolveApiHandler(mod: { default?: unknown }): Result<FetchHandler, Error> {
  const app = mod.default as { handler?: unknown; requestHandler?: unknown } | undefined;
  if (typeof app?.requestHandler === 'function') {
    return ok(app.requestHandler as FetchHandler);
  }
  if (typeof app?.handler === 'function') {
    return ok(app.handler as FetchHandler);
  }
  return err(new Error('API module must export default with a .handler function.'));
}

/**
 * Run the app's one-time setup (`createServer({ auth })` exposes `initialize()`, which
 * creates the auth tables) before it serves its first request.
 */
export async function initializeApp(mod: { default?: unknown }): Promise<Result<void, Error>> {
  const app = mod.default as { initialize?: unknown } | undefined;
  if (typeof app?.initialize !== 'function') return ok(undefined);
  try {
    await (app.initialize as () => Promise<void>).call(app);
    return ok(undefined);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return err(new Error(`Failed to initialize the app: ${message}`, { cause: error }));
  }
}

/** The Node adapter whose `close()` cuts open connections at once (no graceful drain). */
export function loadImmediateCloseAdapter(): Promise<ServerAdapter> {
  return loadNodeAdapter({ closeTimeout: 0 });
}

export interface ListeningApp {
  port: number;
  close(): Promise<void>;
}

/**
 * Serve an imported app module (its default export's `requestHandler`, else `handler`)
 * through a server adapter, after the app's `initialize()`. Shared by `vertz start`,
 * `vertz preview` and the `vertz dev` server process.
 */
export async function listenApp(
  mod: { default?: unknown },
  options: { port: number; host: string },
  loadAdapter: () => Promise<ServerAdapter> = loadNodeAdapter,
): Promise<Result<ListeningApp, Error>> {
  const { port, host } = options;

  const handler = resolveApiHandler(mod);
  if (!handler.ok) return handler;

  const initialized = await initializeApp(mod);
  if (!initialized.ok) return initialized;

  const adapter = await loadAdapter();
  try {
    const handle = await adapter.listen(port, withPublicUrl(withErrorLogging(handler.data)), {
      hostname: host,
    });
    return ok({ port: handle.port, close: () => handle.close() });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return err(new Error(`Failed to listen on ${host}:${port}: ${message}`, { cause: error }));
  }
}

/**
 * Serve an API-only app. Returns server instance — caller handles logging and signals.
 */
export async function serveApiOnly(options: ServeOptions): Promise<Result<ServeResult, Error>> {
  const { projectRoot, port, host, loadAdapter } = options;

  const entryPath = resolve(projectRoot, '.vertz', 'build', 'index.js');

  let mod: { default?: unknown };
  try {
    mod = await import(entryPath);
  } catch (error) {
    return err(
      new Error(
        `Failed to import API module: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }

  const listening = await listenApp(mod, { port, host }, loadAdapter);
  if (!listening.ok) return listening;

  const server = { port: listening.data.port, stop: () => listening.data.close() };

  const displayHost = host === '0.0.0.0' ? 'localhost' : host;
  return ok({ server, url: `http://${displayHost}:${server.port}` });
}

/**
 * Set up graceful shutdown on SIGINT, SIGTERM, SIGHUP.
 * Stops the server (in-flight responses get to finish) and exits; a second signal while
 * it drains exits at once.
 */
export function setupGracefulShutdown(server: { stop(): Promise<void> | void }): void {
  let stopping = false;
  const shutdown = async () => {
    if (stopping) {
      process.exit(1);
      return;
    }
    stopping = true;
    console.log('\nShutting down...');
    await server.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
}
