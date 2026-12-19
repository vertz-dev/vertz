import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import { err, ok } from '@vertz/errors';
import { type DevChildDeps, type DevChildProcess, devChildDeps, runDevChild } from '../dev-child';

type Signal = 'SIGTERM' | 'SIGINT' | 'disconnect';

function createFakeProcess(env: Record<string, string | undefined>) {
  const listeners = new Map<Signal, () => void>();
  const sent: unknown[] = [];
  const proc: DevChildProcess = {
    env,
    send: (message) => {
      sent.push(message);
      return true;
    },
    once: (event, listener) => {
      listeners.set(event, listener);
    },
    exit: vi.fn(),
  };
  return {
    proc,
    sent,
    exit: proc.exit as Mock<(code: number) => void>,
    emit: (event: Signal) => listeners.get(event)?.(),
  };
}

const ENV = {
  VERTZ_DEV_ENTRY: '/project/.vertz/dev/server.mjs',
  VERTZ_DEV_PORT: '4000',
  VERTZ_DEV_HOST: '127.0.0.1',
};

function createDeps(overrides: Partial<DevChildDeps> = {}) {
  const close = vi.fn(async () => {});
  const mod = { default: { handler: () => new Response('ok') } };
  const deps = {
    importModule: vi.fn(async (_url: string) => mod),
    listen: vi.fn(async (_mod: { default?: unknown }, options: { port: number; host: string }) =>
      ok({ port: options.port === 0 ? 5555 : options.port, close }),
    ),
    ...overrides,
  } satisfies DevChildDeps;
  return { deps, close, mod };
}

