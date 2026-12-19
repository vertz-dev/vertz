import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { ServerAdapter } from '../types/server-adapter';

type Handler = (request: Request) => Promise<Response>;

/** The address the connection was accepted on, for requests without a Host header. */
function localHost(req: IncomingMessage): string {
  const { localAddress = '', localPort } = req.socket;
  const host = localAddress.includes(':') ? `[${localAddress}]` : localAddress;
  return `${host}:${localPort}`;
}

/** `host[:port]` or `[ipv6][:port]`, nothing else (no path, userinfo or whitespace). */
const VALID_HOST = /^[A-Za-z0-9.\-_~]+(?::\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](?::\d{1,5})?$/;

/** Returns null when the Host header is not a plain host or cannot form a valid URL. */
function requestUrl(req: IncomingMessage): URL | null {
  const host = req.headers.host;
  if (host && !VALID_HOST.test(host)) return null;
  // Concatenate rather than resolve against a base, so a path like `//x` stays a path.
  const href = `http://${host || localHost(req)}${req.url}`;
  return URL.canParse(href) ? new URL(href) : null;
}

/**
 * The request body as the server reads it: a pull-based web stream plus how many bytes of it
 * were read, so an unread remainder can be drained or the connection closed after the response.
 */
interface RequestBody {
  stream: ReadableStream<Uint8Array>;
  /** Bytes read so far. */
  received: number;
  /** Discards the rest of the body. */
  drain(): Promise<void>;
}

function toRequest(
  req: IncomingMessage,
  url: URL,
  signal: AbortSignal,
): { request: Request; body?: RequestBody } {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    headers.append(req.rawHeaders[i] as string, req.rawHeaders[i + 1] as string);
  }
  // node:http always sets `method` on server-side requests.
  const method = req.method as string;
  // Like fetch servers (Bun, Deno), a request without body headers has a null body.
  const hasBody =
    method !== 'GET' &&
    method !== 'HEAD' &&
    (req.headers['content-length'] !== undefined || req.headers['transfer-encoding'] !== undefined);
  const init: RequestInit & { duplex?: 'half' } = { method, headers, signal };
  let body: RequestBody | undefined;
  if (hasBody) {
    body = toRequestBody(req);
    init.body = body.stream;
    init.duplex = 'half';
  }
  return { request: new Request(url, init), body };
}

/** Pull-based bridge: reads from the socket only as fast as the handler consumes. */
function toRequestBody(req: IncomingMessage): RequestBody {
  const chunks = req[Symbol.asyncIterator]();
  const next = async () => {
    const result = await chunks.next();
    if (!result.done) body.received += (result.value as Uint8Array).byteLength;
    return result;
  };
  const body: RequestBody = {
    received: 0,
    stream: new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await next();
        if (done) controller.close();
        else controller.enqueue(value as Uint8Array);
      },
      async cancel() {
        await chunks.return?.();
      },
    }),
    async drain() {
      // Once the response is sent, node:http no longer ends this request when the connection
      // closes, so stop on the socket's own `close`.
      const { socket } = req;
      if (socket.destroyed) return;
      let onClose = () => {};
      const closed = new Promise<{ done: true }>((resolve) => {
        onClose = () => resolve({ done: true });
        socket.once('close', onClose);
      });
      try {
        while (!(await Promise.race([next(), closed])).done);
      } catch {
        // The connection failed while draining; node:http closes it.
      } finally {
        socket.off('close', onClose);
      }
    },
  };
  return body;
}

/**
 * An unread request body above this size is not drained after the response: the response
 * gets `Connection: close` instead, so the server never reads a large upload nobody wants.
 */
const MAX_DRAIN_BYTES = 1024 * 1024;

/** How long a closing connection keeps discarding an unread upload (see `lingerOnClose`). */
const LINGER_MS = 2000;

/**
 * node:http closes a `Connection: close` socket right after the response is flushed. With
 * request bytes still unread, the kernel answers that close with a reset, and the client can
 * lose the response it has not read yet. Instead, half-close (FIN after the response) and keep
 * discarding the upload until the client closes or `LINGER_MS` passes.
 */
function lingerOnClose(socket: Socket, body: RequestBody): void {
  socket.destroySoon = () => {
    if (socket.writable) socket.end();
    const timer = setTimeout(() => socket.destroy(), LINGER_MS);
    void body.drain().then(() => {
      clearTimeout(timer);
      socket.destroy();
    });
  };
}

/** Bytes of the request body not read yet; Infinity when the length is unknown (chunked). */
function unreadBytes(req: IncomingMessage, body: RequestBody): number {
  const length = Number(req.headers['content-length']);
  return Number.isSafeInteger(length) ? length - body.received : Number.POSITIVE_INFINITY;
}

function writeHead(res: ServerResponse, response: Response): void {
  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name !== 'set-cookie') res.setHeader(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('set-cookie', cookies);
}

function waitForDrain(res: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.on('drain', done);
    res.on('close', done);
  });
}

