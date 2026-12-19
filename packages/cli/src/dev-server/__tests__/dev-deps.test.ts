import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { PipelineOrchestrator, type PipelineResult, type PipelineStage } from '../../pipeline';
import {
  type CodegenOrchestrator,
  consoleLogger,
  createCodegenOnlyLoop,
  createCodegenRunner,
  createEsbuildBuilder,
  createNodeDevLoop,
  DEV_PIPELINE_CONFIG,
  type DevSystem,
  type FsWatchFn,
  forkDevServer,
  loadDevEnv,
  nodeSystem,
  watchProject,
} from '../dev-deps';

// --- Fakes -------------------------------------------------------------------

class FakeChild extends EventEmitter {
  kill = vi.fn((_signal?: NodeJS.Signals) => true);
}

function createFakeWatch() {
  const watchers: Array<{
    path: string;
    options: { recursive?: boolean };
    listener: (event: string, filename: string | null) => void;
    close: Mock<() => void>;
    errorListener?: (error: Error) => void;
  }> = [];
  const fsWatch: FsWatchFn = (path, options, listener) => {
    const entry = {
      path,
      options,
      listener,
      close: vi.fn(),
      errorListener: undefined as ((error: Error) => void) | undefined,
    };
    watchers.push(entry);
    return {
      close: entry.close,
      on: (_event: 'error', errorListener: (error: Error) => void) => {
        entry.errorListener = errorListener;
      },
    };
  };
  return { fsWatch, watchers };
}

const ok: PipelineResult = { success: true, stages: [], totalDurationMs: 1 };

function createFakeOrchestrator() {
  const calls: string[] = [];
  const orchestrator = {
    runFull: vi.fn(async () => {
      calls.push('runFull');
      return ok;
    }),
    runStages: vi.fn(async (stages: PipelineStage[]) => {
      calls.push(`runStages:${stages.join(',')}`);
      return ok;
    }),
    dispose: vi.fn(async () => {
      calls.push('dispose');
    }),
  } satisfies CodegenOrchestrator;
  return { orchestrator, calls };
}

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'vertz-dev-deps-'));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

// --- watchProject ------------------------------------------------------------

describe('Feature: watchProject reports project file changes', () => {
  describe('Given a project root', () => {
    it('then it watches src/ recursively and the root non-recursively', () => {
      const { fsWatch, watchers } = createFakeWatch();

      watchProject('/project', () => {}, fsWatch);

      expect(watchers.map((w) => [w.path, w.options])).toEqual([
        [join('/project', 'src'), { recursive: true }],
        ['/project', {}],
      ]);
    });
  });

  describe('Given any file under src/ changes', () => {
    it('then it reports the path relative to the root, including non-entity files', () => {
      const { fsWatch, watchers } = createFakeWatch();
      const changes: string[] = [];
      watchProject('/project', (file) => changes.push(file), fsWatch);

      watchers[0]?.listener('change', 'entities/tasks.entity.ts');
      watchers[0]?.listener('change', 'schema.ts');
      watchers[0]?.listener('rename', 'db.ts');

      expect(changes).toEqual(['src/entities/tasks.entity.ts', 'src/schema.ts', 'src/db.ts']);
    });
  });

  describe('Given editor scratch files or an event without a file name', () => {
    it('then nothing is reported', () => {
      const { fsWatch, watchers } = createFakeWatch();
      const changes: string[] = [];
      watchProject('/project', (file) => changes.push(file), fsWatch);

      for (const name of [
        '.tasks.entity.ts.swp',
        'db.ts~',
        'x.swx',
        'y.tmp',
        '4913',
        '.DS_Store',
      ]) {
        watchers[0]?.listener('change', name);
      }
      watchers[0]?.listener('change', null);
      watchers[1]?.listener('change', null);

      expect(changes).toEqual([]);
    });
  });

  describe('Given root files change', () => {
    it('then config, tsconfig, package.json and .env files are reported, others are not', () => {
      const { fsWatch, watchers } = createFakeWatch();
      const changes: string[] = [];
      watchProject('/project', (file) => changes.push(file), fsWatch);

      for (const name of [
        'vertz.config.ts',
        'tsconfig.json',
        'package.json',
        '.env',
        '.env.local',
        'README.md',
        'src',
        '.vertz',
      ]) {
        watchers[1]?.listener('change', name);
      }

      expect(changes).toEqual([
        'vertz.config.ts',
        'tsconfig.json',
        'package.json',
        '.env',
        '.env.local',
      ]);
    });
  });

  describe('Given the returned stop function is called', () => {
    it('then both watchers are closed', () => {
      const { fsWatch, watchers } = createFakeWatch();

      watchProject('/project', () => {}, fsWatch)();

      expect(watchers.every((w) => w.close.mock.calls.length === 1)).toBe(true);
    });
  });

  describe('Given a watcher emits an error', () => {
    it('then it is handled (an unhandled error event would crash the CLI)', () => {
      const { fsWatch, watchers } = createFakeWatch();
      watchProject('/project', () => {}, fsWatch);

      expect(watchers.every((w) => typeof w.errorListener === 'function')).toBe(true);
      expect(() => watchers[0]?.errorListener?.(new Error('EMFILE'))).not.toThrow();
    });
  });
});

