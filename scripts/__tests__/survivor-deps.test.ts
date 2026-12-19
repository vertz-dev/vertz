import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const PROJECT_ROOT = resolve(import.meta.dirname, '../..');

/** Packages that survive the AX pivot (plans/ax-pivot.md, "Package Set"). */
const SURVIVORS = [
  'schema',
  'db',
  'server',
  'errors',
  'fetch',
  'openapi',
  'cli',
  'cloudflare',
  'testing',
  'build',
  'create-vertz-app',
  'create-vertz',
  'vertz',
  'integration-tests',
  'mint-docs',
  'core',
  'compiler',
  'codegen',
  'agents',
];

/**
 * Packages deleted in the AX pivot: the UI framework (Phase 3) and the vtz runtime with its
 * SQLite driver, test runner and CI SDK (Phase 4). Survivors must not depend on them.
 */
const REMOVED_PACKAGES = [
  '@vertz/ui',
  '@vertz/ui-server',
  '@vertz/ui-primitives',
  '@vertz/ui-auth',
  '@vertz/ui-canvas',
  '@vertz/theme-shadcn',
  '@vertz/icons',
  '@vertz/mdx',
  '@vertz/tui',
  '@vertz/docs',
  '@vertz/native-compiler',
  '@vertz/desktop',
  '@vertz/og',
  '@vertz/ci',
  '@vertz/sqlite',
  '@vertz/test',
  '@vertz/runtime',
  '@vertz/runtime-darwin-arm64',
  '@vertz/runtime-darwin-x64',
  '@vertz/runtime-linux-arm64',
  '@vertz/runtime-linux-x64',
];

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'peerDependenciesMeta',
  'optionalDependencies',
];

const SOURCE_DIRS = ['src', 'bin'];
const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]s|tsx|jsx)$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist']);

const escapedNames = REMOVED_PACKAGES.map((name) => name.replace(/[/.-]/g, '\\$&')).join('|');
/**
 * Matches `from '<pkg>'`, `import '<pkg>'`, `import('<pkg>')`, `require('<pkg>')` and module
 * mocks, including subpaths. Also matches import statements inside generated-code strings (e.g.
 * scaffold templates), which couple the output to the removed package just the same.
 * Backtick-quoted names are ignored so doc comments like "from `@vertz/ui`" don't count.
 */
const IMPORT_PATTERN = new RegExp(
  `(?:\\bfrom\\s+|\\bimport\\s*\\(\\s*|\\bimport\\s+|\\brequire\\s*\\(\\s*|\\.mock\\s*\\(\\s*|mock\\.module\\s*\\(\\s*)['"](${escapedNames})(?:/[^'"]*)?['"]`,
  'g',
);

function packageDir(pkg: string): string {
  return resolve(PROJECT_ROOT, 'packages', pkg);
}

function manifestViolations(pkg: string): string[] {
  const manifest = JSON.parse(
    readFileSync(join(packageDir(pkg), 'package.json'), 'utf8'),
  ) as Record<string, Record<string, unknown> | undefined>;
  const violations: string[] = [];
  for (const field of DEPENDENCY_FIELDS) {
    for (const dep of Object.keys(manifest[field] ?? {})) {
      if (REMOVED_PACKAGES.includes(dep)) violations.push(`${pkg}: ${field} lists ${dep}`);
    }
  }
  return violations;
}

function listSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...listSourceFiles(path));
    else if (SOURCE_EXTENSIONS.test(entry)) files.push(path);
  }
  return files;
}

function importViolations(pkg: string): string[] {
  const violations: string[] = [];
  for (const sourceDir of SOURCE_DIRS) {
    for (const file of listSourceFiles(join(packageDir(pkg), sourceDir))) {
      const source = readFileSync(file, 'utf8');
      const imported = new Set([...source.matchAll(IMPORT_PATTERN)].map((match) => match[1]));
      for (const dep of imported) {
        violations.push(`${relative(PROJECT_ROOT, file)} imports ${dep}`);
      }
    }
  }
  return violations;
}

describe('Feature: survivors do not depend on removed packages', () => {
  it('then every survivor directory exists', () => {
    expect(SURVIVORS.filter((pkg) => !existsSync(packageDir(pkg)))).toEqual([]);
  });

  for (const pkg of SURVIVORS) {
    describe(`Given the survivor package "${pkg}"`, () => {
      it('then its package.json lists no removed package', () => {
        expect(manifestViolations(pkg)).toEqual([]);
      });

      it('then no source file imports a removed package', () => {
        expect(importViolations(pkg)).toEqual([]);
      });
    });
  }
});
