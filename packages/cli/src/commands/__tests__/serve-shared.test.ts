import { describe, expect, it } from '@vertz/test';
import { resolveApiHandler } from '../serve-shared';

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
