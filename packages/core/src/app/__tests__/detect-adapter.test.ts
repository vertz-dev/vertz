import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectAdapter } from '../detect-adapter';

// Tests run on Node, so the Bun and vtz runtimes are represented by fake globals whose
// serve() records the call. Calling listen() on the returned adapter shows which runtime it uses.
const fakeServer = { id: 1, port: 0, hostname: '0.0.0.0', close() {}, stop() {} };

function stubBun() {
  const serve = vi.fn(() => fakeServer);
  vi.stubGlobal('Bun', { serve });
  return serve;
}

function stubVtz() {
  const serve = vi.fn(async () => fakeServer);
  vi.stubGlobal('__vtz_runtime', true);
  vi.stubGlobal('__vtz_http', { serve });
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

    const adapter = await detectAdapter({ hasBun: true, hasVtz: false });
    expect(adapter.listen).toBeTypeOf('function');

    await adapter.listen(0, handler);
    expect(bunServe).toHaveBeenCalledTimes(1);
  });

  it('returns a vtz ServerAdapter when given hasVtz hint', async () => {
    const vtzServe = stubVtz();

    const adapter = await detectAdapter({ hasVtz: true, hasBun: false });
    expect(adapter.listen).toBeTypeOf('function');

    await adapter.listen(0, handler);
    expect(vtzServe).toHaveBeenCalledTimes(1);
  });

  it('prefers vtz adapter when both runtimes are available', async () => {
    const vtzServe = stubVtz();
    const bunServe = stubBun();

    const adapter = await detectAdapter({ hasVtz: true, hasBun: true });
    await adapter.listen(0, handler);

    expect(vtzServe).toHaveBeenCalledTimes(1);
    expect(bunServe).not.toHaveBeenCalled();
  });

  it('returns the Node adapter when called without hints on Node', async () => {
    const adapter = await detectAdapter();
    const { createNodeAdapter } = await import('../node-adapter');

    expect(adapter.listen.toString()).toBe(createNodeAdapter().listen.toString());
  });

  describe('Given neither Bun nor vtz globals', () => {
    it('then detectAdapter() returns the Node adapter', async () => {
      const adapter = await detectAdapter({ hasBun: false, hasVtz: false });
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
  });
});
