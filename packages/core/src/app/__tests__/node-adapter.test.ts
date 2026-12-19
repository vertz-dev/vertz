import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { connect } from 'node:net';
import type { ServerHandle } from '../../types/server-adapter';
import { parseBody } from '../../server/request-utils';
import { createNodeAdapter } from '../node-adapter';

// Captures each node:http server the adapter creates, to emit server-level events.
const servers = vi.hoisted(() => [] as Server[]);
vi.mock('node:http', async (importOriginal) => {
  const http = await importOriginal<typeof import('node:http')>();
  const createServer = (...args: Parameters<typeof http.createServer>) => {
    const server = http.createServer(...args);
    servers.push(server);
    return server;
  };
  return { ...http, createServer };
});

const handles: ServerHandle[] = [];

afterEach(async () => {
  for (const handle of handles) await handle.close();
  handles.length = 0;
  servers.length = 0;
});

async function listen(handler: (request: Request) => Promise<Response>): Promise<ServerHandle> {
  const handle = await createNodeAdapter().listen(0, handler, { hostname: '127.0.0.1' });
  handles.push(handle);
  return handle;
}

function withTimeout<T>(promise: Promise<T>, label: string, ms = 5000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Sends a raw HTTP request (so headers like Host can be omitted) and returns the raw response. */
function rawRequest(port: number, payload: string, host = '127.0.0.1'): Promise<string> {
  return withTimeout(
    new Promise<string>((resolve, reject) => {
      const socket = connect(port, host, () => socket.end(payload));
      let data = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        data += chunk;
      });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    }),
    'raw request',
  );
}

/**
 * Writes `payload` on one keep-alive connection and collects the raw responses until `done`
 * returns true or the server closes the connection. Write errors (the server may close while
 * the client is still uploading) end the exchange with whatever was received.
 */
function rawExchange(
  port: number,
  payload: Buffer,
  done: (data: string) => boolean,
): Promise<{ data: string; closed: boolean }> {
  return withTimeout(
    new Promise((resolve) => {
      const socket = connect(port, '127.0.0.1', () => socket.write(payload));
      let data = '';
      let settled = false;
      const finish = (closed: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({ data, closed });
      };
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        data += chunk;
        if (done(data)) finish(false);
      });
      socket.on('end', () => finish(true));
      socket.on('close', () => finish(true));
      socket.on('error', () => finish(true));
    }),
    'raw exchange',
  );
}

function post(path: string, size: number): Buffer {
  const head =
    `POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n` +
    `Content-Length: ${size}\r\n\r\n`;
  return Buffer.concat([Buffer.from(head), Buffer.alloc(size, 120)]);
}

const pipelinedGet = Buffer.from('GET /second HTTP/1.1\r\nHost: localhost\r\n\r\n');

function countResponses(data: string): number {
  return data.split('HTTP/1.1 ').length - 1;
}

