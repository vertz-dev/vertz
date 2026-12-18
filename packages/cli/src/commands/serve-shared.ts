/**
 * Shared Serving Functions
 *
 * Pure serving functions used by both `vertz start` and `vertz preview`.
 * Both serve the API build (`.vertz/build/index.js`, `default.handler`).
 * These functions return server instances without side effects
 * (no signal handlers, no console logging, no process.exit).
 */

import { createServer, type Server } from 'node:http';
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

/**
 * Create an HTTP server from a web-standard fetch handler.
 * Converts between node:http IncomingMessage/ServerResponse and Request/Response.
 */
function startWebServer(
  port: number,
  hostname: string,
  handler: FetchHandler,
): Promise<{ port: number; stop(): void }> {
  return new Promise((resolvePromise) => {
    const server: Server = createServer(async (nodeReq, nodeRes) => {
      try {
        const url = `http://${hostname}:${port}${nodeReq.url ?? '/'}`;
        const headers = new Headers();
        for (const [key, value] of Object.entries(nodeReq.headers)) {
          if (value) {
            if (Array.isArray(value)) {
              for (const v of value) headers.append(key, v);
            } else {
              headers.set(key, value);
            }
          }
        }

        const method = nodeReq.method ?? 'GET';
        const hasBody = method !== 'GET' && method !== 'HEAD';
        let bodyArrayBuffer: ArrayBuffer | undefined;
        if (hasBody) {
          const chunks: Buffer[] = [];
          for await (const chunk of nodeReq) {
            chunks.push(chunk as Buffer);
          }
          const buf = Buffer.concat(chunks);
          bodyArrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        }

        const request = new Request(url, {
          method,
          headers,
          body: hasBody ? bodyArrayBuffer : undefined,
        });

        const response = await handler(request);

        nodeRes.writeHead(response.status, Object.fromEntries(response.headers));
        const respBody = await response.arrayBuffer();
        nodeRes.end(Buffer.from(respBody));
      } catch (error) {
        console.error('[vertz] Failed to serve request:', error);
        if (!nodeRes.headersSent) nodeRes.writeHead(500, { 'Content-Type': 'text/plain' });
        nodeRes.end('Internal Server Error');
      }
    });

    server.listen(port, hostname, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;

      resolvePromise({
        port: actualPort,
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
