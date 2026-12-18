/**
 * Vertz Build Command - Production Build
 *
 * Builds the API (codegen + typecheck + esbuild bundle) from the server entry
 * (src/app.ts, src/server.ts or src/api/server.ts) into `.vertz/build/`.
 * `--target cloudflare` produces a Worker bundle instead.
 */

import { err, ok, type Result } from '@vertz/errors';
import { type DetectedApp, detectAppType } from '../dev-server/app-detector';
import { type BuildConfig, BuildOrchestrator } from '../production-build';
import { buildForCloudflare } from '../production-build/cloudflare/build-cloudflare';
import { formatDuration, formatFileSize } from '../utils/format';
import { findProjectRoot } from '../utils/paths';

export interface BuildCommandOptions {
  strict?: boolean;
  output?: string;
  target?: 'node' | 'edge' | 'worker' | 'cloudflare';
  noTypecheck?: boolean;
  noMinify?: boolean;
  sourcemap?: boolean;
  verbose?: boolean;
}

/**
 * Run the build command
 */
export async function buildAction(options: BuildCommandOptions = {}): Promise<Result<void, Error>> {
  const {
    strict: _strict = false,
    output,
    target = 'node',
    noTypecheck = false,
    noMinify = false,
    sourcemap = false,
    verbose = false,
  } = options;

  // Find project root
  const projectRoot = findProjectRoot(process.cwd());
  if (!projectRoot) {
    return err(new Error('Could not find project root. Are you in a Vertz project?'));
  }

  // Detect app type
  let detected: DetectedApp;
  try {
    detected = detectAppType(projectRoot);
  } catch (error) {
    return err(new Error(error instanceof Error ? error.message : String(error)));
  }

  if (verbose) {
    console.log(`Server entry: ${detected.serverEntry}`);
  }

  // Cloudflare target uses a dedicated pipeline
  if (target === 'cloudflare') {
    return buildForCloudflare(detected, options);
  }

  return buildApiOnly(detected, { output, target, noTypecheck, noMinify, sourcemap, verbose });
}

/**
 * Build an API-only app using the existing BuildOrchestrator (esbuild).
 */
async function buildApiOnly(
  detected: DetectedApp,
  options: {
    output?: string;
    target?: 'node' | 'edge' | 'worker' | 'cloudflare';
    noTypecheck?: boolean;
    noMinify?: boolean;
    sourcemap?: boolean;
    verbose?: boolean;
  },
): Promise<Result<void, Error>> {
  const {
    output,
    target = 'node',
    noTypecheck = false,
    noMinify = false,
    sourcemap = false,
    verbose = false,
  } = options;

  // Derive entry point relative to project root
  const entryPoint = detected.serverEntry.replace(`${detected.projectRoot}/`, '');

  console.log('🚀 Starting Vertz API production build...\n');

  const buildConfig: BuildConfig = {
    sourceDir: 'src',
    outputDir: output || '.vertz/build',
    typecheck: !noTypecheck,
    minify: !noMinify,
    sourcemap: sourcemap,
    target,
    entryPoint,
  };

  if (verbose) {
    console.log('Build configuration:');
    console.log(`  Entry: ${entryPoint}`);
    console.log(`  Output: ${buildConfig.outputDir}`);
    console.log(`  Target: ${target}`);
    console.log(`  Typecheck: ${buildConfig.typecheck ? 'enabled' : 'disabled'}`);
    console.log(`  Minify: ${buildConfig.minify ? 'enabled' : 'disabled'}`);
    console.log(`  Sourcemap: ${buildConfig.sourcemap ? 'enabled' : 'disabled'}`);
    console.log('');
  }

  const orchestrator = new BuildOrchestrator(buildConfig);

  try {
    const result = await orchestrator.build();

    if (!result.success) {
      await orchestrator.dispose();
      return err(new Error(result.error));
    }

    console.log('\n📊 Build Summary:');
    console.log(`   Entry: ${result.manifest.entryPoint}`);
    console.log(`   Output: ${result.manifest.outputDir}`);
    console.log(`   Size: ${formatFileSize(result.manifest.size)}`);
    console.log(`   Time: ${formatDuration(result.durationMs)}`);
    console.log(`   Target: ${result.manifest.target}`);

    if (result.manifest.generatedFiles.length > 0) {
      console.log(`\n📁 Generated Files (${result.manifest.generatedFiles.length}):`);
      const byType = new Map<string, number>();
      for (const file of result.manifest.generatedFiles) {
        const count = byType.get(file.type) || 0;
        byType.set(file.type, count + 1);
      }
      for (const [type, count] of byType) {
        console.log(`   - ${type}: ${count} file(s)`);
      }
    }

    await orchestrator.dispose();
    return ok(undefined);
  } catch (error) {
    await orchestrator.dispose();
    return err(new Error(error instanceof Error ? error.message : String(error)));
  }
}
