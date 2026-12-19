/**
 * Pipeline Orchestrator - Phase 1
 *
 * Unified `vertz dev` command that orchestrates:
 * 1. Analyze - runs @vertz/compiler to produce AppIR
 * 2. Generate - runs @vertz/codegen to emit types, route map, DB client
 * 3. OpenAPI - emits the OpenAPI spec
 *
 * The dev database schema is synced by the `vertz dev` loop (`dev-server/db-sync.ts`).
 */

import type { CodegenConfig, GenerateResult } from '@vertz/codegen';
import { createCodegenPipeline, generate } from '@vertz/codegen';
import type { AppIR } from '@vertz/compiler';
import { type Compiler, createCompiler, OpenAPIGenerator } from '@vertz/compiler';
import type { PipelineStage } from './types';

/**
 * Configuration for the pipeline orchestrator
 */
export interface PipelineConfig {
  /** Source directory */
  sourceDir: string;
  /** Output directory for generated files */
  outputDir: string;
  /** Whether to enable type checking */
  typecheck: boolean;
  /** Whether to open browser on start */
  open: boolean;
  /** Port for dev server */
  port: number;
  /** Host for dev server */
  host: string;
}

/**
 * Result from running a pipeline stage
 */
export interface StageResult {
  stage: PipelineStage;
  success: boolean;
  durationMs: number;
  error?: Error;
  output?: string;
}

/**
 * Complete result from running the pipeline
 */
export interface PipelineResult {
  success: boolean;
  stages: StageResult[];
  totalDurationMs: number;
  appIR?: AppIR;
  generatedFiles?: GenerateResult;
}

/**
 * Default pipeline configuration
 */
export const defaultPipelineConfig: PipelineConfig = {
  sourceDir: 'src',
  outputDir: '.vertz/generated',
  typecheck: true,
  open: false,
  port: 3000,
  host: 'localhost',
};

/**
 * Pipeline Orchestrator
 *
 * Coordinates the full development pipeline:
 * 1. Analyze (compiler → AppIR)
 * 2. Generate (codegen → types, route map, DB client)
 * 3. OpenAPI (spec from the AppIR)
 */
export class PipelineOrchestrator {
  private config: PipelineConfig;
  private compiler: Compiler | null = null;
  private appIR: AppIR | null = null;
  private isRunning = false;
  private stages: Map<PipelineStage, StageResult> = new Map();

  constructor(config: Partial<PipelineConfig> = {}) {
    this.config = { ...defaultPipelineConfig, ...config };
  }

