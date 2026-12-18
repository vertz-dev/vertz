import { describe, expect, it } from '@vertz/test';

/**
 * Tests that each subpath export from the `vertz` meta-package
 * correctly re-exports from the underlying @vertz/* package.
 *
 * Tree-shaking: each subpath is a separate entry point with `sideEffects: false`,
 * so bundlers will only include the code actually imported.
 */

describe('vertz meta-package subpath exports', () => {
  it('vertz/server re-exports @vertz/server', async () => {
    const mod = await import('vertz/server');
    // createServer is the primary export from @vertz/server
    expect(mod.createServer).toBeDefined();
    expect(typeof mod.createServer).toBe('function');
  });

  it('vertz/schema re-exports @vertz/schema', async () => {
    const mod = await import('vertz/schema');
    // s is the schema builder
    expect(mod.s).toBeDefined();
    expect(typeof mod.s).toBe('object');
  });

  it('vertz/db re-exports @vertz/db', async () => {
    const mod = await import('vertz/db');
    // Should have db-related exports
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });

  it('vertz/testing re-exports @vertz/testing', async () => {
    const mod = await import('vertz/testing');
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });

  it('vertz has no default/root export', async () => {
    // Verify package.json has no "." export
    const fs = await import('node:fs');
    const path = await import('node:path');
    const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    expect(pkg.exports['.']).toBeUndefined();
    expect(pkg.main).toBeUndefined();
  });

  it('vertz/fetch re-exports @vertz/fetch', async () => {
    const mod = await import('vertz/fetch');
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });

  it('vertz/errors re-exports @vertz/errors', async () => {
    const mod = await import('vertz/errors');
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });

  it('vertz/cloudflare re-exports @vertz/cloudflare', async () => {
    const mod = await import('vertz/cloudflare');
    expect(Object.keys(mod).length).toBeGreaterThan(0);
  });
});

describe('Feature: vertz is a backend-only meta-package', () => {
  describe('Given the package.json exports map', () => {
    it('then exposes exactly the backend subpaths', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

      expect(Object.keys(pkg.exports).sort()).toEqual([
        './cloudflare',
        './db',
        './errors',
        './fetch',
        './schema',
        './server',
        './testing',
      ]);
    });

    it.each([
      './ui',
      './ui/components',
      './ui-auth',
      './ui-compiler',
      './ui-primitives',
      './ui-server',
      './ui-server/build-plugin',
      './tui',
      './client',
    ])('then does not expose the removed %s subpath', async (subpath) => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

      expect(pkg.exports[subpath]).toBeUndefined();
    });
  });

  describe('Given the package.json dependencies', () => {
    it('then depends on no UI or TUI package', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies });

      expect(deps.filter((d) => d.startsWith('@vertz/ui') || d === '@vertz/tui')).toEqual([]);
    });
  });
});

describe('exports point to built artifacts', () => {
  it('all subpath imports resolve to dist/*.js, not src/*.ts', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

    for (const [subpath, entry] of Object.entries(pkg.exports)) {
      const { import: importPath } = entry as { import: string };
      expect(importPath.startsWith('./dist/')).toBe(true);
      expect(importPath.endsWith('.js')).toBe(true);
      // The built file must actually exist
      const fullPath = path.resolve(import.meta.dirname, '..', importPath);
      expect(fs.existsSync(fullPath)).toBe(true);
    }
  });

  it('all subpath types resolve to .d.ts files', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

    for (const [, entry] of Object.entries(pkg.exports)) {
      const { types: typesPath } = entry as { types: string };
      expect(typesPath.endsWith('.d.ts')).toBe(true);
      const fullPath = path.resolve(import.meta.dirname, '..', typesPath);
      expect(fs.existsSync(fullPath)).toBe(true);
    }
  });

  it('legacy vertz/env export does not exist', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

    expect(pkg.exports['./env']).toBeUndefined();
    expect(fs.existsSync(path.resolve(import.meta.dirname, '..', 'env.d.ts'))).toBe(false);
  });
});

describe('tree-shaking: subpaths are independent modules', () => {
  it('each subpath points to a separate entry file', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

    const exportPaths = Object.values(pkg.exports) as Array<{ import: string }>;
    const importPaths = exportPaths.map((e) => e.import);

    // All import paths should be unique (no shared entry point)
    const unique = new Set(importPaths);
    expect(unique.size).toBe(importPaths.length);

    // sideEffects must be false for tree-shaking
    expect(pkg.sideEffects).toBe(false);
  });
});
