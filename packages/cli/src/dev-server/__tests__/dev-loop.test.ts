import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PipelineResult } from '../../pipeline';
import {
  type BuildResult,
  type CodegenRunner,
  createDevLoop,
  type DevLoop,
  type DevLoopDeps,
  type ServerProcess,
} from '../dev-loop';

const DEBOUNCE_MS = 5;

interface FakeServer extends ServerProcess {
  id: number;
  port: number;
  crash(code: number): void;
  /** Reports ready on its port (for fakes created with `autoListen: false`). */
  listen(): void;
}

const ok: PipelineResult = { success: true, stages: [], totalDurationMs: 1 };

function createFakes(options: { autoListen?: boolean } = {}) {
  const { autoListen = true } = options;
  const events: string[] = [];
  const servers: FakeServer[] = [];
  const info: string[] = [];
  const errors: string[] = [];
  let emit: (file: string) => void = () => {};
  const unwatch = vi.fn(() => events.push('unwatch'));
  let nextId = 1;

  const codegen = {
    runFull: vi.fn(async (): Promise<PipelineResult> => {
      events.push('codegen:full');
      return ok;
    }),
    runChanged: vi.fn(async (): Promise<PipelineResult> => {
      events.push('codegen:changed');
      return ok;
    }),
    dispose: vi.fn(async () => {
      events.push('codegen:dispose');
    }),
  } satisfies CodegenRunner;

  const builder = {
    rebuild: vi.fn(async (): Promise<BuildResult> => {
      events.push('build');
      return { ok: true };
    }),
    dispose: vi.fn(async () => {
      events.push('build:dispose');
    }),
  };

  const spawn = vi.fn((port: number): ServerProcess => {
    const id = nextId++;
    events.push(`spawn:${id}`);
    let resolveReady!: (port: number | null) => void;
    let resolveExit!: (code: number | null) => void;
    const ready = new Promise<number | null>((resolve) => {
      resolveReady = resolve;
    });
    const exited = new Promise<number | null>((resolve) => {
      resolveExit = resolve;
    });
    const server: FakeServer = {
      id,
      port: port === 0 ? 4321 : port,
      ready,
      exited,
      stop: vi.fn(async () => {
        events.push(`stop:${id}`);
        resolveReady(null);
        resolveExit(0);
      }),
      crash(code: number) {
        resolveReady(null);
        resolveExit(code);
      },
      listen() {
        resolveReady(server.port);
      },
    };
    servers.push(server);
    if (autoListen) resolveReady(server.port);
    return server;
  });

  const deps: DevLoopDeps = {
    watch: (onChange) => {
      emit = onChange;
      return unwatch;
    },
    codegen,
    server: { builder, spawn },
    log: {
      info: (message) => info.push(message),
      error: (message) => errors.push(message),
    },
  };

  return {
    deps,
    events,
    servers,
    info,
    errors,
    codegen,
    builder,
    spawn,
    unwatch,
    change: (file: string) => emit(file),
  };
}

