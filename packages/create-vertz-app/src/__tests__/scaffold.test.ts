import { afterEach, beforeEach, describe, expect, it } from '@vertz/test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type ScaffoldOptions, scaffold } from '../index.js';

const UI_PACKAGES = ['@vertz/ui', '@vertz/theme-shadcn', '@vertz/icons'];

describe('Feature: scaffold the API-only starter', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vertz-scaffold-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const defaultOptions: ScaffoldOptions = { projectName: 'test-app', template: 'api' };

  function projectPath(...segments: string[]): string {
    return path.join(tempDir, 'test-app', ...segments);
  }

  async function exists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async function listFiles(dir: string): Promise<string[]> {
    const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
      .sort();
  }

  describe('Given a new project name', () => {
    describe('When scaffold() runs', () => {
      it('then writes exactly the API starter files', async () => {
        await scaffold(tempDir, defaultOptions);

        expect(await listFiles(projectPath())).toEqual([
          '.claude/rules/api-development.md',
          '.env',
          '.env.example',
          '.gitignore',
          'CLAUDE.md',
          'package.json',
          'src/db.ts',
          'src/entities/tasks.entity.ts',
          'src/env.ts',
          'src/main.ts',
          'src/schema.ts',
          'src/server.ts',
          'tsconfig.json',
          'vertz.config.ts',
        ]);
      });

      it('then writes no .tsx file', async () => {
        await scaffold(tempDir, defaultOptions);

        const files = await listFiles(projectPath());
        expect(files.filter((f) => f.endsWith('.tsx'))).toEqual([]);
      });

      it('then package.json has the project name and no UI dependency', async () => {
        await scaffold(tempDir, { projectName: 'my-awesome-app', template: 'api' });

        const pkg = JSON.parse(
          await fs.readFile(path.join(tempDir, 'my-awesome-app', 'package.json'), 'utf-8'),
        );
        expect(pkg.name).toBe('my-awesome-app');
        expect(pkg.dependencies.vertz).toBeDefined();
        const allDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
        expect(allDeps.filter((d) => UI_PACKAGES.some((u) => d.startsWith(u)))).toEqual([]);
      });

      it('then no generated file imports a UI package', async () => {
        await scaffold(tempDir, defaultOptions);

        for (const file of await listFiles(projectPath('src'))) {
          const content = await fs.readFile(projectPath('src', file), 'utf-8');
          expect(content).not.toContain('vertz/ui');
          expect(content).not.toContain('@vertz/ui');
        }
      });

      it('then src/server.ts default-exports createServer() without listening', async () => {
        await scaffold(tempDir, defaultOptions);

        const content = await fs.readFile(projectPath('src', 'server.ts'), 'utf-8');
        expect(content).toContain('export default createServer({');
        expect(content).toContain("import { tasks } from './entities/tasks.entity'");
        expect(content).not.toContain('listen(');
        expect(content).not.toContain('mcp');
      });

      it('then src/main.ts listens with the default-exported server', async () => {
        await scaffold(tempDir, defaultOptions);

        const content = await fs.readFile(projectPath('src', 'main.ts'), 'utf-8');
        expect(content).toContain("import app from './server'");
        expect(content).toContain('app.listen(env.PORT)');
      });

      it('then the entity, schema and db modules are wired by relative imports', async () => {
        await scaffold(tempDir, defaultOptions);

        const entity = await fs.readFile(
          projectPath('src', 'entities', 'tasks.entity.ts'),
          'utf-8',
        );
        const db = await fs.readFile(projectPath('src', 'db.ts'), 'utf-8');
        expect(entity).toContain("from '../schema'");
        expect(db).toContain("from './schema'");
      });

      it('then CLAUDE.md has the project name', async () => {
        await scaffold(tempDir, { projectName: 'my-cool-app', template: 'api' });

        const content = await fs.readFile(path.join(tempDir, 'my-cool-app', 'CLAUDE.md'), 'utf-8');
        expect(content).toContain('# my-cool-app');
      });

      it('then .gitignore ignores .vertz/ and *.db', async () => {
        await scaffold(tempDir, defaultOptions);

        const content = await fs.readFile(projectPath('.gitignore'), 'utf-8');
        expect(content).toContain('.vertz/');
        expect(content).toContain('*.db');
      });
    });
  });

  describe('Given the project directory already exists', () => {
    describe('When scaffold() runs', () => {
      it('then throws DirectoryExistsError', async () => {
        await fs.mkdir(path.join(tempDir, 'existing-app'));

        await expect(
          scaffold(tempDir, { projectName: 'existing-app', template: 'api' }),
        ).rejects.toThrow('already exists');
      });

      it('then writes nothing', async () => {
        await fs.mkdir(path.join(tempDir, 'existing-app'));

        await scaffold(tempDir, { projectName: 'existing-app', template: 'api' }).catch(() => {});
        expect(await exists(path.join(tempDir, 'existing-app', 'package.json'))).toBe(false);
      });
    });
  });
});
