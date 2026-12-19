import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DevLoop } from '../dev-loop';
import {
  hasD1Binding,
  resolveWranglerBin,
  startWranglerDev,
  type WranglerDevDeps,
  wranglerDevDeps,
} from '../wrangler-dev';

class FakeChild extends EventEmitter {
  kill = vi.fn((_signal?: NodeJS.Signals) => {
    setImmediate(() => this.emit('exit', null, 'SIGTERM'));
    return true;
  });
}

function createDeps(options: { bin?: string | null; d1?: boolean } = {}) {
  const events: string[] = [];
  const errors: string[] = [];
  const info: string[] = [];
  const child = new FakeChild();
  const loop = {
    start: vi.fn(async () => {
      events.push('codegen:start');
      return { port: null };
    }),
    stop: vi.fn(async () => {
      events.push('codegen:stop');
    }),
    idle: vi.fn(async () => {}),
  } satisfies DevLoop;
  const deps = {
    resolveWrangler: vi.fn((_root: string) =>
      options.bin === undefined ? '/project/node_modules/wrangler/bin/wrangler.js' : options.bin,
    ),
    spawn: vi.fn((_command: string, _args: string[], _options: { cwd: string }) => {
      events.push('wrangler:spawn');
      return child;
    }),
    createCodegenLoop: vi.fn((_options: { projectRoot: string; verbose?: boolean }) => loop),
    hasD1Binding: vi.fn((_root: string) => options.d1 ?? false),
    log: {
      info: (message: string) => info.push(message),
      error: (message: string) => errors.push(message),
    },
  } satisfies WranglerDevDeps;
  return { deps, child, loop, events, errors, info };
}

const OPTIONS = { projectRoot: '/project', port: 3000, host: 'localhost', verbose: false };

describe('Feature: vertz dev for Cloudflare projects (wrangler dev)', () => {
  describe('Given wrangler is installed in the project', () => {
    it('then it spawns the project wrangler with dev --port --ip from the project root', async () => {
      const { deps } = createDeps();

      const result = await startWranglerDev(OPTIONS, deps);

      expect(result.ok).toBe(true);
      expect(deps.spawn).toHaveBeenCalledWith(
        process.execPath,
        [
          '/project/node_modules/wrangler/bin/wrangler.js',
          'dev',
          '--port',
          '3000',
          '--ip',
          'localhost',
        ],
        { cwd: '/project', stdio: 'inherit' },
      );
    });

    it('then it runs only the codegen watcher beside wrangler', async () => {
      const { deps, events } = createDeps();

      await startWranglerDev({ ...OPTIONS, verbose: true }, deps);

      expect(deps.createCodegenLoop).toHaveBeenCalledWith({
        projectRoot: '/project',
        verbose: true,
      });
      expect(events).toEqual(['wrangler:spawn', 'codegen:start']);
    });
  });

  describe('Given a D1 binding in the wrangler config', () => {
    it('then it says the local D1 schema is not synced and how to apply changes', async () => {
      const { deps, info } = createDeps({ d1: true });

      await startWranglerDev(OPTIONS, deps);

      expect(deps.hasD1Binding).toHaveBeenCalledWith('/project');
      expect(info).toEqual([
        'vertz dev does not sync the local D1 database schema. Apply schema changes with `wrangler d1 migrations apply <DATABASE> --local` (or `wrangler d1 execute <DATABASE> --local --file <file.sql>`).',
      ]);
    });

    it('then without a D1 binding it prints nothing about D1', async () => {
      const { deps, info } = createDeps({ d1: false });

      await startWranglerDev(OPTIONS, deps);

      expect(info).toEqual([]);
    });
  });

  describe('Given wrangler is not installed', () => {
    it('then it returns an error with the install hint and starts nothing', async () => {
      const { deps } = createDeps({ bin: null });

      const result = await startWranglerDev(OPTIONS, deps);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.message).toBe(
        'Found a wrangler config but wrangler is not installed in /project.\n' +
          'Install it with: npm i -D wrangler',
      );
      expect(deps.spawn).not.toHaveBeenCalled();
      expect(deps.createCodegenLoop).not.toHaveBeenCalled();
    });
  });

  describe('Given wrangler exits on its own (e.g. workerd crashed on a reload)', () => {
    it('then the codegen watcher stops, the exit is reported and exited resolves with the code', async () => {
      const { deps, child, events, errors } = createDeps();
      const result = await startWranglerDev(OPTIONS, deps);
      if (!result.ok) throw result.error;

      child.emit('exit', 1, null);
      const code = await result.data.exited;

      expect(code).toBe(1);
      expect(events.at(-1)).toBe('codegen:stop');
      expect(errors).toEqual([
        'wrangler dev exited unexpectedly (code 1). Stopping vertz dev; run it again to restart.',
      ]);
    });

    it('then a signal exit (no code) is reported as killed and resolves exited with 1', async () => {
      const { deps, child, errors } = createDeps();
      const result = await startWranglerDev(OPTIONS, deps);
      if (!result.ok) throw result.error;

      child.emit('exit', null, 'SIGSEGV');

      expect(await result.data.exited).toBe(1);
      expect(errors).toEqual([
        'wrangler dev was killed by a signal. Stopping vertz dev; run it again to restart.',
      ]);
    });
  });

  describe('Given stop() (Ctrl-C)', () => {
    it('then wrangler gets SIGTERM, the codegen watcher stops and nothing is reported', async () => {
      const { deps, child, loop, errors } = createDeps();
      const result = await startWranglerDev(OPTIONS, deps);
      if (!result.ok) throw result.error;

      await result.data.stop();

      expect(child.kill).toHaveBeenCalledWith('SIGTERM');
      expect(loop.stop).toHaveBeenCalled();
      expect(errors).toEqual([]);
    });

    it('then exited never resolves (the shutdown handler owns the exit code)', async () => {
      const { deps } = createDeps();
      const result = await startWranglerDev(OPTIONS, deps);
      if (!result.ok) throw result.error;

      await result.data.stop();
      const settled = await Promise.race([
        result.data.exited.then(() => 'resolved'),
        new Promise((resolve) => setTimeout(() => resolve('pending'), 20)),
      ]);

      expect(settled).toBe('pending');
    });
  });
});

