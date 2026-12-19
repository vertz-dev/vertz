import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectAdapter } from '../detect-adapter';

// Tests run on Node, so Bun is represented by a fake global whose serve() records the call.
// Calling listen() on the returned adapter shows which runtime it uses.
const fakeServer = { id: 1, port: 0, hostname: '0.0.0.0', close() {}, stop() {} };

function stubBun() {
  const serve = vi.fn(() => fakeServer);
  vi.stubGlobal('Bun', { serve });
  return serve;
}

const handler = async () => new Response();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('detectAdapter', () => {
  it('returns a ServerAdapter with a listen method when Bun is available', async () => {
    const bunServe = stubBun();

    const adapter = await detectAdapter();
    expect(adapter.listen).toBeTypeOf('function');

    await adapter.listen(0, handler);
    expect(bunServe).toHaveBeenCalledTimes(1);
  });

  it('returns a ServerAdapter when given hasBun hint', async () => {
    const bunServe = stubBun();

    const adapter = await detectAdapter({ hasBun: true });
    expect(adapter.listen).toBeTypeOf('function');

    await adapter.listen(0, handler);
    expect(bunServe).toHaveBeenCalledTimes(1);
  });

  it('returns the Node adapter when called without hints on Node', async () => {
    const adapter = await detectAdapter();
    const { createNodeAdapter } = await import('../node-adapter');

    expect(adapter.listen.toString()).toBe(createNodeAdapter().listen.toString());
  });

  describe('Given no Bun global', () => {
    it('then detectAdapter() returns the Node adapter', async () => {
      const adapter = await detectAdapter({ hasBun: false });
      const { createNodeAdapter } = await import('../node-adapter');

      expect(adapter.listen.toString()).toBe(createNodeAdapter().listen.toString());
    });
  });

  describe('Given a leftover __vtz_runtime global (the vtz runtime is gone)', () => {
    it('then detectAdapter() ignores it and returns the Node adapter', async () => {
      vi.stubGlobal('__vtz_runtime', true);

      const adapter = await detectAdapter();
      const { createNodeAdapter } = await import('../node-adapter');

      expect(adapter.listen.toString()).toBe(createNodeAdapter().listen.toString());
    });
  });

  describe('Given an official package that always serves on Node (vertz start)', () => {
    it('then loadNodeAdapter() from @vertz/core/internals returns the Node adapter', async () => {
      const { loadNodeAdapter } = await import('../../internals');
      const { createNodeAdapter } = await import('../node-adapter');

      const adapter = await loadNodeAdapter();

      expect(adapter.listen.toString()).toBe(createNodeAdapter().listen.toString());
    });

    it('then loadNodeAdapter({ closeTimeout: 0 }) closes without waiting for open responses', async () => {
      const { loadNodeAdapter } = await import('../../internals');
      const adapter = await loadNodeAdapter({ closeTimeout: 0 });
      const handle = await adapter.listen(
        0,
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('open'));
              },
            }),
          ),
        { hostname: '127.0.0.1' },
      );
      const res = await fetch(`http://127.0.0.1:${handle.port}/`);
      const reader = res.body!.getReader();
      await reader.read();

      const started = performance.now();
      await handle.close();

      expect(performance.now() - started).toBeLessThan(500);
      await expect(reader.read()).rejects.toThrow();
    });
  });
});
