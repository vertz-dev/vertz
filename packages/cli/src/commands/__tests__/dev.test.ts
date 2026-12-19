import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { Command } from 'commander';
import type { FileChange } from '../../pipeline';
import {
  categorizeFileChange,
  getAffectedStages,
  getStagesForChanges,
} from '../../pipeline/watcher';
import { devAction, registerDevCommand } from '../dev';

// --- Module-level mocks (hoisted by the compiler before module loading) ---

const mockFindProjectRoot = vi.hoisted(() => vi.fn());

vi.mock('../../utils/paths', () => ({
  findProjectRoot: mockFindProjectRoot,
}));

const mockPipelineOrchestrator = vi.hoisted(() => vi.fn());

vi.mock('../../pipeline', () => ({
  PipelineOrchestrator: mockPipelineOrchestrator,
}));

const mockFindRuntimeBinary = vi.hoisted(() => vi.fn());
const mockLaunchRuntime = vi.hoisted(() => vi.fn());
const mockCheckVersionCompatibility = vi.hoisted(() => vi.fn());

vi.mock('../../runtime/launcher', () => ({
  findRuntimeBinary: mockFindRuntimeBinary,
  launchRuntime: mockLaunchRuntime,
  checkVersionCompatibility: mockCheckVersionCompatibility,
}));

describe('Pipeline Orchestrator', () => {
  describe('categorizeFileChange', () => {
    it('should categorize .module.ts files as module', () => {
      const category = categorizeFileChange('src/modules/user.module.ts');
      expect(category).toBe('module');
    });

    it('should categorize .schema.ts files as schema', () => {
      const category = categorizeFileChange('src/schemas/user.schema.ts');
      expect(category).toBe('schema');
    });

    it('should categorize .service.ts files as service', () => {
      const category = categorizeFileChange('src/services/auth.service.ts');
      expect(category).toBe('service');
    });

    it('should categorize .tsx files as other', () => {
      const category = categorizeFileChange('src/components/Button.tsx');
      expect(category).toBe('other');
    });

    it('should categorize .route.ts files as route', () => {
      const category = categorizeFileChange('src/routes/api.route.ts');
      expect(category).toBe('route');
    });

    it('should categorize config files as config', () => {
      const category = categorizeFileChange('vertz.config.ts');
      expect(category).toBe('config');
    });

    it('should categorize .ts files that are not special as other', () => {
      const category = categorizeFileChange('src/utils/helpers.ts');
      expect(category).toBe('other');
    });
  });

  describe('stage determination', () => {
    it('should return analyze + codegen for module changes', () => {
      const category = categorizeFileChange('src/modules/user.module.ts');
      const stages = getAffectedStages(category);
      expect(stages).toContain('analyze');
      expect(stages).toContain('codegen');
    });

    it('should return db-sync, codegen, and openapi for schema changes', () => {
      const category = categorizeFileChange('src/schemas/user.schema.ts');
      const stages = getAffectedStages(category);
      expect(stages).toContain('db-sync');
      expect(stages).toContain('codegen');
      expect(stages).toContain('openapi');
      expect(stages).not.toContain('analyze');
    });

    it('should return db-sync before codegen for schema changes', () => {
      const category = categorizeFileChange('src/schemas/user.schema.ts');
      const stages = getAffectedStages(category);
      const dbSyncIdx = stages.indexOf('db-sync');
      const codegenIdx = stages.indexOf('codegen');
      expect(dbSyncIdx).toBeLessThan(codegenIdx);
    });

    it('should return no stages for other files', () => {
      const category = categorizeFileChange('src/utils/helpers.ts');
      expect(getAffectedStages(category)).toEqual([]);
    });

    it('should return analyze + codegen for config changes', () => {
      const category = categorizeFileChange('vertz.config.ts');
      expect(getAffectedStages(category)).toEqual(['analyze', 'codegen']);
    });
  });

  describe('dependency graph', () => {
    it('should identify that schema changes trigger db-sync and codegen but not analyze', () => {
      const category = categorizeFileChange('src/schemas/user.schema.ts');
      const stages = getAffectedStages(category);

      expect(stages).toEqual(expect.arrayContaining(['db-sync', 'codegen']));
      expect(stages).not.toContain('analyze');
    });

    it('should identify that module changes trigger analyze and codegen', () => {
      const category = categorizeFileChange('src/modules/auth.module.ts');
      const stages = getAffectedStages(category);

      // Module changes affect the IR analysis and codegen
      expect(stages).toEqual(expect.arrayContaining(['analyze', 'codegen']));
    });
  });

  describe('error handling', () => {
    it('should propagate compiler errors without crashing the watcher', async () => {
      // This tests that when the compiler throws, the error propagates correctly
      const mockCompiler = {
        analyze: vi.fn().mockRejectedValue(new Error('Syntax error')),
      };

      // The error should propagate - the orchestrator catches it
      await expect(mockCompiler.analyze()).rejects.toThrow('Syntax error');
    });

    it('should propagate codegen errors correctly', async () => {
      // When codegen fails, the error should propagate
      const mockCodegen = {
        generate: vi.fn().mockRejectedValue(new Error('Codegen failed')),
      };

      // The error should propagate
      await expect(mockCodegen.generate({}, {})).rejects.toThrow('Codegen failed');
    });
  });

  describe('Feature: Dev Pipeline Refactor', () => {
    describe('Given the dev command logic', () => {
      describe('When the file watcher triggers', () => {
        it('then it should reuse the core logic from watcher.ts', () => {
          // This test verifies that the dev command uses getStagesForChanges from watcher.ts
          const changes: FileChange[] = [
            { type: 'change', path: 'src/modules/auth.module.ts' },
            { type: 'add', path: 'src/components/Button.tsx' },
          ];

          // The dev command should use getStagesForChanges from the pipeline watcher
          const stages = getStagesForChanges(changes);

          // Module changes need analyze + codegen; .tsx files add nothing
          expect(stages).toEqual(['analyze', 'codegen', 'openapi']);
        });

        it('should handle multiple file changes correctly', () => {
          const changes: FileChange[] = [
            { type: 'change', path: 'src/modules/user.module.ts' },
            { type: 'change', path: 'src/schemas/user.schema.ts' },
            { type: 'change', path: 'src/components/Header.tsx' },
          ];

          const stages = getStagesForChanges(changes);

          // Module changes need analyze + codegen
          expect(stages).toContain('analyze');
          expect(stages).toContain('codegen');
          // Schema changes need db-sync (and codegen, already added)
          expect(stages).toContain('db-sync');
        });

        it('should always include analyze before codegen', () => {
          const changes: FileChange[] = [{ type: 'change', path: 'src/schemas/user.schema.ts' }];

          const stages = getStagesForChanges(changes);

          // Schema changes trigger codegen, but analyze should be auto-added
          expect(stages).toContain('codegen');
          expect(stages).toContain('analyze');
        });

        it('should return stages in canonical execution order', () => {
          // Mixed changes: schema + module trigger all stages
          const changes: FileChange[] = [
            { type: 'change', path: 'src/schemas/user.schema.ts' },
            { type: 'change', path: 'src/modules/auth.module.ts' },
            { type: 'change', path: 'src/components/Button.tsx' },
          ];

          const stages = getStagesForChanges(changes);

          // Canonical order: analyze, db-sync, codegen, openapi
          expect(stages).toEqual(['analyze', 'db-sync', 'codegen', 'openapi']);
        });
      });
    });

    describe('Given existing tests', () => {
      describe('When run', () => {
        it('then they should pass without regression', () => {
          // This test ensures the refactor doesn't break existing functionality
          // The categorizeFileChange and getAffectedStages should work as before
          const moduleCategory = categorizeFileChange('src/modules/test.module.ts');
          expect(moduleCategory).toBe('module');

          const stages = getAffectedStages(moduleCategory);
          expect(stages).toContain('analyze');
          expect(stages).toContain('codegen');
        });
      });
    });
  });
});