async function writeBody(res: ServerResponse, body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader();
  // The client went away before the body finished: stop producing it.
  // The listener is removed right after `end()`, so it only fires on an early close.
  const onClose = () => {
    reader.cancel().catch(() => {});
  };
  res.on('close', onClose);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || res.destroyed) break;
      if (!res.write(value)) await waitForDrain(res);
    }
    if (!res.destroyed) res.end();
  } finally {
    res.off('close', onClose);
  }
}

/** State shared by every request of one server. */
interface ServerState {
  /** `close()` was called: responses close their connection once sent. */
  closing: boolean;
}

async function respond(
  handler: Handler,
  req: IncomingMessage,
  res: ServerResponse,
  state: ServerState,
): Promise<void> {
  const url = requestUrl(req);
  if (!url) {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  // `request.signal` aborts when the client goes away before the response is sent.
  const abort = new AbortController();
  res.once('close', () => {
    if (!res.writableFinished) abort.abort();
  });
  const { request, body } = toRequest(req, url, abort.signal);
  let response: Response;
  try {
    response = await handler(request);
  } catch (error) {
    // The 500 that `handle` sends must leave the connection usable too.
    if (body) settleRequestBody(req, res, body);
    throw error;
  }
  writeHead(res, response);
  if (state.closing) res.setHeader('connection', 'close');
  if (body) settleRequestBody(req, res, body);
  if (!response.body || req.method === 'HEAD') {
    response.body?.cancel().catch(() => {});
    res.end();
    return;
  }
  await writeBody(res, response.body);
}

/**
 * Keeps the connection usable when the handler answers without reading the whole body:
 * node:http only parses the next request on the connection once this one's body is read.
 * A small remainder is drained after the response; a large or unknown-length one closes the
 * connection (`Connection: close`) instead of reading it. A body the response itself still
 * streams from is read to the end first, so draining only discards what nobody read.
 */
function settleRequestBody(req: IncomingMessage, res: ServerResponse, body: RequestBody): void {
  if (req.complete) return;
  if (unreadBytes(req, body) > MAX_DRAIN_BYTES) {
    res.setHeader('connection', 'close');
    lingerOnClose(req.socket, body);
    return;
  }
  res.once('finish', () => {
    if (!req.complete && !req.destroyed) void body.drain();
  });
}

async function handle(
  handler: Handler,
  req: IncomingMessage,
  res: ServerResponse,
  state: ServerState,
): Promise<void> {
  try {
    await respond(handler, req, res, state);
  } catch (error) {
    console.error(error);
    if (res.headersSent) {
      // Status and part of the body are already on the wire; abort so the client sees a failure.
      res.destroy();
      return;
    }
    // Nothing is on the wire yet, but the failed response's headers may already be set
    // (content-length, set-cookie, ...): send a clean 500 without them.
    // Keep `connection: close` if it was set: it is the adapter's own decision (see
    // `settleRequestBody` and `close()`), not the failed response's.
    const closeConnection = res.getHeader('connection') === 'close';
    for (const name of res.getHeaderNames()) res.removeHeader(name);
    const body = 'Internal Server Error';
    const headers: OutgoingHttpHeaders = {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': Buffer.byteLength(body),
    };
    if (closeConnection) headers.connection = 'close';
    res.writeHead(500, headers);
    res.end(body);
  }
}

export interface NodeAdapterOptions {
  /**
   * How long `close()` waits for in-flight responses before it cuts their connections, in
   * milliseconds. Defaults to 10 seconds.
   */
  closeTimeout?: number;
}

const DEFAULT_CLOSE_TIMEOUT_MS = 10_000;

export function createNodeAdapter(options: NodeAdapterOptions = {}): ServerAdapter {
  const closeTimeout = options.closeTimeout ?? DEFAULT_CLOSE_TIMEOUT_MS;
  return {
    async listen(port, handler, listenOptions) {
      const state: ServerState = { closing: false };
      const server = createServer((req, res) => {
        // A response that started before close() keeps its connection alive once sent;
        // close it as soon as it goes idle instead of waiting for the keep-alive timeout.
        res.once('close', () => {
          if (state.closing) setImmediate(() => server.closeIdleConnections());
        });
        void handle(handler, req, res, state);
      });

      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, listenOptions?.hostname, () => {
          server.off('error', reject);
          resolve();
        });
      });
      // A server-level failure after listen() must not crash the process.
      server.on('error', (error) => {
        console.error('[vertz] HTTP server error:', error);
      });
      const address = server.address() as AddressInfo;

      let closed: Promise<void> | undefined;
      return {
        port: address.port,
        hostname: address.address,
        /**
         * Graceful: stop accepting connections, close idle ones, let in-flight responses
         * finish (their connections close once sent), and cut whatever is still open after
         * `closeTimeout`.
         */
        close() {
          closed ??= new Promise<void>((resolve) => {
            state.closing = true;
            const timer = setTimeout(() => server.closeAllConnections(), closeTimeout);
            server.close(() => {
              clearTimeout(timer);
              resolve();
            });
            server.closeIdleConnections();
          });
          return closed;
        },
      };
    },
  };
}
