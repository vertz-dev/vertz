import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';

const PROJECT_ROOT = resolve(import.meta.dirname, '../..');

interface PackageJson {
  name: string;
  bin?: string | Record<string, string>;
  files?: string[];
}

function workspacePackages(): { dir: string; pkg: PackageJson }[] {
  const packagesDir = join(PROJECT_ROOT, 'packages');
  return readdirSync(packagesDir)
    .map((name) => join(packagesDir, name))
    .filter((dir) => {
      try {
        return statSync(join(dir, 'package.json')).isFile();
      } catch {
        return false;
      }
    })
    .map((dir) => ({
      dir,
      pkg: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8')) as PackageJson,
    }));
}

function binTargets(pkg: PackageJson): string[] {
  if (!pkg.bin) return [];
  if (typeof pkg.bin === 'string') return [pkg.bin];
  return Object.values(pkg.bin);
}

/** Files tracked by git, with their mode (`100755` = executable). */
function trackedMode(file: string): string | undefined {
  const out = execFileSync('git', ['ls-files', '-s', '--', file], {
    cwd: PROJECT_ROOT,
    encoding: 'utf-8',
  }).trim();
  return out ? out.split(/\s+/)[0] : undefined;
}

const withBins = workspacePackages().filter(({ pkg }) => binTargets(pkg).length > 0);

describe('Feature: workspace package bins link on a fresh install', () => {
  it('finds at least the vertz and vertz-build bins', () => {
    const names = withBins.map(({ pkg }) => pkg.name);
    expect(names).toContain('@vertz/cli');
    expect(names).toContain('@vertz/build');
  });

  // pnpm links bins at install time, before any package is built. A bin that points into
  // dist/ is missing on a fresh clone, so `vertz` is not on PATH for workspace scripts.
  describe.each(withBins)('Given $pkg.name', ({ dir, pkg }) => {
    for (const target of binTargets(pkg)) {
      const rel = normalize(target);

      it(`Then bin ${target} is a checked-in executable file, not a build output`, () => {
        expect(rel.startsWith('dist/')).toBe(false);
        expect(trackedMode(join(dir, rel))).toBe('100755');
      });

      it(`Then bin ${target} is included in the published files`, () => {
        const top = rel.split('/')[0];
        expect(pkg.files ?? []).toContain(top);
      });
    }
  });
});
