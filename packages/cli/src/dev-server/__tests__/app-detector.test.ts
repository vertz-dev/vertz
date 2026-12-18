import { afterEach, beforeEach, describe, expect, it } from '@vertz/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectAppType } from '../app-detector';

describe('detectAppType', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'vertz-detect-'));
    mkdirSync(join(projectRoot, 'src'), { recursive: true });
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('detects api-only when only src/server.ts exists', () => {
    writeFileSync(join(projectRoot, 'src/server.ts'), 'export default {}');

    const result = detectAppType(projectRoot);

    expect(result.type).toBe('api-only');
    expect(result.serverEntry).toBe(join(projectRoot, 'src/server.ts'));
    expect(result.projectRoot).toBe(projectRoot);
  });

  it('does not treat src/app.ts as the server entry', () => {
    writeFileSync(join(projectRoot, 'src/app.ts'), 'export default {}');
    writeFileSync(join(projectRoot, 'src/server.ts'), 'export default {}');

    const result = detectAppType(projectRoot);

    expect(result.serverEntry).toBe(join(projectRoot, 'src/server.ts'));
  });

  it('tells the user to rename src/app.ts to src/server.ts when it is the only entry', () => {
    writeFileSync(join(projectRoot, 'src/app.ts'), 'export default {}');

    expect(() => detectAppType(projectRoot)).toThrow('Rename src/app.ts to src/server.ts');
  });

  it('detects api-only when src/api/server.ts exists (api/ convention)', () => {
    mkdirSync(join(projectRoot, 'src/api'), { recursive: true });
    writeFileSync(join(projectRoot, 'src/api/server.ts'), 'export default {}');

    const result = detectAppType(projectRoot);

    expect(result.type).toBe('api-only');
    expect(result.serverEntry).toBe(join(projectRoot, 'src/api/server.ts'));
  });

  it('prefers src/server.ts over src/api/server.ts when both exist', () => {
    mkdirSync(join(projectRoot, 'src/api'), { recursive: true });
    writeFileSync(join(projectRoot, 'src/server.ts'), 'export default {}');
    writeFileSync(join(projectRoot, 'src/api/server.ts'), 'export default {}');

    const result = detectAppType(projectRoot);

    expect(result.serverEntry).toBe(join(projectRoot, 'src/server.ts'));
  });

  it('detects src/server.js as server entry', () => {
    writeFileSync(join(projectRoot, 'src/server.js'), 'module.exports = {}');

    const result = detectAppType(projectRoot);

    expect(result.type).toBe('api-only');
    expect(result.serverEntry).toBe(join(projectRoot, 'src/server.js'));
  });

  it('throws on empty src/ with helpful message', () => {
    expect(() => detectAppType(projectRoot)).toThrow('No app entry found');
  });

  it('names src/server.ts as the expected entry and never suggests src/app.ts', () => {
    let message = '';
    try {
      detectAppType(projectRoot);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain('src/server.ts');
    expect(message).not.toContain('src/app.ts');
  });

  it('does not detect src/index.ts as an entry', () => {
    writeFileSync(join(projectRoot, 'src/index.ts'), 'export default {}');

    expect(() => detectAppType(projectRoot)).toThrow('No app entry found');
  });

  describe('Given a project with UI entries', () => {
    it.each([['src/app.tsx'], ['src/entry-server.ts'], ['src/entry-client.ts']])(
      'throws a clear error naming %s',
      (uiFile) => {
        writeFileSync(join(projectRoot, 'src/server.ts'), 'export default {}');
        writeFileSync(join(projectRoot, uiFile), 'export default {}');

        expect(() => detectAppType(projectRoot)).toThrow(
          `UI apps are no longer supported (found ${uiFile})`,
        );
      },
    );

    it('throws the UI error even without a server entry', () => {
      writeFileSync(join(projectRoot, 'src/app.tsx'), 'export default {}');

      expect(() => detectAppType(projectRoot)).toThrow('UI apps are no longer supported');
    });
  });
});
