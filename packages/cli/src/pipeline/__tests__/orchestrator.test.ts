import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generate } from '@vertz/codegen';
import { createCompiler } from '@vertz/compiler';
import {
  createPipelineOrchestrator,
  type PipelineConfig,
  PipelineOrchestrator,
} from '../orchestrator';

// Mock the compiler and codegen modules
vi.mock('@vertz/compiler', () => {
  const mockGenerate = vi.fn().mockResolvedValue(undefined);

  return {
    createCompiler: vi.fn(() => ({
      analyze: vi.fn().mockResolvedValue({
        modules: [{ name: 'test', services: [], routes: [], schemas: [] }],
        routes: [],
        schemas: [],
        env: { variables: [] },
        middlewares: [],
      }),
      validate: vi.fn().mockResolvedValue([]),
      compile: vi.fn().mockResolvedValue({ success: true, diagnostics: [] }),
      getConfig: vi.fn().mockReturnValue({
        strict: false,
        forceGenerate: false,
        compiler: {
          sourceDir: 'src',
          outputDir: '.vertz/generated',
          schemas: {
            enforceNaming: true,
            enforcePlacement: true,
          },
          openapi: {
            output: '.vertz/generated/openapi.json',
            info: { title: 'Vertz App', version: '1.0.0' },
          },
          validation: {
            requireResponseSchema: false,
            detectDeadCode: false,
          },
        },
      }),
    })),
    Compiler: vi.fn(),
    OpenAPIGenerator: class {
      generate = mockGenerate;
    },
  };
});

vi.mock('@vertz/codegen', () => ({
  createCodegenPipeline: vi.fn(() => ({
    validate: vi.fn().mockReturnValue([]),
    generate: vi.fn().mockReturnValue({
      files: [{ path: 'test.ts', content: 'export type Test = string;' }],
      fileCount: 1,
      generators: ['typescript'],
      incremental: { written: ['test.ts'], skipped: [], removed: [] },
    }),
    resolveOutputDir: vi.fn().mockReturnValue('.vertz/generated'),
    resolveConfig: vi.fn((config) => config),
  })),
  generate: vi.fn().mockResolvedValue({
    files: [{ path: 'test.ts', content: 'export type Test = string;' }],
    fileCount: 1,
    generators: ['typescript'],
    ir: { modules: [], schemas: [] },
  }),
}));

