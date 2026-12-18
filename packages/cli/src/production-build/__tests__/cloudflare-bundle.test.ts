/**
 * bundleForWorkers — esbuild bundle for Cloudflare Workers (nodejs_compat).
 *
 * Uses the real esbuild: the starter's dependency graph imports Node built-ins
 * (`node:fs`, bare `crypto` from bcryptjs), which must stay external because
 * workerd provides them under `compatibility_flags = ["nodejs_compat"]`.
 */
import { afterEach, beforeEach, describe, expect, it } from '@vertz/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleForWorkers } from '../cloudflare/build-cloudflare';

describe('Feature: Cloudflare Workers bundle', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vertz-cf-bundle-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe('Given an entry that imports node:* and bare Node built-ins', () => {
    describe('When bundling for Workers', () => {
      it('then succeeds and leaves the built-ins as external imports', async () => {
        const entry = join(dir, 'entry.ts');
        const outfile = join(dir, 'index.js');
        writeFileSync(
          entry,
          [
            "import { Buffer } from 'node:buffer';",
            "import nodeCrypto from 'crypto';",
            'export default { fetch: () => new Response(Buffer.from(String(!!nodeCrypto))) };',
          ].join('\n'),
        );

        const result = await bundleForWorkers(entry, outfile, { minify: false, sourcemap: false });

        expect(result.ok).toBe(true);
        const code = readFileSync(outfile, 'utf-8');
        expect(code).toContain('"node:buffer"');
        expect(code).toContain('"crypto"');
      });
    });
  });

  describe('Given an entry that imports cloudflare:* modules', () => {
    describe('When bundling for Workers', () => {
      it('then leaves them external', async () => {
        const entry = join(dir, 'entry.ts');
        const outfile = join(dir, 'index.js');
        writeFileSync(
          entry,
          "import { connect } from 'cloudflare:sockets';\nexport default { connect };\n",
        );

        const result = await bundleForWorkers(entry, outfile, { minify: false, sourcemap: false });

        expect(result.ok).toBe(true);
        expect(readFileSync(outfile, 'utf-8')).toContain('"cloudflare:sockets"');
      });
    });
  });
});