describe('Feature: hasD1Binding', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'vertz-wrangler-d1-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('then a wrangler.toml with [[d1_databases]] has a D1 binding', () => {
    writeFileSync(
      join(projectRoot, 'wrangler.toml'),
      'name = "app"\n[[d1_databases]]\nbinding = "DB"\n',
    );
    expect(hasD1Binding(projectRoot)).toBe(true);
  });

  it('then a wrangler.jsonc with "d1_databases" has a D1 binding', () => {
    writeFileSync(join(projectRoot, 'wrangler.jsonc'), '{ "d1_databases": [{ "binding": "DB" }] }');
    expect(hasD1Binding(projectRoot)).toBe(true);
  });

  it('then a config without D1, or no config, has none', () => {
    expect(hasD1Binding(projectRoot)).toBe(false);
    writeFileSync(join(projectRoot, 'wrangler.json'), '{ "name": "app" }');
    expect(hasD1Binding(projectRoot)).toBe(false);
  });
});

describe('Feature: resolveWranglerBin', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = realpathSync(mkdtempSync(join(tmpdir(), 'vertz-wrangler-')));
    writeFileSync(join(projectRoot, 'package.json'), '{"name":"app"}');
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  describe('Given wrangler in the project node_modules', () => {
    it('then it returns the bin path from its package.json (bin/ is not in its exports)', () => {
      const pkgDir = join(projectRoot, 'node_modules', 'wrangler');
      mkdirSync(join(pkgDir, 'bin'), { recursive: true });
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify({
          name: 'wrangler',
          bin: { wrangler: './bin/wrangler.js' },
          exports: { '.': './cli.js', './package.json': './package.json' },
        }),
      );
      writeFileSync(join(pkgDir, 'bin', 'wrangler.js'), '');

      expect(resolveWranglerBin(projectRoot)).toBe(join(pkgDir, 'bin', 'wrangler.js'));
    });
  });

  describe('Given a wrangler package.json without a wrangler bin', () => {
    it('then it returns null', () => {
      const pkgDir = join(projectRoot, 'node_modules', 'wrangler');
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'wrangler' }));

      expect(resolveWranglerBin(projectRoot)).toBeNull();
    });
  });

  describe('Given wrangler hoisted to a parent directory (monorepo)', () => {
    it('then it finds it from a nested project', () => {
      const pkgDir = join(projectRoot, 'node_modules', 'wrangler');
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify({ bin: { wrangler: 'bin/w.js' } }),
      );
      const nested = join(projectRoot, 'apps', 'api');
      mkdirSync(nested, { recursive: true });

      expect(resolveWranglerBin(nested)).toBe(join(pkgDir, 'bin', 'w.js'));
    });
  });

  describe('Given no wrangler up to the filesystem root', () => {
    it('then it returns null', () => {
      expect(resolveWranglerBin(projectRoot)).toBeNull();
    });
  });
});

describe('Feature: the default wrangler dev dependencies', () => {
  it('then spawn starts a real process that can be supervised', async () => {
    const child = wranglerDevDeps.spawn(process.execPath, ['-e', ''], { cwd: tmpdir() });

    await new Promise<void>((resolve) => child.on('exit', () => resolve()));
  });
});
