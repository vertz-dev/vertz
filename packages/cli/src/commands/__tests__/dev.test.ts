import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NodeDevLoopOptions } from '../../dev-server/dev-deps';
import type { DevLoop } from '../../dev-server/dev-loop';
import type { WranglerDevOptions, WranglerSession } from '../../dev-server/wrangler-dev';
import { err, ok, type Result } from '@vertz/errors';
import { type DevActionDeps, devAction, installShutdownHandlers, resolveDevTarget } from '../dev';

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
  let exitWrangler!: (code: number) => void;
  const session: WranglerSession = {
    exited: new Promise<number>((resolve) => {
      exitWrangler = resolve;
    }),
    stop: vi.fn(async () => {}),
  };
  const deps = {
    createNodeDevLoop: vi.fn(async (_options: NodeDevLoopOptions) => loop),
    startWranglerDev: vi.fn(
      async (_options: WranglerDevOptions): Promise<Result<WranglerSession, Error>> => ok(session),
    ),
    onShutdown: vi.fn((_stop: () => Promise<void>) => {}),
    exit: vi.fn((_code: number) => {}),
  } satisfies DevActionDeps;
  return { deps, loop, session, exitWrangler: (code: number) => exitWrangler(code) };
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

  describe('Given --inspect', () => {
    it('then the server process gets --inspect', async () => {
      const { deps } = createDeps();

      await devAction({ inspect: true }, deps);

      expect(deps.createNodeDevLoop).toHaveBeenCalledWith(
        expect.objectContaining({ inspectFlag: '--inspect' }),
      );
    });

    it.each(['9230', '127.0.0.1:9230', '0.0.0.0:9230', '[::1]:9230'])(
      'then --inspect=%s is passed on as is',
      async (address) => {
        const { deps } = createDeps();

        await devAction({ inspect: address }, deps);

        expect(deps.createNodeDevLoop).toHaveBeenCalledWith(
          expect.objectContaining({ inspectFlag: `--inspect=${address}` }),
        );
      },
    );

    it('then without --inspect the server process gets no inspector', async () => {
      const { deps } = createDeps();

      await devAction({}, deps);

      expect(deps.createNodeDevLoop.mock.calls[0]?.[0].inspectFlag).toBeUndefined();
    });

    it.each(['abc', '127.0.0.1:', 'localhost:99999', ':9229'])(
      'then an invalid address (%s) is an error and starts nothing',
      async (address) => {
        const { deps } = createDeps();

        const result = await devAction({ inspect: address }, deps);

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error.message).toBe(
          `Invalid --inspect address "${address}". Use a port (9230) or host:port (127.0.0.1:9230).`,
        );
        expect(deps.createNodeDevLoop).not.toHaveBeenCalled();
      },
    );

    it('then in a Cloudflare project it says wrangler has its own inspector and starts wrangler', async () => {
      writeFileSync(join(projectRoot, 'wrangler.toml'), '');
      const { deps } = createDeps();
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      try {
        await devAction({ inspect: true }, deps);

        expect(logSpy).toHaveBeenCalledWith(
          '[vertz] --inspect only applies to Node. wrangler dev has its own inspector: press d in its output to open DevTools.',
        );
        expect(deps.startWranglerDev).toHaveBeenCalledTimes(1);
      } finally {
        logSpy.mockRestore();
      }
    });
  });

  describe('Given a wrangler config at the project root', () => {
    it.each(['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'])(
      'then %s starts wrangler dev with the port and host, not the Node loop',
      async (file) => {
        writeFileSync(join(projectRoot, file), '');
        const { deps } = createDeps();

        const result = await devAction({ port: 4000, host: '0.0.0.0', verbose: true }, deps);

        expect(result.ok).toBe(true);
        expect(deps.startWranglerDev).toHaveBeenCalledWith({
          projectRoot,
          port: 4000,
          host: '0.0.0.0',
          verbose: true,
        });
        expect(deps.createNodeDevLoop).not.toHaveBeenCalled();
      },
    );

    it('then shutdown stops wrangler', async () => {
      writeFileSync(join(projectRoot, 'wrangler.toml'), '');
      const { deps, session } = createDeps();

      await devAction({}, deps);
      await deps.onShutdown.mock.calls[0]?.[0]();

      expect(session.stop).toHaveBeenCalledTimes(1);
    });

    it('then vertz dev exits with wrangler exit code when wrangler exits on its own', async () => {
      writeFileSync(join(projectRoot, 'wrangler.toml'), '');
      const { deps, exitWrangler } = createDeps();

      await devAction({}, deps);
      exitWrangler(3);

      await vi.waitFor(() => expect(deps.exit).toHaveBeenCalledWith(3));
    });

    it('then a missing wrangler is reported', async () => {
      writeFileSync(join(projectRoot, 'wrangler.toml'), '');
      const { deps } = createDeps();
      deps.startWranglerDev.mockResolvedValueOnce(err(new Error('npm i -D wrangler')));

      const result = await devAction({}, deps);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toBe('npm i -D wrangler');
    });

    it('then --target node runs the Node loop anyway', async () => {
      writeFileSync(join(projectRoot, 'wrangler.toml'), '');
      const { deps } = createDeps();

      await devAction({ target: 'node' }, deps);

      expect(deps.createNodeDevLoop).toHaveBeenCalledTimes(1);
      expect(deps.startWranglerDev).not.toHaveBeenCalled();
    });
  });

  describe('Given an unknown --target', () => {
    it('then it returns an error', async () => {
      const { deps } = createDeps();

      const result = await devAction({ target: 'deno' }, deps);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toBe('Unknown --target "deno". Use node or cloudflare.');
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

describe('Feature: resolveDevTarget', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'vertz-dev-target-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('then the flag wins over a wrangler config', () => {
    writeFileSync(join(projectRoot, 'wrangler.jsonc'), '');

    expect(resolveDevTarget(projectRoot, 'node')).toEqual({ ok: true, data: 'node' });
  });

  it('then --target cloudflare is accepted without a wrangler config', () => {
    expect(resolveDevTarget(projectRoot, 'cloudflare')).toEqual({ ok: true, data: 'cloudflare' });
  });

  it('then wrangler.jsonc means cloudflare', () => {
    writeFileSync(join(projectRoot, 'wrangler.jsonc'), '');

    expect(resolveDevTarget(projectRoot, undefined)).toEqual({ ok: true, data: 'cloudflare' });
  });

  it('then no wrangler config means node', () => {
    expect(resolveDevTarget(projectRoot, undefined)).toEqual({ ok: true, data: 'node' });
  });
});
