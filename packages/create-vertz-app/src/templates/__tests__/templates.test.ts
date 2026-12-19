import { describe, expect, it } from 'vitest';
import {
  apiDevelopmentRuleTemplate,
  claudeMdTemplate,
  dbTemplate,
  envExampleTemplate,
  envModuleTemplate,
  envTemplate,
  gitignoreTemplate,
  mainTemplate,
  packageJsonTemplate,
  schemaTemplate,
  serverTemplate,
  tasksEntityTemplate,
  tsconfigTemplate,
  vertzConfigTemplate,
} from '../index.js';
import * as templates from '../index.js';

const UI_PACKAGES = ['@vertz/ui', '@vertz/theme-shadcn', '@vertz/icons', 'vertz/ui'];

describe('Feature: API-only starter templates', () => {
  describe('Given the exported template functions', () => {
    it('then exports only the API starter templates', () => {
      // Ignore runtime-injected module metadata (e.g. __vertz_module_id__)
      const exported = Object.keys(templates).filter((name) => !name.startsWith('__'));
      expect(exported.sort()).toEqual([
        'apiDevelopmentRuleTemplate',
        'claudeMdTemplate',
        'dbTemplate',
        'envExampleTemplate',
        'envModuleTemplate',
        'envTemplate',
        'gitignoreTemplate',
        'mainTemplate',
        'packageJsonTemplate',
        'schemaTemplate',
        'serverTemplate',
        'tasksEntityTemplate',
        'tsconfigTemplate',
        'vertzConfigTemplate',
      ]);
    });
  });

  describe('packageJsonTemplate', () => {
    it('returns valid JSON with the project name', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      expect(pkg.name).toBe('my-app');
    });

    it('depends on vertz, the packages the generated SDK imports and the SQLite driver', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      // The generated SDK (.vertz/generated) imports @vertz/fetch and @vertz/schema
      // directly so API consumers can use it without the vertz meta-package.
      expect(Object.keys(pkg.dependencies).sort()).toEqual([
        '@vertz/fetch',
        '@vertz/schema',
        'better-sqlite3',
        'vertz',
      ]);
    });

    it('depends on better-sqlite3, the SQLite driver src/db.ts needs on Node', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      // better-sqlite3 is only an optional peer of @vertz/db, so the app must list it.
      expect(pkg.dependencies['better-sqlite3']).toBe('^12.6.2');
    });

    it('lets pnpm 10 run the better-sqlite3 and esbuild install scripts', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      // pnpm 10 skips dependency build scripts unless allowed; without its native binding
      // better-sqlite3 fails every query with "Could not locate the bindings file".
      expect(pkg.pnpm).toEqual({ onlyBuiltDependencies: ['better-sqlite3', 'esbuild'] });
    });

    it('depends on no UI package', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      const allDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
      expect(allDeps.filter((d) => UI_PACKAGES.some((u) => d.startsWith(u)))).toEqual([]);
    });

    it('includes @vertz/cli, typescript and vitest as devDependencies', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      expect(Object.keys(pkg.devDependencies).sort()).toEqual([
        '@vertz/cli',
        'typescript',
        'vitest',
      ]);
    });

    it('includes vertz dev/build/start/codegen scripts and a Vitest test script', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      expect(pkg.scripts).toEqual({
        dev: 'vertz dev',
        build: 'vertz build',
        start: 'vertz start',
        test: 'vitest run --passWithNoTests',
        codegen: 'vertz codegen',
      });
    });

    it('has no #generated imports map (no UI client)', () => {
      const pkg = JSON.parse(packageJsonTemplate('my-app'));
      expect(pkg.imports).toBeUndefined();
    });
  });

  describe('tsconfigTemplate', () => {
    it('returns valid JSON with strict mode', () => {
      const tsconfig = JSON.parse(tsconfigTemplate());
      expect(tsconfig.compilerOptions.strict).toBe(true);
    });

    it('has no JSX configuration', () => {
      const tsconfig = JSON.parse(tsconfigTemplate());
      expect(tsconfig.compilerOptions.jsx).toBeUndefined();
      expect(tsconfig.compilerOptions.jsxImportSource).toBeUndefined();
    });

    it('does not reference the removed vertz/client types', () => {
      expect(tsconfigTemplate()).not.toContain('vertz/client');
    });
  });

  describe('vertzConfigTemplate', () => {
    it('exports a default config without entryFile', () => {
      const result = vertzConfigTemplate();
      expect(result).toContain('export default');
      expect(result).not.toContain('entryFile');
    });

    it('exports codegen config', () => {
      const result = vertzConfigTemplate();
      expect(result).toContain('export const codegen');
      expect(result).toContain("generators: ['typescript']");
    });

    it('exports a db config for src/schema.ts and the same SQLite file as src/db.ts', () => {
      const result = vertzConfigTemplate();
      expect(result).toContain('export const db = {');
      expect(result).toContain("dialect: 'sqlite'");
      expect(result).toContain("schema: './src/schema.ts'");
      const path = dbTemplate().match(/path: '([^']+)'/)?.[1];
      expect(path).toBe('.vertz/data/app.db');
      expect(result).toContain(`url: '${path}'`);
    });
  });

  describe('envTemplate / envExampleTemplate', () => {
    it('contains PORT=3000', () => {
      expect(envTemplate()).toContain('PORT=3000');
      expect(envExampleTemplate()).toContain('PORT=3000');
    });
  });

  describe('gitignoreTemplate', () => {
    it('includes standard entries', () => {
      const result = gitignoreTemplate();
      expect(result).toContain('node_modules');
      expect(result).toContain('dist/');
      expect(result).toContain('.vertz/');
      expect(result).toContain('*.db');
    });
  });

  describe('envModuleTemplate', () => {
    it('uses createEnv from vertz/server and exports env', () => {
      const result = envModuleTemplate();
      expect(result).toContain("from 'vertz/server'");
      expect(result).toContain('createEnv');
      expect(result).toContain('export const env');
    });

    it('defines PORT with a default', () => {
      expect(envModuleTemplate()).toContain('PORT: s.coerce.number().default(3000)');
    });
  });

  describe('serverTemplate', () => {
    it('default-exports createServer() with entities and db', () => {
      const result = serverTemplate();
      expect(result).toContain("import { createServer } from 'vertz/server'");
      expect(result).toContain('export default createServer({');
      expect(result).toContain('entities: [tasks]');
      expect(result).toContain('db,');
    });

    it('does not set basePath (not a createServer option; routes live under /api)', () => {
      expect(serverTemplate()).not.toContain('basePath');
    });

    it('does not listen (the host decides how to serve it)', () => {
      const result = serverTemplate();
      expect(result).not.toContain('listen(');
      expect(result).not.toContain('import.meta.main');
    });

    it('omits mcp (no MCP support in createServer yet)', () => {
      expect(serverTemplate()).not.toContain('mcp');
    });
  });

  describe('mainTemplate', () => {
    it('imports the default-exported server and listens on env.PORT', () => {
      const result = mainTemplate();
      expect(result).toContain("import app from './server'");
      expect(result).toContain("import { env } from './env'");
      expect(result).toContain('app.listen(env.PORT)');
    });

    it('does not read process.env directly', () => {
      expect(mainTemplate()).not.toContain('process.env');
    });
  });

  describe('schemaTemplate', () => {
    it('defines tasks table and model', () => {
      const result = schemaTemplate();
      expect(result).toContain("d.table('tasks'");
      expect(result).toContain('d.model(tasksTable)');
      expect(result).toContain('d.text().min(1)');
    });
  });

  describe('dbTemplate', () => {
    it('uses createDb with local SQLite path and autoApply migrations', () => {
      const result = dbTemplate();
      expect(result).toContain('createDb');
      expect(result).toContain("dialect: 'sqlite'");
      expect(result).toContain("path: '.vertz/data/app.db'");
      expect(result).toContain('autoApply: true');
    });
  });

  describe('tasksEntityTemplate', () => {
    it('defines tasks entity with rules.public descriptors', () => {
      const result = tasksEntityTemplate();
      expect(result).toContain("entity('tasks'");
      expect(result).toContain('model: tasksModel');
      expect(result).toContain('list: rules.public');
      expect(result).toContain("import { entity, rules } from 'vertz/server'");
      expect(result).not.toContain('() => true');
    });
  });

  describe('claudeMdTemplate', () => {
    it('includes the project name and describes an API project', () => {
      const result = claudeMdTemplate('my-app');
      expect(result).toContain('# my-app');
      expect(result).toContain('API');
    });

    it('runs dev/build/start/codegen through the package scripts', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).toContain('npm run dev');
      expect(result).toContain('npm run build');
      expect(result).toContain('npm start');
      expect(result).toContain('npm run codegen');
      // @vertz/cli is a devDependency, so a bare `vertz` command is not on PATH
      expect(result).not.toMatch(/^(vertz|vtz) (dev|build|start|codegen)/m);
      expect(result).not.toMatch(/`(vertz|vtz) (dev|build|start|codegen)`/);
      expect(result).not.toContain('vtz install');
    });

    it('names Node.js as the runtime, not the removed vtz runtime', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).toContain('- Runtime: Node.js 22+');
      expect(result).not.toMatch(/\bvtz\b/);
    });

    it('documents npm test (Vitest)', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).toMatch(/^npm test +# .*Vitest/m);
    });

    it('points to docs.vertz.dev and .claude/rules/', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).toContain('docs.vertz.dev');
      expect(result).toContain('.claude/rules/');
    });

    it('documents the project layout with src/server.ts as the app entry', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).toContain('src/server.ts');
      expect(result).toContain('src/main.ts');
      expect(result).toContain('src/entities/');
    });

    it('documents the generated SDK and OpenAPI', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).toContain('.vertz/generated/');
      expect(result).toContain('OpenAPI');
    });

    it('includes Common Mistakes with access rule and FK guidance', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).toContain('Common Mistakes');
      expect(result).toContain('rules.public');
      expect(result).toContain('d.ref.one()');
    });

    it('does not mention UI, MCP or dev-server browser tools', () => {
      const result = claudeMdTemplate('test-app');
      expect(result).not.toContain('vertz/ui');
      expect(result).not.toContain('.tsx');
      expect(result).not.toContain('signal()');
      expect(result).not.toContain('MCP');
      expect(result).not.toContain('dev-server-tools');
    });
  });

  describe('apiDevelopmentRuleTemplate', () => {
    it('refers to the package scripts, not a bare vertz/vtz command', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain('npm run codegen');
      expect(result).not.toMatch(/`(vertz|vtz) (dev|build|start|codegen)`/);
    });

    it('does not show basePath in the createServer example', () => {
      expect(apiDevelopmentRuleTemplate()).not.toContain('basePath');
    });

    it('documents entity, table and model definitions', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain('entity(');
      expect(result).toContain('model:');
      expect(result).toContain('access:');
      expect(result).toContain('d.table(');
      expect(result).toContain('d.model(');
    });

    it('documents import paths from the vertz meta-package', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain("from 'vertz/server'");
      expect(result).toContain("from 'vertz/schema'");
      expect(result).toContain("from 'vertz/db'");
    });

    it('documents entity files under src/entities/', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain('src/entities/');
      expect(result).not.toContain('src/api/');
    });

    it('documents the default-exported createServer pattern', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain('export default createServer({');
      expect(result).toContain('entities:');
    });

    it('documents createEnv and custom-action schemas', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain('createEnv');
      expect(result).toContain('Custom Actions');
      expect(result).toContain('s.object(');
    });

    it('documents available access rule descriptors', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain('rules.public');
      expect(result).toContain('rules.authenticated()');
      expect(result).toContain('rules.entitlement');
      expect(result).toContain('rules.where');
      expect(result).not.toContain('() => true');
    });

    it('documents the generated SDK without UI references', () => {
      const result = apiDevelopmentRuleTemplate();
      expect(result).toContain('.vertz/generated/');
      expect(result).not.toContain('src/client.ts');
      expect(result).not.toContain('vertz/ui');
      expect(result).not.toContain('query(');
    });
  });
});
