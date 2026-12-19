import { loadNodeAdapter } from '@vertz/core/internals';
import type { RuntimeAdapter } from './types';

/**
 * RUNTIME=bun adapter. The suite runs on Vitest under Node, so the server comes
 * from the core Node adapter (it used to come from vtz's Bun-compatible server).
 */
export const bunAdapter: RuntimeAdapter = {
  name: 'bun',
  async createServer(handler) {
    const server = await (await loadNodeAdapter()).listen(0, handler);
    return {
      port: server.port,
      url: `http://localhost:${server.port}`,
      close: () => server.close(),
    };
  },
};

export const adapter = bunAdapter;
