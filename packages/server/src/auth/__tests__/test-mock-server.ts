/**
 * A fetch-style mock HTTP server for tests, on the core Node adapter.
 * Listens on 127.0.0.1 with an OS-assigned port; call `stop()` in `afterEach`/`afterAll`.
 */
import { loadNodeAdapter } from '@vertz/core/internals';

export interface MockServer {
  port: number;
  /** `http://127.0.0.1:<port>` */
  url: string;
  stop(): Promise<void>;
}

export async function serveMock(
  fetch: (request: Request) => Response | Promise<Response>,
): Promise<MockServer> {
  const adapter = await loadNodeAdapter();
  const handle = await adapter.listen(0, async (request) => fetch(request), {
    hostname: '127.0.0.1',
  });
  return {
    port: handle.port,
    url: `http://127.0.0.1:${handle.port}`,
    stop: () => handle.close(),
  };
}
