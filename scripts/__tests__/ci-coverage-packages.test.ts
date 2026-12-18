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

/**
 * Packages without a build script. The CI build task runs `bun run --if-present build`, so
 * a package that loses its build script would silently skip its build — only the packages
 * listed here may have none.
 */
const BUILDLESS_PACKAGES: Record<string, string> = {
  'create-vertz': 'ships its bin as plain JS (test-only)',
  '@vertz/integration-tests': 'private, test + typecheck only',
};

interface WorkspacePackage {
  name: string;
  scripts?: Record<string, string>;
}

// Workspace roots whose packages can take part in CI (see ci.config.ts).
const WORKSPACE_ROOTS = ['packages', 'sites'];

function workspacePackages(): WorkspacePackage[] {
  return WORKSPACE_ROOTS.flatMap((root) => {
    const rootDir = resolve(PROJECT_ROOT, root);
    if (!existsSync(rootDir)) return [];
    return readdirSync(rootDir)
      .map((dir) => resolve(rootDir, dir, 'package.json'))
      .filter((path) => existsSync(path))
      .map((path) => JSON.parse(readFileSync(path, 'utf8')) as WorkspacePackage);
  });
}

function workspacePackagesWithTests(): string[] {
  return workspacePackages()
    .filter((pkg) => pkg.scripts !== undefined && 'test' in pkg.scripts)
    .map((pkg) => pkg.name);
}

function scriptsOf(name: string): Record<string, string> {
  const pkg = workspacePackages().find((p) => p.name === name);
  if (!pkg) throw new TypeError(`ci.config.ts lists unknown package ${name}`);
  return pkg.scripts ?? {};
}

function workflowPackages(workflow: string): string[] {
  const filter = ciConfig.workflows?.[workflow]?.filter;
  if (!Array.isArray(filter)) {
    throw new TypeError(`ci.config.ts must list the ${workflow} workflow packages explicitly`);
  }
  return filter;
}

function ciTestPackages(): string[] {
  return workflowPackages('test');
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

  it('has a typecheck script in every build-typecheck package', () => {
    const missing = workflowPackages('build-typecheck').filter(
      (name) => !('typecheck' in scriptsOf(name)),
    );

    expect(missing).toEqual([]);
  });

  it('has a build script in every CI package, unless listed as build-less with a reason', () => {
    const ciPackages = new Set([...workflowPackages('build-typecheck'), ...ciTestPackages()]);
    const missing = [...ciPackages].filter(
      (name) => !('build' in scriptsOf(name)) && !(name in BUILDLESS_PACKAGES),
    );

    expect(missing).toEqual([]);
  });

  it('lists as build-less only packages that really have no build script', () => {
    const withBuild = Object.keys(BUILDLESS_PACKAGES).filter((name) => 'build' in scriptsOf(name));

    expect(withBuild).toEqual([]);
  });

  it('typechecks @vertz/integration-tests (its .test-d.ts files only run under typecheck)', () => {
    expect(workflowPackages('build-typecheck')).toContain('@vertz/integration-tests');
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
