import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NodeDevLoopOptions } from '../../dev-server/dev-deps';
import type { DevLoop } from '../../dev-server/dev-loop';
import { type DevActionDeps, devAction, installShutdownHandlers } from '../dev';

const mockFindProjectRoot = vi.hoisted(() => vi.fn());

vi.mock('../../utils/paths', () => ({
  findProjectRoot: mockFindProjectRoot,
}));

function createFakeLoop(port: number | null = 3000) {
  const loop = {
    start: vi.fn(async () => ({ port })),
    stop: vi.fn(async () => {}),
    idle: vi.fn(async () => {}),
  } satisfies DevLoop;
  return loop;
}

function createDeps(loop = createFakeLoop()) {
  const deps = {
    createNodeDevLoop: vi.fn(async (_options: NodeDevLoopOptions) => loop),
    onShutdown: vi.fn((_stop: () => Promise<void>) => {}),
  } satisfies DevActionDeps;
  return { deps, loop };
}

describe('Feature: vertz dev', () => {
  let projectRoot: string;
  const savedPort = process.env.PORT;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'vertz-dev-'));
    mkdirSync(join(projectRoot, 'src'));
    writeFileSync(join(projectRoot, 'src', 'server.ts'), 'export default {};\n');
    mockFindProjectRoot.mockReturnValue(projectRoot);
    delete process.env.PORT;
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
    mockFindProjectRoot.mockReset();
    if (savedPort === undefined) delete process.env.PORT;
    else process.env.PORT = savedPort;
  });

  describe('Given no project root', () => {
    it('then it returns an error', async () => {
      mockFindProjectRoot.mockReturnValue(null);
      const { deps } = createDeps();

      const result = await devAction({}, deps);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toContain('Could not find project root');
    });
  });

  describe('Given a project without a server entry', () => {
    it('then it returns the app detection error', async () => {
      rmSync(join(projectRoot, 'src', 'server.ts'));
      const { deps } = createDeps();

      const result = await devAction({}, deps);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toContain('No app entry found');
      expect(deps.createNodeDevLoop).not.toHaveBeenCalled();
    });
  });

  describe('Given an invalid port', () => {
    it('then it returns an error without starting the loop', async () => {
      const { deps } = createDeps();

      const result = await devAction({ port: Number.NaN }, deps);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toBe('Invalid port: NaN');
      expect(deps.createNodeDevLoop).not.toHaveBeenCalled();
    });
  });

  describe('Given a Node project with src/server.ts', () => {
    it('then it starts the Node dev loop with the server entry, port 3000 and localhost', async () => {
      const { deps, loop } = createDeps();

      const result = await devAction({}, deps);

      expect(result.ok).toBe(true);
      expect(deps.createNodeDevLoop).toHaveBeenCalledWith(
        expect.objectContaining({
          projectRoot,
          entry: join(projectRoot, 'src', 'server.ts'),
          port: 3000,
          host: 'localhost',
          verbose: false,
        }),
      );
      expect(loop.start).toHaveBeenCalledTimes(1);
    });

    it('then the server process script is dev-child.js next to the CLI bundle', async () => {
      const { deps } = createDeps();

      await devAction({}, deps);

      const options = deps.createNodeDevLoop.mock.calls[0]?.[0];
      expect(options?.childScript).toMatch(/dev-child\.js$/);
    });

    it('then it uses the PORT environment variable when no port is given', async () => {
      process.env.PORT = '4100';
      const { deps } = createDeps();

      await devAction({}, deps);

      expect(deps.createNodeDevLoop).toHaveBeenCalledWith(expect.objectContaining({ port: 4100 }));
    });

    it('then an explicit port and host win', async () => {
      process.env.PORT = '4100';
      const { deps } = createDeps();

      await devAction({ port: 0, host: '0.0.0.0', verbose: true }, deps);

      expect(deps.createNodeDevLoop).toHaveBeenCalledWith(
        expect.objectContaining({ port: 0, host: '0.0.0.0', verbose: true }),
      );
    });

    it('then shutdown stops the loop', async () => {
      const { deps, loop } = createDeps();

      await devAction({}, deps);
      const stop = deps.onShutdown.mock.calls[0]?.[0];
      await stop?.();

      expect(loop.stop).toHaveBeenCalledTimes(1);
    });
  });

  describe('Given creating the loop fails', () => {
    it('then it returns the error', async () => {
      const { deps } = createDeps();
      deps.createNodeDevLoop.mockRejectedValueOnce(new Error('esbuild service failed'));

      const result = await devAction({}, deps);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toBe('esbuild service failed');
    });
  });
});

describe('Feature: installShutdownHandlers', () => {
  function createFakeProcess() {
    const handlers = new Map<string, () => void>();
    const proc = {
      on: vi.fn((event: 'SIGINT' | 'SIGTERM' | 'SIGHUP', handler: () => void) => {
        handlers.set(event, handler);
      }),
      exit: vi.fn((_code: number) => {}),
    };
    return { proc, handlers };
  }

  let logSpy: Mock<(...args: unknown[]) => void>;
  let errorSpy: Mock<(...args: unknown[]) => void>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) as Mock<
      (...args: unknown[]) => void
    >;
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
      (...args: unknown[]) => void
    >;
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  describe('Given SIGINT, SIGTERM or SIGHUP', () => {
    it.each(['SIGINT', 'SIGTERM', 'SIGHUP'])(
      'then %s stops and exits with code 0',
      async (signal) => {
        const { proc, handlers } = createFakeProcess();
        const stop = vi.fn(async () => {});
        installShutdownHandlers(stop, proc);

        handlers.get(signal)?.();
        await vi.waitFor(() => expect(proc.exit).toHaveBeenCalledWith(0));

        expect(stop).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('Given a second signal while shutting down', () => {
    it('then it exits with code 1 right away', () => {
      const { proc, handlers } = createFakeProcess();
      installShutdownHandlers(() => new Promise(() => {}), proc);

      handlers.get('SIGINT')?.();
      handlers.get('SIGINT')?.();

      expect(proc.exit).toHaveBeenCalledWith(1);
    });
  });

  describe('Given stopping fails', () => {
    it('then it prints the error and exits with code 1', async () => {
      const { proc, handlers } = createFakeProcess();
      const failure = new Error('child would not die');
      installShutdownHandlers(async () => Promise.reject(failure), proc);

      handlers.get('SIGTERM')?.();
      await vi.waitFor(() => expect(proc.exit).toHaveBeenCalledWith(1));

      expect(errorSpy).toHaveBeenCalledWith('[vertz] Shutdown failed:', failure);
    });
  });
});
