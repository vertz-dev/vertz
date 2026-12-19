import { describe, expect, it, vi } from 'vitest';
import type { AppBuilder } from '@vertz/core';
import { createHandler, INIT_TIMEOUT_MS } from '../src/handler.js';

function mockApp(handler?: (...args: unknown[]) => Promise<Response>): AppBuilder {
  return {
    handler: handler ?? vi.fn().mockResolvedValue(new Response('OK')),
  } as unknown as AppBuilder;
}

describe('createHandler', () => {
  it('returns proper Worker export with fetch method', () => {
    const mockHandler = vi.fn().mockResolvedValue(new Response('OK'));
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp);

    expect(worker).toHaveProperty('fetch');
    expect(typeof worker.fetch).toBe('function');
  });

  it('forwards requests to the vertz handler', async () => {
    const mockResponse = new Response('Hello from handler');
    const mockHandler = vi.fn().mockResolvedValue(mockResponse);
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp);
    const request = new Request('https://example.com/api/test');
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    const response = await worker.fetch(request, mockEnv, mockCtx);

    expect(mockHandler).toHaveBeenCalledWith(request);
    expect(response).toBe(mockResponse);
  });

  it('strips apiPrefix prefix from pathname', async () => {
    const mockHandler = vi.fn().mockResolvedValue(new Response('OK'));
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp, { apiPrefix: '/api' });
    const request = new Request('https://example.com/api/users');
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    await worker.fetch(request, mockEnv, mockCtx);

    expect(mockHandler).toHaveBeenCalledTimes(1);
    const calledRequest = mockHandler.mock.calls[0][0] as Request;
    const url = new URL(calledRequest.url);
    expect(url.pathname).toBe('/users');
  });

  it('strips apiPrefix with trailing slash correctly', async () => {
    const mockHandler = vi.fn().mockResolvedValue(new Response('OK'));
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp, { apiPrefix: '/api' });
    const request = new Request('https://example.com/api/');
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    await worker.fetch(request, mockEnv, mockCtx);

    const calledRequest = mockHandler.mock.calls[0][0] as Request;
    const url = new URL(calledRequest.url);
    expect(url.pathname).toBe('/');
  });

  it('handles apiPrefix when pathname does not start with apiPrefix', async () => {
    const mockHandler = vi.fn().mockResolvedValue(new Response('OK'));
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp, { apiPrefix: '/api' });
    const request = new Request('https://example.com/other/path');
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    await worker.fetch(request, mockEnv, mockCtx);

    const calledRequest = mockHandler.mock.calls[0][0] as Request;
    const url = new URL(calledRequest.url);
    expect(url.pathname).toBe('/other/path');
  });

  it('preserves query parameters when stripping apiPrefix', async () => {
    const mockHandler = vi.fn().mockResolvedValue(new Response('OK'));
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp, { apiPrefix: '/api' });
    const request = new Request('https://example.com/api/users?page=1&limit=10');
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    await worker.fetch(request, mockEnv, mockCtx);

    const calledRequest = mockHandler.mock.calls[0][0] as Request;
    const url = new URL(calledRequest.url);
    expect(url.pathname).toBe('/users');
    expect(url.searchParams.get('page')).toBe('1');
    expect(url.searchParams.get('limit')).toBe('10');
  });

  it('preserves request headers and method', async () => {
    const mockHandler = vi.fn().mockResolvedValue(new Response('OK'));
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp, { apiPrefix: '/api' });
    const request = new Request('https://example.com/api/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token123',
      },
    });
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    await worker.fetch(request, mockEnv, mockCtx);

    const calledRequest = mockHandler.mock.calls[0][0] as Request;
    expect(calledRequest.method).toBe('POST');
    expect(calledRequest.headers.get('Content-Type')).toBe('application/json');
    expect(calledRequest.headers.get('Authorization')).toBe('Bearer token123');
  });

  it('works without apiPrefix option', async () => {
    const mockResponse = new Response('No apiPrefix');
    const mockHandler = vi.fn().mockResolvedValue(mockResponse);
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp);
    const request = new Request('https://example.com/api/test');
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    const response = await worker.fetch(request, mockEnv, mockCtx);

    expect(mockHandler).toHaveBeenCalledWith(request);
    expect(response).toBe(mockResponse);
    const calledRequest = mockHandler.mock.calls[0][0] as Request;
    expect(new URL(calledRequest.url).pathname).toBe('/api/test');
  });

  it('returns 500 response when handler throws an error', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const testError = new Error('Test error');
    const mockHandler = vi.fn().mockRejectedValue(testError);
    const mockApp = {
      handler: mockHandler,
    } as unknown as AppBuilder;

    const worker = createHandler(mockApp);
    const request = new Request('https://example.com/api/test');
    const mockEnv = {};
    const mockCtx = {} as ExecutionContext;

    const response = await worker.fetch(request, mockEnv, mockCtx);

    expect(mockHandler).toHaveBeenCalledWith(request);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Internal Server Error');
    expect(consoleErrorSpy).toHaveBeenCalledWith('Unhandled error in worker:', testError);

    consoleErrorSpy.mockRestore();
  });
});