describe('Feature: app.listen() on Node', () => {
  describe('Given a handler that sets two cookies', () => {
    it('then the client receives two Set-Cookie headers', async () => {
      const handle = await listen(async () => {
        const headers = new Headers();
        headers.append('set-cookie', 'a=1; Path=/');
        headers.append('set-cookie', 'b=2; Path=/; HttpOnly');
        return new Response('ok', { headers });
      });

      const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
      await res.text();

      expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/; HttpOnly']);
    });
  });

  describe('Given a handler returning a ReadableStream', () => {
    it('then the first chunk arrives before the stream ends', async () => {
      const encoder = new TextEncoder();
      let releaseSecondChunk = () => {};
      const firstChunkRead = new Promise<void>((resolve) => {
        releaseSecondChunk = resolve;
      });
      const handle = await listen(async () => {
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode('first'));
            await firstChunkRead;
            controller.enqueue(encoder.encode('second'));
            controller.close();
          },
        });
        return new Response(body);
      });

      const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();

      const first = await withTimeout(reader.read(), 'first chunk');
      expect(decoder.decode(first.value)).toBe('first');

      releaseSecondChunk();
      let rest = '';
      for (;;) {
        const { done, value } = await withTimeout(reader.read(), 'remaining chunks');
        if (done) break;
        rest += decoder.decode(value, { stream: true });
      }
      expect(rest).toBe('second');
    });
  });

  describe('Given a handler that echoes the request body', () => {
    it('then the handler receives the POST body', async () => {
      const handle = await listen(async (request) => {
        return new Response(`${request.method} ${await request.text()}`);
      });

      const res = await withTimeout(
        fetch(`http://127.0.0.1:${handle.port}/echo`, { method: 'POST', body: 'hello' }),
        'fetch',
      );

      expect(await res.text()).toBe('POST hello');
    });

    it('then the handler reads the first body chunk before the client finishes sending', async () => {
      const encoder = new TextEncoder();
      let finishUpload = () => {};
      const uploadFinished = new Promise<void>((resolve) => {
        finishUpload = resolve;
      });
      const handle = await listen(async (request) => {
        const reader = request.body!.getReader();
        const first = await reader.read();
        return new Response(first.value);
      });

      const upload = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode('chunk-1'));
          await uploadFinished;
          controller.close();
        },
      });
      try {
        const res = await withTimeout(
          fetch(`http://127.0.0.1:${handle.port}/upload`, {
            method: 'POST',
            body: upload,
            duplex: 'half',
          } as RequestInit),
          'fetch',
        );
        expect(await withTimeout(res.text(), 'response body')).toBe('chunk-1');
      } finally {
        finishUpload();
      }
    });
  });

  describe('Given a handler that throws', () => {
    it('then the client receives a 500 and the server keeps serving', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let calls = 0;
      const handle = await listen(async () => {
        calls++;
        if (calls === 1) throw new TypeError('boom');
        return new Response('recovered');
      });

      try {
        const failed = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch 1');
        await failed.text();
        const next = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch 2');

        expect(failed.status).toBe(500);
        expect(await next.text()).toBe('recovered');
        expect(errorSpy).toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('Given port 0', () => {
    it('then the handle reports the OS-assigned port and bound hostname', async () => {
      const handle = await listen(async () => new Response('ok'));

      expect(handle.port).toBeGreaterThan(0);
      expect(handle.hostname).toBe('127.0.0.1');
      const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
      expect(await res.text()).toBe('ok');
    });
  });

  describe('Given a running server', () => {
    it('then close() resolves and the port stops accepting connections', async () => {
      const handle = await createNodeAdapter().listen(0, async () => new Response('ok'), {
        hostname: '127.0.0.1',
      });
      const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
      await res.text();

      await withTimeout(handle.close(), 'close');

      await expect(
        withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch after close'),
      ).rejects.toThrow();
    });
  });

  describe('Given a client that disconnects mid-stream', () => {
    it('then the response stream is cancelled', async () => {
      let markCancelled = () => {};
      const cancelled = new Promise<void>((resolve) => {
        markCancelled = resolve;
      });
      const handle = await listen(async () => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('first'));
          },
          cancel() {
            markCancelled();
          },
        });
        return new Response(body);
      });

      const abort = new AbortController();
      const res = await withTimeout(
        fetch(`http://127.0.0.1:${handle.port}/`, { signal: abort.signal }),
        'fetch',
      );
      const reader = res.body!.getReader();
      await withTimeout(reader.read(), 'first chunk');
      abort.abort();

      await withTimeout(cancelled, 'stream cancel');
    });
  });

  describe('Given a response stream that errors after the first chunk', () => {
    it('then the connection is aborted and the server keeps serving', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let calls = 0;
      const handle = await listen(async () => {
        calls++;
        if (calls > 1) return new Response('recovered');
        let pulls = 0;
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls++;
            if (pulls === 1) controller.enqueue(new TextEncoder().encode('first'));
            else controller.error(new Error('stream broke'));
          },
        });
        return new Response(body);
      });

      try {
        // Depending on timing the abort surfaces on the headers or on the body.
        const readAll = async () => (await fetch(`http://127.0.0.1:${handle.port}/`)).text();
        await expect(withTimeout(readAll(), 'broken response')).rejects.toThrow();

        const next = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch 2');
        expect(await next.text()).toBe('recovered');
        expect(errorSpy).toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('Given a response stream that fails before its first chunk', () => {
    it('then the 500 carries none of the failed response headers', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const handle = await listen(async () => {
        const body = new ReadableStream<Uint8Array>({
          pull() {
            throw new TypeError('stream broke');
          },
        });
        return new Response(body, {
          headers: { 'content-length': '1000', 'set-cookie': 'session=secret', 'x-app': '1' },
        });
      });

      try {
        const raw = await rawRequest(
          handle.port,
          'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n',
        );
        const [head = '', body] = raw.split('\r\n\r\n');

        expect(head.startsWith('HTTP/1.1 500')).toBe(true);
        expect(head.toLowerCase()).not.toContain('set-cookie');
        expect(head.toLowerCase()).not.toContain('x-app');
        expect(head.toLowerCase()).not.toContain('content-length: 1000');
        expect(body).toBe('Internal Server Error');
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('Given a handler that responds without reading a 600 KB body', () => {
    it('then a request pipelined after it on the same connection is served', async () => {
      const handle = await listen(async (request) => new Response(new URL(request.url).pathname));

      const { data } = await rawExchange(
        handle.port,
        Buffer.concat([post('/first', 600 * 1024), pipelinedGet]),
        (received) => received.includes('/second'),
      );

      expect(countResponses(data)).toBe(2);
      expect(data).toContain('/second');
    });

    it('then twelve such requests on one connection are all served without leaking listeners', async () => {
      const warnings: Error[] = [];
      const onWarning = (warning: Error) => warnings.push(warning);
      process.on('warning', onWarning);
      const handle = await listen(async (request) => new Response(new URL(request.url).pathname));

      try {
        const requests = Array.from({ length: 12 }, (_, i) => post(`/r${i}`, 600 * 1024));
        const { data } = await rawExchange(
          handle.port,
          Buffer.concat([...requests, pipelinedGet]),
          (received) => received.includes('/second'),
        );

        expect(countResponses(data)).toBe(13);
        expect(warnings.map((w) => w.name)).not.toContain('MaxListenersExceededWarning');
      } finally {
        process.off('warning', onWarning);
      }
    });
  });

  describe('Given a handler that throws without reading a 600 KB body', () => {
    it('then the 500 is sent and a request pipelined after it is served', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const handle = await listen(async (request) => {
          const { pathname } = new URL(request.url);
          if (pathname === '/first') return Promise.reject(new Error('boom'));
          return new Response(pathname);
        });

        const { data } = await rawExchange(
          handle.port,
          Buffer.concat([post('/first', 600 * 1024), pipelinedGet]),
          (received) => received.includes('/second'),
        );

        expect(data).toContain('HTTP/1.1 500');
        expect(data).toContain('/second');
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('Given parseBody rejecting a body above the 10 MB limit without reading it', () => {
    it('then the 400 closes the connection instead of leaving it stalled', async () => {
      const handle = await listen(async (request) => {
        try {
          await parseBody(request);
          return new Response('parsed');
        } catch {
          return new Response('too large', { status: 400 });
        }
      });

      const { data, closed } = await rawExchange(
        handle.port,
        Buffer.concat([post('/upload', 11 * 1024 * 1024), pipelinedGet]),
        (received) => received.includes('/second'),
      );

      expect(data.startsWith('HTTP/1.1 400')).toBe(true);
      expect(data.toLowerCase()).toContain('connection: close');
      expect(closed).toBe(true);
    });

    it('then a client that stops uploading but keeps the connection open is cut after a grace period', async () => {
      const handle = await listen(async () => new Response('too large', { status: 413 }));
      const head = 'POST /upload HTTP/1.1\r\nHost: localhost\r\nContent-Length: 11534336\r\n\r\n';

      const { data, closed } = await rawExchange(
        handle.port,
        Buffer.concat([Buffer.from(head), Buffer.alloc(64 * 1024, 120)]),
        () => false,
      );

      expect(data.startsWith('HTTP/1.1 413')).toBe(true);
      expect(closed).toBe(true);
    });
  });

  describe('Given a DELETE request without a body', () => {
    it('then request.body is null', async () => {
      const handle = await listen(async (request) => new Response(String(request.body)));

      const raw = await rawRequest(handle.port, 'DELETE /item HTTP/1.0\r\nHost: localhost\r\n\r\n');

      expect(raw.split('\r\n\r\n')[1]).toBe('null');
    });
  });

  describe('Given a client that disconnects before the handler responds', () => {
    it('then request.signal aborts', async () => {
      let markAborted = () => {};
      const aborted = new Promise<void>((resolve) => {
        markAborted = resolve;
      });
      let markReceived = () => {};
      const received = new Promise<void>((resolve) => {
        markReceived = resolve;
      });
      const handle = await listen(async (request) => {
        request.signal.addEventListener('abort', () => markAborted());
        markReceived();
        await aborted;
        return new Response('too late');
      });

      const socket = connect(handle.port, '127.0.0.1', () => {
        socket.write('GET /slow HTTP/1.1\r\nHost: localhost\r\n\r\n');
      });
      socket.on('error', () => {});
      await withTimeout(received, 'request received');
      socket.destroy();

      await withTimeout(aborted, 'request.signal abort');
    });
  });

  describe('Given a server-level error after listen()', () => {
    it('then it is logged and the server keeps serving', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const handle = await listen(async () => new Response('still up'));
      const server = servers.at(-1) as Server;

      try {
        expect(() => server.emit('error', new Error('late failure'))).not.toThrow();
        expect(errorSpy).toHaveBeenCalled();
        const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
        expect(await res.text()).toBe('still up');
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('Given close() while a response is still streaming', () => {
    it('then new connections are refused and the in-flight response finishes', async () => {
      const encoder = new TextEncoder();
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const handle = await createNodeAdapter().listen(
        0,
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              async start(controller) {
                controller.enqueue(encoder.encode('first'));
                await released;
                controller.enqueue(encoder.encode('-second'));
                controller.close();
              },
            }),
          ),
        { hostname: '127.0.0.1' },
      );
      const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
      const reader = res.body!.getReader();
      await withTimeout(reader.read(), 'first chunk');

      const closing = handle.close();
      await expect(
        withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch while closing'),
      ).rejects.toThrow();
      release();

      let rest = '';
      for (;;) {
        const { done, value } = await withTimeout(reader.read(), 'remaining chunks');
        if (done) break;
        rest += new TextDecoder().decode(value);
      }
      expect(rest).toBe('-second');
      await withTimeout(closing, 'close');
    });

    it('then close() resolves once that response is sent, without waiting for keep-alive', async () => {
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const handle = await createNodeAdapter().listen(
        0,
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              async start(controller) {
                controller.enqueue(new TextEncoder().encode('first'));
                await released;
                controller.close();
              },
            }),
          ),
        { hostname: '127.0.0.1' },
      );
      // A keep-alive client that never closes its side of the connection.
      const socket = connect(handle.port, '127.0.0.1');
      try {
        let data = '';
        socket.setEncoding('utf8');
        const firstChunk = new Promise<void>((resolve) => {
          socket.on('data', (chunk: string) => {
            data += chunk;
            if (data.includes('first')) resolve();
          });
        });
        socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
        await withTimeout(firstChunk, 'first chunk');

        const closing = handle.close();
        const started = performance.now();
        release();
        await withTimeout(closing, 'close');

        expect(performance.now() - started).toBeLessThan(1000);
      } finally {
        socket.destroy();
      }
    });

    it('then connections still open after the close timeout are cut', async () => {
      const handle = await createNodeAdapter({ closeTimeout: 50 }).listen(
        0,
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('first'));
              },
            }),
          ),
        { hostname: '127.0.0.1' },
      );
      const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
      const reader = res.body!.getReader();
      await withTimeout(reader.read(), 'first chunk');

      await withTimeout(handle.close(), 'close', 2000);

      await expect(withTimeout(reader.read(), 'read after forced close')).rejects.toThrow();
    });

    it('then calling close() twice resolves both calls', async () => {
      const handle = await createNodeAdapter().listen(0, async () => new Response('ok'), {
        hostname: '127.0.0.1',
      });

      await withTimeout(Promise.all([handle.close(), handle.close()]), 'double close');
    });
  });

  describe('Given a request without a Host header', () => {
    it('then the request URL falls back to the bound address', async () => {
      const handle = await listen(async (request) => new Response(request.url));

      const raw = await rawRequest(handle.port, 'GET /path?q=1 HTTP/1.0\r\n\r\n');

      expect(raw).toContain(`http://127.0.0.1:${handle.port}/path?q=1`);
    });

    it('then an IPv6 bound address is bracketed in the URL', async () => {
      const handle = await createNodeAdapter().listen(
        0,
        async (request) => new Response(request.url),
        { hostname: '::1' },
      );
      handles.push(handle);

      const raw = await rawRequest(handle.port, 'GET /v6 HTTP/1.0\r\n\r\n', '::1');

      expect(raw).toContain(`http://[::1]:${handle.port}/v6`);
    });
  });

  describe('Given a request with a malformed Host header', () => {
    it('then the client receives a 400 without the handler running', async () => {
      let called = false;
      const handle = await listen(async () => {
        called = true;
        return new Response('ok');
      });

      const raw = await rawRequest(
        handle.port,
        'GET / HTTP/1.1\r\nHost: not a host\r\nConnection: close\r\n\r\n',
      );

      expect(raw.startsWith('HTTP/1.1 400')).toBe(true);
      expect(called).toBe(false);
    });

    it('then a Host with a path is rejected instead of shifting the request path', async () => {
      let called = false;
      const handle = await listen(async () => {
        called = true;
        return new Response('ok');
      });

      const raw = await rawRequest(
        handle.port,
        'GET /health HTTP/1.1\r\nHost: evil.com/path\r\nConnection: close\r\n\r\n',
      );

      expect(raw.startsWith('HTTP/1.1 400')).toBe(true);
      expect(called).toBe(false);
    });
  });

  describe('Given a port that is already in use', () => {
    it('then listen() rejects with the bind error', async () => {
      const first = await listen(async () => new Response('ok'));

      await expect(
        withTimeout(
          createNodeAdapter().listen(first.port, async () => new Response('ok'), {
            hostname: '127.0.0.1',
          }),
          'second listen',
        ),
      ).rejects.toThrow('EADDRINUSE');
    });
  });

  describe('Given a HEAD request and a handler returning a body', () => {
    it('then the response ends without reading the body', async () => {
      let markCancelled = () => {};
      const cancelled = new Promise<void>((resolve) => {
        markCancelled = resolve;
      });
      const handle = await listen(async () => {
        const body = new ReadableStream<Uint8Array>({
          cancel() {
            markCancelled();
          },
        });
        return new Response(body, { headers: { 'x-kind': 'stream' } });
      });

      const res = await withTimeout(
        fetch(`http://127.0.0.1:${handle.port}/`, { method: 'HEAD' }),
        'fetch',
      );

      expect(res.headers.get('x-kind')).toBe('stream');
      expect(await withTimeout(res.text(), 'empty body')).toBe('');
      await withTimeout(cancelled, 'body cancel');
    });
  });

  describe('Given a handler that cancels the request body', () => {
    it('then the server stops reading the upload and still responds', async () => {
      const handle = await listen(async (request) => {
        await request.body!.cancel();
        return new Response('ignored body');
      });

      const res = await withTimeout(
        fetch(`http://127.0.0.1:${handle.port}/`, { method: 'POST', body: 'x'.repeat(1024) }),
        'fetch',
      );

      expect(await withTimeout(res.text(), 'body')).toBe('ignored body');
    });
  });

  describe('Given a response body larger than the socket buffer', () => {
    it('then every byte arrives in order', async () => {
      const chunk = new Uint8Array(1024 * 1024).fill(7);
      const chunkCount = 16;
      const handle = await listen(async () => {
        let sent = 0;
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent === chunkCount) controller.close();
            else {
              sent++;
              controller.enqueue(chunk);
            }
          },
        });
        return new Response(body);
      });

      const res = await withTimeout(fetch(`http://127.0.0.1:${handle.port}/`), 'fetch');
      const bytes = new Uint8Array(await withTimeout(res.arrayBuffer(), 'body'));

      expect(bytes.byteLength).toBe(chunk.byteLength * chunkCount);
      expect(bytes.every((byte) => byte === 7)).toBe(true);
    });
  });
});
