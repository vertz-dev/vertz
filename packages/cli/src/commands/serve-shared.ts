/**
 * Shared Serving Functions
 *
 * Pure serving functions used by both `vertz start` and `vertz preview`.
 * Both serve the API build (`.vertz/build/index.js`, `default.handler`).
 * These functions return server instances without side effects
 * (no signal handlers, no console logging, no process.exit).
 */

import {
  createServer,
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
  type Server,
} from 'node:http';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { err, ok, type Result } from '@vertz/errors';

export interface ServeOptions {
  projectRoot: string;
  port: number;
  host: string;
  verbose: boolean;
}

export interface ServeResult {
  server: { port: number; stop(): void };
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

/** The parts of a node `IncomingMessage` the adapter reads. */
export interface NodeRequestLike extends AsyncIterable<Uint8Array | string> {
  url?: string;
  method?: string;
  headers: IncomingHttpHeaders;
}

/** The parts of a node `ServerResponse` the adapter writes. */
export interface NodeResponseLike {
  readonly headersSent: boolean;
  writeHead(status: number, headers: OutgoingHttpHeaders): unknown;
  write(chunk: Uint8Array): unknown;
  end(chunk?: string): unknown;
  destroy(error?: Error): unknown;
}

const VALID_HOST = /^[A-Za-z0-9.\-_~]+(?::\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](?::\d{1,5})?$/;

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(',')[0]?.trim() || undefined;
}

function validHost(value: string | undefined): string | undefined {
  return value && VALID_HOST.test(value) ? value : undefined;
}

/**
 * The public URL of a node request: host from the first `x-forwarded-host` value, else
 * the `Host` header (the bind address `fallbackHost` only when neither is a valid host),
 * scheme from the first `x-forwarded-proto` value (http otherwise). Auth's CSRF Origin
 * check compares against this origin, so it must be the one the client sees — also
 * behind a reverse proxy that rewrites `Host`.
 */
export function requestUrl(nodeReq: NodeRequestLike, fallbackHost: string): string {
  const host =
    validHost(firstHeaderValue(nodeReq.headers['x-forwarded-host'])) ??
    validHost(firstHeaderValue(nodeReq.headers.host)) ??
    fallbackHost;
  const forwardedProto = firstHeaderValue(nodeReq.headers['x-forwarded-proto'])?.toLowerCase();
  const scheme = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : 'http';
  return `${scheme}://${host}${nodeReq.url ?? '/'}`;
}

/** Convert a node request into a web-standard Request. */
export async function toWebRequest(
  nodeReq: NodeRequestLike,
  fallbackHost: string,
): Promise<Request> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeReq.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }

  const method = nodeReq.method ?? 'GET';
  const hasBody = method !== 'GET' && method !== 'HEAD';
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    const chunks: Buffer[] = [];
    for await (const chunk of nodeReq) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    body = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }

  return new Request(requestUrl(nodeReq, fallbackHost), { method, headers, body });
}

/**
 * Convert web Headers into node outgoing headers. Every `Set-Cookie` is kept
 * (as an array) instead of collapsing into the last one.
 */
export function toNodeHeaders(headers: Headers): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [key, value] of headers) {
    if (key === 'set-cookie') continue;
    out[key] = value;
  }
  const cookies = headers.getSetCookie();
  if (cookies.length > 0) out['set-cookie'] = cookies;
  return out;
}

/** Write a web Response to a node response, streaming the body. */
export async function writeWebResponse(
  response: Response,
  nodeRes: NodeResponseLike,
): Promise<void> {
  nodeRes.writeHead(response.status, toNodeHeaders(response.headers));
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      nodeRes.write(value);
    }
  }
  nodeRes.end();
}

/**
 * Build a node `request` listener that serves a web-standard fetch handler.
 * `fallbackHost` returns `<bind address>:<listening port>` for requests without a Host.
 */
export function createNodeListener(
  handler: FetchHandler,
  fallbackHost: () => string,
): (nodeReq: NodeRequestLike, nodeRes: NodeResponseLike) => Promise<void> {
  return async (nodeReq, nodeRes) => {
    try {
      const request = await toWebRequest(nodeReq, fallbackHost());
      await writeWebResponse(await handler(request), nodeRes);
    } catch (error) {
      console.error('[vertz] Failed to serve request:', error);
      if (nodeRes.headersSent) {
        // The status line is out; a 500 body would be appended to a partial response.
        nodeRes.destroy(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      nodeRes.writeHead(500, { 'Content-Type': 'text/plain' });
      nodeRes.end('Internal Server Error');
    }
  };
}

/**
 * Create an HTTP server from a web-standard fetch handler.
 */
function startWebServer(
  port: number,
  hostname: string,
  handler: FetchHandler,
): Promise<{ port: number; stop(): void }> {
  return new Promise((resolvePromise) => {
    let listeningPort = port;
    const server: Server = createServer(
      createNodeListener(handler, () => `${hostname}:${listeningPort}`),
    );

    server.listen(port, hostname, () => {
      const addr = server.address();
      listeningPort = typeof addr === 'object' && addr ? addr.port : port;

      resolvePromise({
        port: listeningPort,
        stop() {
          server.close();
        },
      });
    });
  });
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

/**
 * Serve an API-only app. Returns server instance — caller handles logging and signals.
 */
export async function serveApiOnly(options: ServeOptions): Promise<Result<ServeResult, Error>> {
  const { projectRoot, port, host } = options;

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

  const handler = resolveApiHandler(mod);
  if (!handler.ok) return handler;

  const initialized = await initializeApp(mod);
  if (!initialized.ok) return initialized;

  const server = await startWebServer(port, host, withErrorLogging(handler.data));

  const displayHost = host === '0.0.0.0' ? 'localhost' : host;
  return ok({ server, url: `http://${displayHost}:${server.port}` });
}

/**
 * Set up graceful shutdown on SIGINT, SIGTERM, SIGHUP.
 * Stops the server and lets the event loop drain naturally.
 */
export function setupGracefulShutdown(server: { stop(): void }): void {
  const shutdown = () => {
    console.log('\nShutting down...');
    server.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
}
