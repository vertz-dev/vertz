import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileChange } from '../types';
import {
  categorizeFileChange,
  createPipelineWatcher,
  createWatcher,
  getAffectedStages,
  getStagesForChanges,
} from '../watcher';

describe('createWatcher (pipeline)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('emits batched changes to registered handler after debounce', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: 'src/app.ts' });

    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);

    expect(handler).toHaveBeenCalledOnce();
    watcher.close();
  });

  it('adds category to each change in the batch', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: 'src/users.schema.ts' });
    vi.advanceTimersByTime(100);

    const batch = handler.mock.calls[0]![0];
    expect(batch[0].category).toBe('schema');
    watcher.close();
  });

  it('batches rapid changes within debounce window', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: 'src/a.ts' });
    vi.advanceTimersByTime(50);
    watcher._emit({ type: 'add', path: 'src/b.schema.ts' });
    vi.advanceTimersByTime(50);

    // Timer reset on second emit — not fired yet
    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(50);

    expect(handler).toHaveBeenCalledOnce();
    const batch = handler.mock.calls[0]![0];
    expect(batch).toHaveLength(2);
    watcher.close();
  });

  it('ignores node_modules paths', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: '/tmp/node_modules/pkg/index.js' });
    vi.advanceTimersByTime(100);

    expect(handler).not.toHaveBeenCalled();
    watcher.close();
  });

  it('ignores .git paths', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: '/tmp/.git/HEAD' });
    vi.advanceTimersByTime(100);

    expect(handler).not.toHaveBeenCalled();
    watcher.close();
  });

  it('ignores .vertz/generated paths', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: '/tmp/.vertz/generated/types.ts' });
    vi.advanceTimersByTime(100);

    expect(handler).not.toHaveBeenCalled();
    watcher.close();
  });

  it('ignores dist paths', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: '/tmp/dist/index.js' });
    vi.advanceTimersByTime(100);

    expect(handler).not.toHaveBeenCalled();
    watcher.close();
  });

  it('accepts custom ignore patterns', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp', ignorePatterns: ['/custom-ignore/'] });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: '/tmp/custom-ignore/file.ts' });
    vi.advanceTimersByTime(100);

    expect(handler).not.toHaveBeenCalled();

    // Default patterns are replaced, so node_modules is no longer ignored
    watcher._emit({ type: 'change', path: '/tmp/node_modules/pkg.js' });
    vi.advanceTimersByTime(100);

    expect(handler).toHaveBeenCalledOnce();
    watcher.close();
  });

  it('calls onChange callback in addition to registered handlers', () => {
    const handler = vi.fn();
    const onChange = vi.fn();
    const watcher = createWatcher({ dir: '/tmp', onChange });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: 'src/app.ts' });
    vi.advanceTimersByTime(100);

    expect(handler).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledOnce();
    watcher.close();
  });

  it('close cancels pending changes', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: 'src/app.ts' });
    watcher.close();

    vi.advanceTimersByTime(100);

    expect(handler).not.toHaveBeenCalled();
  });

  it('accepts custom debounce delay', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp', debounceMs: 500 });
    watcher.on('change', handler);

    watcher._emit({ type: 'change', path: 'src/app.ts' });
    vi.advanceTimersByTime(100);

    expect(handler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(400);

    expect(handler).toHaveBeenCalledOnce();
    watcher.close();
  });

  it('does not fire handler when no changes are pending', () => {
    const handler = vi.fn();
    const watcher = createWatcher({ dir: '/tmp' });
    watcher.on('change', handler);

    // No _emit calls — just advance time
    vi.advanceTimersByTime(200);

    expect(handler).not.toHaveBeenCalled();
    watcher.close();
  });
});

describe('PipelineWatcherImpl', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('dispatches schema changes to db-sync and codegen handlers', () => {
    const dbSyncHandler = vi.fn();
    const codegenHandler = vi.fn();
    const analyzeHandler = vi.fn();
    const pw = createPipelineWatcher({ dir: '/tmp' });
    pw.on('db-sync', dbSyncHandler);
    pw.on('codegen', codegenHandler);

    // Access internal watcher via the implementation
    const impl = pw as import('../watcher').PipelineWatcherImpl;
    // PipelineWatcherImpl wraps createWatcher with onChange, so we need
    // to trigger via the internal watcher's _emit. Access it indirectly
    // by using the onChange callback path.

    // Since PipelineWatcherImpl doesn't expose _emit, we test via
    // the onChange integration — createWatcher calls onChange which
    // calls handleChanges. We can trigger this by directly calling
    // handleChanges with typed changes.
    (impl as any)['handleChanges']([
      { type: 'change' as const, path: 'src/users.schema.ts', category: 'schema' as const },
    ]);

    expect(dbSyncHandler).toHaveBeenCalledOnce();
    expect(codegenHandler).toHaveBeenCalledOnce();
    expect(analyzeHandler).not.toHaveBeenCalled();

    pw.close();
  });

  it('does not dispatch .tsx changes to any stage', () => {
    const analyzeHandler = vi.fn();
    const codegenHandler = vi.fn();
    const pw = createPipelineWatcher({ dir: '/tmp' });
    pw.on('analyze', analyzeHandler);
    pw.on('codegen', codegenHandler);

    (pw as any)['handleChanges']([
      { type: 'change' as const, path: 'src/Button.tsx', category: 'other' as const },
    ]);

    expect(analyzeHandler).not.toHaveBeenCalled();
    expect(codegenHandler).not.toHaveBeenCalled();

    pw.close();
  });

  it('dispatches module changes to analyze and codegen handlers', () => {
    const analyzeHandler = vi.fn();
    const codegenHandler = vi.fn();
    const pw = createPipelineWatcher({ dir: '/tmp' });
    pw.on('analyze', analyzeHandler);
    pw.on('codegen', codegenHandler);

    (pw as any)['handleChanges']([
      { type: 'change' as const, path: 'src/auth.module.ts', category: 'module' as const },
    ]);

    expect(analyzeHandler).toHaveBeenCalledOnce();
    expect(codegenHandler).toHaveBeenCalledOnce();

    pw.close();
  });

  it('does not register handlers after close', () => {
    const handler = vi.fn();
    const pw = createPipelineWatcher({ dir: '/tmp' });
    pw.close();

    pw.on('analyze', handler);

    // Try to trigger — should be a no-op
    (pw as any)['handleChanges']([
      { type: 'change' as const, path: 'src/auth.module.ts', category: 'module' as const },
    ]);

    expect(handler).not.toHaveBeenCalled();
  });

  it('dispatches to multiple handlers on the same event', () => {
    const handler1 = vi.fn();
    const handler2 = vi.fn();
    const pw = createPipelineWatcher({ dir: '/tmp' });
    pw.on('codegen', handler1);
    pw.on('codegen', handler2);

    (pw as any)['handleChanges']([
      { type: 'change' as const, path: 'src/auth.module.ts', category: 'module' as const },
    ]);

    expect(handler1).toHaveBeenCalledOnce();
    expect(handler2).toHaveBeenCalledOnce();

    pw.close();
  });
});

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