  /**
   * Initialize the pipeline - create compiler instance
   */
  async initialize(): Promise<void> {
    this.compiler = createCompiler({
      strict: false,
      forceGenerate: false,
      compiler: {
        sourceDir: this.config.sourceDir,
        outputDir: this.config.outputDir,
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
    });
  }

  /**
   * Run the full pipeline once
   */
  async runFull(): Promise<PipelineResult> {
    const startTime = performance.now();
    const stages: StageResult[] = [];
    let success = true;

    try {
      // Stage 1: Analyze
      const analyzeResult = await this.runAnalyze();
      stages.push(analyzeResult);
      if (!analyzeResult.success) {
        success = false;
      }

      // Stage 2: Generate code (types, route map, DB client)
      // OpenAPI depends on the IR being ready from codegen
      if (success && this.appIR) {
        const generateResult = await this.runCodegen();
        stages.push(generateResult);
        if (!generateResult.success) {
          success = false;
        }
      }

      // Stage 3: Generate OpenAPI spec (only if codegen succeeded)
      if (success && this.appIR) {
        const openapiResult = await this.runOpenAPIGenerate();
        stages.push(openapiResult);
        if (!openapiResult.success) {
          success = false;
        }
      }
    } catch (error) {
      success = false;
      stages.push({
        stage: 'analyze',
        success: false,
        durationMs: performance.now() - startTime,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }

    return {
      success,
      stages,
      totalDurationMs: performance.now() - startTime,
      appIR: this.appIR ?? undefined,
    };
  }

  /**
   * Run specific stages based on file changes
   */
  async runStages(stages: PipelineStage[]): Promise<PipelineResult> {
    const startTime = performance.now();
    const results: StageResult[] = [];

    for (const stage of stages) {
      let result: StageResult;

      switch (stage) {
        case 'analyze':
          result = await this.runAnalyze();
          break;
        case 'openapi':
          result = await this.runOpenAPIGenerate();
          break;
        case 'codegen':
          result = await this.runCodegen();
          break;
        default:
          continue;
      }

      results.push(result);
      this.stages.set(stage, result);
    }

    const allSuccess = results.every((r) => r.success);

    return {
      success: allSuccess,
      stages: results,
      totalDurationMs: performance.now() - startTime,
      appIR: this.appIR ?? undefined,
    };
  }

  /**
   * Run the analyze stage
   */
  private async runAnalyze(): Promise<StageResult> {
    const startTime = performance.now();

    if (!this.compiler) {
      await this.initialize();
    }

    try {
      this.appIR = await this.compiler!.analyze();
      const diagnostics = await this.compiler!.validate(this.appIR);
      const hasErrors = diagnostics.some((d) => d.severity === 'error');

      return {
        stage: 'analyze',
        success: !hasErrors,
        durationMs: performance.now() - startTime,
        output: hasErrors
          ? `${diagnostics.filter((d) => d.severity === 'error').length} errors`
          : 'Analysis complete',
      };
    } catch (error) {
      return {
        stage: 'analyze',
        success: false,
        durationMs: performance.now() - startTime,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  /**
   * Run the OpenAPI generation stage
   */
  private async runOpenAPIGenerate(): Promise<StageResult> {
    const startTime = performance.now();

    if (!this.appIR) {
      return {
        stage: 'openapi',
        success: false,
        durationMs: performance.now() - startTime,
        error: new Error('No AppIR available. Run analyze first.'),
      };
    }

    try {
      // Only generate OpenAPI spec, not all generators
      const config = this.compiler!.getConfig();
      const openApiGenerator = new OpenAPIGenerator(config);
      await openApiGenerator.generate(this.appIR, config.compiler.outputDir);

      return {
        stage: 'openapi',
        success: true,
        durationMs: performance.now() - startTime,
        output: 'OpenAPI spec generated',
      };
    } catch (error) {
      return {
        stage: 'openapi',
        success: false,
        durationMs: performance.now() - startTime,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  /**
   * Run the codegen stage
   */
  private async runCodegen(): Promise<StageResult> {
    const startTime = performance.now();

    if (!this.appIR) {
      return {
        stage: 'codegen',
        success: false,
        durationMs: performance.now() - startTime,
        error: new Error('No AppIR available. Run analyze first.'),
      };
    }

    try {
      const pipeline = createCodegenPipeline();

      // For now, use basic typescript generator config
      const config: CodegenConfig = {
        generators: ['typescript'],
        outputDir: this.config.outputDir,
        format: true,
        incremental: true,
      };

      const resolvedConfig = pipeline.resolveConfig(config);
      const result = await generate(this.appIR, resolvedConfig);

      return {
        stage: 'codegen',
        success: true,
        durationMs: performance.now() - startTime,
        output: `Generated ${result.fileCount} files`,
      };
    } catch (error) {
      return {
        stage: 'codegen',
        success: false,
        durationMs: performance.now() - startTime,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  /**
   * Get the current AppIR
   */
  getAppIR(): AppIR | null {
    return this.appIR;
  }

  /**
   * Check if the pipeline is currently running
   */
  isPipelineRunning(): boolean {
    return this.isRunning;
  }

  /**
   * Get the latest result for a specific stage
   */
  getStageResult(stage: PipelineStage): StageResult | undefined {
    return this.stages.get(stage);
  }

  /**
   * Clean up resources
   */
  async dispose(): Promise<void> {
    this.compiler = null;
    this.appIR = null;
    this.stages.clear();
  }
}

/**
 * Create a new pipeline orchestrator
 */
export function createPipelineOrchestrator(config?: Partial<PipelineConfig>): PipelineOrchestrator {
  return new PipelineOrchestrator(config);
}
