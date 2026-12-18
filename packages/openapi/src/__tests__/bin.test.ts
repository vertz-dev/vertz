import { describe, expect, it } from '@vertz/test';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PKG_ROOT = path.resolve(import.meta.dirname, '../..');
const BIN_PATH = path.join(PKG_ROOT, 'bin/openapi.js');
const DIST_CLI = path.join(PKG_ROOT, 'dist/cli.js');

// Explicit callback wrapper: util.promisify(execFile) is not uniform across runtimes.
function runBin(args: string[]): Promise<{ failed: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile('node', [BIN_PATH, ...args], { cwd: PKG_ROOT, timeout: 10_000 }, (error, stdout) => {
      resolve({ failed: error !== null, stdout: String(stdout) });
    });
  });
}

describe('Feature: @vertz/openapi bin runs on Node', () => {
  describe('Given package.json', () => {
    it('then the bin points to a plain .js file with a node shebang', () => {
      const pkg = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf-8'));
      expect(pkg.bin['@vertz/openapi']).toBe('./bin/openapi.js');
      expect(readFileSync(BIN_PATH, 'utf-8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    });
  });

  describe('Given `node bin/openapi.js --help`', () => {
    it.skipIf(!existsSync(DIST_CLI))('then exits 0 and prints usage', async () => {
      const { failed, stdout } = await runBin(['--help']);
      expect(failed).toBe(false);
      expect(stdout).toContain('Usage: @vertz/openapi');
    });
  });
});
