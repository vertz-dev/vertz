import { afterEach, describe, expect, it } from '@vertz/test';
import { execFile } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PKG_ROOT = path.resolve(import.meta.dirname, '../..');
const CLI_PATH = path.join(PKG_ROOT, 'bin/create-vertz-app.js');
const PKG_PATH = path.join(PKG_ROOT, 'package.json');
const DIST_PATH = path.join(PKG_ROOT, 'dist/index.js');

// Explicit callback wrapper: util.promisify(execFile) is not uniform across runtimes.
function runCli(args: string[], cwd = PKG_ROOT): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'node',
      [CLI_PATH, ...args],
      { cwd, env: { ...process.env, CI: 'true' }, timeout: 10_000 },
      (error, stdout) => (error ? reject(error) : resolve({ stdout: String(stdout) })),
    );
  });
}

describe('Feature: create-vertz-app bin runs on Node', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true });
    tempDirs.length = 0;
  });

  describe('Given package.json', () => {
    it('then the bin points to a plain .js file', async () => {
      const pkg = JSON.parse(await fs.readFile(PKG_PATH, 'utf-8'));
      expect(pkg.bin['create-vertz-app']).toBe('./bin/create-vertz-app.js');
    });

    it('then the bin uses a node shebang', async () => {
      const source = await fs.readFile(CLI_PATH, 'utf-8');
      expect(source.startsWith('#!/usr/bin/env node\n')).toBe(true);
      expect(source).not.toContain('import.meta.dir,');
    });
  });

  describe('Given `node bin/create-vertz-app.js --help`', () => {
    it('then exits 0 and prints usage', async () => {
      const { stdout } = await runCli(['--help']);
      expect(stdout).toContain('Usage: create-vertz-app');
    });
  });

  describe('Given `node bin/create-vertz-app.js --version`', () => {
    it('then prints the version from package.json', async () => {
      const pkg = JSON.parse(await fs.readFile(PKG_PATH, 'utf-8'));
      const { stdout } = await runCli(['--version']);
      expect(stdout.trim()).toBe(pkg.version);
    });
  });

  describe('Given `node bin/create-vertz-app.js test-app`', () => {
    it.skipIf(!existsSync(DIST_PATH))(
      'then scaffolds the API starter and prints the version',
      async () => {
        const pkg = JSON.parse(await fs.readFile(PKG_PATH, 'utf-8'));
        const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vertz-cli-'));
        tempDirs.push(tempDir);

        const { stdout } = await runCli(['test-app'], tempDir);

        expect(stdout).toContain(`(v${pkg.version})`);
        expect(existsSync(path.join(tempDir, 'test-app', 'src', 'server.ts'))).toBe(true);
      },
    );

    it.skipIf(!existsSync(DIST_PATH))(
      'then prints next steps that run through the package scripts',
      async () => {
        const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vertz-cli-'));
        tempDirs.push(tempDir);

        const { stdout } = await runCli(['test-app'], tempDir);

        // @vertz/cli is a devDependency, so a bare `vertz` is not on PATH
        expect(stdout).toContain('  npm install\n');
        expect(stdout).toContain('  npm run dev\n');
        expect(stdout).not.toContain('  vertz dev');
      },
    );
  });
});
