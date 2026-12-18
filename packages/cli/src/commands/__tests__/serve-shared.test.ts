import { describe, expect, it, spyOn } from '@vertz/test';
import { generateKeyPairSync } from 'node:crypto';
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import { createDb } from '@vertz/db';
import { authModels, createServer } from '@vertz/server';
import {
  createNodeListener,
  initializeApp,
  type NodeRequestLike,
  type NodeResponseLike,
  requestUrl,
  resolveApiHandler,
  toNodeHeaders,
  withErrorLogging,
  writeWebResponse,
} from '../serve-shared';

const handler = async () => new Response('handler');
const requestHandler = async () => new Response('requestHandler');

describe('Feature: resolveApiHandler picks the handler that serves the whole API', () => {
  describe('Given an app with requestHandler (createServer with auth)', () => {
    it('then returns requestHandler, which also serves /api/auth/*', async () => {
      const result = resolveApiHandler({ default: { handler, requestHandler } });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(await (await result.data(new Request('http://x/api/auth/session'))).text()).toBe(
        'requestHandler',
      );
    });
  });

  describe('Given a plain app with only handler', () => {
    it('then returns handler', async () => {
      const result = resolveApiHandler({ default: { handler } });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(await (await result.data(new Request('http://x/api/tasks'))).text()).toBe('handler');
    });
  });

  describe('Given a module without a handler function', () => {
    it('then returns an error naming the expected export', () => {
      const result = resolveApiHandler({ default: { handler: 'nope' } });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toContain(
        'API module must export default with a .handler function',
      );
    });
  });
});

