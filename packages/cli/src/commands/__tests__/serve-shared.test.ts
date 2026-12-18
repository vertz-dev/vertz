import { describe, expect, it, spyOn } from '@vertz/test';
import { resolveApiHandler, withErrorLogging } from '../serve-shared';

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