describe('Feature: vertz dev loop', () => {
  let loop: DevLoop | undefined;

  afterEach(async () => {
    await loop?.stop();
    loop = undefined;
  });

  describe('Given the loop has started', () => {
    it('then it runs the full codegen once and starts one server', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);

      await loop.start();

      expect(f.codegen.runFull).toHaveBeenCalledTimes(1);
      expect(f.codegen.runChanged).not.toHaveBeenCalled();
      expect(f.spawn).toHaveBeenCalledTimes(1);
      expect(f.spawn).toHaveBeenCalledWith(3000);
    });

    it('then it prints the server URL, showing localhost for 0.0.0.0', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: '0.0.0.0', debounceMs: DEBOUNCE_MS }, f.deps);

      await loop.start();

      expect(f.info).toContain('Vertz dev server running at http://localhost:3000');
    });

    it('then start() returns the port the server listens on', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 0, host: '127.0.0.1', debounceMs: DEBOUNCE_MS }, f.deps);

      const started = await loop.start();

      expect(started.port).toBe(4321);
    });
  });

  describe('Given port 0 and a server that picked port 4321', () => {
    it('then the restarted server reuses port 4321', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 0, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();

      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(f.spawn.mock.calls.map(([port]) => port)).toEqual([0, 4321]);
    });
  });

  describe('Given src/entities/tasks.entity.ts changes', () => {
    it('then it rebuilds, stops the old server before starting the new one, and reruns codegen', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.events.length = 0;

      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(f.events).toContain('codegen:changed');
      const serverEvents = f.events.filter((e) => !e.startsWith('codegen'));
      expect(serverEvents).toEqual(['build', 'stop:1', 'spawn:2']);
    });

    it('then codegen starts after the new server is spawned (it blocks the CLI event loop)', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.events.length = 0;

      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(f.events).toEqual(['build', 'stop:1', 'spawn:2', 'codegen:changed']);
    });

    it('then codegen still runs when the build fails', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.builder.rebuild.mockResolvedValueOnce({ ok: false, message: 'boom' });

      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(f.codegen.runChanged).toHaveBeenCalledTimes(1);
    });

    it('then it reports the restart with the changed file', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();

      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(
        f.info.some((m) => /^Restarted in \d+ms \(src\/entities\/tasks\.entity\.ts\)$/.test(m)),
      ).toBe(true);
    });
  });

  describe('Given a database sync step', () => {
    function withSync(f: ReturnType<typeof createFakes>, sync: () => Promise<void>) {
      const server = f.deps.server;
      if (!server) throw new TypeError('expected server deps');
      f.deps.server = { ...server, syncDatabase: sync };
    }

    it('then it syncs after a successful build and before the old server stops', async () => {
      const f = createFakes();
      withSync(f, async () => {
        f.events.push('db-sync');
      });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      expect(f.events.slice(0, 3)).toEqual(['build', 'db-sync', 'spawn:1']);
      f.events.length = 0;

      f.change('src/schema.ts');
      await loop.idle();

      expect(f.events).toEqual(['build', 'db-sync', 'stop:1', 'spawn:2', 'codegen:changed']);
    });

    it('then it does not sync when the build fails', async () => {
      const f = createFakes();
      const sync = vi.fn(async () => {});
      withSync(f, sync);
      f.builder.rebuild.mockResolvedValueOnce({ ok: false, message: 'boom' });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);

      await loop.start();

      expect(sync).not.toHaveBeenCalled();
    });

    it('then stop() during the sync starts no server', async () => {
      const f = createFakes();
      let releaseSync!: () => void;
      let syncStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        syncStarted = resolve;
      });
      withSync(
        f,
        () =>
          new Promise<void>((resolve) => {
            releaseSync = resolve;
            syncStarted();
          }),
      );
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      const starting = loop.start();
      await started;

      const stopping = loop.stop();
      releaseSync();
      await Promise.all([starting, stopping]);

      expect(f.spawn).not.toHaveBeenCalled();
    });

    it('then a throwing sync is printed and the server still starts', async () => {
      const f = createFakes();
      withSync(f, async () => {
        throw new Error('database is locked');
      });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);

      await loop.start();

      expect(f.errors).toContain('Database schema sync failed: database is locked');
      expect(f.spawn).toHaveBeenCalledTimes(1);
    });
  });

  describe('Given src/schema.ts changes', () => {
    it('then codegen runs again (not only for *.entity.ts files)', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();

      f.change('src/schema.ts');
      await loop.idle();

      expect(f.codegen.runChanged).toHaveBeenCalledTimes(1);
    });
  });

  describe('Given the rebuild fails', () => {
    it('then the old server keeps running and the build error is printed', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.builder.rebuild.mockResolvedValueOnce({ ok: false, message: 'src/db.ts:3:1: ERROR: x' });

      f.change('src/db.ts');
      await loop.idle();

      expect(f.servers[0]?.stop).not.toHaveBeenCalled();
      expect(f.spawn).toHaveBeenCalledTimes(1);
      expect(f.errors).toContain('src/db.ts:3:1: ERROR: x');
      expect(f.errors).toContain('Build failed; the previous server is still running.');
    });

    it('then a fix after the failure starts a new server', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.builder.rebuild.mockResolvedValueOnce({ ok: false, message: 'boom' });
      f.change('src/db.ts');
      await loop.idle();

      f.change('src/db.ts');
      await loop.idle();

      expect(f.spawn).toHaveBeenCalledTimes(2);
    });
  });

  describe('Given the first build fails', () => {
    it('then no server starts and the loop waits for changes', async () => {
      const f = createFakes();
      f.builder.rebuild.mockResolvedValueOnce({ ok: false, message: 'boom' });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);

      const started = await loop.start();

      expect(started.port).toBeNull();
      expect(f.spawn).not.toHaveBeenCalled();
      expect(f.errors).toContain('Build failed; waiting for changes…');
    });
  });

  describe('Given codegen reports a failed stage', () => {
    it('then the stage error is printed and the server still restarts', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.codegen.runChanged.mockResolvedValueOnce({
        success: false,
        totalDurationMs: 1,
        stages: [
          { stage: 'analyze', success: true, durationMs: 1, output: 'Analysis complete' },
          { stage: 'codegen', success: false, durationMs: 1, error: new Error('bad IR') },
          { stage: 'openapi', success: false, durationMs: 1, output: '2 errors' },
        ],
      });

      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(f.errors).toContain('Codegen failed:\n  - codegen: bad IR\n  - openapi: 2 errors');
      expect(f.spawn).toHaveBeenCalledTimes(2);
    });
  });

  describe('Given codegen throws', () => {
    it('then the error is printed and the loop keeps watching', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.codegen.runChanged.mockRejectedValueOnce(new Error('ts-morph exploded'));

      f.change('src/entities/tasks.entity.ts');
      await loop.idle();
      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(f.errors).toContain('Codegen failed: ts-morph exploded');
      expect(f.codegen.runChanged).toHaveBeenCalledTimes(2);
      expect(f.spawn).toHaveBeenCalledTimes(3);
    });
  });

  describe('Given verbose output and a successful codegen', () => {
    it('then each stage is printed with its duration', async () => {
      const f = createFakes();
      f.codegen.runFull.mockResolvedValueOnce({
        success: true,
        totalDurationMs: 12,
        stages: [{ stage: 'codegen', success: true, durationMs: 12, output: 'Generated 10 files' }],
      });
      loop = createDevLoop(
        { port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS, verbose: true },
        f.deps,
      );

      await loop.start();

      expect(f.info).toContain('Codegen: codegen: Generated 10 files (12ms)');
    });
  });

  describe('Given the server exits with code 1', () => {
    it('then the loop logs "waiting for changes" and starts a server on the next change', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();

      f.servers[0]?.crash(1);
      await f.servers[0]?.exited;
      await Promise.resolve();
      expect(f.errors).toContain('Server exited (code 1); waiting for changes…');

      f.change('src/server.ts');
      await loop.idle();
      expect(f.servers[0]?.stop).not.toHaveBeenCalled();
      expect(f.spawn).toHaveBeenCalledTimes(2);
    });
  });

  describe('Given the server exits before it reports ready', () => {
    it('then start() resolves with no port', async () => {
      const f = createFakes({ autoListen: false });
      f.spawn.mockImplementationOnce(() => {
        const server: ServerProcess = {
          ready: Promise.resolve(null),
          exited: Promise.resolve(1),
          stop: vi.fn(async () => {}),
        };
        return server;
      });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);

      const started = await loop.start();

      expect(started.port).toBeNull();
      expect(f.info.some((m) => m.includes('running at'))).toBe(false);
    });
  });

  describe('Given a server process that never reports ready', () => {
    it('then a change stops the booting server, rebuilds and starts a new one', async () => {
      const f = createFakes({ autoListen: false });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      const started = loop.start();
      await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledTimes(1));

      f.change('src/fix.ts');
      await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledTimes(2));
      f.servers[1]?.listen();

      expect(await started).toEqual({ port: 3000 });
      expect(f.servers[0]?.stop).toHaveBeenCalledTimes(1);
      expect(f.builder.rebuild).toHaveBeenCalledTimes(2);
      expect(f.codegen.runChanged).toHaveBeenCalledTimes(1);
    });

    it('then stop() stops the booting server and start() resolves with no port', async () => {
      const f = createFakes({ autoListen: false });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      const started = loop.start();
      await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledTimes(1));

      await loop.stop();

      expect(f.servers[0]?.stop).toHaveBeenCalledTimes(1);
      expect(await started).toEqual({ port: null });
    });

    it('then a restart that becomes ready is announced with the changed file', async () => {
      const f = createFakes({ autoListen: false });
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      const started = loop.start();
      await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledTimes(1));
      f.servers[0]?.listen();
      await started;

      f.change('src/slow.ts');
      await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledTimes(2));
      await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS * 3));
      expect(f.info.some((m) => m.startsWith('Restarted'))).toBe(false);
      f.servers[1]?.listen();

      await vi.waitFor(() =>
        expect(f.info.some((m) => m.startsWith('Restarted') && m.endsWith('(src/slow.ts)'))).toBe(
          true,
        ),
      );
    });
  });

  describe('Given five changes within the debounce window', () => {
    it('then exactly one rebuild and one restart happen', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.builder.rebuild.mockClear();
      f.spawn.mockClear();

      for (let i = 0; i < 5; i++) f.change(`src/file-${i}.ts`);
      await loop.idle();

      expect(f.builder.rebuild).toHaveBeenCalledTimes(1);
      expect(f.spawn).toHaveBeenCalledTimes(1);
      expect(f.codegen.runChanged).toHaveBeenCalledTimes(1);
    });
  });

  describe('Given a change arrives while a cycle is running', () => {
    it('then one more cycle runs after the current one', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      let release!: () => void;
      f.codegen.runChanged.mockImplementationOnce(
        () =>
          new Promise<PipelineResult>((resolve) => {
            release = () => resolve(ok);
          }),
      );

      f.change('src/a.ts');
      await vi.waitFor(() => expect(f.codegen.runChanged).toHaveBeenCalledTimes(1));
      f.change('src/b.ts');
      f.change('src/c.ts');
      await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS * 3));
      release();
      await loop.idle();

      expect(f.codegen.runChanged).toHaveBeenCalledTimes(2);
      expect(f.info.some((m) => m.endsWith('(src/b.ts, src/c.ts)'))).toBe(true);
    });
  });

  describe('Given the loop runs without a server (wrangler mode)', () => {
    it('then changes only rerun codegen', async () => {
      const f = createFakes();
      const { server: _server, ...codegenOnly } = f.deps;
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, codegenOnly);

      const started = await loop.start();
      f.change('src/entities/tasks.entity.ts');
      await loop.idle();

      expect(started.port).toBeNull();
      expect(f.codegen.runFull).toHaveBeenCalledTimes(1);
      expect(f.codegen.runChanged).toHaveBeenCalledTimes(1);
      expect(f.spawn).not.toHaveBeenCalled();
    });
  });

  describe('Given stop()', () => {
    it('then the watcher, server, build context and codegen are all disposed', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      f.events.length = 0;

      await loop.stop();

      expect(f.events).toEqual(['unwatch', 'stop:1', 'build:dispose', 'codegen:dispose']);
    });

    it('then a pending change does not start a cycle', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();

      f.change('src/a.ts');
      await loop.stop();
      await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS * 3));
      f.change('src/b.ts');
      await loop.idle();

      expect(f.codegen.runChanged).not.toHaveBeenCalled();
      expect(f.spawn).toHaveBeenCalledTimes(1);
    });

    it('then a server exit during shutdown is not reported', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();

      await loop.stop();
      await Promise.resolve();

      expect(f.errors.some((m) => m.startsWith('Server exited'))).toBe(false);
    });

    it('then calling stop() twice disposes once', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();

      await Promise.all([loop.stop(), loop.stop()]);

      expect(f.codegen.dispose).toHaveBeenCalledTimes(1);
      expect(f.builder.dispose).toHaveBeenCalledTimes(1);
    });

    it('then a cycle in flight finishes without starting a new server', async () => {
      const f = createFakes();
      loop = createDevLoop({ port: 3000, host: 'localhost', debounceMs: DEBOUNCE_MS }, f.deps);
      await loop.start();
      let release!: () => void;
      f.builder.rebuild.mockImplementationOnce(
        () =>
          new Promise<BuildResult>((resolve) => {
            release = () => resolve({ ok: true });
          }),
      );

      f.change('src/a.ts');
      await vi.waitFor(() => expect(f.builder.rebuild).toHaveBeenCalledTimes(2));
      const stopped = loop.stop();
      release();
      await stopped;

      expect(f.spawn).toHaveBeenCalledTimes(1);
    });
  });
});
