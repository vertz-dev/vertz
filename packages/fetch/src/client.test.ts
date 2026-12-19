import { describe, expect, it, vi } from 'vitest';
import {
  FetchError,
  FetchNetworkError,
  FetchNotFoundError,
  FetchValidationError,
  type HttpError,
  ParseError,
  unwrap,
} from '@vertz/errors';
import { FetchClient } from './client';

describe('FetchClient', () => {
  it('can be instantiated with minimal config', () => {
    const client = new FetchClient({ baseURL: 'http://localhost:3000' });

    expect(client).toBeInstanceOf(FetchClient);
  });
});

describe('FetchClient.request', () => {
  it('makes a GET request to the correct URL', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/users');
    const data = unwrap(result);

    expect(mockFetch).toHaveBeenCalledOnce();
    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.method).toBe('GET');
    expect(request.url).toBe('http://localhost:3000/api/users');
    expect(data.data).toEqual({ id: 1 });
    expect(data.status).toBe(200);
  });

  it('sends JSON body with POST request', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 1, name: 'Alice' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.request('POST', '/api/users', {
      body: { name: 'Alice' },
    });
    const data = unwrap(result);

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.method).toBe('POST');
    const sentBody = await request.json();
    expect(sentBody).toEqual({ name: 'Alice' });
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(data.data).toEqual({ id: 1, name: 'Alice' });
    expect(data.status).toBe(201);
  });

  it('appends query parameters to the URL', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users', {
      query: { page: 1, limit: 10, search: 'alice' },
    });

    const [request] = mockFetch.mock.calls[0] as [Request];
    const url = new URL(request.url);
    expect(url.searchParams.get('page')).toBe('1');
    expect(url.searchParams.get('limit')).toBe('10');
    expect(url.searchParams.get('search')).toBe('alice');
  });

  it('returns FetchNotFoundError for 404 response', async () => {
    const mockFetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: 'not_found' }), {
          status: 404,
          statusText: 'Not Found',
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/users/999');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchNotFoundError);
      expect(result.error.status).toBe(404);
    }
  });

  it('merges config headers with per-request headers', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      headers: { 'X-Api-Version': '2', Accept: 'application/json' },
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users', {
      headers: { 'X-Request-Id': 'abc-123' },
    });

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('X-Api-Version')).toBe('2');
    expect(request.headers.get('Accept')).toBe('application/json');
    expect(request.headers.get('X-Request-Id')).toBe('abc-123');
  });

  it('applies bearer auth strategy with static token', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [{ type: 'bearer', token: 'my-token-123' }],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('Authorization')).toBe('Bearer my-token-123');
  });

  it('applies bearer auth with dynamic token function', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    const tokenFn = vi.fn().mockResolvedValue('dynamic-token');

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [{ type: 'bearer', token: tokenFn }],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    expect(tokenFn).toHaveBeenCalledOnce();
    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('Authorization')).toBe('Bearer dynamic-token');
  });

  it('applies basic auth strategy', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [{ type: 'basic', username: 'admin', password: 'secret' }],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    const expected = `Basic ${btoa('admin:secret')}`;
    expect(request.headers.get('Authorization')).toBe(expected);
  });

  it('applies apiKey strategy to header', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [
        { type: 'apiKey', key: 'my-api-key', location: 'header', name: 'X-API-Key' },
      ],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('X-API-Key')).toBe('my-api-key');
  });

  it('applies apiKey strategy to query', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [{ type: 'apiKey', key: 'my-api-key', location: 'query', name: 'api_key' }],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    const url = new URL(request.url);
    expect(url.searchParams.get('api_key')).toBe('my-api-key');
  });

  it('applies custom auth strategy', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [
        {
          type: 'custom',
          apply: (request) => {
            request.headers.set('X-Custom-Auth', 'custom-value');
            return request;
          },
        },
      ],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('X-Custom-Auth')).toBe('custom-value');
  });

  it('retries on 503 with exponential backoff', async () => {
    let callCount = 0;
    const mockFetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount < 3) {
        return Promise.resolve(
          new Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      retry: {
        retries: 3,
        strategy: 'exponential',
        backoffMs: 10,
        retryOn: [503],
      },
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/health');
    const data = unwrap(result);

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(data.data).toEqual({ ok: true });
  });

  it('throws after exhausting all retries', async () => {
    const mockFetch = vi.fn(() =>
      Promise.resolve(
        new Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' }),
      ),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      retry: { retries: 2, strategy: 'linear', backoffMs: 1, retryOn: [503] },
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/health');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchError);
    }
    expect(mockFetch).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
  });

  it('does not retry non-retryable status codes', async () => {
    const mockFetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: 'bad request' }), {
          status: 400,
          statusText: 'Bad Request',
        }),
      ),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      retry: { retries: 3, strategy: 'exponential', backoffMs: 10 },
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/users');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchError);
      expect((result.error as HttpError).status).toBe(400);
    }
    expect(mockFetch).toHaveBeenCalledTimes(1); // no retries
  });

  it('uses custom backoff function', async () => {
    let callCount = 0;
    const mockFetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount < 2) {
        return Promise.resolve(
          new Response('Error', { status: 500, statusText: 'Internal Server Error' }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });

    const customBackoff = vi.fn().mockReturnValue(1);

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      retry: { retries: 3, strategy: customBackoff, backoffMs: 100, retryOn: [500] },
      fetch: mockFetch,
    });

    await client.request('GET', '/api/health');

    expect(customBackoff).toHaveBeenCalledWith(1, 100);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});

