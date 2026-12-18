import { afterEach, describe, expect, it } from '@vertz/test';
import { execFile } from 'node:child_process';
import { existsSync, promises as fs, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const BIN_PATH = path.join(PKG_ROOT, 'bin/create-vertz.js');
const PKG = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf-8'));
const APP_DIST = path.resolve(PKG_ROOT, '../create-vertz-app/dist/index.js');

// Explicit callback wrapper: util.promisify(execFile) is not uniform across runtimes.
function runBin(args: string[], cwd = PKG_ROOT): Promise<{ failed: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      'node',
      [BIN_PATH, ...args],
      { cwd, env: { ...process.env, CI: 'true' }, timeout: 10_000 },
      (error, stdout) => resolve({ failed: error !== null, stdout: String(stdout) }),
    );
  });
}

describe('Feature: create-vertz bin runs on Node', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true });
    tempDirs.length = 0;
  });

  describe('Given package.json', () => {
    it('then requires Node 22 or later', () => {
      expect(PKG.engines).toEqual({ node: '>=22' });
    });

    it('then the bin points to a plain .js file with a node shebang', () => {
      expect(PKG.bin['create-vertz']).toBe('./bin/create-vertz.js');
      expect(readFileSync(BIN_PATH, 'utf-8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    });
  });

  describe('Given `node bin/create-vertz.js --help`', () => {
    it('then exits 0 and prints usage', async () => {
      const { failed, stdout } = await runBin(['--help']);
      expect(failed).toBe(false);
      expect(stdout).toContain('Usage: create-vertz [name]');
    });
  });

  describe('Given `node bin/create-vertz.js --version`', () => {
    it('then prints the package version', async () => {
      const { failed, stdout } = await runBin(['--version']);
      expect(failed).toBe(false);
      expect(stdout.trim()).toBe(PKG.version);
    });
  });

  describe('Given `node bin/create-vertz.js my-api`', () => {
    it.skipIf(!existsSync(APP_DIST))('then scaffolds the API starter', async () => {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'create-vertz-'));
      tempDirs.push(tempDir);

      const { failed, stdout } = await runBin(['my-api'], tempDir);

      expect(failed).toBe(false);
      expect(stdout).toContain(`(v${PKG.version})`);
      expect(existsSync(path.join(tempDir, 'my-api', 'src', 'server.ts'))).toBe(true);
    });

    it.skipIf(!existsSync(APP_DIST))(
      'then prints next steps that run through the package scripts',
      async () => {
        const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'create-vertz-'));
        tempDirs.push(tempDir);

        const { stdout } = await runBin(['my-api'], tempDir);

        // @vertz/cli is a devDependency, so a bare `vertz` is not on PATH
        expect(stdout).toContain('  npm install\n');
        expect(stdout).toContain('  npm run dev\n');
        expect(stdout).not.toContain('  vertz dev');
      },
    );
  });
});
