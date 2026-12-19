import { createHandler } from '@vertz/cloudflare';
import type { AppBuilder } from '@vertz/core';
import { loadNodeAdapter } from '@vertz/core/internals';
import type { RuntimeAdapter } from './types';

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export const cloudflareAdapter: RuntimeAdapter = {
  name: 'cloudflare',
  async createServer(handler) {
    // Wrap the raw handler as a minimal AppBuilder shape
    const app = { handler } as unknown as AppBuilder;
    const worker = createHandler(app);

    // Mock ExecutionContext for local testing
    const ctx: WorkerExecutionContext = {
      waitUntil: () => {},
      passThroughOnException: () => {},
    };

    // Serve the Worker's fetch() over HTTP through the core Node adapter.
    const server = await (
      await loadNodeAdapter()
    ).listen(0, (req: Request) => worker.fetch(req, {}, ctx));

    return {
      port: server.port,
      url: `http://localhost:${server.port}`,
      close: () => server.close(),
    };
  },
};

export const adapter = cloudflareAdapter;
