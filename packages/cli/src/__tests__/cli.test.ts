import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { join } from 'node:path';
import { createCLI } from '../cli';

describe('createCLI', () => {
  it('creates a Commander program', () => {
    const program = createCLI();
    expect(program).toBeDefined();
  });

  it('sets program name to vertz', () => {
    const program = createCLI();
    expect(program.name()).toBe('vertz');
  });

  it('reads version from package.json (not hardcoded)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const pkg = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf-8'),
    );
    const program = createCLI();
    expect(program.version()).toBe(pkg.version);
  });

  it('registers check command', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'check');
    expect(cmd).toBeDefined();
  });

  it('registers build command', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'build');
    expect(cmd).toBeDefined();
  });

  it('registers dev command', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'dev');
    expect(cmd).toBeDefined();
  });

  it('dev command has no --open or --no-typecheck options', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'dev');
    const longs = cmd?.options.map((o) => o.long);
    expect(longs).toEqual(['--port', '--host', '--target', '--inspect', '--verbose']);
  });

  it('registers generate command', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'generate');
    expect(cmd).toBeDefined();
  });

  it('registers codegen command', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'codegen');
    expect(cmd).toBeDefined();
  });

  it('codegen command has dry-run option', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'codegen');
    const option = cmd?.options.find((o) => o.long === '--dry-run');
    expect(option).toBeDefined();
  });

  it('registers routes command', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'routes');
    expect(cmd).toBeDefined();
  });

  it('does not register the removed docs command', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'docs');
    expect(cmd).toBeUndefined();
    expect(program.helpInformation()).not.toMatch(/^\s+docs\b/m);
  });

  it('create --template offers only the api template', () => {
    const program = createCLI();
    const cmd = program.commands.find((c) => c.name() === 'create');
    const option = cmd?.options.find((o) => o.long === '--template');
    expect(option?.argChoices).toEqual(['api']);
    expect(cmd?.helpInformation()).not.toMatch(/hello-world|todo-app|landing-page/);
  });

  it('has a description', () => {
    const program = createCLI();
    expect(program.description()).toContain('Vertz');
  });

  describe('db subcommands', () => {
    function getDbCommand() {
      const program = createCLI();
      return program.commands.find((c) => c.name() === 'db');
    }

    it('registers db command', () => {
      expect(getDbCommand()).toBeDefined();
    });

    it('registers db migrate subcommand', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'migrate');
      expect(sub).toBeDefined();
    });

    it('db migrate has --name option', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'migrate');
      const opt = sub?.options.find((o) => o.long === '--name');
      expect(opt).toBeDefined();
    });

    it('db migrate has --dry-run option', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'migrate');
      const opt = sub?.options.find((o) => o.long === '--dry-run');
      expect(opt).toBeDefined();
    });

    it('registers db push subcommand', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'push');
      expect(sub).toBeDefined();
    });

    it('registers db deploy subcommand', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'deploy');
      expect(sub).toBeDefined();
    });

    it('db deploy has --dry-run option', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'deploy');
      const opt = sub?.options.find((o) => o.long === '--dry-run');
      expect(opt).toBeDefined();
    });

    it('registers db status subcommand', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'status');
      expect(sub).toBeDefined();
    });

    it('registers db reset subcommand', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'reset');
      expect(sub).toBeDefined();
    });

    it('registers db baseline subcommand', () => {
      const db = getDbCommand();
      const sub = db?.commands.find((c) => c.name() === 'baseline');
      expect(sub).toBeDefined();
    });
  });

  describe('command action error handling', () => {
    let exitSpy: Mock<(...args: unknown[]) => unknown>;
    let errorSpy: Mock<(...args: unknown[]) => unknown>;
    let createSpy: Mock<(...args: unknown[]) => unknown>;
    let buildSpy: Mock<(...args: unknown[]) => unknown>;
    let devSpy: Mock<(...args: unknown[]) => unknown>;
    let generateSpy: Mock<(...args: unknown[]) => unknown>;

    beforeEach(async () => {
      exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never) as Mock<
        (...args: unknown[]) => unknown
      >;
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
        (...args: unknown[]) => unknown
      >;
    });

    afterEach(async () => {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
      createSpy?.mockRestore();
      buildSpy?.mockRestore();
      devSpy?.mockRestore();
      generateSpy?.mockRestore();
    });

    it('calls process.exit(1) when create action returns err', async () => {
      const createMod = await import('../commands/create');
      createSpy = vi.spyOn(createMod, 'createAction').mockResolvedValue({
        ok: false,
        error: new Error('create failed'),
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'create', 'my-app']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('create failed');
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('does not call process.exit when create action returns ok', async () => {
      const createMod = await import('../commands/create');
      createSpy = vi.spyOn(createMod, 'createAction').mockResolvedValue({
        ok: true,
        data: undefined,
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'create', 'my-app']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('calls process.exit(1) when build action returns err', async () => {
      const buildMod = await import('../commands/build');
      buildSpy = vi.spyOn(buildMod, 'buildAction').mockResolvedValue({
        ok: false,
        error: new Error('build failed'),
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'build']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('build failed');
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('does not call process.exit when build action returns ok', async () => {
      const buildMod = await import('../commands/build');
      buildSpy = vi.spyOn(buildMod, 'buildAction').mockResolvedValue({
        ok: true,
        data: undefined,
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'build']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('calls process.exit(1) when dev action returns err', async () => {
      const devMod = await import('../commands/dev');
      devSpy = vi.spyOn(devMod, 'devAction').mockResolvedValue({
        ok: false,
        error: new Error('dev failed'),
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'dev']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('dev failed');
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('passes --port as a number, --host, --target and --inspect, and leaves them unset when omitted', async () => {
      const devMod = await import('../commands/dev');
      devSpy = vi.spyOn(devMod, 'devAction').mockResolvedValue({
        ok: true,
        data: undefined,
      }) as Mock<(...args: unknown[]) => unknown>;

      await createCLI().parseAsync([
        'node',
        'vertz',
        'dev',
        '--port',
        '0',
        '--host',
        '0.0.0.0',
        '--target',
        'cloudflare',
        '--inspect=127.0.0.1:9230',
      ]);
      await createCLI().parseAsync(['node', 'vertz', 'dev', '--inspect']);
      await createCLI().parseAsync(['node', 'vertz', 'dev']);

      expect(devSpy.mock.calls).toEqual([
        [
          {
            port: 0,
            host: '0.0.0.0',
            target: 'cloudflare',
            inspect: '127.0.0.1:9230',
            verbose: undefined,
          },
        ],
        [
          {
            port: undefined,
            host: 'localhost',
            target: undefined,
            inspect: true,
            verbose: undefined,
          },
        ],
        [
          {
            port: undefined,
            host: 'localhost',
            target: undefined,
            inspect: undefined,
            verbose: undefined,
          },
        ],
      ]);
    });

    it('wires vertz preview to previewAction with the parsed options and real deps', async () => {
      const previewMod = await import('../commands/preview');
      const previewSpy = vi.spyOn(previewMod, 'previewAction').mockResolvedValue({
        ok: false,
        error: new Error('preview failed'),
      });

      try {
        await createCLI().parseAsync([
          'node',
          'vertz',
          'preview',
          '--port',
          '4100',
          '--host',
          '0.0.0.0',
          '--no-build',
        ]);

        const [options, deps] = previewSpy.mock.calls[0] ?? [];
        expect(options).toEqual({
          port: 4100,
          host: '0.0.0.0',
          build: false,
          open: undefined,
          verbose: undefined,
        });
        expect(deps?.cwd).toBe(process.cwd());
        expect(typeof deps?.openBrowser).toBe('function');
        expect(errorSpy).toHaveBeenCalledWith('preview failed');
        expect(exitSpy).toHaveBeenCalledWith(1);
      } finally {
        previewSpy.mockRestore();
      }
    });

    it('does not call process.exit when dev action returns ok', async () => {
      const devMod = await import('../commands/dev');
      devSpy = vi.spyOn(devMod, 'devAction').mockResolvedValue({
        ok: true,
        data: undefined,
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'dev']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('calls process.exit(1) when generate action returns err', async () => {
      const genMod = await import('../commands/generate');
      generateSpy = vi.spyOn(genMod, 'generateAction').mockReturnValue({
        ok: false,
        error: new Error('generate failed'),
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'generate', 'module', 'users']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('generate failed');
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('does not call process.exit when generate action returns ok', async () => {
      const genMod = await import('../commands/generate');
      generateSpy = vi.spyOn(genMod, 'generateAction').mockReturnValue({
        ok: true,
        data: { files: [] },
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'generate', 'module', 'users']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('calls process.exit(1) when start action returns err', async () => {
      const startMod = await import('../commands/start');
      const startSpy = vi.spyOn(startMod, 'startAction').mockResolvedValue({
        ok: false,
        error: new Error('start failed'),
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'start']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('start failed');
      expect(exitSpy).toHaveBeenCalledWith(1);

      startSpy.mockRestore();
    });

    it('does not call process.exit when start action returns ok', async () => {
      const startMod = await import('../commands/start');
      const startSpy = vi.spyOn(startMod, 'startAction').mockResolvedValue({
        ok: true,
        data: undefined,
      }) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'start']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(exitSpy).not.toHaveBeenCalled();

      startSpy.mockRestore();
    });

    it('calls process.exit(1) when generate type is invalid', async () => {
      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'generate', 'invalid-type', 'name']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Unknown generate type: invalid-type'),
      );
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('calls process.exit(1) when generate type is omitted', async () => {
      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'generate']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Unknown generate type: (none)'),
      );
      expect(exitSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('codegen command action', () => {
    let exitSpy: Mock<(...args: unknown[]) => unknown>;
    let errorSpy: Mock<(...args: unknown[]) => unknown>;
    let logSpy: Mock<(...args: unknown[]) => unknown>;

    beforeEach(() => {
      exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never) as Mock<
        (...args: unknown[]) => unknown
      >;
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
        (...args: unknown[]) => unknown
      >;
      logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) as Mock<
        (...args: unknown[]) => unknown
      >;
    });

    afterEach(() => {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
      logSpy.mockRestore();
    });

    it('calls process.exit(1) when compilation fails', async () => {
      const compilerMod = await import('@vertz/compiler');
      const compilerSpy = vi.spyOn(compilerMod, 'createCompiler').mockReturnValue({
        compile: vi.fn().mockResolvedValue({ success: false, errors: ['some error'] }),
      } as never);

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'codegen']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('Compilation failed with errors.');
      expect(exitSpy).toHaveBeenCalledWith(1);

      compilerSpy.mockRestore();
    });

    it('calls process.exit(1) when compiler throws', async () => {
      const compilerMod = await import('@vertz/compiler');
      const compilerSpy = vi.spyOn(compilerMod, 'createCompiler').mockReturnValue({
        compile: vi.fn().mockRejectedValue(new Error('compiler error')),
      } as never);

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'codegen']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('Failed to compile app: compiler error');
      expect(exitSpy).toHaveBeenCalledWith(1);

      compilerSpy.mockRestore();
    });

    it('runs codegen pipeline on successful compilation', async () => {
      const mockIR = { modules: [], routes: [] };
      const compilerMod = await import('@vertz/compiler');
      const compilerSpy = vi.spyOn(compilerMod, 'createCompiler').mockReturnValue({
        compile: vi.fn().mockResolvedValue({ success: true, ir: mockIR }),
      } as never);

      const mockCodegenIR = { modules: [] };
      const codegenMod = await import('@vertz/codegen');
      const adaptIRSpy = vi.spyOn(codegenMod, 'adaptIR').mockReturnValue(mockCodegenIR as never);

      const mockPipeline = {
        validate: vi.fn().mockReturnValue([]),
        generate: vi.fn().mockReturnValue({ files: [], fileCount: 0, generators: ['test'] }),
        resolveOutputDir: vi.fn().mockReturnValue('/out'),
      };
      const pipelineSpy = vi
        .spyOn(codegenMod, 'createCodegenPipeline')
        .mockReturnValue(mockPipeline as never);

      const codegenActionMod = await import('../commands/codegen');
      const codegenSpy = vi.spyOn(codegenActionMod, 'codegenAction').mockResolvedValue({
        ok: true,
        data: { output: 'Generated 0 files (test)', fileCount: 0 },
      } as never);

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'codegen']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(compilerSpy).toHaveBeenCalled();
      expect(exitSpy).not.toHaveBeenCalled();

      compilerSpy.mockRestore();
      adaptIRSpy.mockRestore();
      pipelineSpy.mockRestore();
      codegenSpy.mockRestore();
    });

    it('calls process.exit(1) when codegenAction returns err', async () => {
      const compilerMod = await import('@vertz/compiler');
      const compilerSpy = vi.spyOn(compilerMod, 'createCompiler').mockReturnValue({
        compile: vi.fn().mockResolvedValue({ success: true, ir: {} }),
      } as never);

      const codegenMod = await import('@vertz/codegen');
      const adaptIRSpy = vi.spyOn(codegenMod, 'adaptIR').mockReturnValue({} as never);
      const pipelineSpy = vi
        .spyOn(codegenMod, 'createCodegenPipeline')
        .mockReturnValue({} as never);

      const codegenActionMod = await import('../commands/codegen');
      const codegenSpy = vi.spyOn(codegenActionMod, 'codegenAction').mockResolvedValue({
        ok: false,
        error: new Error('codegen failed'),
      } as never);

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'codegen']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('codegen failed');
      expect(exitSpy).toHaveBeenCalledWith(1);

      compilerSpy.mockRestore();
      adaptIRSpy.mockRestore();
      pipelineSpy.mockRestore();
      codegenSpy.mockRestore();
    });
  });

  describe('db command actions', () => {
    let exitSpy: Mock<(...args: unknown[]) => unknown>;
    let errorSpy: Mock<(...args: unknown[]) => unknown>;
    let logSpy: Mock<(...args: unknown[]) => unknown>;
    let loadDbSpy: Mock<(...args: unknown[]) => unknown>;
    let migrateSpy: Mock<(...args: unknown[]) => unknown>;
    let pushSpy: Mock<(...args: unknown[]) => unknown>;
    let deploySpy: Mock<(...args: unknown[]) => unknown>;
    let statusSpy: Mock<(...args: unknown[]) => unknown>;
    let resetSpy: Mock<(...args: unknown[]) => unknown>;
    let baselineSpy: Mock<(...args: unknown[]) => unknown>;

    const mockCtx = {
      queryFn: vi.fn(),
      currentSnapshot: { version: 1, tables: {}, enums: {} },
      previousSnapshot: { version: 1, tables: {}, enums: {} },
      migrationFiles: [],
      migrationsDir: '/tmp/migrations',
      existingFiles: [],
      dialect: { name: 'sqlite' },
      writeFile: vi.fn(),
      readFile: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };

    beforeEach(async () => {
      exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never) as Mock<
        (...args: unknown[]) => unknown
      >;
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
        (...args: unknown[]) => unknown
      >;
      logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) as Mock<
        (...args: unknown[]) => unknown
      >;

      const loadDbMod = await import('../commands/load-db-context');
      loadDbSpy = vi.spyOn(loadDbMod, 'loadDbContext').mockResolvedValue(mockCtx as never) as Mock<
        (...args: unknown[]) => unknown
      >;
    });

    afterEach(() => {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
      logSpy.mockRestore();
      loadDbSpy.mockRestore();
      migrateSpy?.mockRestore();
      pushSpy?.mockRestore();
      deploySpy?.mockRestore();
      statusSpy?.mockRestore();
      resetSpy?.mockRestore();
      baselineSpy?.mockRestore();
      mockCtx.close.mockClear();
      mockCtx.queryFn.mockClear();
      mockCtx.writeFile.mockClear();
      mockCtx.readFile.mockClear();
    });

    it.each([
      [['migrate'], 'development'],
      [['push'], 'development'],
      [['reset', '--force'], 'development'],
      [['deploy'], 'base'],
      [['status'], 'base'],
      [['baseline'], 'base'],
    ])('db %s reads the %s .env files', async (args, env) => {
      const dbMod = await import('../commands/db');
      const result = { ok: false, error: new Error('stop') } as never;
      const spies = [
        vi.spyOn(dbMod, 'dbMigrateAction').mockResolvedValue(result),
        vi.spyOn(dbMod, 'dbPushAction').mockResolvedValue(result),
        vi.spyOn(dbMod, 'dbResetAction').mockResolvedValue(result),
        vi.spyOn(dbMod, 'dbDeployAction').mockResolvedValue(result),
        vi.spyOn(dbMod, 'dbStatusAction').mockResolvedValue(result),
        vi.spyOn(dbMod, 'dbBaselineAction').mockResolvedValue(result),
      ];

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', ...args]);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(loadDbSpy).toHaveBeenCalledWith({ env });
      for (const spy of spies) spy.mockRestore();
    });

    it('calls process.exit(1) when loadDbContext throws', async () => {
      loadDbSpy.mockRejectedValue(new Error('config error'));

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'push']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('Configuration error: config error');
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('db migrate — success path with applied migration', async () => {
      const dbMod = await import('../commands/db');
      migrateSpy = vi.spyOn(dbMod, 'dbMigrateAction').mockResolvedValue({
        ok: true,
        data: { migrationFile: '001_init.sql', sql: 'CREATE TABLE ...', dryRun: false },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'migrate', '--name', 'init']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(migrateSpy).toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith('Migration applied: 001_init.sql');
      expect(mockCtx.close).toHaveBeenCalled();
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it('db migrate — prints the warnings of an applied migration', async () => {
      const dbMod = await import('../commands/db');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      migrateSpy = vi.spyOn(dbMod, 'dbMigrateAction').mockResolvedValue({
        ok: true,
        data: {
          migrationFile: '001_init.sql',
          sql: 'CREATE TABLE ...',
          dryRun: false,
          warnings: ["tasks.title: DEFAULT 'b'::text, the file sets DEFAULT 'a'."],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'migrate']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(warnSpy).toHaveBeenCalledWith(
        "Warning: tasks.title: DEFAULT 'b'::text, the file sets DEFAULT 'a'.",
      );
      warnSpy.mockRestore();
    });

    it('db deploy — prints the warnings of the applied migrations', async () => {
      const dbMod = await import('../commands/db');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      deploySpy = vi.spyOn(dbMod, 'dbDeployAction').mockResolvedValue({
        ok: true,
        data: {
          applied: ['0002_slug.sql'],
          alreadyApplied: ['0001_init.sql'],
          dryRun: false,
          migrations: [{ name: '0002_slug.sql', warnings: ['0002_slug.sql: 1 row(s) in "tasks"'] }],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'deploy']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(warnSpy).toHaveBeenCalledWith('Warning: 0002_slug.sql: 1 row(s) in "tasks"');
      warnSpy.mockRestore();
    });

    it('db migrate — dry-run path', async () => {
      const dbMod = await import('../commands/db');
      migrateSpy = vi.spyOn(dbMod, 'dbMigrateAction').mockResolvedValue({
        ok: true,
        data: { migrationFile: '001_init.sql', sql: 'CREATE TABLE foo;', dryRun: true },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'migrate', '--dry-run']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('[dry-run] Migration file: 001_init.sql');
      expect(logSpy).toHaveBeenCalledWith('CREATE TABLE foo;');
    });

    it('db migrate — error from action calls process.exit(1)', async () => {
      const dbMod = await import('../commands/db');
      migrateSpy = vi.spyOn(dbMod, 'dbMigrateAction').mockResolvedValue({
        ok: false,
        error: new Error('migrate failed'),
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'migrate']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('Command failed: migrate failed');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(mockCtx.close).toHaveBeenCalled();
    });

    it('db push — success with changes', async () => {
      const dbMod = await import('../commands/db');
      pushSpy = vi.spyOn(dbMod, 'dbPushAction').mockResolvedValue({
        ok: true,
        data: {
          sql: 'ALTER TABLE ...',
          tablesAffected: ['users', 'tasks'],
          leftovers: [],
          skipped: [],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'push']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('Pushed changes to: users, tasks');
      expect(mockCtx.close).toHaveBeenCalled();
    });

    it('db push — success with no changes', async () => {
      const dbMod = await import('../commands/db');
      pushSpy = vi.spyOn(dbMod, 'dbPushAction').mockResolvedValue({
        ok: true,
        data: { sql: '', tablesAffected: [], leftovers: [], skipped: [] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'push']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('No changes to push.');
    });

    it('db push — warns about columns the schema no longer declares', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const dbMod = await import('../commands/db');
      pushSpy = vi.spyOn(dbMod, 'dbPushAction').mockResolvedValue({
        ok: true,
        data: {
          sql: '',
          tablesAffected: [],
          leftovers: [{ table: 'tasks', column: 'legacy', blocksInserts: false }],
          skipped: [],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'push']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('tasks.legacy'));
      warnSpy.mockRestore();
    });

    it('db push — explains a column SQLite cannot add in place', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const dbMod = await import('../commands/db');
      pushSpy = vi.spyOn(dbMod, 'dbPushAction').mockResolvedValue({
        ok: true,
        data: {
          sql: '',
          tablesAffected: [],
          leftovers: [],
          skipped: [
            {
              kind: 'sqlite-limit',
              table: 'tasks',
              column: 'slug',
              reason: 'it is UNIQUE',
              hint: 'add a unique index',
            },
          ],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'push']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(warnSpy).toHaveBeenCalledWith(
        'tasks.slug was not added: SQLite cannot add it to an existing table because it is ' +
          'UNIQUE. db push never rebuilds tables, so tasks and its rows are untouched. Instead, ' +
          'add a unique index, or write the migration by hand: ' +
          'https://docs.vertz.dev/guides/db/migrations#sqlite-limits',
      );
      warnSpy.mockRestore();
    });

    it('db deploy — success with applied migrations', async () => {
      const dbMod = await import('../commands/db');
      deploySpy = vi.spyOn(dbMod, 'dbDeployAction').mockResolvedValue({
        ok: true,
        data: { applied: ['001_init', '002_users'], dryRun: false },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'deploy']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('Applied: 001_init, 002_users');
      expect(mockCtx.close).toHaveBeenCalled();
    });

    it('db deploy — no pending migrations', async () => {
      const dbMod = await import('../commands/db');
      deploySpy = vi.spyOn(dbMod, 'dbDeployAction').mockResolvedValue({
        ok: true,
        data: { applied: [], dryRun: false },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'deploy']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('No pending migrations.');
    });

    it('db status — shows applied, pending, code changes, and drift', async () => {
      const dbMod = await import('../commands/db');
      statusSpy = vi.spyOn(dbMod, 'dbStatusAction').mockResolvedValue({
        ok: true,
        data: {
          applied: ['001_init'],
          pending: ['002_users'],
          codeChanges: [{ description: 'added column email' }],
          drift: [{ description: 'extra index on users' }],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'status']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('Applied: 1');
      expect(logSpy).toHaveBeenCalledWith('Pending: 1');
      expect(logSpy).toHaveBeenCalledWith('  - 002_users');
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Code changes:'));
      expect(logSpy).toHaveBeenCalledWith('  - added column email');
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Drift detected:'));
      expect(logSpy).toHaveBeenCalledWith('  - extra index on users');
      expect(mockCtx.close).toHaveBeenCalled();
    });

    it('db status — schema in sync', async () => {
      const dbMod = await import('../commands/db');
      statusSpy = vi.spyOn(dbMod, 'dbStatusAction').mockResolvedValue({
        ok: true,
        data: {
          applied: ['001_init'],
          pending: [],
          codeChanges: [],
          drift: [],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'status']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('Applied: 1');
      expect(logSpy).toHaveBeenCalledWith('Pending: 0');
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Schema is in sync.'));
    });

    it('db reset — with --force flag', async () => {
      const dbMod = await import('../commands/db');
      resetSpy = vi.spyOn(dbMod, 'dbResetAction').mockResolvedValue({
        ok: true,
        data: { tablesDropped: ['users', 'tasks'], migrationsApplied: ['001_init'] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'reset', '--force']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(resetSpy).toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith('Dropped: 2 table(s)');
      expect(logSpy).toHaveBeenCalledWith('Applied: 1 migration(s)');
      expect(mockCtx.close).toHaveBeenCalled();
    });

    it.each([
      ['n', 'Aborted.'],
      ['y', 'Dropped: 0 table(s)'],
    ])('db reset — answering %s at the confirmation prompt', async (answer, expected) => {
      const dbMod = await import('../commands/db');
      resetSpy = vi.spyOn(dbMod, 'dbResetAction').mockResolvedValue({
        ok: true,
        data: { tablesDropped: [], migrationsApplied: [] },
      } as never) as Mock<(...args: unknown[]) => unknown>;
      const { PassThrough } = await import('node:stream');
      const stdin = new PassThrough();
      const stdinDescriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
      Object.defineProperty(process, 'stdin', { value: stdin, configurable: true });
      const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

      try {
        const parsing = createCLI().parseAsync(['node', 'vertz', 'db', 'reset']);
        stdin.write(`${answer}\n`);
        await parsing;
      } finally {
        writeSpy.mockRestore();
        if (stdinDescriptor) Object.defineProperty(process, 'stdin', stdinDescriptor);
      }

      expect(logSpy).toHaveBeenCalledWith(expected);
      expect(resetSpy).toHaveBeenCalledTimes(answer === 'y' ? 1 : 0);
    });

    it('db baseline — success with recorded migrations', async () => {
      const dbMod = await import('../commands/db');
      baselineSpy = vi.spyOn(dbMod, 'dbBaselineAction').mockResolvedValue({
        ok: true,
        data: { recorded: ['001_init', '002_users'] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'baseline']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('Recorded: 001_init, 002_users');
      expect(mockCtx.close).toHaveBeenCalled();
    });

    it('db baseline — all migrations already recorded', async () => {
      const dbMod = await import('../commands/db');
      baselineSpy = vi.spyOn(dbMod, 'dbBaselineAction').mockResolvedValue({
        ok: true,
        data: { recorded: [] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'baseline']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('All migrations already recorded.');
    });

    it('db deploy — dry-run path', async () => {
      const dbMod = await import('../commands/db');
      deploySpy = vi.spyOn(dbMod, 'dbDeployAction').mockResolvedValue({
        ok: true,
        data: { applied: ['001_init'], dryRun: true },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'deploy', '--dry-run']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('[dry-run] Would apply: 001_init');
    });

    it('db migrate — dry-run with no SQL', async () => {
      const dbMod = await import('../commands/db');
      migrateSpy = vi.spyOn(dbMod, 'dbMigrateAction').mockResolvedValue({
        ok: true,
        data: { migrationFile: '001_noop.sql', sql: '', dryRun: true },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'migrate', '--dry-run']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('-- no changes');
    });

    it('db status — shows only code changes without drift', async () => {
      const dbMod = await import('../commands/db');
      statusSpy = vi.spyOn(dbMod, 'dbStatusAction').mockResolvedValue({
        ok: true,
        data: {
          applied: ['001_init'],
          pending: [],
          codeChanges: [{ description: 'new column added' }],
          drift: [],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'status']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Code changes:'));
      expect(logSpy).toHaveBeenCalledWith('  - new column added');
      // Should not print "Schema is in sync" since there are code changes
      expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('Schema is in sync'));
    });

    it('db status — shows only drift without code changes', async () => {
      const dbMod = await import('../commands/db');
      statusSpy = vi.spyOn(dbMod, 'dbStatusAction').mockResolvedValue({
        ok: true,
        data: {
          applied: ['001_init'],
          pending: [],
          codeChanges: [],
          drift: [{ description: 'unexpected index' }],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'status']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Drift detected:'));
      expect(logSpy).toHaveBeenCalledWith('  - unexpected index');
      expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('Schema is in sync'));
    });

    it('closes connection even when close() throws', async () => {
      mockCtx.close.mockRejectedValue(new Error('close failed'));

      const dbMod = await import('../commands/db');
      pushSpy = vi.spyOn(dbMod, 'dbPushAction').mockResolvedValue({
        ok: true,
        data: { sql: '', tablesAffected: [], leftovers: [], skipped: [] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'push']);
      } catch {
        // Commander may throw on exitOverride
      }

      // Should not throw even though close() fails
      expect(mockCtx.close).toHaveBeenCalled();
    });
  });

  describe('db pull command actions', () => {
    let exitSpy: Mock<(...args: unknown[]) => unknown>;
    let errorSpy: Mock<(...args: unknown[]) => unknown>;
    let logSpy: Mock<(...args: unknown[]) => unknown>;
    let loadIntrospectSpy: Mock<(...args: unknown[]) => unknown>;
    let pullSpy: Mock<(...args: unknown[]) => unknown>;

    const mockIntrospectCtx = {
      queryFn: vi.fn(),
      dialect: { name: 'sqlite' },
      dialectName: 'sqlite' as const,
      close: vi.fn().mockResolvedValue(undefined),
    };

    beforeEach(async () => {
      exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never) as Mock<
        (...args: unknown[]) => unknown
      >;
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
        (...args: unknown[]) => unknown
      >;
      logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) as Mock<
        (...args: unknown[]) => unknown
      >;

      const loadDbMod = await import('../commands/load-db-context');
      loadIntrospectSpy = vi
        .spyOn(loadDbMod, 'loadIntrospectContext')
        .mockResolvedValue(mockIntrospectCtx as never) as Mock<(...args: unknown[]) => unknown>;
    });

    afterEach(() => {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
      logSpy.mockRestore();
      loadIntrospectSpy.mockRestore();
      pullSpy?.mockRestore();
      mockIntrospectCtx.close.mockClear();
    });

    it('calls process.exit(1) when loadIntrospectContext throws', async () => {
      loadIntrospectSpy.mockRejectedValue(new Error('introspect config error'));

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('Configuration error: introspect config error');
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('db pull — dry-run prints file contents', async () => {
      const dbMod = await import('../commands/db');
      pullSpy = vi.spyOn(dbMod, 'dbPullAction').mockResolvedValue({
        ok: true,
        data: { files: [{ path: 'schema.ts', content: 'export const users = {}' }] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull', '--dry-run']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('// --- schema.ts ---');
      expect(logSpy).toHaveBeenCalledWith('export const users = {}');
      expect(mockIntrospectCtx.close).toHaveBeenCalled();
    });

    it('db pull — prints to stdout when no output specified', async () => {
      const dbMod = await import('../commands/db');
      pullSpy = vi.spyOn(dbMod, 'dbPullAction').mockResolvedValue({
        ok: true,
        data: { files: [{ path: 'schema.ts', content: 'export const users = {}' }] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith('export const users = {}');
      expect(mockIntrospectCtx.close).toHaveBeenCalled();
    });

    it('db pull — error from action calls process.exit(1)', async () => {
      const dbMod = await import('../commands/db');
      pullSpy = vi.spyOn(dbMod, 'dbPullAction').mockResolvedValue({
        ok: false,
        error: new Error('pull failed'),
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith('Command failed: pull failed');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(mockIntrospectCtx.close).toHaveBeenCalled();
    });

    it('db pull — writes files when output path is specified', async () => {
      const tmpDir = join(import.meta.dirname, `.tmp-cli-pull-test-${Date.now()}`);
      const outputFile = join(tmpDir, 'generated-schema.ts');

      const dbMod = await import('../commands/db');
      pullSpy = vi.spyOn(dbMod, 'dbPullAction').mockResolvedValue({
        ok: true,
        data: { files: [{ path: 'schema.ts', content: 'export const users = {}' }] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull', '-o', outputFile, '--force']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith(`Generated: ${outputFile}`);
      expect(mockIntrospectCtx.close).toHaveBeenCalled();

      // Clean up
      const { rmSync } = await import('node:fs');
      rmSync(tmpDir, { recursive: true, force: true });
    });

    it('db pull — writes per-table files when output is directory', async () => {
      const tmpDir = join(import.meta.dirname, `.tmp-cli-pull-dir-${Date.now()}`);

      const dbMod = await import('../commands/db');
      pullSpy = vi.spyOn(dbMod, 'dbPullAction').mockResolvedValue({
        ok: true,
        data: {
          files: [
            { path: 'users.ts', content: 'export const users = {}' },
            { path: 'posts.ts', content: 'export const posts = {}' },
          ],
        },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull', '-o', `${tmpDir}/`, '--force']);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(logSpy).toHaveBeenCalledWith(`Generated: ${join(tmpDir, 'users.ts')}`);
      expect(logSpy).toHaveBeenCalledWith(`Generated: ${join(tmpDir, 'posts.ts')}`);

      const { rmSync } = await import('node:fs');
      rmSync(tmpDir, { recursive: true, force: true });
    });

    it('db pull — exits when output file exists without --force', async () => {
      const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
      const tmpDir = join(import.meta.dirname, `.tmp-cli-pull-exists-${Date.now()}`);
      mkdirSync(tmpDir, { recursive: true });
      const outputFile = join(tmpDir, 'schema.ts');
      writeFileSync(outputFile, 'existing content');

      const dbMod = await import('../commands/db');
      pullSpy = vi.spyOn(dbMod, 'dbPullAction').mockResolvedValue({
        ok: true,
        data: { files: [{ path: 'schema.ts', content: 'new content' }] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull', '-o', outputFile]);
      } catch {
        // Commander may throw on exitOverride
      }

      expect(errorSpy).toHaveBeenCalledWith(`File ${outputFile} already exists.`);
      expect(exitSpy).toHaveBeenCalledWith(1);

      rmSync(tmpDir, { recursive: true, force: true });
    });

    it('db pull — close() failure is swallowed', async () => {
      mockIntrospectCtx.close.mockRejectedValue(new Error('close failed'));

      const dbMod = await import('../commands/db');
      pullSpy = vi.spyOn(dbMod, 'dbPullAction').mockResolvedValue({
        ok: true,
        data: { files: [{ path: 'schema.ts', content: 'export const users = {}' }] },
      } as never) as Mock<(...args: unknown[]) => unknown>;

      const program = createCLI();
      program.exitOverride();
      try {
        await program.parseAsync(['node', 'vertz', 'db', 'pull']);
      } catch {
        // Commander may throw on exitOverride
      }

      // Should not throw — close error is swallowed
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });
});
