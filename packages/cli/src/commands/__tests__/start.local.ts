/**
 * Start Command Tests
 *
 * Tests for the vertz start CLI command: build-output validation and
 * serving the API build (`.vertz/build/index.js`).
 */

import type { MockFunction } from '@vertz/test';
import { afterEach, beforeEach, describe, expect, it, vi, spyOn } from '@vertz/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateBuildOutputs } from '../serve-shared';
import { startAction } from '../start';

describe('validateBuildOutputs', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'vertz-start-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('returns err when the API build output is missing', () => {
    const result = validateBuildOutputs(projectRoot);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('.vertz/build/index.js');
    }
  });

  it('returns ok when the API build output exists', () => {
    mkdirSync(join(projectRoot, '.vertz', 'build'), { recursive: true });
    writeFileSync(join(projectRoot, '.vertz', 'build', 'index.js'), 'export default {}');
    const result = validateBuildOutputs(projectRoot);
    expect(result.ok).toBe(true);
  });
});

describe('startAction', () => {
  let pathsSpy: MockFunction<(...args: unknown[]) => unknown>;

  afterEach(() => {
    pathsSpy?.mockRestore();
  });

  it('returns err when project root is not found', async () => {
    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(undefined) as MockFunction<
      (...args: unknown[]) => unknown
    >;
    const result = await startAction({});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('project root');
    }
  });

  it('returns err when app type detection fails', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'vertz-start-'));
    try {
      mkdirSync(join(tmpDir, 'src'), { recursive: true });
      // No entry files → detectAppType throws
      const pathsMod = await import('../../utils/paths');
      pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
        (...args: unknown[]) => unknown
      >;
      const result = await startAction({});
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain('No app entry found');
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns err when build outputs are missing', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'vertz-start-'));
    try {
      mkdirSync(join(tmpDir, 'src'), { recursive: true });
      writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {}');
      const pathsMod = await import('../../utils/paths');
      pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
        (...args: unknown[]) => unknown
      >;
      const result = await startAction({});
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain('Missing build outputs');
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns err when the project has UI entries', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'vertz-start-'));
    try {
      mkdirSync(join(tmpDir, 'src'), { recursive: true });
      writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {}');
      writeFileSync(join(tmpDir, 'src', 'app.tsx'), 'export default {}');
      const pathsMod = await import('../../utils/paths');
      pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
        (...args: unknown[]) => unknown
      >;
      const result = await startAction({});
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain('UI apps are no longer supported');
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('logs the server entry when verbose is true', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'vertz-start-'));
    const logSpy = spyOn(console, 'log').mockImplementation(() => {}) as MockFunction<
      (...args: unknown[]) => unknown
    >;
    try {
      mkdirSync(join(tmpDir, 'src'), { recursive: true });
      writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {}');
      const pathsMod = await import('../../utils/paths');
      pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
        (...args: unknown[]) => unknown
      >;
      // Will fail at validateBuildOutputs but verbose log happens before that
      await startAction({ verbose: true });
      const calls = logSpy.mock.calls as unknown[][];
      const found = calls.some(
        (args) => typeof args[0] === 'string' && args[0].includes('Server entry:'),
      );
      expect(found).toBe(true);
    } finally {
      logSpy.mockRestore();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

/**
 * Helper: extract the server URL from console.log spy calls.
 * Looks for a log message containing "running at" and extracts the http://... URL.
 */
function extractServerUrl(logSpy: MockFunction<(...args: unknown[]) => unknown>): string {
  const calls = logSpy.mock.calls as unknown[][];
  const logArgs = calls.find(
    (args) => typeof args[0] === 'string' && args[0].includes('running at'),
  );
  const match = (logArgs?.[0] as string)?.match(/http:\/\/.+?:\d+/);
  if (!match) throw new Error('Could not extract server URL from log output');
  return match[0];
}

/**
 * Helper: extract the SIGINT shutdown handler from process.on spy calls
 * and invoke it to stop the server.
 */
async function stopServerViaSigint(
  processOnSpy: MockFunction<(...args: unknown[]) => unknown>,
): Promise<void> {
  const onCalls = processOnSpy.mock.calls as [string, () => Promise<void>][];
  const sigintHandler = onCalls.find(([signal]) => signal === 'SIGINT');
  if (sigintHandler) await sigintHandler[1]();
}

function withTimeout<T>(promise: Promise<T>, label: string, ms = 5000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

// `vertz start` runs on Node. vtz ships a partial `node:http` shim (no `rawHeaders`,
// collapsed Set-Cookie headers), so the tests that serve real requests skip there.
const hasVtz = '__vtz_runtime' in globalThis;

describe.skipIf(hasVtz)('startAction — api-only', () => {
  let tmpDir: string;
  let pathsSpy: MockFunction<(...args: unknown[]) => unknown>;
  let logSpy: MockFunction<(...args: unknown[]) => unknown>;
  let processOnSpy: MockFunction<(...args: unknown[]) => unknown>;
  let exitSpy: MockFunction<(...args: unknown[]) => unknown>;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'vertz-start-api-'));
    logSpy = spyOn(console, 'log').mockImplementation(() => {}) as MockFunction<
      (...args: unknown[]) => unknown
    >;
    processOnSpy = vi
      .spyOn(process, 'on')
      .mockImplementation(() => process) as unknown as MockFunction<
      (...args: unknown[]) => unknown
    >;
    exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never) as MockFunction<
      (...args: unknown[]) => unknown
    >;
  });

  afterEach(async () => {
    await stopServerViaSigint(processOnSpy);
    pathsSpy?.mockRestore();
    logSpy.mockRestore();
    processOnSpy.mockRestore();
    exitSpy.mockRestore();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  /**
   * Helper: scaffold a temp directory as api-only project with valid build outputs.
   * Creates src/server.ts and .vertz/build/index.js with the given module content.
   */
  function scaffoldApiProject(moduleContent: string): void {
    mkdirSync(join(tmpDir, 'src'), { recursive: true });
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {}');
    mkdirSync(join(tmpDir, '.vertz', 'build'), { recursive: true });
    writeFileSync(join(tmpDir, '.vertz', 'build', 'index.js'), moduleContent);
  }

  it('starts server successfully with a valid API module', async () => {
    scaffoldApiProject('export default { handler: (req) => new Response("ok") };');

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    const result = await startAction({ port: 0, host: '0.0.0.0' });
    expect(result.ok).toBe(true);

    // Verify server startup message was logged
    const calls = logSpy.mock.calls as unknown[][];
    const found = calls.some(
      (args) => typeof args[0] === 'string' && args[0].includes('Vertz API server running at'),
    );
    expect(found).toBe(true);
  });

  it('sets up graceful shutdown signal handlers', async () => {
    scaffoldApiProject('export default { handler: (req) => new Response("ok") };');

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    await startAction({ port: 0 });

    const onCalls = processOnSpy.mock.calls as unknown[][];
    const signals = onCalls.map((args) => args[0]);
    expect(signals).toContain('SIGINT');
    expect(signals).toContain('SIGTERM');
    expect(signals).toContain('SIGHUP');
  });

  it('returns err when API module fails to import', async () => {
    // Write a module with a syntax error
    scaffoldApiProject('this is not valid javascript }{}{');

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    const result = await startAction({ port: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('Failed to import API module');
    }
  });

  it('returns err when API module does not export a handler function', async () => {
    scaffoldApiProject('export default { handler: "not-a-function" };');

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    const result = await startAction({ port: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain(
        'API module must export default with a .handler function',
      );
    }
  });

  it('serves /api/* through the built handler', async () => {
    scaffoldApiProject(
      'export default { handler: (req) => Response.json({ path: new URL(req.url).pathname }) };',
    );

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    await startAction({ port: 0, host: '127.0.0.1' });

    const url = extractServerUrl(logSpy);
    const res = await fetch(`${url}/api/contacts`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: '/api/contacts' });
  });

  it('handler responds to HTTP requests', async () => {
    scaffoldApiProject('export default { handler: (req) => new Response("hello") };');

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    await startAction({ port: 0, host: '127.0.0.1' });

    const url = extractServerUrl(logSpy);
    const res = await fetch(`${url}/test`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toBe('hello');
  });

  it('uses localhost in log when host is 0.0.0.0', async () => {
    scaffoldApiProject('export default { handler: (req) => new Response("ok") };');

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    await startAction({ port: 0, host: '0.0.0.0' });

    const calls = logSpy.mock.calls as unknown[][];
    const found = calls.some(
      (args) => typeof args[0] === 'string' && args[0].includes('localhost'),
    );
    expect(found).toBe(true);
  });

  it('hands the app the public URL behind a proxy that sets x-forwarded-host/proto', async () => {
    scaffoldApiProject('export default { handler: (req) => new Response(req.url) };');

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    await startAction({ port: 0, host: '127.0.0.1' });

    const url = extractServerUrl(logSpy);
    const res = await withTimeout(
      fetch(`${url}/api/tasks?x=1`, {
        headers: { 'x-forwarded-host': 'api.example.com', 'x-forwarded-proto': 'https' },
      }),
      'fetch',
    );
    expect(await res.text()).toBe('https://api.example.com/api/tasks?x=1');
  });

  it('sends every Set-Cookie header of a response as its own header', async () => {
    scaffoldApiProject(`export default {
      handler: () => {
        const headers = new Headers();
        headers.append('set-cookie', 'session=abc; Path=/; HttpOnly');
        headers.append('set-cookie', 'refresh=def; Path=/api/auth');
        return new Response('ok', { headers });
      },
    };`);

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    await startAction({ port: 0, host: '127.0.0.1' });

    const url = extractServerUrl(logSpy);
    const res = await withTimeout(fetch(`${url}/api/auth/signin`), 'fetch');
    await res.text();
    expect(res.headers.getSetCookie()).toEqual([
      'session=abc; Path=/; HttpOnly',
      'refresh=def; Path=/api/auth',
    ]);
  });

  it('streams a response: the first chunk arrives before the stream ends', async () => {
    // The handler holds the stream open until the test has read the first chunk.
    const g = globalThis as { __releaseSecondChunk?: () => void };
    scaffoldApiProject(`export default {
      handler: () => {
        const encoder = new TextEncoder();
        const released = new Promise((resolve) => {
          globalThis.__releaseSecondChunk = resolve;
        });
        const body = new ReadableStream({
          async start(controller) {
            controller.enqueue(encoder.encode('first'));
            await released;
            controller.enqueue(encoder.encode('second'));
            controller.close();
          },
        });
        return new Response(body);
      },
    };`);

    const pathsMod = await import('../../utils/paths');
    pathsSpy = spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as MockFunction<
      (...args: unknown[]) => unknown
    >;

    await startAction({ port: 0, host: '127.0.0.1' });

    try {
      const url = extractServerUrl(logSpy);
      const res = await withTimeout(fetch(`${url}/api/stream`), 'fetch');
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();

      const first = await withTimeout(reader.read(), 'first chunk');
      expect(decoder.decode(first.value)).toBe('first');

      g.__releaseSecondChunk?.();
      let rest = '';
      for (;;) {
        const { done, value } = await withTimeout(reader.read(), 'remaining chunks');
        if (done) break;
        rest += decoder.decode(value, { stream: true });
      }
      expect(rest).toBe('second');
    } finally {
      g.__releaseSecondChunk?.();
      delete g.__releaseSecondChunk;
    }
  });
});
