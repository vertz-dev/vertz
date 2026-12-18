import { describe, expect, it } from '@vertz/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * #2813 — `@vertz/ui/client` subpath export.
 *
 * `@vertz/ui/client` is the canonical source for the `ImportMeta.hot`
 * augmentation.
 */

const uiRoot = resolve(import.meta.dirname, '../..');

describe('@vertz/ui/client subpath', () => {
  it('client.d.ts exists at the package root', () => {
    expect(existsSync(resolve(uiRoot, 'client.d.ts'))).toBe(true);
  });

  it('package.json exposes ./client as a types-only export', () => {
    const pkg = JSON.parse(readFileSync(resolve(uiRoot, 'package.json'), 'utf-8'));
    const entry = pkg.exports['./client'];
    expect(entry).toBeDefined();
    expect(entry.types).toBe('./client.d.ts');
    expect(entry.import).toBeUndefined();
  });

  it('package.json files array includes client.d.ts for publishing', () => {
    const pkg = JSON.parse(readFileSync(resolve(uiRoot, 'package.json'), 'utf-8'));
    expect(pkg.files).toContain('client.d.ts');
  });

  it('client.d.ts declares ImportMetaHot and the ImportMeta.hot member', () => {
    const contents = readFileSync(resolve(uiRoot, 'client.d.ts'), 'utf-8');
    expect(contents).toContain('declare global');
    expect(contents).toContain('interface ImportMetaHot');
    expect(contents).toContain('interface ImportMeta');
    expect(contents).toContain('readonly hot: ImportMetaHot | undefined');
  });
});