describe('Feature: the vertz dev server process', () => {
  let errorSpy: Mock<(...args: unknown[]) => void>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
      (...args: unknown[]) => void
    >;
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  describe('Given VERTZ_DEV_ENTRY, VERTZ_DEV_PORT and VERTZ_DEV_HOST', () => {
    it('then it imports the entry as a file URL and listens on that port and host', async () => {
      const fake = createFakeProcess(ENV);
      const { deps, mod } = createDeps();

      await runDevChild(fake.proc, deps);

      expect(deps.importModule).toHaveBeenCalledWith(pathToFileURL(ENV.VERTZ_DEV_ENTRY).href);
      expect(deps.listen).toHaveBeenCalledWith(mod, { port: 4000, host: '127.0.0.1' });
    });

    it('then it tells the parent it is ready, with the bound port', async () => {
      const fake = createFakeProcess({ ...ENV, VERTZ_DEV_PORT: '0' });

      await runDevChild(fake.proc, createDeps().deps);

      expect(fake.sent).toEqual([{ type: 'ready', port: 5555 }]);
    });
  });

  describe('Given no VERTZ_DEV_PORT or VERTZ_DEV_HOST', () => {
    it('then it listens on port 0 on localhost', async () => {
      const fake = createFakeProcess({ VERTZ_DEV_ENTRY: ENV.VERTZ_DEV_ENTRY });
      const { deps } = createDeps();

      await runDevChild(fake.proc, deps);

      expect(deps.listen).toHaveBeenCalledWith(expect.anything(), { port: 0, host: 'localhost' });
    });
  });

  describe('Given no VERTZ_DEV_ENTRY', () => {
    it('then it exits with code 1', async () => {
      const fake = createFakeProcess({});
      const { deps } = createDeps();

      await runDevChild(fake.proc, deps);

      expect(fake.exit).toHaveBeenCalledWith(1);
      expect(deps.importModule).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith('[vertz] VERTZ_DEV_ENTRY is not set.');
    });
  });

  describe('Given the entry throws while loading', () => {
    it('then it prints the error with its stack and exits with code 1', async () => {
      const fake = createFakeProcess(ENV);
      const failure = new ReferenceError('tasksTable is not defined');
      const { deps } = createDeps({ importModule: vi.fn(async () => Promise.reject(failure)) });

      await runDevChild(fake.proc, deps);

      expect(errorSpy).toHaveBeenCalledWith('[vertz] Failed to load the server:', failure);
      expect(fake.exit).toHaveBeenCalledWith(1);
      expect(fake.sent).toEqual([]);
    });
  });

  describe('Given the app cannot listen', () => {
    it('then it prints the error and exits with code 1', async () => {
      const fake = createFakeProcess(ENV);
      const { deps } = createDeps({
        listen: vi.fn(async () => err(new Error('Failed to listen on 127.0.0.1:4000: EADDRINUSE'))),
      });

      await runDevChild(fake.proc, deps);

      expect(errorSpy).toHaveBeenCalledWith(
        '[vertz] Failed to listen on 127.0.0.1:4000: EADDRINUSE',
      );
      expect(fake.exit).toHaveBeenCalledWith(1);
    });
  });

  describe.each(['SIGTERM', 'SIGINT', 'disconnect'] as const)('Given %s', (event) => {
    it('then it closes the server and exits with code 0', async () => {
      const fake = createFakeProcess(ENV);
      const { deps, close } = createDeps();
      await runDevChild(fake.proc, deps);

      fake.emit(event);
      await vi.waitFor(() => expect(fake.exit).toHaveBeenCalledWith(0));

      expect(close).toHaveBeenCalledTimes(1);
    });
  });

  describe.each(['SIGTERM', 'SIGINT', 'disconnect'] as const)(
    'Given %s while the entry is still importing (a top-level await that never settles)',
    (event) => {
      it('then it exits with code 0 without listening', async () => {
        const fake = createFakeProcess(ENV);
        const { deps } = createDeps({ importModule: vi.fn(() => new Promise<never>(() => {})) });
        void runDevChild(fake.proc, deps);
        await vi.waitFor(() => expect(deps.importModule).toHaveBeenCalled());

        fake.emit(event);

        expect(fake.exit).toHaveBeenCalledWith(0);
        expect(deps.listen).not.toHaveBeenCalled();
      });
    },
  );

  describe('Given SIGTERM while the server is starting to listen', () => {
    it('then it exits with code 0 and does not report ready', async () => {
      const fake = createFakeProcess(ENV);
      let finishListen = () => {};
      const close = vi.fn(async () => {});
      const { deps } = createDeps({
        listen: vi.fn(
          () =>
            new Promise((resolve) => {
              finishListen = () => resolve(ok({ port: 4000, close }));
            }),
        ),
      });
      const running = runDevChild(fake.proc, deps);
      await vi.waitFor(() => expect(deps.listen).toHaveBeenCalled());

      fake.emit('SIGTERM');
      finishListen();
      await running;

      expect(fake.exit).toHaveBeenCalledWith(0);
      expect(fake.sent).toEqual([]);
    });
  });

  describe('Given closing the server fails', () => {
    it('then it prints the error and exits with code 1', async () => {
      const fake = createFakeProcess(ENV);
      const failure = new Error('close failed');
      const { deps, close } = createDeps();
      close.mockRejectedValueOnce(failure);
      await runDevChild(fake.proc, deps);

      fake.emit('SIGTERM');
      await vi.waitFor(() => expect(fake.exit).toHaveBeenCalledWith(1));

      expect(errorSpy).toHaveBeenCalledWith('[vertz] Failed to close the server:', failure);
    });
  });

  describe('Given SIGINT followed by SIGTERM (Ctrl-C reaches both processes)', () => {
    it('then the server is closed once', async () => {
      const fake = createFakeProcess(ENV);
      const { deps, close } = createDeps();
      await runDevChild(fake.proc, deps);

      fake.emit('SIGINT');
      fake.emit('SIGTERM');
      await vi.waitFor(() => expect(fake.exit).toHaveBeenCalled());

      expect(close).toHaveBeenCalledTimes(1);
    });
  });
});

describe('Feature: the default server process dependencies', () => {
  it('then importModule imports the module at the URL', async () => {
    const mod = await devChildDeps.importModule('data:text/javascript,export default 42');

    expect(mod.default).toBe(42);
  });

  it('then listen serves the app like vertz start (requestHandler, public URL)', async () => {
    const mod = {
      default: { requestHandler: async (request: Request) => new Response(request.url) },
    };
    const result = await devChildDeps.listen(mod, { port: 0, host: '127.0.0.1' });
    if (!result.ok) throw result.error;
    try {
      const res = await fetch(`http://127.0.0.1:${result.data.port}/x`, {
        headers: { 'x-forwarded-host': 'app.example.com' },
      });
      expect(await res.text()).toBe('http://app.example.com/x');
    } finally {
      await result.data.close();
    }
  });

  describe('Given a response that is still streaming when the dev loop restarts the server', () => {
    it('then close() cuts the connection at once instead of waiting for the stream', async () => {
      const mod = {
        default: {
          handler: async () =>
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(new TextEncoder().encode('event: ping\n\n'));
                },
              }),
            ),
        },
      };
      const result = await devChildDeps.listen(mod, { port: 0, host: '127.0.0.1' });
      if (!result.ok) throw result.error;
      const res = await fetch(`http://127.0.0.1:${result.data.port}/events`);
      const reader = res.body!.getReader();
      await reader.read();

      const started = performance.now();
      await result.data.close();

      expect(performance.now() - started).toBeLessThan(500);
      await expect(reader.read()).rejects.toThrow();
    });
  });
});