describe('PipelineOrchestrator', () => {
  let orchestrator: PipelineOrchestrator;

  beforeEach(() => {
    orchestrator = new PipelineOrchestrator({
      sourceDir: 'src',
      outputDir: '.vertz/generated',
      typecheck: false,
      port: 3000,
      host: 'localhost',
    });
  });

  afterEach(async () => {
    await orchestrator.dispose();
  });

  describe('initialization', () => {
    it('should create an orchestrator with default config', () => {
      const defaultOrchestrator = new PipelineOrchestrator();
      expect(defaultOrchestrator).toBeDefined();
    });

    it('should accept custom config', () => {
      const config: Partial<PipelineConfig> = {
        sourceDir: 'my-source',
        outputDir: 'my-output',
        port: 4000,
      };
      const customOrchestrator = new PipelineOrchestrator(config);
      expect(customOrchestrator).toBeDefined();
    });
  });

  describe('runFull', () => {
    it('should run analyze, codegen and openapi (no UI or DB stage)', async () => {
      const result = await orchestrator.runFull();

      expect(result.success).toBe(true);
      const stageNames = result.stages.map((s) => s.stage);
      expect(stageNames).toEqual(['analyze', 'codegen', 'openapi']);
    });

    it('should return AppIR after successful analysis', async () => {
      const result = await orchestrator.runFull();

      expect(result.appIR).toBeDefined();
    });
  });

  describe('runStages', () => {
    it('should run analyze stage', async () => {
      const result = await orchestrator.runStages(['analyze']);

      expect(result.success).toBe(true);
      expect(result.stages).toHaveLength(1);
      expect(result.stages[0]?.stage).toBe('analyze');
    });

    it('should run codegen stage', async () => {
      // First run analyze to have AppIR
      await orchestrator.runStages(['analyze']);

      const result = await orchestrator.runStages(['codegen']);

      expect(result.success).toBe(true);
      expect(result.stages).toHaveLength(1);
      expect(result.stages[0]?.stage).toBe('codegen');
    });

    it('should run multiple stages', async () => {
      const result = await orchestrator.runStages(['analyze', 'codegen']);

      expect(result.success).toBe(true);
      expect(result.stages).toHaveLength(2);
    });
  });

  describe('getStageResult', () => {
    it('should return undefined for unknown stage', () => {
      const result = orchestrator.getStageResult('analyze');
      expect(result).toBeUndefined();
    });

    it('should return result after running stage', async () => {
      await orchestrator.runStages(['analyze']);

      const result = orchestrator.getStageResult('analyze');

      expect(result).toBeDefined();
      expect(result?.stage).toBe('analyze');
      expect(result?.success).toBe(true);
    });
  });

  describe('failures', () => {
    function compilerWith(overrides: Record<string, unknown>) {
      const base = vi.mocked(createCompiler).getMockImplementation()?.({} as never);
      vi.mocked(createCompiler).mockReturnValueOnce({ ...base, ...overrides } as never);
    }

    it('stops after analyze when validation reports errors', async () => {
      compilerWith({
        validate: vi.fn().mockResolvedValue([{ severity: 'error', message: 'bad' }]),
      });

      const result = await orchestrator.runFull();

      expect(result.success).toBe(false);
      expect(result.stages.map((s) => s.stage)).toEqual(['analyze']);
      expect(result.stages[0]?.output).toBe('1 errors');
    });

    it('reports an analyze stage that throws', async () => {
      compilerWith({ analyze: vi.fn().mockRejectedValue('not an Error') });

      const result = await orchestrator.runStages(['analyze']);

      expect(result.success).toBe(false);
      expect(result.stages[0]?.error?.message).toBe('not an Error');
    });

    it('skips openapi when codegen throws', async () => {
      vi.mocked(generate).mockRejectedValueOnce(new Error('codegen broke'));

      const result = await orchestrator.runFull();

      expect(result.success).toBe(false);
      expect(result.stages.map((s) => s.stage)).toEqual(['analyze', 'codegen']);
      expect(result.stages[1]?.error?.message).toBe('codegen broke');
    });

    it('reports an openapi stage that throws', async () => {
      compilerWith({
        getConfig: vi.fn(() => {
          throw new Error('no config');
        }),
      });

      const result = await orchestrator.runFull();

      expect(result.success).toBe(false);
      expect(result.stages.at(-1)).toMatchObject({ stage: 'openapi', success: false });
    });

    it('reports a pipeline that throws outside a stage as a failed analyze', async () => {
      const spy = vi.spyOn(orchestrator, 'initialize').mockRejectedValueOnce(new Error('boom'));

      const result = await orchestrator.runFull();

      expect(result.success).toBe(false);
      expect(result.stages).toEqual([
        expect.objectContaining({ stage: 'analyze', success: false }),
      ]);
      spy.mockRestore();
    });

    it('fails codegen and openapi without an AppIR', async () => {
      const result = await orchestrator.runStages(['codegen', 'openapi']);

      expect(result.success).toBe(false);
      expect(result.stages.map((s) => s.error?.message)).toEqual([
        'No AppIR available. Run analyze first.',
        'No AppIR available. Run analyze first.',
      ]);
    });

    it('ignores unknown stages', async () => {
      const result = await orchestrator.runStages(['db-sync' as 'analyze']);

      expect(result.stages).toEqual([]);
    });
  });

  describe('accessors', () => {
    it('exposes the AppIR, the running flag and a factory', async () => {
      expect(orchestrator.getAppIR()).toBeNull();
      await orchestrator.runStages(['analyze']);

      expect(orchestrator.getAppIR()).not.toBeNull();
      expect(orchestrator.isPipelineRunning()).toBe(false);
      expect(createPipelineOrchestrator()).toBeInstanceOf(PipelineOrchestrator);
    });
  });

  describe('dispose', () => {
    it('should clean up resources', async () => {
      await orchestrator.runFull();
      await orchestrator.dispose();

      // After dispose, running stages should re-initialize
      const result = await orchestrator.runStages(['analyze']);
      expect(result.success).toBe(true);
    });
  });
});
