/**
 * Build Command Tests
 *
 * Tests for the vertz build CLI command.
 * Verifies server entry detection and proper Result returns.
 *
 * NOTE: This test file avoids vi.mock() for shared modules (production-build,
 * utils/paths) because Bun test runs all files in one process and vi.mock()
 * is permanent — it would break orchestrator.test.ts.
 * Instead, we spy on individual functions in beforeEach/afterEach.
 */

import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('buildAction', () => {
  let tmpDir: string;
  let pathsSpy: Mock<(...args: unknown[]) => unknown>;
  let orchestratorSpy: Mock<(...args: unknown[]) => unknown>;

  const mockBuildResult = {
    success: true,
    stages: { codegen: true, typecheck: true, bundle: true },
    manifest: {
      entryPoint: 'src/server.ts',
      outputDir: '.vertz/build',
      generatedFiles: [],
      size: 1000,
      buildTime: Date.now(),
      target: 'node',
    },
    durationMs: 100,
  };

  beforeEach(async () => {
    tmpDir = join(tmpdir(), `.vertz-build-test-${Date.now()}`);
    mkdirSync(join(tmpDir, 'src'), { recursive: true });

    // Spy on findProjectRoot to return our temp dir
    const pathsMod = await import('../../utils/paths');
    pathsSpy = vi.spyOn(pathsMod, 'findProjectRoot').mockReturnValue(tmpDir) as Mock<
      (...args: unknown[]) => unknown
    >;

    // Spy on BuildOrchestrator to avoid real bundling
    const prodBuild = await import('../../production-build');
    orchestratorSpy = vi.spyOn(prodBuild, 'BuildOrchestrator').mockImplementation(
      // `function`, not an arrow: build.ts calls BuildOrchestrator with `new`.
      function () {
        return {
          build: vi.fn().mockResolvedValue(mockBuildResult),
          dispose: vi.fn().mockResolvedValue(undefined),
        } as unknown;
      },
    ) as Mock<(...args: unknown[]) => unknown>;
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
    pathsSpy.mockRestore();
    orchestratorSpy.mockRestore();
  });

  it('should export buildAction function', async () => {
    const { buildAction } = await import('../build');
    expect(buildAction).toBeDefined();
    expect(typeof buildAction).toBe('function');
  });

  it('should be an async function that returns a Result', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');

    const { buildAction } = await import('../build');
    const resultPromise = buildAction({ noTypecheck: true });

    expect(resultPromise).toBeInstanceOf(Promise);

    const result = await resultPromise;
    expect(result).toHaveProperty('ok');
  });

  it('should return err when no app entries are found', async () => {
    const { buildAction } = await import('../build');
    const result = await buildAction();

    expect(result.ok).toBe(false);
  });

  it('should dispatch to API build for api-only projects', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');

    const { buildAction } = await import('../build');
    const result = await buildAction({ noTypecheck: true });

    expect(result.ok).toBe(true);
    expect(orchestratorSpy).toHaveBeenCalled();
  });

  it('should build src/server.ts (canonical entry)', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');

    const { buildAction } = await import('../build');
    const result = await buildAction({ noTypecheck: true });

    expect(result.ok).toBe(true);
    expect(orchestratorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ entryPoint: 'src/server.ts', outputDir: '.vertz/build' }),
    );
  });

  it('should return err for projects with UI entries', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');
    writeFileSync(join(tmpDir, 'src', 'app.tsx'), 'export default function App() {}');

    const { buildAction } = await import('../build');
    const result = await buildAction();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('UI apps are no longer supported');
    }
    expect(orchestratorSpy).not.toHaveBeenCalled();
  });

  it('should return err when api-only build fails', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');

    orchestratorSpy.mockImplementation(
      // `function`, not an arrow: build.ts calls BuildOrchestrator with `new`.
      function () {
        return {
          build: vi.fn().mockResolvedValue({
            success: false,
            error: 'esbuild compilation error',
          }),
          dispose: vi.fn().mockResolvedValue(undefined),
        } as unknown;
      },
    );

    const { buildAction } = await import('../build');
    const result = await buildAction({ noTypecheck: true });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toBe('esbuild compilation error');
    }
  });

  it('should return err when findProjectRoot returns undefined', async () => {
    pathsSpy.mockReturnValue(undefined);

    const { buildAction } = await import('../build');
    const result = await buildAction();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('project root');
    }
  });

  it('should log verbose output for api-only build', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      const { buildAction } = await import('../build');
      await buildAction({ verbose: true, noTypecheck: true });

      const calls = logSpy.mock.calls.map((c) => c[0]);
      expect(calls.some((c: string) => typeof c === 'string' && c.includes('Server entry'))).toBe(
        true,
      );
      expect(
        calls.some((c: string) => typeof c === 'string' && c.includes('Build configuration')),
      ).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('should return err when build throws an unexpected error', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');

    orchestratorSpy.mockImplementation(
      // `function`, not an arrow: build.ts calls BuildOrchestrator with `new`.
      function () {
        return {
          build: vi.fn().mockRejectedValue(new Error('unexpected crash')),
          dispose: vi.fn().mockResolvedValue(undefined),
        } as unknown;
      },
    );

    const { buildAction } = await import('../build');
    const result = await buildAction({ noTypecheck: true });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toBe('unexpected crash');
    }
  });

  it('should log generated files summary when present', async () => {
    writeFileSync(join(tmpDir, 'src', 'server.ts'), 'export default {};');

    orchestratorSpy.mockImplementation(
      // `function`, not an arrow: build.ts calls BuildOrchestrator with `new`.
      function () {
        return {
          build: vi.fn().mockResolvedValue({
            ...mockBuildResult,
            manifest: {
              ...mockBuildResult.manifest,
              generatedFiles: [
                { type: 'route', path: 'routes.ts' },
                { type: 'route', path: 'routes2.ts' },
                { type: 'schema', path: 'schema.ts' },
              ],
            },
          }),
          dispose: vi.fn().mockResolvedValue(undefined),
        } as unknown;
      },
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      const { buildAction } = await import('../build');
      const result = await buildAction({ noTypecheck: true });

      expect(result.ok).toBe(true);
      const calls = logSpy.mock.calls.map((c) => c[0]);
      expect(
        calls.some((c: string) => typeof c === 'string' && c.includes('Generated Files')),
      ).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });
});