describe('Feature: withErrorLogging keeps the real cause in the server log', () => {
  describe('Given a handler that throws a non-Error value', () => {
    it('then logs the thrown value and answers a generic 500', async () => {
      const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
      try {
        const thrown = { code: 'QUERY_ERROR', message: 'Failed to initialize SQLite database' };
        const safe = withErrorLogging(async () => {
          throw thrown;
        });

        const response = await safe(new Request('http://x/api/tasks'));

        expect(response.status).toBe(500);
        expect(await response.text()).toBe('Internal Server Error');
        expect(errorSpy).toHaveBeenCalledWith(
          '[vertz] Unhandled error in request handler:',
          thrown,
        );
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('Given a handler that throws an Error with internal details', () => {
    it('then does not leak the message in the response', async () => {
      const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
      try {
        const safe = withErrorLogging(() => {
          throw new Error('password=secret');
        });

        const response = await safe(new Request('http://x/api/tasks'));

        expect(await response.text()).not.toContain('secret');
      } finally {
        errorSpy.mockRestore();
      }
    });
  });
});

interface CapturedResponse {
  status: number;
  headers: OutgoingHttpHeaders;
  chunks: Uint8Array[];
  ended: boolean;
  destroyed: Error | undefined;
}

function fakeNodeResponse(): { res: NodeResponseLike; captured: CapturedResponse } {
  const captured: CapturedResponse = {
    status: 0,
    headers: {},
    chunks: [],
    ended: false,
    destroyed: undefined,
  };
  const res: NodeResponseLike = {
    get headersSent() {
      return captured.status !== 0;
    },
    writeHead(status, headers) {
      captured.status = status;
      captured.headers = headers;
    },
    write(chunk) {
      captured.chunks.push(chunk);
    },
    end(chunk) {
      if (chunk !== undefined) captured.chunks.push(Buffer.from(chunk));
      captured.ended = true;
    },
    destroy(error) {
      captured.destroyed = error;
    },
  };
  return { res, captured };
}

function fakeNodeRequest(init: {
  url: string;
  method?: string;
  headers?: IncomingHttpHeaders;
  body?: string;
}): NodeRequestLike {
  const body = init.body === undefined ? [] : [Buffer.from(init.body)];
  return {
    url: init.url,
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    async *[Symbol.asyncIterator]() {
      yield* body;
    },
  };
}

describe('Feature: requestUrl derives the public origin of a node request', () => {
  describe('Given a Host header', () => {
    it('then builds the URL from the Host header, not the bind address', () => {
      const url = requestUrl(
        fakeNodeRequest({ url: '/api/tasks?x=1', headers: { host: 'api.example.com' } }),
        '0.0.0.0:3000',
      );

      expect(url).toBe('http://api.example.com/api/tasks?x=1');
    });
  });

  describe('Given an x-forwarded-proto header with several values', () => {
    it('then uses the first value as the scheme', () => {
      const url = requestUrl(
        fakeNodeRequest({
          url: '/api/tasks',
          headers: { host: 'api.example.com', 'x-forwarded-proto': 'https, http' },
        }),
        '0.0.0.0:3000',
      );

      expect(url).toBe('https://api.example.com/api/tasks');
    });
  });

  describe('Given an x-forwarded-proto header that is not http or https', () => {
    it('then falls back to http', () => {
      const url = requestUrl(
        fakeNodeRequest({
          url: '/',
          headers: { host: 'api.example.com', 'x-forwarded-proto': 'javascript' },
        }),
        '0.0.0.0:3000',
      );

      expect(url).toBe('http://api.example.com/');
    });
  });

  describe('Given an x-forwarded-host header with several values', () => {
    it('then uses its first value as the host instead of the Host header', () => {
      const url = requestUrl(
        fakeNodeRequest({
          url: '/api/auth/signin',
          headers: {
            host: 'app-internal:3000',
            'x-forwarded-host': 'api.example.com, proxy.internal',
            'x-forwarded-proto': 'https',
          },
        }),
        '0.0.0.0:3000',
      );

      expect(url).toBe('https://api.example.com/api/auth/signin');
    });
  });

  describe('Given an x-forwarded-host header that is not a valid host', () => {
    it('then ignores it and uses the Host header', () => {
      const url = requestUrl(
        fakeNodeRequest({
          url: '/health',
          headers: { host: 'api.example.com', 'x-forwarded-host': 'evil.com/path' },
        }),
        '0.0.0.0:3000',
      );

      expect(url).toBe('http://api.example.com/health');
    });
  });

  describe('Given no Host header', () => {
    it('then falls back to the bind address and listening port', () => {
      const url = requestUrl(fakeNodeRequest({ url: '/health' }), '0.0.0.0:41234');

      expect(url).toBe('http://0.0.0.0:41234/health');
    });
  });

  describe('Given a Host header that is not a valid host', () => {
    it('then falls back to the bind address', () => {
      const url = requestUrl(
        fakeNodeRequest({ url: '/health', headers: { host: 'evil.com/path' } }),
        '127.0.0.1:3000',
      );

      expect(url).toBe('http://127.0.0.1:3000/health');
    });
  });
});

describe('Feature: toNodeHeaders keeps every Set-Cookie header', () => {
  describe('Given a response with two Set-Cookie headers', () => {
    it('then returns both cookies as an array', () => {
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', 'a=1; Path=/');
      headers.append('set-cookie', 'b=2; Path=/');

      const nodeHeaders = toNodeHeaders(headers);

      expect(nodeHeaders['set-cookie']).toEqual(['a=1; Path=/', 'b=2; Path=/']);
      expect(nodeHeaders['content-type']).toBe('application/json');
    });
  });
});

describe('Feature: writeWebResponse streams the body to the node response', () => {
  describe('Given a response body', () => {
    it('then writes status, headers and the body', async () => {
      const { res, captured } = fakeNodeResponse();

      await writeWebResponse(new Response('hello', { status: 201 }), res);

      expect(captured.status).toBe(201);
      expect(Buffer.concat(captured.chunks).toString()).toBe('hello');
      expect(captured.ended).toBe(true);
    });
  });

  describe('Given a body write that fails after the headers were sent', () => {
    it('then destroys the socket instead of writing an error body', async () => {
      const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
      try {
        const failure = new Error('socket write failed');
        const listener = createNodeListener(
          async () => new Response('partial body'),
          () => '127.0.0.1:3000',
        );
        const { res, captured } = fakeNodeResponse();
        res.write = () => {
          throw failure;
        };

        await listener(fakeNodeRequest({ url: '/' }), res);

        expect(captured.status).toBe(200);
        expect(captured.destroyed).toBe(failure);
        expect(captured.ended).toBe(false);
      } finally {
        errorSpy.mockRestore();
      }
    });
  });
});

describe('Feature: initializeApp prepares the app before serving', () => {
  describe('Given an app that exposes initialize()', () => {
    it('then calls it once', async () => {
      let calls = 0;
      const result = await initializeApp({
        default: {
          handler,
          initialize: async () => {
            calls++;
          },
        },
      });

      expect(result.ok).toBe(true);
      expect(calls).toBe(1);
    });
  });

  describe('Given an app whose initialize() rejects', () => {
    it('then returns an error that keeps the cause', async () => {
      const cause = new Error('no such table');
      const result = await initializeApp({
        default: {
          handler,
          initialize: async () => {
            throw cause;
          },
        },
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toContain('Failed to initialize the app: no such table');
      expect(result.error.cause).toBe(cause);
    });
  });

  describe('Given an app without initialize()', () => {
    it('then succeeds without doing anything', async () => {
      const result = await initializeApp({ default: { handler } });

      expect(result.ok).toBe(true);
    });
  });
});

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

describe('Feature: the serve path answers auth requests of a createServer({ auth }) app', () => {
  describe('Given a production auth app served through the node listener', () => {
    describe('When a sign-up POST arrives with an Origin matching the Host', () => {
      it('then succeeds and sends both session cookies', async () => {
        const db = createDb({ models: { ...authModels }, dialect: 'sqlite', path: ':memory:' });
        const app = createServer({
          entities: [],
          db,
          auth: {
            session: { strategy: 'jwt', ttl: '60s' },
            privateKey: privateKey as string,
            publicKey: publicKey as string,
            emailPassword: { enabled: true },
            isProduction: true,
            issuer: 'https://api.example.com',
            audience: 'serve-test',
          },
        });
        const mod = { default: app };
        const initialized = await initializeApp(mod);
        expect(initialized.ok).toBe(true);
        const resolved = resolveApiHandler(mod);
        if (!resolved.ok) throw resolved.error;
        const listener = createNodeListener(withErrorLogging(resolved.data), () => '0.0.0.0:3000');
        const { res, captured } = fakeNodeResponse();

        await listener(
          fakeNodeRequest({
            url: '/api/auth/signup',
            method: 'POST',
            headers: {
              host: 'api.example.com',
              origin: 'https://api.example.com',
              'x-forwarded-proto': 'https',
              'x-vtz-request': '1',
              'content-type': 'application/json',
            },
            body: JSON.stringify({ email: 'serve@example.com', password: 'password123' }),
          }),
          res,
        );

        expect(captured.status).toBe(201);
        expect(captured.headers['set-cookie']).toHaveLength(2);
      });
    });
  });
});