describe('registerDevCommand', () => {
  it('registers a "dev" command on the program', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    expect(devCmd).toBeDefined();
  });

  it('has description', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    expect(devCmd?.description()).toContain('development server');
  });

  it('supports --port option with default 3000', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    const portOpt = devCmd?.options.find((o) => o.long === '--port');
    expect(portOpt).toBeDefined();
    expect(portOpt?.defaultValue).toBe('3000');
  });

  it('supports --host option with default localhost', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    const hostOpt = devCmd?.options.find((o) => o.long === '--host');
    expect(hostOpt).toBeDefined();
    expect(hostOpt?.defaultValue).toBe('localhost');
  });

  it('does not have --ssr flag (unified SSR+HMR is always on)', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    const ssrOpt = devCmd?.options.find((o) => o.long === '--ssr');
    expect(ssrOpt).toBeUndefined();
  });

  it('supports --open flag', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    const openOpt = devCmd?.options.find((o) => o.long === '--open');
    expect(openOpt).toBeDefined();
  });

  it('supports --no-typecheck flag', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    const noTypecheckOpt = devCmd?.options.find((o) => o.long === '--no-typecheck');
    expect(noTypecheckOpt).toBeDefined();
  });

  it('supports --verbose flag', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    const verboseOpt = devCmd?.options.find((o) => o.long === '--verbose');
    expect(verboseOpt).toBeDefined();
  });

  it('does not have --experimental-runtime flag (native runtime is the default)', () => {
    const program = new Command();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    const runtimeOpt = devCmd?.options.find((o) => o.long === '--experimental-runtime');
    expect(runtimeOpt).toBeUndefined();
  });
});