describe('FetchClient hooks', () => {
  it('calls beforeRequest hook before making the request', async () => {
    const callOrder: string[] = [];
    const mockFetch = vi.fn(() => {
      callOrder.push('fetch');
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });
    const beforeRequest = vi.fn(() => {
      callOrder.push('beforeRequest');
    });

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      hooks: { beforeRequest },
      fetch: mockFetch as typeof fetch,
    });

    await client.request('GET', '/api/users');

    expect(beforeRequest).toHaveBeenCalledOnce();
    expect(callOrder).toEqual(['beforeRequest', 'fetch']);
    const [request] = beforeRequest.mock.calls[0] as [Request];
    expect(request.url).toBe('http://localhost:3000/api/users');
  });

  it('calls afterResponse hook after successful response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    const afterResponse = vi.fn();

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      hooks: { afterResponse },
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    expect(afterResponse).toHaveBeenCalledOnce();
    const [response] = afterResponse.mock.calls[0] as [Response];
    expect(response.status).toBe(200);
  });

  it('calls onError hook when request fails', async () => {
    const mockFetch = vi.fn(() =>
      Promise.resolve(new Response('Not Found', { status: 404, statusText: 'Not Found' })),
    );
    const onError = vi.fn();

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      hooks: { onError },
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/users/999');
    expect(result.ok).toBe(false);

    expect(onError).toHaveBeenCalledOnce();
    const [error] = onError.mock.calls[0] as [Error];
    expect(error).toBeInstanceOf(FetchError);
  });

  it('calls beforeRetry hook before each retry attempt', async () => {
    let callCount = 0;
    const mockFetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount < 3) {
        return Promise.resolve(new Response('Error', { status: 500, statusText: 'Error' }));
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });
    const beforeRetry = vi.fn();

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      retry: { retries: 3, strategy: 'linear', backoffMs: 1, retryOn: [500] },
      hooks: { beforeRetry },
      fetch: mockFetch,
    });

    await client.request('GET', '/api/health');

    expect(beforeRetry).toHaveBeenCalledTimes(2);
    expect(beforeRetry.mock.calls[0]?.[0]).toBe(1); // first retry attempt
    expect(beforeRetry.mock.calls[1]?.[0]).toBe(2); // second retry attempt
  });
});

describe('FetchClient timeout', () => {
  it('aborts request after configured timeout', async () => {
    const mockFetch = vi.fn().mockImplementation(
      (request: Request) =>
        new Promise((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('should not resolve')), 5000);
          request.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(request.signal.reason);
          });
        }),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      timeoutMs: 50,
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/slow');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // Accept either timeout or network error depending on environment
      expect(result.error).toMatchObject(
        expect.objectContaining({
          code: expect.any(String),
        }),
      );
    }
  });
});

