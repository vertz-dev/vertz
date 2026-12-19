import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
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

function toRequest(req: IncomingMessage, url: URL): Request {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    headers.append(req.rawHeaders[i] as string, req.rawHeaders[i + 1] as string);
  }
  // node:http always sets `method` on server-side requests.
  const method = req.method as string;
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const init: RequestInit & { duplex?: 'half' } = { method, headers };
  if (hasBody) {
    init.body = toWebStream(req);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

/** Pull-based bridge: reads from the socket only as fast as the handler consumes. */
function toWebStream(req: IncomingMessage): ReadableStream<Uint8Array> {
  const chunks = req[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value as Uint8Array);
    },
    async cancel() {
      await chunks.return?.();
    },
  });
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

async function respond(handler: Handler, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = requestUrl(req);
  if (!url) {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  const response = await handler(toRequest(req, url));
  writeHead(res, response);
  if (!response.body || req.method === 'HEAD') {
    response.body?.cancel().catch(() => {});
    res.end();
    return;
  }
  await writeBody(res, response.body);
}

async function handle(handler: Handler, req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await respond(handler, req, res);
  } catch (error) {
    console.error(error);
    if (res.headersSent) {
      // Status and part of the body are already on the wire; abort so the client sees a failure.
      res.destroy();
      return;
    }
    res.statusCode = 500;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end('Internal Server Error');
  }
}

export function createNodeAdapter(): ServerAdapter {
  return {
    async listen(port, handler, options) {
      const server = createServer((req, res) => {
        void handle(handler, req, res);
      });

      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, options?.hostname, () => {
          server.off('error', reject);
          resolve();
        });
      });
      const address = server.address() as AddressInfo;

      return {
        port: address.port,
        hostname: address.address,
        async close() {
          await new Promise<void>((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
          });
        },
      };
    },
  };
}
