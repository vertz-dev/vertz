import { afterEach, describe, expect, it } from '@vertz/test';
import { resolve } from 'node:path';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

/**
 * Tests for the oxlint JS plugin vertz-rules.
 *
 * Runs oxlint on fixture strings with only the custom plugin enabled
 * and checks that each rule flags the expected patterns.
 */

const PROJECT_ROOT = resolve(import.meta.dir, '../..');
const PLUGIN_PATH = resolve(PROJECT_ROOT, 'oxlint-plugins/vertz-rules.js');

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
  tmpDirs.length = 0;
});

function runOxlint(args: string[], cwd = PROJECT_ROOT): string {
  // vtz's execSync doesn't reliably capture stdout on non-zero exit,
  // so redirect to a temp file and read it back.
  const outPath = `/tmp/oxlint-out-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const quoted = args.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(' ');
  try {
    execSync(`vtzx oxlint ${quoted} > ${outPath} 2>&1`, { cwd });
  } catch {
    // oxlint exits non-zero when it finds lint errors — that's expected
  }
  const contents = readFileSync(outPath, 'utf8');
  rmSync(outPath, { force: true });
  return contents;
}

async function lintFixture(
  code: string,
  rules: Record<string, string>,
  filename = 'fixture.ts',
): Promise<string> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const tmpDir = `/tmp/oxlint-test-${id}`;
  tmpDirs.push(tmpDir);
  mkdirSync(tmpDir, { recursive: true });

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