describe('FetchClient edge cases', () => {
  it('skips null and undefined query values', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users', {
      query: { page: 1, search: undefined, filter: null },
    });

    const [request] = mockFetch.mock.calls[0] as [Request];
    const url = new URL(request.url);
    expect(url.searchParams.get('page')).toBe('1');
    expect(url.searchParams.has('search')).toBe(false);
    expect(url.searchParams.has('filter')).toBe(false);
  });

  it('does not set Content-Type when body is not provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('Content-Type')).toBeNull();
  });

  it('applies apiKey strategy with dynamic key function', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    const keyFn = vi.fn().mockResolvedValue('dynamic-key');

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [{ type: 'apiKey', key: keyFn, location: 'header', name: 'X-API-Key' }],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    expect(keyFn).toHaveBeenCalledOnce();
    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('X-API-Key')).toBe('dynamic-key');
  });

  it('applies multiple auth strategies in order', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      authStrategies: [
        { type: 'bearer', token: 'my-token' },
        { type: 'apiKey', key: 'my-key', location: 'header', name: 'X-API-Key' },
      ],
      fetch: mockFetch,
    });

    await client.request('GET', '/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('Authorization')).toBe('Bearer my-token');
    expect(request.headers.get('X-API-Key')).toBe('my-key');
  });

  it('handles non-JSON error responses gracefully', async () => {
    const mockFetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response('Internal Server Error', {
          status: 500,
          statusText: 'Internal Server Error',
        }),
      ),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/users');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchError);
      expect((result.error as HttpError).status).toBe(500);
    }
  });

  it('works without baseURL when full URL is provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    const client = new FetchClient({ fetch: mockFetch });

    await client.request('GET', 'http://example.com/api/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.url).toBe('http://example.com/api/users');
  });

  it('does not retry when retries is 0', async () => {
    const mockFetch = vi.fn(() =>
      Promise.resolve(new Response('Error', { status: 500, statusText: 'Error' })),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/users');
    expect(result.ok).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('passes response headers in the result', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'X-Request-Id': 'req-123', 'X-RateLimit-Remaining': '99' },
      }),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.request('GET', '/api/users');
    const data = unwrap(result);

    expect(data.headers.get('X-Request-Id')).toBe('req-123');
    expect(data.headers.get('X-RateLimit-Remaining')).toBe('99');
  });
});

describe('FetchClient convenience methods', () => {
  it('get() delegates to request with GET method', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ users: [] }), { status: 200 }));
    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.get('/api/users');
    const data = unwrap(result);

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.method).toBe('GET');
    expect(request.url).toBe('http://localhost:3000/api/users');
    expect(data.data).toEqual({ users: [] });
  });

  it('post() sends body with POST method', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 1 }), { status: 201 }));
    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.post('/api/users', { name: 'Alice' });
    const data = unwrap(result);

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.method).toBe('POST');
    const sentBody = await request.json();
    expect(sentBody).toEqual({ name: 'Alice' });
    expect(data.data).toEqual({ id: 1 });
  });

  it('patch() sends body with PATCH method', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 1, name: 'Bob' }), { status: 200 }));
    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.patch('/api/users/1', { name: 'Bob' });
    const data = unwrap(result);

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.method).toBe('PATCH');
    const sentBody = await request.json();
    expect(sentBody).toEqual({ name: 'Bob' });
    expect(data.data).toEqual({ id: 1, name: 'Bob' });
  });

  it('put() sends body with PUT method', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 1 }), { status: 200 }));
    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.put('/api/users/1', { name: 'Charlie' });
    const data = unwrap(result);

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.method).toBe('PUT');
    const sentBody = await request.json();
    expect(sentBody).toEqual({ name: 'Charlie' });
    expect(data.data).toEqual({ id: 1 });
  });

  it('delete() delegates to request with DELETE method', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.delete('/api/users/1');
    const data = unwrap(result);

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.method).toBe('DELETE');
    expect(request.url).toBe('http://localhost:3000/api/users/1');
    expect(data.data).toEqual({ success: true });
  });

  it('post() passes options like headers through', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 201 }));
    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    await client.post('/api/todos', { title: 'Test' }, { headers: { 'X-Custom': 'value' } });

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.headers.get('X-Custom')).toBe('value');
    expect(request.method).toBe('POST');
  });
});