// --- createEsbuildBuilder ----------------------------------------------------

describe('Feature: createEsbuildBuilder bundles the server entry', () => {
  function writeProject(files: Record<string, string>) {
    for (const [path, content] of Object.entries(files)) {
      const full = join(tmp, path);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, content);
    }
  }

  describe('Given a TypeScript entry with extension-less relative imports and a package import', () => {
    it('then it writes an ESM bundle with a linked source map and keeps packages external', async () => {
      writeProject({
        'src/server.ts': "import { db } from './db';\nexport default { db };\n",
        'src/db.ts':
          "import { createDb } from 'vertz/db';\nexport const db: string = String(createDb);\n",
      });
      const outfile = join(tmp, '.vertz', 'dev', 'server.js');
      const builder = await createEsbuildBuilder({
        projectRoot: tmp,
        entry: join(tmp, 'src', 'server.ts'),
        outfile,
      });

      try {
        const result = await builder.rebuild();

        expect(result).toEqual({ ok: true });
        const code = readFileSync(outfile, 'utf-8');
        expect(code).toContain('from "vertz/db"');
        expect(code).toContain('export {');
        expect(code).toContain('//# sourceMappingURL=server.js.map');
        expect(existsSync(`${outfile}.map`)).toBe(true);
      } finally {
        await builder.dispose();
      }
    });
  });

  describe('Given the entry has a syntax error', () => {
    it('then rebuild() returns the formatted esbuild error with file and line', async () => {
      writeProject({ 'src/server.ts': 'export default {\n  broken: ,\n};\n' });
      const builder = await createEsbuildBuilder({
        projectRoot: tmp,
        entry: join(tmp, 'src', 'server.ts'),
        outfile: join(tmp, '.vertz', 'dev', 'server.js'),
      });

      try {
        const result = await builder.rebuild();

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.message).toContain('src/server.ts:2:');
        expect(result.message).toContain('ERROR');
      } finally {
        await builder.dispose();
      }
    });
  });

  describe('Given rebuild throws something that is not an esbuild failure', () => {
    it('then rebuild() returns its message', async () => {
      const api = {
        context: vi.fn(async () => ({
          rebuild: vi.fn(async () => {
            throw new Error('service stopped');
          }),
          dispose: vi.fn(async () => {}),
        })),
        formatMessages: esbuild.formatMessages,
      };
      const builder = await createEsbuildBuilder(
        { projectRoot: tmp, entry: 'src/server.ts', outfile: 'out.js' },
        api,
      );

      expect(await builder.rebuild()).toEqual({ ok: false, message: 'service stopped' });
    });
  });
});

// --- loadDevEnv --------------------------------------------------------------

describe('Feature: loadDevEnv reads the project .env files', () => {
  describe('Given .env, .env.development, .env.local and .env.development.local', () => {
    it('then they apply in that order: local files override the shared ones', () => {
      writeFileSync(join(tmp, '.env'), 'A=env\nB=env\nC=env\nD=env\n');
      writeFileSync(join(tmp, '.env.development'), 'B=development\nC=development\nD=development\n');
      writeFileSync(join(tmp, '.env.local'), 'C=local\nD=local\n');
      writeFileSync(join(tmp, '.env.development.local'), 'D=development-local\n');

      expect(loadDevEnv(tmp)).toEqual({
        A: 'env',
        B: 'development',
        C: 'local',
        D: 'development-local',
      });
    });
  });

  describe('Given no .env files', () => {
    it('then it returns an empty object', () => {
      expect(loadDevEnv(tmp)).toEqual({});
    });
  });
});

// --- forkDevServer -----------------------------------------------------------

