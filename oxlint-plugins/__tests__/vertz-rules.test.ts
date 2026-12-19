import { afterEach, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

/**
 * Tests for the oxlint JS plugin vertz-rules.
 *
 * Runs oxlint on fixture strings with only the custom plugin enabled
 * and checks that each rule flags the expected patterns.
 */

const PROJECT_ROOT = resolve(import.meta.dirname, '../..');
const PLUGIN_PATH = resolve(PROJECT_ROOT, 'oxlint-plugins/vertz-rules.js');
const OXLINT_BIN = resolve(PROJECT_ROOT, 'node_modules/.bin/oxlint');

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tmpDirs.length = 0;
});

/** Runs oxlint and returns its combined output; it exits non-zero when it finds lint errors. */
function runOxlint(args: string[], cwd = PROJECT_ROOT): string {
  const result = spawnSync(OXLINT_BIN, args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  return `${result.stdout}${result.stderr}`;
}

async function lintFixture(
  code: string,
  rules: Record<string, string>,
  filename = 'fixture.ts',
): Promise<string> {
  const tmpDir = mkdtempSync(resolve(tmpdir(), 'oxlint-test-'));
  tmpDirs.push(tmpDir);

  const config = {
    $schema: './node_modules/oxlint/configuration_schema.json',
    // Disable all default categories so only our rules fire
    categories: {
      correctness: 'off',
      suspicious: 'off',
      style: 'off',
      pedantic: 'off',
      nursery: 'off',
      restriction: 'off',
    },
    plugins: [],
    jsPlugins: [PLUGIN_PATH],
    rules,
  };

  writeFileSync(`${tmpDir}/.oxlintrc.json`, JSON.stringify(config, null, 2));
  writeFileSync(`${tmpDir}/${filename}`, code);

  return runOxlint(['--config', `${tmpDir}/.oxlintrc.json`, `${tmpDir}/${filename}`]);
}

// ---------------------------------------------------------------------------
// no-double-cast
// ---------------------------------------------------------------------------
describe('no-double-cast', () => {
  const rules = { 'vertz-rules/no-double-cast': 'error' };

  it('flags `as unknown as T` double assertion', async () => {
    const output = await lintFixture(`const x = {} as unknown as string;`, rules);
    expect(output).toContain('double type assertion');
  });

  it('does NOT flag single `as T` assertion', async () => {
    const output = await lintFixture(`const x = {} as string;`, rules);
    expect(output).not.toContain('double type assertion');
  });

  it('does NOT flag `as T` without unknown in middle', async () => {
    const output = await lintFixture(`const x = ("hello" as string) as string;`, rules);
    // The middle type is `string`, not `unknown` — should not flag
    expect(output).not.toContain('double type assertion');
  });
});

// ---------------------------------------------------------------------------
// no-internals-import
// ---------------------------------------------------------------------------
describe('no-internals-import', () => {
  const rules = { 'vertz-rules/no-internals-import': 'error' };

  it('flags import from @vertz/core/internals', async () => {
    const output = await lintFixture(`import { something } from '@vertz/core/internals';`, rules);
    expect(output).toContain('@vertz/core/internals');
  });

  it('does NOT flag import from @vertz/core', async () => {
    const output = await lintFixture(`import { something } from '@vertz/core';`, rules);
    expect(output).not.toContain('Do not import');
  });

  it('does NOT flag import from other packages', async () => {
    const output = await lintFixture(`import { something } from '@vertz/server';`, rules);
    expect(output).not.toContain('Do not import');
  });
});

// ---------------------------------------------------------------------------
// no-throw-plain-error
// ---------------------------------------------------------------------------
describe('no-throw-plain-error', () => {
  const rules = { 'vertz-rules/no-throw-plain-error': 'error' };

  it('flags throw new Error(msg)', async () => {
    const output = await lintFixture(`throw new Error('something went wrong');`, rules);
    expect(output).toContain('VertzException');
  });

  it('flags throw new Error() without arguments', async () => {
    const output = await lintFixture(`throw new Error();`, rules);
    expect(output).toContain('VertzException');
  });

  it('does NOT flag throw new BadRequestException()', async () => {
    const output = await lintFixture(`throw new BadRequestException('invalid input');`, rules);
    expect(output).not.toContain('VertzException');
  });

  it('does NOT flag throw new TypeError()', async () => {
    const output = await lintFixture(`throw new TypeError('expected string');`, rules);
    expect(output).not.toContain('VertzException');
  });
});