describe('Feature: createHandler(app) serves auth routes', () => {
  describe('Given an app with requestHandler (ServerInstance with auth)', () => {
    describe('When a request arrives at /api/auth/session', () => {
      it('Then routes it to requestHandler instead of handler', async () => {
        const handler = vi.fn().mockResolvedValue(new Response('handler'));
        const requestHandler = vi.fn().mockResolvedValue(new Response('requestHandler'));
        const appWithAuth = { handler, requestHandler } as unknown as AppBuilder;

        const worker = createHandler(appWithAuth);
        const response = await worker.fetch(
          new Request('https://example.com/api/auth/session'),
          {},
          {} as ExecutionContext,
        );

        expect(requestHandler).toHaveBeenCalledTimes(1);
        expect(handler).not.toHaveBeenCalled();
        expect(await response.text()).toBe('requestHandler');
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Config-based createHandler (lazy app init)
// ---------------------------------------------------------------------------

describe('createHandler (config object)', () => {
  const mockEnv = { DB: {} };
  const mockCtx = {} as ExecutionContext;

  describe('Feature: API-only routing', () => {
    describe('Given a config without apiPrefix', () => {
      describe('When a request arrives at /api/todos', () => {
        it('Then routes to the app handler', async () => {
          const apiHandler = vi.fn().mockResolvedValue(new Response('OK'));
          const worker = createHandler({ app: () => mockApp(apiHandler) });

          const response = await worker.fetch(
            new Request('https://example.com/api/todos'),
            mockEnv,
            mockCtx,
          );

          expect(apiHandler).toHaveBeenCalled();
          expect(await response.text()).toBe('OK');
        });
      });

      describe('When a request arrives at a non-API path /dashboard', () => {
        it('Then returns a 404 JSON response without calling the app handler', async () => {
          const apiHandler = vi.fn().mockResolvedValue(new Response('API'));
          const worker = createHandler({ app: () => mockApp(apiHandler) });

          const response = await worker.fetch(
            new Request('https://example.com/dashboard'),
            mockEnv,
            mockCtx,
          );

          expect(apiHandler).not.toHaveBeenCalled();
          expect(response.status).toBe(404);
          expect(response.headers.get('Content-Type')).toBe('application/json');
          expect(await response.json()).toEqual({
            error: { code: 'NotFound', message: 'Not Found' },
          });
        });
      });
    });

    describe('Given a config with explicit apiPrefix "/v1"', () => {
      describe('When a request arrives at /v1/todos', () => {
        it('Then routes to the app handler', async () => {
          const apiHandler = vi.fn().mockResolvedValue(new Response('OK'));
          const worker = createHandler({ app: () => mockApp(apiHandler), apiPrefix: '/v1' });

          const response = await worker.fetch(
            new Request('https://example.com/v1/todos'),
            mockEnv,
            mockCtx,
          );

          expect(apiHandler).toHaveBeenCalled();
          expect(await response.text()).toBe('OK');
        });
      });

      describe('When a request arrives at /api/todos', () => {
        it('Then returns 404 JSON', async () => {
          const apiHandler = vi.fn().mockResolvedValue(new Response('OK'));
          const worker = createHandler({ app: () => mockApp(apiHandler), apiPrefix: '/v1' });

          const response = await worker.fetch(
            new Request('https://example.com/api/todos'),
            mockEnv,
            mockCtx,
          );

          expect(apiHandler).not.toHaveBeenCalled();
          expect(response.status).toBe(404);
        });
      });
    });

    describe('Given a config with an empty apiPrefix', () => {
      it('Then routes every request to the app handler', async () => {
        const apiHandler = vi.fn().mockResolvedValue(new Response('OK'));
        const worker = createHandler({ app: () => mockApp(apiHandler), apiPrefix: '' });

        const response = await worker.fetch(
          new Request('https://example.com/anything'),
          mockEnv,
          mockCtx,
        );

        expect(apiHandler).toHaveBeenCalled();
        expect(await response.text()).toBe('OK');
      });
    });

    describe('Given a config without apiPrefix and an app with apiPrefix "/v2" (#2131)', () => {
      it('Then reads apiPrefix from the app instance', async () => {
        const apiHandler = vi.fn().mockResolvedValue(new Response('OK'));
        const appInstance = { ...mockApp(apiHandler), apiPrefix: '/v2' };
        const worker = createHandler({ app: () => appInstance as unknown as AppBuilder });

        const response = await worker.fetch(
          new Request('https://example.com/v2/todos'),
          mockEnv,
          mockCtx,
        );

        expect(apiHandler).toHaveBeenCalled();
        expect(await response.text()).toBe('OK');
      });
    });
  });

  describe('Feature: securityHeaders defaults to true', () => {
    describe('Given a config without securityHeaders', () => {
      it('Then includes security headers on API responses', async () => {
        const worker = createHandler({
          app: () => mockApp(vi.fn().mockResolvedValue(new Response('OK'))),
        });

        const response = await worker.fetch(
          new Request('https://example.com/api/test'),
          mockEnv,
          mockCtx,
        );

        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
        expect(response.headers.get('X-Frame-Options')).toBe('DENY');
        expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
        expect(response.headers.get('Strict-Transport-Security')).toBe(
          'max-age=31536000; includeSubDomains',
        );
        expect(response.headers.get('Content-Security-Policy')).toBe(
          "default-src 'none'; frame-ancestors 'none'",
        );
      });

      it('Then includes security headers on 404 responses', async () => {
        const worker = createHandler({ app: () => mockApp() });

        const response = await worker.fetch(new Request('https://example.com/'), mockEnv, mockCtx);

        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
        expect(response.headers.get('X-Frame-Options')).toBe('DENY');
      });
    });

    describe('Given securityHeaders: false', () => {
      it('Then does not include security headers', async () => {
        const worker = createHandler({
          app: () => mockApp(vi.fn().mockResolvedValue(new Response('OK'))),
          securityHeaders: false,
        });

        const response = await worker.fetch(
          new Request('https://example.com/api/test'),
          mockEnv,
          mockCtx,
        );

        expect(response.headers.get('X-Content-Type-Options')).toBeNull();
        expect(response.headers.get('X-Frame-Options')).toBeNull();
        expect(response.headers.get('Content-Security-Policy')).toBeNull();
      });
    });
  });

  it('passes env to the app factory and caches the result', async () => {
    const apiHandler = vi.fn().mockImplementation(() => Promise.resolve(new Response('OK')));
    const appFactory = vi.fn().mockReturnValue(mockApp(apiHandler));

    const worker = createHandler({ app: appFactory, apiPrefix: '/api' });

    // First request — factory called
    await worker.fetch(new Request('https://example.com/api/x'), mockEnv, mockCtx);
    expect(appFactory).toHaveBeenCalledTimes(1);
    expect(appFactory).toHaveBeenCalledWith(mockEnv);

    // Second request — factory NOT called again (cached per isolate)
    await worker.fetch(new Request('https://example.com/api/y'), mockEnv, mockCtx);
    expect(appFactory).toHaveBeenCalledTimes(1);
  });

  it('passes full URL to app handler (no apiPrefix stripping)', async () => {
    const apiHandler = vi.fn().mockResolvedValue(new Response('OK'));
    const worker = createHandler({ app: () => mockApp(apiHandler), apiPrefix: '/api' });

    await worker.fetch(new Request('https://example.com/api/todos/123'), mockEnv, mockCtx);

    const calledRequest = apiHandler.mock.calls[0][0] as Request;
    expect(new URL(calledRequest.url).pathname).toBe('/api/todos/123');
  });

  it('returns 500 when app handler throws', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const worker = createHandler({
      app: () => mockApp(vi.fn().mockRejectedValue(new Error('DB connection failed'))),
      apiPrefix: '/api',
    });

    const response = await worker.fetch(
      new Request('https://example.com/api/test'),
      mockEnv,
      mockCtx,
    );

    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Internal Server Error');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    consoleErrorSpy.mockRestore();
  });

  describe('Feature: Auto-detect requestHandler', () => {
    describe('Given an app with requestHandler (ServerInstance with auth)', () => {
      it('Then routes API requests to requestHandler', async () => {
        const handler = vi.fn().mockResolvedValue(new Response('handler'));
        const requestHandler = vi.fn().mockResolvedValue(new Response('requestHandler'));
        const appWithAuth = { handler, requestHandler } as unknown as AppBuilder;

        const worker = createHandler({ app: () => appWithAuth, apiPrefix: '/api' });

        const response = await worker.fetch(
          new Request('https://example.com/api/auth/signin'),
          mockEnv,
          mockCtx,
        );

        expect(requestHandler).toHaveBeenCalled();
        expect(handler).not.toHaveBeenCalled();
        expect(await response.text()).toBe('requestHandler');
      });
    });

    describe('Given an app without requestHandler (plain AppBuilder)', () => {
      it('Then routes to handler', async () => {
        const handler = vi.fn().mockResolvedValue(new Response('handler'));
        const plainApp = { handler } as unknown as AppBuilder;

        const worker = createHandler({ app: () => plainApp, apiPrefix: '/api' });

        const response = await worker.fetch(
          new Request('https://example.com/api/todos'),
          mockEnv,
          mockCtx,
        );

        expect(handler).toHaveBeenCalled();
        expect(await response.text()).toBe('handler');
      });
    });
  });
});

// ---------------------------------------------------------------------------
// app.initialize() — auth tables etc. — once per isolate, before the first request
// ---------------------------------------------------------------------------

function initializableApp(initialize: () => Promise<void>): AppBuilder {
  return {
    handler: vi.fn().mockResolvedValue(new Response('handler')),
    initialize,
  } as unknown as AppBuilder;
}

describe('Feature: createHandler initializes the app before serving', () => {
  const ctx = {} as ExecutionContext;
  const forms = [
    ['createHandler(app)', (app: AppBuilder) => createHandler(app)],
    ['createHandler({ app })', (app: AppBuilder) => createHandler({ app: () => app })],
  ] as const;

  for (const [name, build] of forms) {
    describe(`Given ${name} with an app that exposes initialize()`, () => {
      describe('When several requests arrive, the first while initialize() is pending', () => {
        it('Then calls initialize() once and waits for it before handling', async () => {
          const order: string[] = [];
          let release: () => void = () => {};
          const initialize = vi.fn(
            () =>
              new Promise<void>((resolve) => {
                release = () => {
                  order.push('initialized');
                  resolve();
                };
              }),
          );
          const app = initializableApp(initialize);
          (app as { handler: unknown }).handler = async () => {
            order.push('handled');
            return new Response('ok');
          };
          const worker = build(app);

          const first = worker.fetch(new Request('https://example.com/api/a'), {}, ctx);
          const second = worker.fetch(new Request('https://example.com/api/b'), {}, ctx);
          await Promise.resolve();
          release();
          await Promise.all([first, second]);
          await worker.fetch(new Request('https://example.com/api/c'), {}, ctx);

          expect(initialize).toHaveBeenCalledTimes(1);
          expect(order).toEqual(['initialized', 'handled', 'handled', 'handled']);
        });
      });

      describe('When initialize() fails on the first request', () => {
        it('Then answers 500, logs the cause, and retries on the next request', async () => {
          const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
          try {
            const cause = new Error('no such table: auth_users');
            let attempts = 0;
            const initialize = vi.fn(async () => {
              attempts++;
              if (attempts === 1) throw cause;
            });
            const worker = build(initializableApp(initialize));

            const failed = await worker.fetch(new Request('https://example.com/api/a'), {}, ctx);
            const retried = await worker.fetch(new Request('https://example.com/api/a'), {}, ctx);

            expect(failed.status).toBe(500);
            expect(await failed.text()).not.toContain('auth_users');
            expect(consoleErrorSpy).toHaveBeenCalledWith(
              '[vertz] Failed to initialize the app:',
              cause,
            );
            expect(initialize).toHaveBeenCalledTimes(2);
            expect(retried.status).toBe(200);
          } finally {
            consoleErrorSpy.mockRestore();
          }
        });
      });

      describe('When the request that starts initialize() carries an ExecutionContext', () => {
        it('Then hands the pending initialize() to ctx.waitUntil() once', async () => {
          let release: () => void = () => {};
          const initialize = vi.fn(
            () =>
              new Promise<void>((resolve) => {
                release = resolve;
              }),
          );
          const waitUntil = vi.fn();
          const workerCtx = { waitUntil, passThroughOnException: () => {} } as ExecutionContext;
          const worker = build(initializableApp(initialize));

          const first = worker.fetch(new Request('https://example.com/api/a'), {}, workerCtx);
          const second = worker.fetch(new Request('https://example.com/api/b'), {}, workerCtx);
          await Promise.resolve();
          release();
          await Promise.all([first, second]);

          expect(waitUntil).toHaveBeenCalledTimes(1);
          expect(waitUntil.mock.calls[0][0]).toBeInstanceOf(Promise);
        });
      });

      describe('When initialize() never settles', () => {
        it('Then answers 500 after the init timeout, logs it, and retries on the next request', async () => {
          const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
          vi.useFakeTimers();
          try {
            let attempts = 0;
            const initialize = vi.fn(() => {
              attempts++;
              return attempts === 1 ? new Promise<void>(() => {}) : Promise.resolve();
            });
            const worker = build(initializableApp(initialize));

            const pending = worker.fetch(new Request('https://example.com/api/a'), {}, ctx);
            for (let i = 0; i < 5; i++) await Promise.resolve();
            vi.advanceTimersByTime(INIT_TIMEOUT_MS);
            const timedOut = await pending;
            const retried = await worker.fetch(new Request('https://example.com/api/a'), {}, ctx);

            expect(timedOut.status).toBe(500);
            expect(consoleErrorSpy).toHaveBeenCalledWith(
              '[vertz] Failed to initialize the app:',
              expect.any(Error),
            );
            const logged = consoleErrorSpy.mock.calls[0][1] as Error;
            expect(logged.message).toContain('timed out');
            expect(initialize).toHaveBeenCalledTimes(2);
            expect(retried.status).toBe(200);
          } finally {
            vi.useRealTimers();
            consoleErrorSpy.mockRestore();
          }
        });
      });
    });
  }
});

describe('Feature: createHandler({ app }) survives an app factory that throws', () => {
  describe('Given config.app(env) throws on the first request', () => {
    describe('When requests arrive', () => {
      it('Then answers a generic 500, logs the cause, and retries the factory next time', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
          const cause = new Error('missing binding: DB');
          let calls = 0;
          const factory = vi.fn(() => {
            calls++;
            if (calls === 1) throw cause;
            return mockApp();
          });
          const worker = createHandler({ app: factory });

          const failed = await worker.fetch(
            new Request('https://example.com/api/a'),
            {},
            {} as ExecutionContext,
          );
          const retried = await worker.fetch(
            new Request('https://example.com/api/a'),
            {},
            {} as ExecutionContext,
          );

          expect(failed.status).toBe(500);
          expect(await failed.text()).toBe('Internal Server Error');
          expect(failed.headers.get('X-Content-Type-Options')).toBe('nosniff');
          expect(consoleErrorSpy).toHaveBeenCalledWith('[vertz] Failed to create the app:', cause);
          expect(factory).toHaveBeenCalledTimes(2);
          expect(retried.status).toBe(200);
        } finally {
          consoleErrorSpy.mockRestore();
        }
      });
    });
  });
});