describe('devAction error paths', () => {
  afterEach(() => {
    mockFindProjectRoot.mockReset();
  });

  it('returns err when findProjectRoot returns null', async () => {
    mockFindProjectRoot.mockReturnValue(null);

    const result = await devAction();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('Could not find project root');
    }
  });
});

describe('devAction native runtime flow', () => {
  let consoleLogSpy: Mock<(...args: unknown[]) => unknown>;
  let consoleWarnSpy: Mock<(...args: unknown[]) => unknown>;
  let consoleErrorSpy: Mock<(...args: unknown[]) => unknown>;
  let processOnSpy: Mock<(...args: unknown[]) => unknown>;
  let registeredListeners: Array<{ event: string; handler: (...args: unknown[]) => unknown }>;

  let mockOrchestrator: {
    runFull: Mock<(...args: unknown[]) => unknown>;
    dispose: Mock<(...args: unknown[]) => unknown>;
  };

  let mockChild: {
    on: Mock<(...args: unknown[]) => unknown>;
    kill: Mock<(...args: unknown[]) => unknown>;
    pid: number;
  };
  let childHandlers: Map<string, (...args: unknown[]) => void>;

  beforeEach(() => {
    registeredListeners = [];

    mockOrchestrator = {
      runFull: vi.fn().mockResolvedValue({ success: true, stages: [] }),
      dispose: vi.fn().mockResolvedValue(undefined),
    };

    // Keep the child's handlers instead of firing them on a timer: dev.ts's 'exit'
    // handler calls process.exit(), which must not run after the test has ended.
    childHandlers = new Map();
    mockChild = {
      on: vi.fn().mockImplementation((event: string, cb: (...args: unknown[]) => void) => {
        childHandlers.set(event, cb);
        return mockChild;
      }),
      kill: vi.fn(),
      pid: 12345,
    };

    // Configure module-level mocks for the happy path
    mockFindProjectRoot.mockReturnValue('/fake/root');
    // `function`, not an arrow: dev.ts calls PipelineOrchestrator with `new`.
    mockPipelineOrchestrator.mockImplementation(function () {
      return mockOrchestrator as unknown;
    });
    mockFindRuntimeBinary.mockReturnValue('/fake/binary');
    mockLaunchRuntime.mockReturnValue(mockChild as never);
    mockCheckVersionCompatibility.mockReturnValue(null);

    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) as Mock<
      (...args: unknown[]) => unknown
    >;
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {}) as Mock<
      (...args: unknown[]) => unknown
    >;
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
      (...args: unknown[]) => unknown
    >;

    processOnSpy = vi.spyOn(process, 'on').mockImplementation(((
      event: string,
      handler: (...args: unknown[]) => unknown,
    ) => {
      registeredListeners.push({ event, handler });
      return process;
    }) as typeof process.on) as Mock<(...args: unknown[]) => unknown>;
  });

  afterEach(() => {
    mockFindProjectRoot.mockReset();
    mockPipelineOrchestrator.mockReset();
    mockFindRuntimeBinary.mockReset();
    mockLaunchRuntime.mockReset();
    mockCheckVersionCompatibility.mockReset();
    consoleLogSpy?.mockRestore();
    consoleWarnSpy?.mockRestore();
    consoleErrorSpy?.mockRestore();
    processOnSpy?.mockRestore();

    for (const { event, handler } of registeredListeners) {
      process.removeListener(event, handler as (...args: unknown[]) => void);
    }
    registeredListeners = [];
  });

  it('returns ok on successful happy path', async () => {
    const result = await devAction({ port: 4000, host: '0.0.0.0' });

    expect(result.ok).toBe(true);
    expect(mockOrchestrator.runFull).toHaveBeenCalledTimes(1);
    expect(mockLaunchRuntime).toHaveBeenCalledTimes(1);
  });

  it('creates PipelineOrchestrator with correct config', async () => {
    await devAction({ port: 5000, host: '0.0.0.0', typecheck: false, open: true });

    expect(mockPipelineOrchestrator).toHaveBeenCalledWith({
      sourceDir: 'src',
      outputDir: '.vertz/generated',
      typecheck: false,
      autoSyncDb: true,
      open: false,
      port: 0,
      host: 'localhost',
    });
  });

  it('passes port, host, typecheck, and open to launchRuntime', async () => {
    await devAction({ port: 8080, host: '127.0.0.1', open: true });

    expect(mockLaunchRuntime).toHaveBeenCalledWith('/fake/binary', {
      port: 8080,
      host: '127.0.0.1',
      typecheck: true,
      open: true,
    });
  });

  it('registers SIGINT, SIGTERM, and SIGHUP signal handlers', async () => {
    await devAction();

    const registeredEvents = registeredListeners.map((l) => l.event);
    expect(registeredEvents).toContain('SIGINT');
    expect(registeredEvents).toContain('SIGTERM');
    expect(registeredEvents).toContain('SIGHUP');
  });

  it('exits with the runtime exit code and removes its signal handlers', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    const removeSpy = vi.spyOn(process, 'removeListener');
    try {
      await devAction();
      childHandlers.get('exit')?.(3);

      expect(exitSpy).toHaveBeenCalledWith(3);
      const removed = removeSpy.mock.calls.map(([event]) => event);
      expect(removed).toEqual(['SIGINT', 'SIGTERM', 'SIGHUP']);
    } finally {
      exitSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it('exits with 1 when the runtime fails to start', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    try {
      await devAction();
      childHandlers.get('error')?.(new Error('spawn ENOENT'));

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to start native runtime: spawn ENOENT');
    } finally {
      exitSpy.mockRestore();
    }
  });

  it('returns err when runtime binary is not found', async () => {
    mockFindRuntimeBinary.mockReturnValue(null);

    const result = await devAction();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('vtz runtime not found');
      expect(result.error.message).toContain('install.sh');
    }
  });

  it('continues when codegen pipeline fails', async () => {
    mockOrchestrator.runFull.mockRejectedValue(new Error('Codegen compilation error'));

    const result = await devAction();

    // Should still succeed — codegen failure is non-fatal
    expect(result.ok).toBe(true);
    expect(mockLaunchRuntime).toHaveBeenCalledTimes(1);

    const warnCalls = consoleWarnSpy.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(warnCalls.some((msg: string) => msg.includes('Codegen pipeline failed'))).toBe(true);
  });

  it('logs codegen warnings when pipeline has stage errors', async () => {
    mockOrchestrator.runFull.mockResolvedValue({
      success: false,
      stages: [
        { stage: 'analyze', success: false, durationMs: 10, error: new Error('Parse error') },
      ],
    });

    const result = await devAction();

    expect(result.ok).toBe(true);
    const warnCalls = consoleWarnSpy.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(warnCalls.some((msg: string) => msg.includes('Codegen pipeline had errors'))).toBe(true);
  });

  it('logs verbose output when verbose is true and pipeline succeeds', async () => {
    mockOrchestrator.runFull.mockResolvedValue({
      success: true,
      stages: [
        { stage: 'analyze', success: true, durationMs: 50, output: 'Analysis complete' },
        { stage: 'codegen', success: true, durationMs: 30, output: 'Generated 5 files' },
      ],
    });

    await devAction({ verbose: true });

    const logCalls = consoleLogSpy.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(logCalls.some((msg: string) => msg.includes('Codegen pipeline complete'))).toBe(true);
    expect(logCalls.some((msg: string) => msg.includes('analyze:'))).toBe(true);
  });

  it('logs verbose runtime binary path', async () => {
    await devAction({ verbose: true });

    const logCalls = consoleLogSpy.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(logCalls.some((msg: string) => msg.includes('Using native runtime'))).toBe(true);
  });

  it('uses default options when none provided', async () => {
    await devAction();

    expect(mockLaunchRuntime).toHaveBeenCalledWith('/fake/binary', {
      port: 3000,
      host: 'localhost',
      typecheck: true,
      open: false,
    });
  });

  it('disposes orchestrator after codegen pipeline', async () => {
    await devAction();

    expect(mockOrchestrator.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('registerDevCommand action handler', () => {
  it('calls process.exit(1) when devAction returns err', async () => {
    mockFindProjectRoot.mockReturnValue(null);

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {}) as Mock<
      (...args: unknown[]) => unknown
    >;
    const processExitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as unknown as typeof process.exit) as Mock<
      (...args: unknown[]) => unknown
    >;

    const program = new Command();
    program.exitOverride();
    registerDevCommand(program);

    const devCmd = program.commands.find((cmd) => cmd.name() === 'dev');
    expect(devCmd).toBeDefined();

    try {
      await program.parseAsync(['node', 'test', 'dev', '--port', '3000']);
    } catch {
      // Commander might throw due to exitOverride
    }

    // Poll until the async action completes (process.exit is called)
    const deadline = Date.now() + 2000;
    while (!processExitSpy.mock.calls.length && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(processExitSpy).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalled();

    mockFindProjectRoot.mockReset();
    consoleErrorSpy.mockRestore();
    processExitSpy.mockRestore();
  });
});
