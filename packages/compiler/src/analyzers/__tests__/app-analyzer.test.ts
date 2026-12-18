import { describe, expect, it } from '@vertz/test';
import { Project } from 'ts-morph';
import { resolveConfig } from '../../config';
import { AppAnalyzer } from '../app-analyzer';

const _sharedProject = new Project({ useInMemoryFileSystem: true });

function createProject() {
  for (const file of _sharedProject.getSourceFiles()) {
    file.deleteImmediatelySync();
  }
  return _sharedProject;
}

describe('AppAnalyzer', () => {
  it('extracts apiPrefix from vertz.app() config', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
  });

  it('extracts apiPrefix from vertz.server() config', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/server';
const app = vertz.server({ apiPrefix: '/api' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
  });

  it('extracts version from vertz.app() config', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api', version: 'v1' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.version).toBe('v1');
  });

  it('defaults apiPrefix to /api when not specified', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({});`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
  });

  it('extracts apiPrefix from a createServer() call', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/server.ts',
      `import { createServer } from 'vertz/server';
export default createServer({ entities: [], apiPrefix: '/v1' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/v1');
    expect(analyzer.getDiagnostics()).toEqual([]);
  });

  it('defaults apiPrefix to /api for a createServer() call without it', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/server.ts',
      `import { createServer } from 'vertz/server';
export default createServer({ entities: [] });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
  });

  it('defaults apiPrefix to /api when no app is found', async () => {
    const project = createProject();
    project.createSourceFile('src/util.ts', `export const x = 1;`);
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
  });

  it('ignores the removed basePath option', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/server.ts',
      `import { createServer } from 'vertz/server';
export default createServer({ entities: [], basePath: 'api' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
    expect(analyzer.getDiagnostics()).toEqual([]);
  });

  it('defaults version to undefined when not specified', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.version).toBeUndefined();
  });

  it('extracts source location', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';

const app = vertz.app({ apiPrefix: '/api' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.sourceFile).toContain('app.ts');
    expect(result.app.sourceLine).toBe(3);
    expect(result.app.sourceColumn).toBeGreaterThan(0);
  });

  it('extracts global middleware from .middlewares() call', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/middleware/request-id.ts',
      `import { vertz } from '@vertz/core';
export const requestIdMiddleware = vertz.middleware({ name: 'requestId', handler: () => {} });`,
    );
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
import { requestIdMiddleware } from './middleware/request-id';
const app = vertz.app({ apiPrefix: '/api' })
  .middlewares([requestIdMiddleware]);`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.globalMiddleware).toHaveLength(1);
    expect(result.app.globalMiddleware.at(0)?.name).toBe('requestIdMiddleware');
  });

  it('handles empty middleware array', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .middlewares([]);`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.globalMiddleware).toEqual([]);
  });

  it('handles no .middlewares() call', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.globalMiddleware).toEqual([]);
  });

  it('extracts module registrations from .register() calls', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .register(coreModule)
  .register(userModule);`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.moduleRegistrations).toHaveLength(2);
    expect(result.app.moduleRegistrations.at(0)?.moduleName).toBe('coreModule');
    expect(result.app.moduleRegistrations.at(1)?.moduleName).toBe('userModule');
  });

  it('handles .register() with no options', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .register(coreModule);`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.moduleRegistrations.at(0)?.options).toBeUndefined();
  });

  it('handles .register() with object literal options', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .register(userModule, { requireEmailVerification: true });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.moduleRegistrations.at(0)?.options).toEqual({
      requireEmailVerification: true,
    });
  });

  it('handles .register() with nested options', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .register(userModule, { db: { host: 'localhost', port: 5432 } });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.moduleRegistrations.at(0)?.options).toEqual({
      db: { host: 'localhost', port: 5432 },
    });
  });

  it('handles .middlewares() before .register()', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .middlewares([mw])
  .register(mod);`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.globalMiddleware).toHaveLength(1);
    expect(result.app.moduleRegistrations).toHaveLength(1);
  });

  it('handles .register() before .middlewares()', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .register(mod)
  .middlewares([mw]);`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.globalMiddleware).toHaveLength(1);
    expect(result.app.moduleRegistrations).toHaveLength(1);
  });

  it('handles multiple .register() calls', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .register(mod1)
  .register(mod2)
  .register(mod3);`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.moduleRegistrations).toHaveLength(3);
    expect(result.app.moduleRegistrations.at(0)?.moduleName).toBe('mod1');
    expect(result.app.moduleRegistrations.at(1)?.moduleName).toBe('mod2');
    expect(result.app.moduleRegistrations.at(2)?.moduleName).toBe('mod3');
  });

  it('emits error when no vertz.app() call is found', async () => {
    const project = createProject();
    project.createSourceFile('src/app.ts', `const x = 1;`);
    const analyzer = new AppAnalyzer(project, resolveConfig());
    await analyzer.analyze();
    const diags = analyzer.getDiagnostics();
    expect(diags).toHaveLength(1);
    expect(diags.at(0)?.code).toBe('VERTZ_APP_NOT_FOUND');
    expect(diags.at(0)?.severity).toBe('error');
  });

  it('emits error when multiple vertz.app() calls are found', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' });`,
    );
    project.createSourceFile(
      'src/app2.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/v2' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    await analyzer.analyze();
    const diags = analyzer.getDiagnostics();
    expect(diags).toHaveLength(1);
    expect(diags.at(0)?.code).toBe('VERTZ_APP_DUPLICATE');
    expect(diags.at(0)?.severity).toBe('error');
  });

  it('emits warning when .register() argument is not an identifier', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api' })
  .register({ definition: { name: 'inline' } });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    await analyzer.analyze();
    const diags = analyzer.getDiagnostics();
    expect(diags).toHaveLength(1);
    expect(diags.at(0)?.code).toBe('VERTZ_APP_INLINE_MODULE');
    expect(diags.at(0)?.severity).toBe('warning');
  });

  it('handles app assigned to exported variable', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
export const app = vertz.app({ apiPrefix: '/api' });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
  });

  it('ignores non-vertz.app() calls', async () => {
    const project = createProject();
    project.createSourceFile('src/app.ts', `const app = someOther.app({ apiPrefix: '/api' });`);
    const analyzer = new AppAnalyzer(project, resolveConfig());
    await analyzer.analyze();
    const diags = analyzer.getDiagnostics();
    expect(diags.at(0)?.code).toBe('VERTZ_APP_NOT_FOUND');
  });

  it('handles app with cors config without error', async () => {
    const project = createProject();
    project.createSourceFile(
      'src/app.ts',
      `import { vertz } from '@vertz/core';
const app = vertz.app({ apiPrefix: '/api', cors: { origins: '*' } });`,
    );
    const analyzer = new AppAnalyzer(project, resolveConfig());
    const result = await analyzer.analyze();
    expect(result.app.apiPrefix).toBe('/api');
    expect(analyzer.getDiagnostics()).toHaveLength(0);
  });
});