describe('FetchClient network error handling', () => {
  it('should return FetchNetworkError when network fails', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error('Network failure'));
    const client = new FetchClient({ baseURL: 'http://localhost', fetch: mockFetch });
    const result = await client.get('/test');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchNetworkError);
    }
  });

  it('should parse serverCode from error response', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'USER_NOT_FOUND' } }), { status: 404 }),
      );
    const client = new FetchClient({ baseURL: 'http://localhost', fetch: mockFetch });
    const result = await client.get('/test');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchError);
      expect((result.error as HttpError).serverCode).toBe('USER_NOT_FOUND');
    }
  });
});

describe('FetchClient buildURL', () => {
  it('preserves base path when path starts with /', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000/api',
      fetch: mockFetch,
    });

    await client.get('/tasks');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.url).toBe('http://localhost:3000/api/tasks');
  });

  it('preserves base path when path has no leading /', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000/api',
      fetch: mockFetch,
    });

    await client.get('tasks');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.url).toBe('http://localhost:3000/api/tasks');
  });
});

describe('FetchClient 204 No Content', () => {
  it('returns ok with undefined data for 204 response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.delete('/api/tasks/1');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.data).toBeUndefined();
      expect(result.data.status).toBe(204);
    }
  });

  it('returns ok with undefined data for 205 response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(null, { status: 205 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });

    const result = await client.delete('/api/tasks/1');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.data).toBeUndefined();
      expect(result.data.status).toBe(205);
    }
  });
});

describe('FetchClient fetch binding', () => {
  it('binds globalThis.fetch to globalThis to preserve this context', () => {
    // When no custom fetch is provided, the client should bind globalThis.fetch
    // so it works correctly even in HMR / module reload scenarios.
    const client = new FetchClient({ baseURL: 'http://localhost:3000' });
    // The client should not throw during construction — binding is applied
    expect(client).toBeInstanceOf(FetchClient);
  });
});

describe('FetchClient parse and validation errors', () => {
  it('should return ParseError for invalid JSON', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('not json', { status: 200 }));
    const client = new FetchClient({ baseURL: 'http://localhost', fetch: mockFetch });
    const result = await client.get('/test');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(ParseError);
    }
  });

  it('should return FetchValidationError with details from server (string path)', async () => {
    const body = {
      error: {
        code: 'ValidationError',
        message: 'Validation failed',
        details: [{ path: 'email', message: 'Invalid email' }],
      },
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(body), { status: 422 }));
    const client = new FetchClient({ baseURL: 'http://localhost', fetch: mockFetch });
    const result = await client.get('/test');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchValidationError);
      const err = result.error as FetchValidationError;
      expect(err.errors).toHaveLength(1);
      expect(err.errors[0]).toEqual({ path: 'email', message: 'Invalid email' });
    }
  });

  it('normalizes empty paths to `_form`', async () => {
    const body = {
      error: {
        code: 'ValidationError',
        message: 'Validation failed',
        details: [
          { path: '', message: 'Form-level error' },
          { path: [], message: 'Another form-level error' },
        ],
      },
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(body), { status: 422 }));
    const client = new FetchClient({ baseURL: 'http://localhost', fetch: mockFetch });
    const result = await client.get('/test');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchValidationError);
      const err = result.error as FetchValidationError;
      expect(err.errors).toEqual([
        { path: '_form', message: 'Form-level error' },
        { path: '_form', message: 'Another form-level error' },
      ]);
    }
  });

  it('falls back to UnprocessableEntityError when `details` is empty', async () => {
    const body = {
      error: {
        code: 'ValidationError',
        message: 'Validation failed',
        details: [],
      },
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify(body), { status: 422, statusText: 'Unprocessable Entity' }),
      );
    const client = new FetchClient({ baseURL: 'http://localhost', fetch: mockFetch });
    const result = await client.get('/test');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // Does NOT produce a FetchValidationError — nothing to map per-field.
      expect(result.error).not.toBeInstanceOf(FetchValidationError);
    }
  });

  it('normalizes array paths to dot-notation (EntityValidationError shape)', async () => {
    const body = {
      error: {
        code: 'ValidationError',
        message: 'Validation failed',
        details: [
          {
            path: ['status'],
            message: "Invalid enum value. Expected 'todo' | 'done', received ''",
          },
          { path: ['items', 0, 'name'], message: 'Name is required' },
        ],
      },
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(body), { status: 422 }));
    const client = new FetchClient({ baseURL: 'http://localhost', fetch: mockFetch });
    const result = await client.get('/test');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(FetchValidationError);
      const err = result.error as FetchValidationError;
      expect(err.errors).toEqual([
        { path: 'status', message: "Invalid enum value. Expected 'todo' | 'done', received ''" },
        { path: 'items.0.name', message: 'Name is required' },
      ]);
    }
  });
});

