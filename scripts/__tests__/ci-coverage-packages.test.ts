import { describe, expect, it } from '@vertz/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ciConfig from '../../ci.config';

const PROJECT_ROOT = resolve(import.meta.dir, '../..');
const CODECOV_CONFIG_PATH = resolve(PROJECT_ROOT, 'codecov.yml');

function extractCodecovFlags(codecovConfig: string): string[] {
  const flagsBlock = codecovConfig.split('\nflags:\n')[1];
  if (!flagsBlock) {
    throw new TypeError('Missing flags block in codecov.yml');
  }

  return [...flagsBlock.matchAll(/^  ([a-z0-9-]+):$/gm)].map((match) => match[1]);
}

function missingPackageDirs(packageNames: string[]): string[] {
  return packageNames.filter(
    (packageName) => !existsSync(resolve(PROJECT_ROOT, `packages/${packageName}`)),
  );
}

/**
 * Packages with a `test` script that deliberately do not run in the CI test workflow.
 * Every entry needs a reason; anything else with tests must run in CI.
 */
const CI_TEST_EXCLUSIONS: Record<string, string> = {
  '@vertz/og': 'docs-only package (OG image generation for the docs site)',
  '@vertz/ui-primitives': 'its suite hangs on CI runners; deleted in Phase 3',
  '@vertz/build': 'two DTS tests fail on main; built by a dedicated CI step',
};

function workspacePackagesWithTests(): string[] {
  const packagesDir = resolve(PROJECT_ROOT, 'packages');
  return readdirSync(packagesDir)
    .map((dir) => resolve(packagesDir, dir, 'package.json'))
    .filter((path) => existsSync(path))
    .map((path) => JSON.parse(readFileSync(path, 'utf8')) as { name: string; scripts?: object })
    .filter((pkg) => pkg.scripts !== undefined && 'test' in pkg.scripts)
    .map((pkg) => pkg.name);
}

function ciTestPackages(): string[] {
  const filter = ciConfig.workflows?.test?.filter;
  if (!Array.isArray(filter)) {
    throw new TypeError('ci.config.ts must list the test workflow packages explicitly');
  }
  return filter;
}

function testCacheInputs(): string[] {
  return ciConfig.tasks.test?.cache?.inputs ?? [];
}

describe('CI coverage package configuration', () => {
  it('runs the tests of every package that has a test script, unless excluded with a reason', () => {
    const tested = new Set(ciTestPackages());
    const untested = workspacePackagesWithTests().filter(
      (name) => !tested.has(name) && !(name in CI_TEST_EXCLUSIONS),
    );

    expect(untested).toEqual([]);
  });

  it('invalidates the test cache when a bin/ file changes', () => {
    expect(testCacheInputs()).toContain('bin/**');
  });

  it('only declares Codecov flags for package directories that exist', () => {
    const codecovConfig = readFileSync(CODECOV_CONFIG_PATH, 'utf8');
    const codecovFlags = extractCodecovFlags(codecovConfig);

    expect(codecovFlags.length).toBeGreaterThan(0);
    expect(missingPackageDirs(codecovFlags)).toEqual([]);
  });
});
