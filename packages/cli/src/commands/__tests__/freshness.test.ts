/**
 * Build Freshness Detection Tests
 *
 * Uses the injectable `getFileMtimeMs` option to control mtimes deterministically.
 */

import { afterEach, beforeEach, describe, expect, it } from '@vertz/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isBuildFresh } from '../freshness';

describe('isBuildFresh', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'vertz-freshness-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  /** Helper: create directories and write a file. */
  function writeFile(relativePath: string, content: string): void {
    const fullPath = join(projectRoot, relativePath);
    const dir = fullPath.slice(0, fullPath.lastIndexOf('/'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(fullPath, content);
  }

  /**
   * Create a getFileMtimeMs function that returns controlled mtimes.
   * mtimeMap: record of path substring → mtimeMs value.
   * Returns undefined for paths that don't match any pattern (simulates missing file).
   */
  function createMtimeResolver(mtimeMap: Record<string, number>) {
    return (filePath: string): number | undefined => {
      for (const [pattern, mtimeMs] of Object.entries(mtimeMap)) {
        if (filePath.includes(pattern)) {
          return mtimeMs;
        }
      }
      // File exists on disk but no override — shouldn't happen in well-written tests
      return undefined;
    };
  }

  describe('Given an app with no build output', () => {
    it('Then returns fresh: false', () => {
      writeFile('src/server.ts', 'export default {}');
      writeFile('package.json', '{}');

      const getMtime = createMtimeResolver({
        'src/server.ts': 1000,
        'package.json': 1000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(false);
      expect(result.reason).toBe('.vertz/build/index.js is missing');
    });
  });

  describe('Given an app with fresh build', () => {
    it('Then returns fresh: true', () => {
      writeFile('src/server.ts', 'export default {}');
      writeFile('package.json', '{}');
      writeFile('.vertz/build/index.js', 'export default {}');

      const getMtime = createMtimeResolver({
        'src/server.ts': 1000,
        'package.json': 1000,
        '.vertz/build/index.js': 2000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(true);
    });
  });

  describe('Given vertz.config.ts is modified after build', () => {
    it('Then returns fresh: false', () => {
      writeFile('src/app.ts', 'export default {}');
      writeFile('package.json', '{}');
      writeFile('vertz.config.ts', 'export default {}');
      writeFile('.vertz/build/index.js', 'export default {}');

      const getMtime = createMtimeResolver({
        'src/app.ts': 1000,
        'package.json': 1000,
        '.vertz/build/index.js': 2000,
        'vertz.config.ts': 3000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(false);
      expect(result.reason).toBe('source files have changes newer than build');
    });
  });

  describe('Given package.json is modified after build', () => {
    it('Then returns fresh: false', () => {
      writeFile('src/app.ts', 'export default {}');
      writeFile('package.json', '{}');
      writeFile('.vertz/build/index.js', 'export default {}');

      const getMtime = createMtimeResolver({
        'src/app.ts': 1000,
        '.vertz/build/index.js': 2000,
        'package.json': 3000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(false);
    });
  });

  describe('Given non-source files in src/', () => {
    it('Then ignores .DS_Store, .json, and image files', () => {
      writeFile('src/app.ts', 'export default {}');
      writeFile('package.json', '{}');
      writeFile('.vertz/build/index.js', 'export default {}');
      writeFile('src/.DS_Store', '');
      writeFile('src/data.json', '{}');
      writeFile('src/logo.png', 'fake-png');

      const getMtime = createMtimeResolver({
        'src/app.ts': 1000,
        'package.json': 1000,
        '.vertz/build/index.js': 2000,
        // Non-source files would be 3000 if checked, but they shouldn't be
        '.DS_Store': 3000,
        'data.json': 3000,
        'logo.png': 3000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(true);
    });
  });

  describe('Given nested source files in subdirectories', () => {
    it('Then checks nested files too', () => {
      writeFile('src/app.ts', 'export default {}');
      writeFile('package.json', '{}');
      writeFile('.vertz/build/index.js', 'export default {}');
      writeFile('src/entities/contacts.ts', 'export const contacts = {}');

      const getMtime = createMtimeResolver({
        'app.ts': 1000,
        'package.json': 1000,
        '.vertz/build/index.js': 2000,
        'entities/contacts.ts': 3000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(false);
    });
  });

  describe('Given no source files at all', () => {
    it('Then returns fresh: false', () => {
      writeFile('.vertz/build/index.js', 'export default {}');

      const getMtime = createMtimeResolver({
        '.vertz/build/index.js': 2000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(false);
      expect(result.reason).toBe('no source files found');
    });
  });

  describe('Given vertz.config.ts does not exist', () => {
    it('Then only checks src/ and package.json', () => {
      writeFile('src/app.ts', 'export default {}');
      writeFile('package.json', '{}');
      writeFile('.vertz/build/index.js', 'export default {}');

      const getMtime = createMtimeResolver({
        'src/app.ts': 1000,
        'package.json': 1000,
        '.vertz/build/index.js': 2000,
      });

      const result = isBuildFresh(projectRoot, { getFileMtimeMs: getMtime });
      expect(result.fresh).toBe(true);
    });
  });
});