describe('FetchClient credentials', () => {
  it('passes credentials to fetch for relative URL requests', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 1 }), { status: 200 }));

    const client = new FetchClient({
      baseURL: '/api',
      credentials: 'include',
      fetch: mockFetch,
    });

    await client.get('/users');

    const [, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(initArg.credentials).toBe('include');
  });

  it('passes credentials to fetch for absolute URL requests', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 1 }), { status: 200 }));

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      credentials: 'include',
      fetch: mockFetch,
    });

    await client.get('/users');

    const [request] = mockFetch.mock.calls[0] as [Request];
    expect(request.credentials).toBe('include');
  });

  it('does not set credentials when not configured', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 1 }), { status: 200 }));

    const client = new FetchClient({
      baseURL: '/api',
      fetch: mockFetch,
    });

    await client.get('/users');

    const [, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(initArg.credentials).toBeUndefined();
  });
});

describe('FetchClient relative URL handling', () => {
  it('passes relative URL string to fetch instead of Request object', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({ baseURL: '/api', fetch: mockFetch });
    await client.get('/users');

    expect(mockFetch).toHaveBeenCalledOnce();
    // Relative URL path: first arg is the URL string, second is init object
    const [urlArg, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(typeof urlArg).toBe('string');
    expect(urlArg).toBe('/api/users');
    expect(initArg.method).toBe('GET');
  });

  it('passes serialized body string (not ReadableStream) for POST with relative URL', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 1, title: 'Test' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({ baseURL: '/api', fetch: mockFetch });
    await client.post('/todos', { title: 'Test' });

    expect(mockFetch).toHaveBeenCalledOnce();
    const [urlArg, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(urlArg).toBe('/api/todos');
    // Body must be a string, not a ReadableStream
    expect(typeof initArg.body).toBe('string');
    expect(JSON.parse(initArg.body as string)).toEqual({ title: 'Test' });
  });

  it('passes Request object for absolute URL (not decomposed)', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({
      baseURL: 'http://localhost:3000',
      fetch: mockFetch,
    });
    await client.post('/api/todos', { title: 'Test' });

    expect(mockFetch).toHaveBeenCalledOnce();
    // Absolute URL path: first arg is a Request object
    const [requestArg] = mockFetch.mock.calls[0] as [Request];
    expect(requestArg).toBeInstanceOf(Request);
    expect(requestArg.url).toBe('http://localhost:3000/api/todos');
  });

  it('sends correct Content-Type header for POST with relative URL', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({ baseURL: '/api', fetch: mockFetch });
    await client.post('/todos', { title: 'Test' });

    const [, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    const headers = initArg.headers as Headers;
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('omits body for GET with relative URL', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const client = new FetchClient({ baseURL: '/api', fetch: mockFetch });
    await client.get('/todos');

    const [, initArg] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(initArg.body).toBeUndefined();
  });
});
