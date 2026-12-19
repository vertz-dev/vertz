import { describe, expect, it, spyOn } from '@vertz/test';
import { generateKeyPairSync } from 'node:crypto';
import { createDb } from '@vertz/db';
import { authModels, createServer } from '@vertz/server';
import {
  initializeApp,
  publicUrl,
  resolveApiHandler,
  withErrorLogging,
  withPublicUrl,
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

describe('Feature: publicUrl derives the URL the client sees', () => {
  describe('Given a request without forwarded headers', () => {
    it('then keeps the URL the server built from the Host header', () => {
      const url = publicUrl(new Request('http://api.example.com/api/tasks?x=1'));

      expect(url).toBe('http://api.example.com/api/tasks?x=1');
    });
  });

  describe('Given an x-forwarded-proto header with several values', () => {
    it('then uses the first value as the scheme', () => {
      const url = publicUrl(
        new Request('http://api.example.com/api/tasks', {
          headers: { 'x-forwarded-proto': 'https, http' },
        }),
      );

      expect(url).toBe('https://api.example.com/api/tasks');
    });
  });

  describe('Given an x-forwarded-proto header that is not http or https', () => {
    it('then keeps the scheme of the request', () => {
      const url = publicUrl(
        new Request('http://api.example.com/', { headers: { 'x-forwarded-proto': 'javascript' } }),
      );

      expect(url).toBe('http://api.example.com/');
    });
  });

  describe('Given an x-forwarded-host header with several values', () => {
    it('then uses its first value as the host instead of the Host header', () => {
      const url = publicUrl(
        new Request('http://app-internal:3000/api/auth/signin', {
          headers: {
            'x-forwarded-host': 'api.example.com, proxy.internal',
            'x-forwarded-proto': 'https',
          },
        }),
      );

      expect(url).toBe('https://api.example.com/api/auth/signin');
    });
  });

  describe('Given an x-forwarded-host header that is not a valid host', () => {
    it('then ignores it and keeps the host of the request', () => {
      const url = publicUrl(
        new Request('http://api.example.com/health', {
          headers: { 'x-forwarded-host': 'evil.com/path' },
        }),
      );

      expect(url).toBe('http://api.example.com/health');
    });
  });
});

describe('Feature: withPublicUrl hands the app the URL the client sees', () => {
  describe('Given a request without forwarded headers', () => {
    it('then passes the same Request through', async () => {
      let received: Request | undefined;
      const request = new Request('http://api.example.com/');

      await withPublicUrl(async (req) => {
        received = req;
        return new Response('ok');
      })(request);

      expect(received).toBe(request);
    });
  });

  describe('Given a POST behind a proxy that sets x-forwarded-host and x-forwarded-proto', () => {
    it('then the app sees the public URL with the same method, headers and body', async () => {
      const handler = withPublicUrl(
        async (req) =>
          new Response(`${req.method} ${req.url} ${req.headers.get('x-a')} ${await req.text()}`),
      );

      const response = await handler(
        new Request('http://app-internal:3000/api/tasks?x=1', {
          method: 'POST',
          headers: {
            'x-a': '1',
            'x-forwarded-host': 'api.example.com',
            'x-forwarded-proto': 'https',
          },
          body: 'payload',
        }),
      );

      expect(await response.text()).toBe('POST https://api.example.com/api/tasks?x=1 1 payload');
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
  describe('Given a production auth app served behind a TLS-terminating proxy', () => {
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
        const serve = withPublicUrl(withErrorLogging(resolved.data));

        // The adapter builds the URL from the Host header; the proxy terminated TLS.
        const response = await serve(
          new Request('http://api.example.com/api/auth/signup', {
            method: 'POST',
            headers: {
              origin: 'https://api.example.com',
              'x-forwarded-proto': 'https',
              'x-vtz-request': '1',
              'content-type': 'application/json',
            },
            body: JSON.stringify({ email: 'serve@example.com', password: 'password123' }),
          }),
        );

        expect(response.status).toBe(201);
        expect(response.headers.getSetCookie()).toHaveLength(2);
      });
    });
  });
});