describe('Feature: forkDevServer runs the server process', () => {
  function start(
    options: {
      baseEnv?: Record<string, string | undefined>;
      port?: number;
      inspectFlag?: string;
    } = {},
  ) {
    const child = new FakeChild();
    const fork = vi.fn(() => child);
    const server = forkDevServer(
      {
        childScript: '/cli/dist/dev-child.js',
        projectRoot: tmp,
        entry: join(tmp, '.vertz', 'dev', 'server.js'),
        host: '127.0.0.1',
        baseEnv: options.baseEnv ?? {},
        stopTimeoutMs: 20,
        inspectFlag: options.inspectFlag,
      },
      options.port ?? 3000,
      fork,
    );
    return { child, fork, server };
  }

  describe('Given a port, host and bundled entry', () => {
    it('then it forks the child script with source maps from the project root', () => {
      const { fork } = start();

      expect(fork).toHaveBeenCalledWith('/cli/dist/dev-child.js', [], {
        cwd: tmp,
        execArgv: ['--enable-source-maps'],
        env: expect.objectContaining({
          VERTZ_DEV_ENTRY: join(tmp, '.vertz', 'dev', 'server.js'),
          VERTZ_DEV_PORT: '3000',
          VERTZ_DEV_HOST: '127.0.0.1',
        }),
      });
    });

    it('then an inspector flag is added to the child execArgv', () => {
      const { fork } = start({ inspectFlag: '--inspect=127.0.0.1:9230' });

      expect(fork).toHaveBeenCalledWith(
        '/cli/dist/dev-child.js',
        [],
        expect.objectContaining({
          execArgv: ['--enable-source-maps', '--inspect=127.0.0.1:9230'],
        }),
      );
    });

    it('then the child gets NODE_ENV=development, the .env values and the parent env (which wins)', () => {
      writeFileSync(join(tmp, '.env'), 'DATABASE_URL=from-file\nAPI_KEY=from-file\n');
      const { fork } = start({ baseEnv: { API_KEY: 'from-shell', PATH: '/bin' } });

      const env = (fork.mock.calls[0] as unknown[] | undefined)?.[2] as {
        env: Record<string, string>;
      };
      expect(env.env).toMatchObject({
        NODE_ENV: 'development',
        DATABASE_URL: 'from-file',
        API_KEY: 'from-shell',
        PATH: '/bin',
      });
    });
  });

  describe('Given the child sends { type: "ready", port }', () => {
    it('then ready resolves with that port', async () => {
      const { child, server } = start({ port: 0 });

      child.emit('message', { type: 'other' });
      child.emit('message', 'noise');
      child.emit('message', { type: 'ready', port: 4567 });

      expect(await server.ready).toBe(4567);
    });
  });

  describe('Given the child exits before it is ready', () => {
    it('then ready resolves with null and exited with the code', async () => {
      const { child, server } = start();

      child.emit('exit', 1, null);

      expect(await server.ready).toBeNull();
      expect(await server.exited).toBe(1);
    });
  });

  describe('Given fork emits an error', () => {
    it('then ready and exited resolve with null', async () => {
      const { child, server } = start();

      child.emit('error', new Error('spawn EACCES'));

      expect(await server.ready).toBeNull();
      expect(await server.exited).toBeNull();
    });
  });

  describe('Given stop() and a child that exits on SIGTERM', () => {
    it('then it sends SIGTERM and resolves once the child exited', async () => {
      const { child, server } = start();
      child.kill.mockImplementation(() => {
        setImmediate(() => child.emit('exit', 0, 'SIGTERM'));
        return true;
      });

      await server.stop();

      expect(child.kill.mock.calls).toEqual([['SIGTERM']]);
    });
  });

  describe('Given stop() and a child that ignores SIGTERM', () => {
    it('then it sends SIGKILL after the timeout', async () => {
      const { child, server } = start();
      child.kill.mockImplementation((signal?: NodeJS.Signals) => {
        if (signal === 'SIGKILL') setImmediate(() => child.emit('exit', null, 'SIGKILL'));
        return true;
      });

      await server.stop();

      expect(child.kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']]);
    });
  });

  describe('Given stop() after the child already exited', () => {
    it('then it does not signal the child', async () => {
      const { child, server } = start();
      child.emit('exit', 1, null);

      await server.stop();

      expect(child.kill).not.toHaveBeenCalled();
    });
  });
});

// --- createCodegenRunner -----------------------------------------------------

describe('Feature: createCodegenRunner', () => {
  describe('Given the first run', () => {
    it('then it runs the full pipeline', async () => {
      const { orchestrator, calls } = createFakeOrchestrator();

      await createCodegenRunner(orchestrator).runFull();

      expect(calls).toEqual(['runFull']);
    });
  });

  describe('Given a run after a change', () => {
    it('then it drops the compiler (whose ts-morph project caches the old sources) before analyze, codegen and openapi', async () => {
      const { orchestrator, calls } = createFakeOrchestrator();

      await createCodegenRunner(orchestrator).runChanged();

      expect(calls).toEqual(['dispose', 'runStages:analyze,codegen,openapi']);
    });
  });

  describe('Given dispose()', () => {
    it('then it disposes the orchestrator', async () => {
      const { orchestrator, calls } = createFakeOrchestrator();

      await createCodegenRunner(orchestrator).dispose();

      expect(calls).toEqual(['dispose']);
    });
  });
});

// --- consoleLogger -----------------------------------------------------------

describe('Feature: consoleLogger', () => {
  it('then info goes to stdout and errors to stderr, both prefixed with [vertz]', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      consoleLogger.info('hello');
      consoleLogger.error('boom');

      expect(logSpy).toHaveBeenCalledWith('[vertz] hello');
      expect(errorSpy).toHaveBeenCalledWith('[vertz] boom');
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

// --- createNodeDevLoop -------------------------------------------------------

describe('Feature: createNodeDevLoop wires the real dependencies', () => {
  describe('Given a project with src/server.ts', () => {
    it('then start() bundles to .vertz/dev/server.mjs, syncs the database, runs codegen and forks the server', async () => {
      mkdirSync(join(tmp, 'src'));
      writeFileSync(join(tmp, 'src', 'server.ts'), 'export default {};\n');
      const { fsWatch, watchers } = createFakeWatch();
      const child = new FakeChild();
      child.kill.mockImplementation(() => {
        setImmediate(() => child.emit('exit', 0, 'SIGTERM'));
        return true;
      });
      const order: string[] = [];
      const fork = vi.fn(() => {
        order.push('fork');
        setImmediate(() => child.emit('message', { type: 'ready', port: 3100 }));
        return child;
      });
      const { orchestrator, calls } = createFakeOrchestrator();
      const createOrchestrator = vi.fn(() => orchestrator);
      const loadDbSyncContext = vi.fn(async (_root: string) => {
        order.push('db-sync');
        return null;
      });
      const system: DevSystem = { fsWatch, fork, esbuild, createOrchestrator, loadDbSyncContext };
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const loop = await createNodeDevLoop(
        {
          projectRoot: tmp,
          entry: join(tmp, 'src', 'server.ts'),
          port: 3100,
          host: 'localhost',
          childScript: '/cli/dist/dev-child.js',
          inspectFlag: '--inspect',
        },
        system,
      );
      try {
        const started = await loop.start();

        expect(started.port).toBe(3100);
        // .mjs: the bundle is ESM even in a project without "type": "module".
        expect(existsSync(join(tmp, '.vertz', 'dev', 'server.mjs'))).toBe(true);
        expect(createOrchestrator).toHaveBeenCalledWith(
          expect.objectContaining({ typecheck: false }),
        );
        expect(loadDbSyncContext).toHaveBeenCalledWith(tmp);
        expect(order).toEqual(['db-sync', 'fork']);
        expect(calls).toEqual(['runFull']);
        expect(fork).toHaveBeenCalledWith(
          '/cli/dist/dev-child.js',
          [],
          expect.objectContaining({ cwd: tmp, execArgv: ['--enable-source-maps', '--inspect'] }),
        );
        expect(watchers).toHaveLength(2);
        expect(logSpy).toHaveBeenCalledWith(
          '[vertz] Vertz dev server running at http://localhost:3100',
        );
      } finally {
        await loop.stop();
        logSpy.mockRestore();
      }
    });
  });
});

describe('Feature: nodeSystem', () => {
  it('then createOrchestrator creates a PipelineOrchestrator', () => {
    expect(nodeSystem.createOrchestrator(DEV_PIPELINE_CONFIG)).toBeInstanceOf(PipelineOrchestrator);
  });

  it('then loadDbSyncContext returns null for a project without vertz.config.ts', async () => {
    expect(await nodeSystem.loadDbSyncContext(tmp)).toBeNull();
  });
});

describe('Feature: createCodegenOnlyLoop (wrangler mode)', () => {
  it('then it watches the project and runs codegen without building or forking a server', async () => {
    const { fsWatch, watchers } = createFakeWatch();
    const fork = vi.fn(() => new FakeChild());
    const { orchestrator, calls } = createFakeOrchestrator();
    const createOrchestrator = vi.fn(() => orchestrator);
    const loadDbSyncContext = vi.fn(async () => null);

    const loop = createCodegenOnlyLoop(
      { projectRoot: tmp },
      { fsWatch, fork, esbuild, createOrchestrator, loadDbSyncContext },
    );
    try {
      const started = await loop.start();

      expect(started.port).toBeNull();
      expect(calls).toEqual(['runFull']);
      expect(createOrchestrator).toHaveBeenCalledWith(DEV_PIPELINE_CONFIG);
      expect(watchers.map((w) => w.path)).toEqual([join(tmp, 'src'), tmp]);
      expect(fork).not.toHaveBeenCalled();
      expect(loadDbSyncContext).not.toHaveBeenCalled();
    } finally {
      await loop.stop();
    }
  });
});
