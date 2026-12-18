import { describe, expect, it } from '@vertz/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PROJECT_ROOT = resolve(import.meta.dir, '../..');

/**
 * Published survivors whose build is plain `tsc`. tsc never deletes outputs of removed
 * source files, so without a clean step a deleted module (e.g. vertz/src/ui.ts) stays in
 * dist/ and gets published. (vertz-build cleans its own outDir. @vertz/build is left out:
 * other packages run its dist/cli.js while building, so wiping it mid-build is unsafe.)
 */
const TSC_BUILT_PACKAGES = ['vertz', 'cloudflare', 'create-vertz-app'];

function buildScript(dir: string): string {
  const pkg = JSON.parse(
    readFileSync(resolve(PROJECT_ROOT, 'packages', dir, 'package.json'), 'utf8'),
  );
  return pkg.scripts?.build ?? '';
}

describe('Feature: tsc-built packages publish a clean dist', () => {
  for (const dir of TSC_BUILT_PACKAGES) {
    describe(`Given packages/${dir}`, () => {
      it('then its build script removes dist/ before compiling', () => {
        expect(buildScript(dir)).toMatch(/^rm -rf dist && tsc\b/);
      });
    });
  }
});
